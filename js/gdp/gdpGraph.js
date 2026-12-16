// store map of country codes to country names in memory
const countryCodeMap = localStorage["countryCodeMap"]
  ? JSON.parse(localStorage["countryCodeMap"])
  : {};

const countryColorsMap = localStorage["countryColorsMap"]
  ? JSON.parse(localStorage["countryColorsMap"])
  : {};

// Supported metrics
const METRICS = {
  NGDPDPC: {
    code: "NGDPDPC",
    label: "GDP per capita",
    title: "Compare GDP per capita by country",
  },
  NGDPD: {
    code: "NGDPD",
    label: "Gross GDP",
    title: "Compare gross GDP by country",
  },
};
const DEFAULT_METRIC = "NGDPDPC";

// Currently selected metric
let currentMetric = DEFAULT_METRIC;

// Cache for API responses, keyed by `${metric}:${countryCode}` -> { value, ts }.
// V3 stores a per-entry timestamp so we can invalidate individual countries instead
// of resetting the whole cache on every fetch (which the V2 layout effectively did).
const CACHE_DURATION = 24 * 60 * 60 * 1000;

const loadGdpCache = () => {
  try {
    const v3 = localStorage["gdpDataCacheV3"];
    if (v3) return JSON.parse(v3);
    // Migrate V2 (nested by metric) into V3 (flat key, per-entry ts).
    const v2 = localStorage["gdpDataCacheV2"];
    const ts = parseInt(localStorage["cacheTimestamp"] || "0", 10);
    if (v2 && ts) {
      const parsed = JSON.parse(v2);
      const out = {};
      for (const metric of Object.keys(parsed)) {
        for (const code of Object.keys(parsed[metric])) {
          out[`${metric}:${code}`] = { value: parsed[metric][code], ts };
        }
      }
      return out;
    }
    // Even older legacy cache (NGDPDPC only, single timestamp).
    const legacy = localStorage["gdpDataCache"];
    if (legacy && ts) {
      const parsed = JSON.parse(legacy);
      const out = {};
      for (const code of Object.keys(parsed)) {
        out[`NGDPDPC:${code}`] = { value: parsed[code], ts };
      }
      return out;
    }
  } catch (_) { /* fall through to empty cache */ }
  return {};
};

const gdpCache = loadGdpCache();

const cacheKey = (metric, code) => `${metric}:${code}`;

const cacheGet = (metric, code) => {
  const entry = gdpCache[cacheKey(metric, code)];
  if (!entry) return null;
  if (Date.now() - entry.ts >= CACHE_DURATION) return null;
  return entry.value;
};

const cacheSet = (metric, code, value) => {
  gdpCache[cacheKey(metric, code)] = { value, ts: Date.now() };
};

// Persist the cache lazily so a single graph load doesn't trigger N synchronous
// JSON.stringify + localStorage writes.
let cachePersistScheduled = false;
// Seed the in-memory cache from server-rendered bootstrap data, if present.
// This is the SSR fast path: the server already resolved the initial graph
// data and inlined it into the HTML, so the first render hits cache instead
// of paying a fetch round trip.
if (typeof window !== "undefined" && window.__BOOTSTRAP_DATA__) {
  const boot = window.__BOOTSTRAP_DATA__;
  if (boot && boot.metric && boot.values) {
    for (const code of Object.keys(boot.values)) {
      cacheSet(boot.metric, code, boot.values[code]);
    }
  }
}

const persistGdpCache = () => {
  if (cachePersistScheduled) return;
  cachePersistScheduled = true;
  const flush = () => {
    cachePersistScheduled = false;
    try {
      localStorage.setItem("gdpDataCacheV3", JSON.stringify(gdpCache));
    } catch (_) { /* quota exceeded — ignore, in-memory cache still works */ }
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(flush, { timeout: 1000 });
  } else {
    setTimeout(flush, 0);
  }
};

