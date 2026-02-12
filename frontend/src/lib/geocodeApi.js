function stripTrailingSlash(value) {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}

export async function geocodeStopsBatch(apiBaseUrl, stops, countryHint = 'NL') {
  const normalizedBase = stripTrailingSlash((apiBaseUrl || '').trim());
  if (!normalizedBase) {
    throw new Error('Geocoding API URL is not configured.');
  }

  const response = await fetch(`${normalizedBase}/v1/geocode/batch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      stops: stops.map((name) => ({
        name,
        countryHint
      }))
    })
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Ignore parse errors and fall back to status text.
  }

  if (!response.ok) {
    const message = payload?.error || payload?.message || `Geocode request failed (${response.status}).`;
    throw new Error(message);
  }

  return payload;
}
