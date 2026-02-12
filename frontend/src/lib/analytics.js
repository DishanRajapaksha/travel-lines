function normalize(value) {
  return (value || '').trim();
}

function includesQuery(trip, query) {
  if (!query) return true;
  const haystack = `${trip.from} ${trip.to}`.toLowerCase();
  return haystack.includes(query);
}

export function buildTripAnalytics({ trips, coordsByStop, searchQuery = '', includeNonTrips = false }) {
  const query = searchQuery.trim().toLowerCase();
  const routeMap = new Map();
  const stopMap = new Map();
  const productMap = new Map();
  const unresolvedSet = new Set();

  let totalRows = 0;
  let totalTrips = 0;

  for (const trip of trips) {
    if (!includesQuery(trip, query)) continue;

    totalRows += 1;

    if (trip.product) {
      productMap.set(trip.product, (productMap.get(trip.product) || 0) + 1);
    }

    const isTrip = trip.transactie === 'Reis';
    if (isTrip) totalTrips += 1;
    if (!includeNonTrips && !isTrip) continue;

    const from = normalize(trip.from);
    const to = normalize(trip.to);

    if (!from || !to) continue;

    const fromCoord = coordsByStop[from];
    const toCoord = coordsByStop[to];

    if (!fromCoord) unresolvedSet.add(from);
    if (!toCoord) unresolvedSet.add(to);

    if (!fromCoord || !toCoord) continue;

    stopMap.set(from, (stopMap.get(from) || 0) + 1);
    stopMap.set(to, (stopMap.get(to) || 0) + 1);

    const routeId = `${from} -> ${to}`;
    const existing = routeMap.get(routeId) || {
      id: routeId,
      from,
      to,
      fromCoord,
      toCoord,
      count: 0,
      products: new Map()
    };

    existing.count += 1;
    existing.products.set(trip.product, (existing.products.get(trip.product) || 0) + 1);
    routeMap.set(routeId, existing);
  }

  const routes = Array.from(routeMap.values()).sort((a, b) => b.count - a.count);
  const stops = Array.from(stopMap.entries())
    .map(([name, count]) => ({ name, count, coord: coordsByStop[name] }))
    .sort((a, b) => b.count - a.count);
  const products = Array.from(productMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  const unresolvedStops = Array.from(unresolvedSet).sort((a, b) => a.localeCompare(b));

  return {
    routes,
    stops,
    products,
    unresolvedStops,
    stats: {
      totalRows,
      totalTrips,
      uniqueRoutes: routes.length,
      uniqueStops: stops.length
    }
  };
}
