const express = require('express');
const fs = require('node:fs');
const path = require('node:path');

const router = express.Router();

// Allowed IMF indicators: NGDPDPC = GDP per capita (USD), NGDPD = gross GDP (USD billions)
const ALLOWED_INDICATORS = new Set(['NGDPDPC', 'NGDPD']);

// Two-tier TTL: a "fresh" entry is served as-is. A "stale-but-not-expired" entry
// is served immediately AND triggers a background refresh, so users never wait
// on IMF after the first cold-cold load. Past STALE_TTL we drop the entry and
// the next request blocks on a real upstream call.
const FRESH_TTL_MS = 24 * 60 * 60 * 1000;       // 1 day
const STALE_TTL_MS = 30 * 24 * 60 * 60 * 1000;  // 30 days

// In-memory cache: key = `${indicator}:${countryCode}` -> { values, fetchedAt }
const serverCache = new Map();

// Persistent disk backing for the in-memory cache. Survives restarts so the
// first user after a deploy doesn't pay the 2.5 s IMF call. Best-effort only —
// if the file is corrupt or missing we just start empty.
const CACHE_FILE = path.join(__dirname, 'serverCache.json');

const loadDiskCache = () => {
  try {
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    let loaded = 0;
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.fetchedAt === 'number' && entry.values) {
        serverCache.set(key, entry);
        loaded++;
      }
    }
    if (loaded > 0) console.log(`Rehydrated ${loaded} cache entries from disk`);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not load disk cache:', err.message);
  }
};

let diskWriteScheduled = false;
const writeDiskCacheSync = () => {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(Object.fromEntries(serverCache)));
  } catch (err) {
    console.warn('Could not persist disk cache:', err.message);
  }
};
const persistDiskCache = () => {
  if (diskWriteScheduled) return;
  diskWriteScheduled = true;
  setTimeout(() => {
    diskWriteScheduled = false;
    writeDiskCacheSync();
  }, 5000);
};

// Flush the cache synchronously on shutdown so we don't lose entries written
// in the last 5 seconds before SIGTERM.
const installShutdownFlush = () => {
  let flushed = false;
  const handler = (signal) => {
    if (!flushed) {
      flushed = true;
      writeDiskCacheSync();
    }
    process.exit(signal === 'SIGINT' ? 130 : 0);
  };
  process.on('SIGINT', () => handler('SIGINT'));
  process.on('SIGTERM', () => handler('SIGTERM'));
};

// IMF's datamapper API 404s for very long URLs / large code sets — empirically
// 22 codes is fine, 49 codes 404s. Chunk anything bigger.
const IMF_BATCH_LIMIT = 20;

// IMF's WAF returns 403 for several common User-Agent values, including the
// undici default that Node 22's built-in fetch sends, plus most "Mozilla/5.0"
// browser strings. `node-fetch/2.6.7` is empirically allowed (and `curl/...`
// too). Setting an explicit UA we know works is the only thing keeping the
// upstream call from being silently 403'd.
const IMF_FETCH_HEADERS = {
  'User-Agent': 'node-fetch/2.6.7',
  Accept: 'application/json',
};

// In-flight upstream requests, deduped by sorted batch key
const inFlightUpstream = new Map();

// Returns { value, fresh } | null. `fresh: false` signals "serve this and
// trigger a background refresh".
const cacheGet = (indicator, code) => {
  const entry = serverCache.get(`${indicator}:${code}`);
  if (!entry) return null;
  const age = Date.now() - entry.fetchedAt;
  if (age >= STALE_TTL_MS) return null;
  return { value: entry.values, fresh: age < FRESH_TTL_MS };
};

const cacheSet = (indicator, code, values) => {
  serverCache.set(`${indicator}:${code}`, { values, fetchedAt: Date.now() });
  persistDiskCache();
};