// URL parameter utilities
const urlParams = {
  get: () => {
    const params = new URLSearchParams(window.location.search);
    const countries = params.get('countries');
    return countries ? countries.split(',').filter(c => c.trim()) : [];
  },
  getMetric: () => {
    const params = new URLSearchParams(window.location.search);
    const metric = params.get('metric');
    return METRICS[metric] ? metric : DEFAULT_METRIC;
  },
  set: (countries, metric) => {
    const params = new URLSearchParams(window.location.search);
    if (countries && countries.length > 0) {
      params.set('countries', countries.join(','));
    } else {
      params.delete('countries');
    }
    if (metric && metric !== DEFAULT_METRIC) {
      params.set('metric', metric);
    } else {
      params.delete('metric');
    }
    const newUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
    window.history.replaceState({}, '', newUrl);
  }
};

// Format a USD value for display. NGDPDPC is in raw USD; NGDPD is in USD billions.
const formatGdpValue = (value, metric) => {
  if (value == null || isNaN(value)) return "";
  if (metric === "NGDPD") {
    // Value is in USD billions
    if (value >= 1000) return `$${(value / 1000).toFixed(2)}T USD`;
    if (value >= 1) return `$${value.toFixed(2)}B USD`;
    return `$${(value * 1000).toFixed(0)}M USD`;
  }
  return `$${Math.trunc(value).toLocaleString()} USD`;
};

// Y-axis tick formatter
const formatAxisTick = (value, metric) => {
  if (metric === "NGDPD") {
    if (value >= 1000) return `$${(value / 1000).toFixed(1)}T`;
    return `$${value.toFixed(0)}B`;
  }
  if (value >= 1000) return `$${(value / 1000).toFixed(0)}k`;
  return `$${value}`;
};
const NO_DATA_COUNTRY_LIST = [
  "KOS",
  "BES",
  "AIA",
  "ASM",
  "BMU",
  "CHI",
  "COK",
  "CUB",
  "CYM",
  "ESH",
  "FLK",
  "FRO",
  "GIB",
  "GLP",
  "GRL",
  "GUF",
  "GUM",
];
// Maximum number of countries the picker (and chart) can hold at once. Tuned
// to fit the largest preset (EU = 27).
const MAX_SELECTED_COUNTRIES = 32;

// Curated color palette. First 8 entries match the original 8-country palette
// (so existing color assignments in localStorage stay stable); the rest extend
// it to 32 visually-distinct hues for the larger presets.
const DISTINCT_COLORS = [
  "#003f5c", "#2f4b7c", "#665191", "#a05195",
  "#d45087", "#f95d6a", "#ff7c43", "#ffa600",
  "#1f77b4", "#17becf", "#2ca02c", "#bcbd22",
  "#9467bd", "#e377c2", "#8c564b", "#7f7f7f",
  "#393b79", "#5254a3", "#6b6ecf", "#9c9ede",
  "#637939", "#8ca252", "#b5cf6b", "#cedb9c",
  "#8c6d31", "#bd9e39", "#e7ba52", "#e7cb94",
  "#843c39", "#ad494a", "#d6616b", "#e7969c",
];

// Initialize color index from localStorage or start at 0
let colorIndex = localStorage["colorIndex"] ? parseInt(localStorage["colorIndex"]) : 0;

let colorPersistScheduled = false;
const persistColorMap = () => {
  if (colorPersistScheduled) return;
  colorPersistScheduled = true;
  const flush = () => {
    colorPersistScheduled = false;
    try {
      localStorage.setItem("countryColorsMap", JSON.stringify(countryColorsMap));
      localStorage.setItem("colorIndex", colorIndex.toString());
    } catch (_) { /* quota exceeded — ignore */ }
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(flush, { timeout: 1000 });
  } else {
    setTimeout(flush, 0);
  }
};

const getDistinctColor = (countryName) => {
  // Check if country already has a color assigned
  if (countryColorsMap[countryName]) {
    return countryColorsMap[countryName];
  }

  // Assign next color from distinct palette
  const color = DISTINCT_COLORS[colorIndex % DISTINCT_COLORS.length];
  countryColorsMap[countryName] = color;
  colorIndex++;

  persistColorMap();

  return color;
};

const CURRENT_YEAR = new Date().getFullYear();

const transformData = (data) =>
  Object.keys(data || {})
    .filter((year) => year <= CURRENT_YEAR && data[year] != null && !isNaN(data[year]))
    .map((year) => ({
      x: Number(year),
      y: data[year],
    }));

