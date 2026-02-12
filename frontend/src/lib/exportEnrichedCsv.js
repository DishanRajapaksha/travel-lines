import Papa from 'papaparse';
import { ENRICHED_HEADERS } from './csvSchema';
import { isCustomSource, normalizeStopName } from './stopMappings';

function formatCoord(value) {
  return Number.isFinite(value) ? value.toFixed(6) : '';
}

function getCustomCoord(stopName, customStopLookup) {
  const key = normalizeStopName(stopName);
  if (!key) return null;

  const entry = customStopLookup[key];
  if (!entry || !isCustomSource(entry.source)) return null;

  const lat = Number(entry.lat);
  const lng = Number(entry.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return { lat, lng };
}

export function createEnrichedCsv({ headers, originalRows, customStopLookup }) {
  const fields = [...headers, ...ENRICHED_HEADERS];

  const data = originalRows.map((row) => {
    const vertrekCoord = getCustomCoord(row.Vertrek, customStopLookup);
    const bestemmingCoord = getCustomCoord(row.Bestemming, customStopLookup);

    const output = {};
    headers.forEach((header) => {
      output[header] = row[header] ?? '';
    });

    output.Vertrek_lat = vertrekCoord ? formatCoord(vertrekCoord.lat) : '';
    output.Vertrek_lng = vertrekCoord ? formatCoord(vertrekCoord.lng) : '';
    output.Bestemming_lat = bestemmingCoord ? formatCoord(bestemmingCoord.lat) : '';
    output.Bestemming_lng = bestemmingCoord ? formatCoord(bestemmingCoord.lng) : '';

    return output;
  });

  return Papa.unparse({ fields, data });
}
