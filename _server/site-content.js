const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const photoCatalog = require('../js/imageURLs');

const seed = {
  travel: require('./data/domestic-travel.json'),
  international: require('./data/international-travel.json'),
  reads: require('./data/internet-reads.json'),
  books: require('./data/books.json'),
};

const volumePath = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_PUBLIC_DOMAIN);
const dataDir = volumePath || process.env.SITE_DATA_DIR || path.join(__dirname, 'runtime');
const file = path.join(dataDir, 'site-content.json');
const canWrite = !onRailway || Boolean(volumePath);
let content = seed;

try {
  if (canWrite) content = { ...seed, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const regions = [
  'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut',
  'Delaware', 'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois',
  'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts',
  'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada',
  'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota',
  'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota',
  'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia',
  'Wisconsin', 'Wyoming',
];

const regionsSet = new Set(regions);
const placeTypes = new Set(['school', 'national park']);
const seedGalleryNames = new Map(seed.international.map(({ gallery, country }) => [gallery, country]));
const internationalGalleries = Object.entries(photoCatalog)
  .filter(([, photos]) => photos.length)
  .map(([name]) => {
    const id = name.replaceAll(' ', '_');
    return { id, label: seedGalleryNames.get(id) || name };
  })
  .sort((a, b) => a.label.localeCompare(b.label));
const galleryIds = new Set(internationalGalleries.map(({ id }) => id));

function boundedText(value, maxLength) {
  return typeof value === 'string' && value.trim().length <= maxLength ? value.trim() : null;
}

function normalizeReads(reads) {
  if (!Array.isArray(reads) || reads.length > 1000) {
    throw new Error('Internet Reads must be a list of up to 1,000 links.');
  }
  const seen = new Set();
  return reads.map((entry) => {
    const title = boundedText(entry?.title, 200);
    const url = boundedText(entry?.url, 2048);
    const parsed = url && URL.canParse(url) ? new URL(url) : null;
    if (title === null || !parsed || !['https:', 'http:'].includes(parsed.protocol)
        || parsed.username || parsed.password) {
      throw new Error('Each reading link needs an HTTP or HTTPS URL and an optional title.');
    }
    if (seen.has(parsed.href)) throw new Error('This URL is already in Internet Reads.');
    seen.add(parsed.href);
    return { title, url: parsed.href };
  });
}

function normalizeBooks(books) {
  if (!Array.isArray(books) || books.length > 1000) {
    throw new Error('Books must be a list of up to 1,000 entries.');
  }
  return books.map((entry) => {
    const { title, author, yearRead, notes, tags } = entry || {};
    const fields = [[title, 200], [author, 160], [yearRead, 40], [notes, 12000], [tags, 200]];
    if (fields.some(([value, limit]) => typeof value !== 'string' || value.length > limit)
        || !title.trim()) {
      throw new Error('Each book needs a title. Check the length of the other fields.');
    }
    return { title, author, yearRead, notes, tags };
  });
}

function normalizeTravel(travel) {
  if (!Array.isArray(travel?.states) || !travel.states.every((state) => regionsSet.has(state))
      || !Array.isArray(travel.places) || travel.places.length > 1000) {
    throw new Error('Choose valid states and keep the map to 1,000 markers or fewer.');
  }
  const states = new Set(travel.states);
  const seen = new Set();
  const places = travel.places.map((entry) => {
    const name = boundedText(entry?.name, 160);
    const coordinates = entry?.coordinates;
    if (!name || !regionsSet.has(entry.state) || !placeTypes.has(entry.type)
        || !Array.isArray(coordinates) || coordinates.length !== 2
        || !coordinates.every(Number.isFinite)
        || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90) {
      throw new Error('Each marker needs a name, state, category, and valid longitude and latitude.');
    }
    const key = JSON.stringify([name.toLowerCase(), entry.state, entry.type]);
    if (seen.has(key)) throw new Error('That place is already on the map.');
    seen.add(key);
    states.add(entry.state);
    return { name, state: entry.state, type: entry.type, coordinates };
  });
  return { states: regions.filter((state) => states.has(state)), places };
}

function normalizeInternational(visits) {
  if (!Array.isArray(visits) || visits.length > 1000) {
    throw new Error('International travel must be a list of up to 1,000 visits.');
  }
  const seen = new Set();
  return visits.map((entry) => {
    const country = boundedText(entry?.country, 100);
    const year = entry?.year;
    const gallery = entry?.gallery ?? '';
    if (!country || !Number.isInteger(year) || year < 1000 || year > 9999
        || (gallery !== '' && !galleryIds.has(gallery))) {
      throw new Error('Each visit needs a country, a four-digit year, and an optional existing gallery.');
    }
    const key = JSON.stringify([year, country.toLowerCase()]);
    if (seen.has(key)) throw new Error('That country is already listed for this year.');
    seen.add(key);
    return { year, country, gallery };
  });
}

const normalizers = new Map([
  ['travel', normalizeTravel],
  ['international', normalizeInternational],
  ['reads', normalizeReads],
  ['books', normalizeBooks],
]);

function readSection(section) {
  const value = content[section];
  const version = createHash('sha256').update(JSON.stringify(value)).digest('base64url');
  return { value, version };
}

function saveSection(section, value) {
  const normalized = normalizers.get(section)(value);
  const next = { ...content, [section]: normalized };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file + '.tmp', JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flush: true });
  fs.renameSync(file + '.tmp', file);
  content = next;
  return readSection(section);
}

module.exports = { canWrite, readSection, saveSection, regions, internationalGalleries, sections: [...normalizers.keys()] };