const renderLineGraph = (countryData, metric = DEFAULT_METRIC) => {
  // Clear previous SVG (preserve siblings like the loading overlay)
  d3.select("#line_graph").selectAll("svg").remove();

  const { margin, width, height } = getResponsiveDimensions();
  const isMobile = window.innerWidth <= 768;

  const svG = d3
    .select("#line_graph")
    .append("svg")
    .attr("width", width + margin.left + margin.right)
    .attr("height", height + margin.top + margin.bottom)
    .append("g")
    .attr("transform", "translate(" + margin.left + "," + margin.top + ")");

  const series = countryData.map((country) => ({
    name: country.name,
    points: transformData(country.data),
  })).filter(({ points }) => points.length > 0);
  const maxGDP = d3.max(series, ({ points }) => d3.max(points, (point) => point.y)) || 1;

  // X scale and Axis
  const x = d3
    .scaleLinear()
    .domain([1980, CURRENT_YEAR])
    .range([0, width]);

  svG
    .append("g")
    .attr("transform", "translate(0," + height + ")")
    .call(d3.axisBottom(x));

  // Y scale and Axis
  var y = d3.scaleLinear().domain([0, maxGDP]).range([height, 0]);
  svG.append("g").call(
    d3.axisLeft(y).tickFormat((d) => formatAxisTick(d, metric))
  );

  for (const { name, points } of series) {
    const countryColor = getDistinctColor(name);

    svG
      .append("path")
      .datum(points)
      .attr("fill", "none")
      .attr("stroke", countryColor)
      .attr("stroke-width", 3)
      .attr("class", "country_line")
      .attr(
        "d",
        d3
          .line()
          .x((d) => x(d.x))
          .y((d) => y(d.y))
      );

    const lastPoint = points[points.length - 1];

    // add country name to end of line
    svG
      .append("text")
      .attr(
        "transform",
        "translate(" +
          (x(lastPoint.x) + (isMobile ? 3 : 5)) +
          "," +
          Math.min(y(lastPoint.y), height - 10) +
          ")"
      )
      .attr("dy", ".35em")
      .attr("text-anchor", "start")
      .style("fill", countryColor)
      .style("font-size", isMobile ? "10px" : "12px")
      .text(name);
  }

  // append a g for all the mouse over nonsense
  var mouseG = svG.append("g").attr("class", "mouse-over-effects");

  // this is the vertical line
  mouseG
    .append("path")
    .attr("class", "mouse-line")
    .style("stroke", "black")
    .style("stroke-width", "1px")
    .style("opacity", "0");

  // keep a reference to all our lines
  var lines = document.getElementsByClassName("country_line");

  // here's a g for each circle on the line
  var mousePerLine = mouseG
    .selectAll(".mouse-per-line")
    .data(d3.range(lines.length))
    .enter()
    .append("g")
    .attr("class", "mouse-per-line");

  // the circle
  mousePerLine
    .append("circle")
    .attr("r", 3)
    .style("stroke", "black")
    .style("fill", "black")
    .style("stroke-width", "1px")
    .style("opacity", "0");

  // rect to capture mouse movements. The work-per-event is non-trivial
  // (getTotalLength + binary getPointAtLength per line, plus an innerHTML
  // rebuild of the caption), so coalesce events to one update per animation
  // frame.
  let pendingMouseX = null;
  let mouseFrameQueued = false;
  const handleMouseFrame = () => {
    mouseFrameQueued = false;
    if (pendingMouseX === null) return;
    const mouseX = pendingMouseX;
    const year = Math.round(x.invert(mouseX));

      if (year < 1980 || year > CURRENT_YEAR) {
        d3.select(".mouse-line").style("opacity", "0");
        d3.selectAll(".mouse-per-line circle").style("opacity", "0");
        d3.selectAll(".mouse-per-line text").style("opacity", "0");
      } else {
        d3.select(".mouse-line").style("opacity", "1");
        d3.selectAll(".mouse-per-line circle").style("opacity", "1");
        d3.selectAll(".mouse-per-line text").style("opacity", "1");
      }

      // move the vertical line
      d3.select(".mouse-line").attr("d", function () {
        var d = "M" + mouseX + "," + height;
        d += " " + mouseX + "," + 0;
        return d;
      });

      // position the circles
      d3.selectAll(".mouse-per-line").attr("transform", function (d, i) {
        var beginning = 0,
          end = lines[i].getTotalLength(),
          target = null,
          pos = null;

        while (true) {
          target = Math.floor((beginning + end) / 2);
          pos = lines[i].getPointAtLength(target);
          if ((target === end || target === beginning) && pos.x !== mouseX) {
            break;
          }
          if (pos.x > mouseX) end = target;
          else if (pos.x < mouseX) beginning = target;
          else break; //position found
        }

        // return position
        return "translate(" + mouseX + "," + (pos ? pos.y : 0) + ")";
      });

    renderCaption(year);
  };

  // Build the per-country detail boxes for a given year. Extracted from the
  // mousemove handler so we can call it once on initial render too — without
  // this, swapping the country selection leaves the previous selection's
  // boxes stranded below the chart until the user moves the mouse over it.
  const renderCaption = (year) => {
    const rows = [];
    for (const country of countryData) {
      if (!country.data) continue;
      const value = country.data[year];
      if (value == null || isNaN(value)) continue;
      rows.push({
        name: country.name,
        gdp: value,
        color: countryColorsMap[country.name] || "#666",
      });
    }
    rows.sort((a, b) => b.gdp - a.gdp);

    const boxes = rows
      .map(
        (r) => `
          <div class="country-box" style="border-left: 4px solid ${r.color}">
            <div class="country-name">${r.name}</div>
            <div class="country-gdp">${formatGdpValue(r.gdp, metric)}</div>
          </div>`
      )
      .join("");

    d3.select("#caption").html(`
      <div class="year-display">Year: ${year}</div>
      <div class="countries-container">${boxes}</div>
    `);
  };

  mouseG
    .append("svg:rect")
    .attr("width", width)
    .attr("height", height)
    .attr("fill", "none")
    .attr("pointer-events", "all")
    .on("mousemove", function () {
      pendingMouseX = d3.mouse(this)[0];
      if (!mouseFrameQueued) {
        mouseFrameQueued = true;
        requestAnimationFrame(handleMouseFrame);
      }
    });

  // Pick the latest year for which any selected country has data and render
  // the caption with it, so the detail rows match the chart immediately
  // instead of showing stale data from the previous selection until the user
  // mouses over.
  const initialYear = d3.max(series, ({ points }) => points[points.length - 1].x);
  if (initialYear !== undefined) renderCaption(initialYear);
  else d3.select("#caption").html("");
};

