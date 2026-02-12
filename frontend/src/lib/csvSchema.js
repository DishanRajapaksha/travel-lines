export const REQUIRED_HEADERS = ['Datum', 'Vertrek', 'Bestemming', 'Transactie', 'Product'];

export const KNOWN_HEADERS = [
  'Datum',
  'Check in',
  'Vertrek',
  'Check uit',
  'Bestemming',
  'Af',
  'Bij',
  'Transactie',
  'Kl',
  'Product',
  'Prive/ Zakelijk',
  'Opmerking'
];

export const ENRICHED_HEADERS = ['Vertrek_lat', 'Vertrek_lng', 'Bestemming_lat', 'Bestemming_lng'];

export function validateHeaders(headers) {
  const sanitized = Array.isArray(headers) ? headers.map((header) => (header || '').trim()) : [];
  const headerSet = new Set(sanitized);

  const missingRequired = REQUIRED_HEADERS.filter((header) => !headerSet.has(header));
  const unknownHeaders = sanitized.filter((header) => header && !KNOWN_HEADERS.includes(header));

  return {
    headers: sanitized,
    missingRequired,
    unknownHeaders,
    isValid: missingRequired.length === 0
  };
}
