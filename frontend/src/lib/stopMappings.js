export const MAPPING_FILE_VERSION = '1.0';

function isFiniteNumber(value) {
  return Number.isFinite(Number(value));
}

export function normalizeStopName(name) {
  return (name || '').toString().trim();
}

export function isCustomSource(source) {
  return source === 'manual' || source === 'auto';
}

export function normalizeEntry(entry, fallbackSource = 'manual') {
  const lat = Number(entry?.lat);
  const lng = Number(entry?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }

  const source = isCustomSource(entry?.source) ? entry.source : fallbackSource;

  return {
    lat,
    lng,
    label: (entry?.label || '').toString().trim(),
    source
  };
}

export function toBundledStops(rawStops) {
  const source =
    rawStops && typeof rawStops === 'object' && rawStops.stops && typeof rawStops.stops === 'object'
      ? rawStops.stops
      : rawStops;

  const output = {};
  for (const [name, value] of Object.entries(source || {})) {
    if (!isFiniteNumber(value?.lat) || !isFiniteNumber(value?.lng)) continue;
    const stopName = normalizeStopName(name);
    if (!stopName) continue;

    output[stopName] = {
      lat: Number(value.lat),
      lng: Number(value.lng),
      label: (value?.label || stopName).toString(),
      source: 'bundled'
    };
  }
  return output;
}

export function mergeStopSources({ bundledStops = {}, autoStops = {}, manualStops = {} }) {
  return {
    ...bundledStops,
    ...autoStops,
    ...manualStops
  };
}

export function buildMappingExport({ manualStops = {}, autoStops = {} }) {
  const entries = {};

  for (const [name, value] of Object.entries(autoStops)) {
    const stopName = normalizeStopName(name);
    const normalized = normalizeEntry(value, 'auto');
    if (!stopName || !normalized) continue;
    entries[stopName] = normalized;
  }

  for (const [name, value] of Object.entries(manualStops)) {
    const stopName = normalizeStopName(name);
    const normalized = normalizeEntry(value, 'manual');
    if (!stopName || !normalized) continue;
    entries[stopName] = normalized;
  }

  return {
    version: MAPPING_FILE_VERSION,
    generatedAt: new Date().toISOString(),
    entries
  };
}

export function parseMappingImport(value) {
  const raw = typeof value === 'string' ? JSON.parse(value) : value;
  const entries = raw?.entries;

  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
    throw new Error('Invalid mapping file: missing entries object.');
  }

  const manualStops = {};
  const autoStops = {};

  for (const [name, entry] of Object.entries(entries)) {
    const stopName = normalizeStopName(name);
    const normalized = normalizeEntry(entry, 'manual');

    if (!stopName || !normalized) continue;

    if (normalized.source === 'auto') {
      autoStops[stopName] = normalized;
    } else {
      manualStops[stopName] = {
        ...normalized,
        source: 'manual'
      };
    }
  }

  return { manualStops, autoStops };
}

export function getCustomStopLookup({ manualStops = {}, autoStops = {} }) {
  return {
    ...autoStops,
    ...manualStops
  };
}