// Fetch all requested countries in a single batched request, but only for the
// codes that aren't already in cache. Returns a {code -> values} map for the
// full set, mixing cache hits and freshly-fetched values.
const fetchCountriesData = async (countryCodes, metric) => {
  const result = {};
  const missing = [];
  for (const code of countryCodes) {
    const cached = cacheGet(metric, code);
    if (cached) result[code] = cached;
    else missing.push(code);
  }

  if (missing.length === 0) return result;

  let payload;
  try {
    const response = await fetch(
      `/api/gdp?indicator=${encodeURIComponent(metric)}&countries=${missing.join(",")}`
    );
    if (!response.ok) throw new Error(`API responded ${response.status}`);
    payload = await response.json();
  } catch (error) {
    console.error("Failed to fetch GDP data:", error);
    return result;
  }

  const fetched = payload?.values?.[metric] || {};
  const unavailable = [];
  for (const code of missing) {
    if (fetched[code]) {
      result[code] = fetched[code];
      cacheSet(metric, code, fetched[code]);
    } else {
      unavailable.push(code);
    }
  }
  persistGdpCache();

  // Don't alert here — this function is also called from the background
  // metric-prefetch path, where popping a modal would interrupt the user
  // for data they aren't even looking at. Caller decides what to do with
  // unavailable codes via the result map.
  if (unavailable.length > 0) {
    console.warn(`No ${metric} data for: ${unavailable.join(", ")}`);
  }

  return result;
};