const fetchFromImf = async (indicator, codes) => {
  const sortedCodes = [...new Set(codes)].sort();

  // Chunk above the IMF batch limit, then merge. Each chunk goes through this
  // same function recursively so it still benefits from the inflight dedupe
  // and the per-country cache writes.
  if (sortedCodes.length > IMF_BATCH_LIMIT) {
    const chunks = [];
    for (let i = 0; i < sortedCodes.length; i += IMF_BATCH_LIMIT) {
      chunks.push(sortedCodes.slice(i, i + IMF_BATCH_LIMIT));
    }
    const partials = await Promise.all(chunks.map((c) => fetchFromImf(indicator, c)));
    return Object.assign({}, ...partials);
  }

  const flightKey = `${indicator}:${sortedCodes.join(',')}`;
  let inflight = inFlightUpstream.get(flightKey);
  if (inflight) return inflight;

  const url = `https://www.imf.org/external/datamapper/api/v1/${indicator}/${sortedCodes.join('/')}/`;
  inflight = (async () => {
    try {
      const response = await fetch(url, {
        headers: IMF_FETCH_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`IMF API responded ${response.status}`);
      const data = await response.json();
      const valuesByCountry = data?.values?.[indicator] || {};
      for (const code of sortedCodes) {
        if (valuesByCountry[code]) cacheSet(indicator, code, valuesByCountry[code]);
      }
      return valuesByCountry;
    } finally {
      inFlightUpstream.delete(flightKey);
    }
  })();

  inFlightUpstream.set(flightKey, inflight);
  return inflight;
};

// Fire-and-forget refresh for stale entries. Logged but never thrown.
const backgroundRefresh = (indicator, codes) => {
  fetchFromImf(indicator, codes).catch((err) => {
    console.warn(`Background refresh failed for ${indicator} [${codes.join(',')}]:`, err.message);
  });
};

const parseIndicator = (raw) =>
  ALLOWED_INDICATORS.has(raw) ? raw : 'NGDPDPC';

const parseCountryList = (raw) =>
  (raw || '')
    .toString()
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2,4}$/.test(c));

// Resolve a set of country codes for an indicator. Hot path:
//   1. Fresh cache hits returned as-is.
//   2. Stale-but-not-expired hits returned immediately AND queued for a
//      background refresh, so users never wait on IMF after the first load.
//   3. Real misses are batched into a single blocking IMF fetch.
const resolveCountries = async (indicator, countries) => {
  const result = {};
  const missing = [];
  const staleToRefresh = [];
  for (const code of countries) {
    const cached = cacheGet(indicator, code);
    if (cached) {
      result[code] = cached.value;
      if (!cached.fresh) staleToRefresh.push(code);
    } else {
      missing.push(code);
    }
  }
  if (missing.length > 0) {
    const fetched = await fetchFromImf(indicator, missing);
    for (const code of missing) {
      if (fetched[code]) result[code] = fetched[code];
    }
  }
  if (staleToRefresh.length > 0) {
    backgroundRefresh(indicator, staleToRefresh);
  }
  return result;
};

// Batched endpoint: /api/gdp?indicator=NGDPDPC&countries=USA,CHN,JPN
router.get('/api/gdp', async (req, res) => {
  try {
    const indicator = parseIndicator(req.query.indicator);
    const countries = parseCountryList(req.query.countries);

    if (countries.length === 0) {
      return res.status(400).json({ error: 'countries query param required' });
    }

    const result = await resolveCountries(indicator, countries);

    res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.json({ values: { [indicator]: result } });
  } catch (error) {
    console.error('Error fetching GDP data:', error);
    res.status(500).json({ error: 'Failed to fetch GDP data' });
  }
});

// Legacy single-country endpoint (kept for backwards-compatibility / direct
// links). Thin shim over the batched path so there's only one code path.
router.get('/api/gdp/:countryCode', async (req, res) => {
  try {
    const indicator = parseIndicator(req.query.indicator);
    const countries = parseCountryList(req.params.countryCode);
    if (countries.length === 0) {
      return res.status(400).json({ error: 'invalid country code' });
    }

    const result = await resolveCountries(indicator, countries);
    const countryCode = countries[0];

    if (!result[countryCode]) {
      return res.status(404).json({ error: `No data for ${countryCode}` });
    }

    res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.json({ values: { [indicator]: { [countryCode]: result[countryCode] } } });
  } catch (error) {
    console.error('Error fetching GDP data:', error);
    res.status(500).json({ error: 'Failed to fetch GDP data' });
  }
});