const setLoading = (isLoading) => {
  const overlay = document.getElementById("loading-overlay");
  if (overlay) overlay.classList.toggle("active", isLoading);
  document.getElementById("line_graph").setAttribute("aria-busy", String(isLoading));
};

// Last-rendered dataset, kept around so resize/metric-toggle can re-render
// without going back through the fetch path.
let lastRenderedData = null;
let lastRenderedMetric = null;
let latestGraphRequest = 0;

// Warm the cache for the metric the user *isn't* currently looking at, so
// toggling between GDP per capita / Gross GDP is instant.
const prefetchOtherMetric = (countryCodeList, currentMetric) => {
  const otherMetric = currentMetric === "NGDPDPC" ? "NGDPD" : "NGDPDPC";
  const run = () => fetchCountriesData(countryCodeList, otherMetric).catch(() => {});
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: 2000 });
  } else {
    setTimeout(run, 500);
  }
};

const loadAndRenderGraph = async (countryCodeList) => {
  const request = ++latestGraphRequest;
  const metric = currentMetric;
  setLoading(true);
  try {
    const valuesByCountry = await fetchCountriesData(countryCodeList, metric);
    if (request !== latestGraphRequest) return;

    const finalCountryData = countryCodeList.map((countryCode) => ({
      name: countryCodeMap[countryCode],
      data: valuesByCountry[countryCode] || null,
    }));

    lastRenderedData = finalCountryData;
    lastRenderedMetric = metric;
    renderLineGraph(finalCountryData, metric);
    prefetchOtherMetric(countryCodeList, metric);
  } finally {
    if (request === latestGraphRequest) setLoading(false);
  }
};

// Selected countries state
let selectedCountries = [];

// Preset country groups
const COUNTRY_PRESETS = {
  'g7': ['USA', 'CAN', 'GBR', 'DEU', 'FRA', 'ITA', 'JPN'],
  'east-asia': ['CHN', 'JPN', 'KOR', 'TWN', 'HKG', 'MAC', 'MNG'],
  'southeast-asia': ['IDN', 'THA', 'PHL', 'VNM', 'MYS', 'SGP', 'MMR', 'KHM'],
  // 27 EU member states
  'eu': [
    'AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN',
    'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX',
    'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE',
  ],
  // 12 South American countries
  'south-america': [
    'ARG', 'BOL', 'BRA', 'CHL', 'COL', 'ECU',
    'GUY', 'PRY', 'PER', 'SUR', 'URY', 'VEN',
  ],
  // 10 largest African economies (rough order, IMF NGDPD)
  'africa-top10': [
    'NGA', 'ZAF', 'EGY', 'DZA', 'ETH',
    'MAR', 'KEN', 'AGO', 'GHA', 'CIV',
  ],
};

// Color gradient for country tags (cyan -> blue -> purple -> pink -> rose)
const TAG_COLORS = [
  '#06b6d4', // Cyan
  '#3b82f6', // Blue
  '#6366f1', // Indigo
  '#8b5cf6', // Purple
  '#a855f7', // Purple-pink
  '#d946ef', // Magenta
  '#ec4899', // Pink
  '#f43f5e'  // Rose
];

// Initialize country picker. Always rebuild the name map from window.countries
// — it's cheap (one pass over 241 entries) and means cached localStorage maps
// from older deploys never strand stale name overrides.
const initializeCountryPicker = () => {
  // Pulled from window.countries (defined by js/countries.js, loaded before this file)
  const data = window.countries;

  // The IMF uses some quite long official names ("China, People's Republic
  // of", "Korea, Republic of"). Override the worst offenders so the labels
  // hanging off the end of each line don't blow past the right margin.
  const NAME_OVERRIDES = {
      TWN: "Taiwan",
      USA: "United States",
      CHN: "China",
      KOR: "South Korea",
      PRK: "North Korea",
      HKG: "Hong Kong",
      MAC: "Macao",
      RUS: "Russia",
      IRN: "Iran",
      EGY: "Egypt",
      VEN: "Venezuela",
      SYR: "Syria",
      LAO: "Laos",
      ARE: "UAE",
      CAF: "C.A.R.",
      COD: "DR Congo",
      COG: "Congo",
      BRN: "Brunei",
      KGZ: "Kyrgyzstan",
      SVK: "Slovakia",
      CZE: "Czechia",
      MKD: "N. Macedonia",
      BHS: "Bahamas",
      GMB: "Gambia",
      VCT: "St Vincent",
      KNA: "St Kitts & Nevis",
      LCA: "St Lucia",
      TTO: "Trinidad & Tobago",
    STP: "São Tomé",
  };

  Object.keys(data.countries).forEach((countryKey) => {
    let countryName = data.countries[countryKey].label;
    if (!countryName) return;
    if (NO_DATA_COUNTRY_LIST.includes(countryKey)) return;
    if (NAME_OVERRIDES[countryKey]) countryName = NAME_OVERRIDES[countryKey];
    countryCodeMap[countryKey] = countryName;
  });

  // Get countries and metric from URL parameters
  const urlCountries = urlParams.get();
  selectedCountries = urlCountries.length > 0 ? urlCountries : ["USA"];
  currentMetric = urlParams.getMetric();

  // Update URL if using default
  if (urlCountries.length === 0) {
    urlParams.set(selectedCountries, currentMetric);
  }

  setupCountryPickerEvents();
  setupMetricToggle();
  updateSelectedCountriesDisplay();
  populateCountryList();
  applyMetricToUI();
};

const applyMetricToUI = () => {
  // Sync toggle buttons
  document.querySelectorAll('.metric-toggle button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.metric === currentMetric);
  });
  // Sync page title
  const titleEl = document.getElementById('page-title');
  if (titleEl) titleEl.textContent = METRICS[currentMetric].title;
  document.title = `${METRICS[currentMetric].label} comparator`;
};

const setupMetricToggle = () => {
  document.querySelectorAll('.metric-toggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const metric = btn.dataset.metric;
      if (!METRICS[metric] || metric === currentMetric) return;
      currentMetric = metric;
      applyMetricToUI();
      updateCountrySelections();
    });
  });
};

const setupCountryPickerEvents = () => {
  const selectedCountriesDiv = document.getElementById('selected-countries');
  const modal = document.getElementById('country-modal');
  const closeBtn = document.getElementById('close-modal');
  const searchInput = document.getElementById('country-search');

  // Make the selected countries area clickable
  selectedCountriesDiv.addEventListener('click', (e) => {
    // Don't open modal if clicking on remove button
    if (e.target.classList.contains('remove-btn')) {
      return;
    }
    modal.classList.add('active');
    searchInput.focus();
    populateCountryList();
  });

  closeBtn.addEventListener('click', () => {
    modal.classList.remove('active');
    searchInput.value = '';
    populateCountryList();
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.classList.remove('active');
      searchInput.value = '';
      populateCountryList();
    }
  });

  searchInput.addEventListener('input', (e) => {
    populateCountryList(e.target.value);
  });

  // Setup preset buttons
  const presetButtons = document.querySelectorAll('.preset-btn');
  presetButtons.forEach(btn => {
    btn.addEventListener('click', (e) => {
      const preset = e.target.dataset.preset;
      if (COUNTRY_PRESETS[preset]) {
        selectedCountries = COUNTRY_PRESETS[preset].slice(0, MAX_SELECTED_COUNTRIES);
        updateSelectedCountriesDisplay();
        populateCountryList();
        updateCountrySelections();
      }
    });
  });
};

const updateSelectedCountriesDisplay = () => {
  const container = document.getElementById('selected-countries');

  if (selectedCountries.length === 0) {
    container.innerHTML = '';
    container.classList.add('empty');
  } else {
    container.classList.remove('empty');
    container.innerHTML = selectedCountries.map((countryCode, index) => {
      const countryName = countryCodeMap[countryCode];
      const color = TAG_COLORS[index % TAG_COLORS.length];
      return `
        <div class="country-tag" style="background: ${color};">
          <span class="country-name">${countryName}</span>
          <button class="remove-btn" onclick="removeCountry('${countryCode}')">×</button>
        </div>
      `;
    }).join('');
  }
};