// Read the HTML once at startup and split it on the BOOTSTRAP_DATA placeholder
// so we can stitch in the inlined initial data per request without touching disk.
const HTML_PATH = path.join(__dirname, 'views', 'gdp.html');
const HTML_PLACEHOLDER = '<!-- BOOTSTRAP_DATA -->';
const [HTML_HEAD, HTML_TAIL] = (() => {
  const raw = fs.readFileSync(HTML_PATH, 'utf8');
  const i = raw.indexOf(HTML_PLACEHOLDER);
  if (i === -1) {
    console.warn('BOOTSTRAP_DATA placeholder missing from gdp.html — server-side data inlining disabled.');
    return [raw, ''];
  }
  return [raw.slice(0, i), raw.slice(i + HTML_PLACEHOLDER.length)];
})();

// Escape `</` so an injected JSON payload can never break out of the script tag.
const escapeForScript = (json) => json.replace(/<\//g, '<\\/');

// Serve the main HTML with the initial graph data inlined for whichever
// countries+metric the URL specifies. Cache hits make this nearly free; misses
// pay one IMF call (the same one the client would have made anyway).
router.get(['/gdp', '/gdp.html'], async (req, res) => {
  const indicator = parseIndicator(req.query.metric);
  const queried = parseCountryList(req.query.countries);
  const countries = queried.length > 0 ? queried : ['USA'];

  let bootstrap = { metric: indicator, countries, values: {} };
  try {
    bootstrap.values = await resolveCountries(indicator, countries);
  } catch (err) {
    console.warn('Bootstrap data fetch failed, falling back to client fetch:', err.message);
  }

  const script = `<script>window.__BOOTSTRAP_DATA__ = ${escapeForScript(JSON.stringify(bootstrap))};</script>`;

  res.set('Cache-Control', 'no-cache');
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.send(HTML_HEAD + script + HTML_TAIL);
});

// Pre-warm the in-memory cache for popular country sets so the first user after
// a cold start gets a cache hit instead of paying the IMF round trip. Mirrors
// COUNTRY_PRESETS in js/gdpGraph.js (deduped) plus the default USA.
const PREWARM_CODES = Array.from(new Set([
  'USA',
  // G7
  'CAN', 'GBR', 'DEU', 'FRA', 'ITA', 'JPN',
  // East Asia
  'CHN', 'KOR', 'TWN', 'HKG', 'MAC', 'MNG',
  // Southeast Asia
  'IDN', 'THA', 'PHL', 'VNM', 'MYS', 'SGP', 'MMR', 'KHM',
  // EU 27
  'AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN',
  'GRC', 'HUN', 'IRL', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL',
  'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE',
  // South America
  'ARG', 'BOL', 'BRA', 'CHL', 'COL', 'ECU', 'GUY', 'PRY', 'PER',
  'SUR', 'URY', 'VEN',
  // Top 10 Africa
  'NGA', 'ZAF', 'EGY', 'DZA', 'ETH', 'MAR', 'KEN', 'AGO', 'GHA', 'CIV',
]));

const prewarmCache = () => {
  for (const indicator of ALLOWED_INDICATORS) {
    const countries = PREWARM_CODES.filter((code) => !cacheGet(indicator, code)?.fresh);
    if (!countries.length) continue;
    fetchFromImf(indicator, countries).catch((err) => {
      console.warn(`Pre-warm failed for ${indicator}:`, err.message);
    });
  }
};

function initializeGdpCache() {
  loadDiskCache();
  installShutdownFlush();
  prewarmCache();
}

module.exports = { router, initializeGdpCache };