const populateCountryList = (searchTerm = '') => {
  const listContainer = document.getElementById('country-list');

  // Filter countries based on search term
  const filteredCountries = Object.keys(countryCodeMap).filter(countryCode => {
    const countryName = countryCodeMap[countryCode].toLowerCase();
    return countryName.includes(searchTerm.toLowerCase());
  });

  // Split into selected and unselected
  const selectedFiltered = filteredCountries
    .filter(code => selectedCountries.includes(code))
    .sort((a, b) => countryCodeMap[a].localeCompare(countryCodeMap[b]));

  const unselectedFiltered = filteredCountries
    .filter(code => !selectedCountries.includes(code))
    .sort((a, b) => countryCodeMap[a].localeCompare(countryCodeMap[b]));

  let html = '';

  // Show selected countries section if there are any
  if (selectedFiltered.length > 0) {
    html += '<div class="country-section">';
    html += '<div class="country-section-title">Selected Countries</div>';
    html += selectedFiltered.map(countryCode => {
      return `
        <div class="country-option selected"
             onclick="toggleCountry('${countryCode}')">
          <span>${countryCodeMap[countryCode]}</span>
          <span>✓</span>
        </div>
      `;
    }).join('');
    html += '</div>';
  }

  // Show available countries section
  if (unselectedFiltered.length > 0) {
    html += '<div class="country-section">';
    if (selectedFiltered.length > 0) {
      html += '<div class="country-section-title">Available Countries</div>';
    }
    html += unselectedFiltered.map(countryCode => {
      const isDisabled = selectedCountries.length >= MAX_SELECTED_COUNTRIES;
      return `
        <div class="country-option ${isDisabled ? 'disabled' : ''}"
             onclick="toggleCountry('${countryCode}')">
          <span>${countryCodeMap[countryCode]}</span>
          <span></span>
        </div>
      `;
    }).join('');
    html += '</div>';
  }

  listContainer.innerHTML = html;
};

const toggleCountry = (countryCode) => {
  if (selectedCountries.includes(countryCode)) {
    removeCountry(countryCode);
  } else if (selectedCountries.length < MAX_SELECTED_COUNTRIES) {
    addCountry(countryCode);
  }
};

const addCountry = (countryCode) => {
  if (!selectedCountries.includes(countryCode) && selectedCountries.length < MAX_SELECTED_COUNTRIES) {
    selectedCountries.push(countryCode);
    updateSelectedCountriesDisplay();
    populateCountryList();
    updateCountrySelections();
  }
};

const removeCountry = (countryCode) => {
  selectedCountries = selectedCountries.filter(code => code !== countryCode);
  updateSelectedCountriesDisplay();
  populateCountryList();
  updateCountrySelections();
};

function updateCountrySelections() {
  // Update URL with selected countries and metric
  urlParams.set(selectedCountries, currentMetric);

  loadAndRenderGraph(selectedCountries);
}

// Responsive dimensions. The right margin needs to fit the country-name labels
// that hang off the end of each line ("South Africa" is ~80px wide at 12px,
// "South Korea" / "United States" similar) so we reserve substantially more
// than the other margins.
const getResponsiveDimensions = () => {
  const containerWidth = document.getElementById("line_graph").offsetWidth || window.innerWidth - 40;
  const isMobile = window.innerWidth <= 768;

  const margin = {
    top: isMobile ? 30 : 50,
    right: isMobile ? 80 : 110,
    bottom: isMobile ? 40 : 30,
    left: isMobile ? 40 : 50
  };

  const width = Math.min(containerWidth - margin.left - margin.right, isMobile ? containerWidth - 20 : 800);
  const height = isMobile ? 300 : 400;

  return { margin, width, height };
};

// Add window resize listener for responsive behavior. Re-rendering is enough —
// the data hasn't changed, so don't go through the fetch/cache path again.
let resizeTimeout;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    if (lastRenderedData && lastRenderedMetric) {
      renderLineGraph(lastRenderedData, lastRenderedMetric);
    } else if (selectedCountries.length > 0) {
      loadAndRenderGraph(selectedCountries);
    }
  }, 300);
});

// Initialize the country picker and load initial data
initializeCountryPicker();
loadAndRenderGraph(selectedCountries);
