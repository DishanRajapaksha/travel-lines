import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

import bundledStopCoordsRaw from './data/bundledStopCoords.json';
import { buildTripAnalytics } from './lib/analytics';
import { createEnrichedCsv } from './lib/exportEnrichedCsv';
import { geocodeStopsBatch } from './lib/geocodeApi';
import { parseTripsCsv } from './lib/parseTripsCsv';
import {
  buildMappingExport,
  getCustomStopLookup,
  mergeStopSources,
  parseMappingImport,
  toBundledStops
} from './lib/stopMappings';

const DEFAULT_CENTER = [52.3729, 4.8936];
const DEFAULT_ZOOM = 8;
const AUTO_RESOLVE_BATCH_SIZE = 50;

const MAP_STYLES = {
  voyager: {
    name: 'Voyager',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO'
  },
  light: {
    name: 'Positron',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO'
  },
  standard: {
    name: 'Standard',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors'
  }
};

function FitBounds({ points }) {
  const map = useMap();
  useEffect(() => {
    if (!points || points.length === 0) return;
    map.fitBounds(points, { padding: [40, 40] });
  }, [map, points]);
  return null;
}

function chunkArray(values, chunkSize) {
  const chunks = [];
  for (let index = 0; index < values.length; index += chunkSize) {
    chunks.push(values.slice(index, index + chunkSize));
  }
  return chunks;
}

function downloadBlob(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

function fileBaseName(filename) {
  if (!filename) return 'trips';
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

function getDraftValue(draftsByStop, stopName, fieldName) {
  return draftsByStop[stopName]?.[fieldName] ?? '';
}

function formatPercent(value, total) {
  if (!total) return '0%';
  return `${Math.round((value / total) * 100)}%`;
}

function App() {
  const mappingImportRef = useRef(null);
  const csvImportRef = useRef(null);

  const geocodeApiUrl = (import.meta.env.VITE_GEOCODE_API_URL || '').trim();
  const hasAutoResolve = Boolean(geocodeApiUrl);

  const [dataset, setDataset] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeNonTrips, setIncludeNonTrips] = useState(false);
  const [mapStyle, setMapStyle] = useState('voyager');
  const [hoveredRouteId, setHoveredRouteId] = useState('');

  const [manualStops, setManualStops] = useState({});
  const [autoStops, setAutoStops] = useState({});
  const [draftsByStop, setDraftsByStop] = useState({});

  const [isUploading, setIsUploading] = useState(false);
  const [isAutoResolving, setIsAutoResolving] = useState(false);

  const bundledStops = useMemo(() => toBundledStops(bundledStopCoordsRaw), []);

  const resolvedStops = useMemo(
    () =>
      mergeStopSources({
        bundledStops,
        autoStops,
        manualStops
      }),
    [bundledStops, autoStops, manualStops]
  );

  const trips = dataset?.trips || [];

  const analytics = useMemo(
    () =>
      buildTripAnalytics({
        trips,
        coordsByStop: resolvedStops,
        searchQuery,
        includeNonTrips
      }),
    [trips, resolvedStops, searchQuery, includeNonTrips]
  );

  const unresolvedStops = analytics.unresolvedStops;
  const customMappingEntries = useMemo(() => {
    const entries = [];

    for (const [name, value] of Object.entries(autoStops)) {
      entries.push({ name, ...value });
    }
    for (const [name, value] of Object.entries(manualStops)) {
      entries.push({ name, ...value });
    }

    return entries.sort((a, b) => a.name.localeCompare(b.name));
  }, [autoStops, manualStops]);

  const boundsPoints = useMemo(
    () =>
      analytics.stops
        .filter((stop) => stop.coord)
        .map((stop) => [stop.coord.lat, stop.coord.lng]),
    [analytics.stops]
  );

  const maxRouteCount = analytics.routes.length
    ? Math.max(...analytics.routes.map((route) => route.count))
    : 1;

  const maxStopCount = analytics.stops.length
    ? Math.max(...analytics.stops.map((stop) => stop.count))
    : 1;

  async function handleCsvUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadError('');
    setStatusMessage('');

    try {
      const parsed = await parseTripsCsv(file);

      setDataset({
        ...parsed,
        filename: file.name,
        uploadedAt: new Date().toISOString()
      });

      setAutoStops({});
      setDraftsByStop({});

      const warningParts = [];
      if (parsed.unknownHeaders.length) {
        warningParts.push(`Unknown columns ignored: ${parsed.unknownHeaders.join(', ')}`);
      }
      if (parsed.invalidDateRows.length) {
        warningParts.push(`Invalid dates on rows: ${parsed.invalidDateRows.slice(0, 10).join(', ')}`);
      }
      if (parsed.parseErrors.length) {
        warningParts.push(`Parser warnings: ${parsed.parseErrors.slice(0, 3).join(' | ')}`);
      }

      setStatusMessage(
        warningParts.length
          ? warningParts.join(' • ')
          : `Loaded ${parsed.originalRows.length} rows from ${file.name}.`
      );
    } catch (error) {
      setDataset(null);
      setUploadError(error?.message || 'Failed to parse CSV file.');
    } finally {
      setIsUploading(false);
      event.target.value = '';
    }
  }

  function updateDraft(stopName, patch) {
    setDraftsByStop((current) => ({
      ...current,
      [stopName]: {
        ...(current[stopName] || {}),
        ...patch
      }
    }));
  }

  function saveManualMapping(stopName) {
    const draft = draftsByStop[stopName];
    const lat = Number(draft?.lat);
    const lng = Number(draft?.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setStatusMessage(`Invalid coordinates for ${stopName}.`);
      return;
    }

    setManualStops((current) => ({
      ...current,
      [stopName]: {
        lat,
        lng,
        label: draft?.label?.trim() || stopName,
        source: 'manual'
      }
    }));

    setStatusMessage(`Saved manual coordinates for ${stopName}.`);
  }

  function removeManualMapping(stopName) {
    setManualStops((current) => {
      if (!current[stopName]) return current;
      const next = { ...current };
      delete next[stopName];
      return next;
    });
    setStatusMessage(`Removed manual mapping for ${stopName}.`);
  }

  function removeAutoMapping(stopName) {
    setAutoStops((current) => {
      if (!current[stopName]) return current;
      const next = { ...current };
      delete next[stopName];
      return next;
    });
    setStatusMessage(`Removed auto mapping for ${stopName}.`);
  }

  async function autoResolveStops() {
    if (!hasAutoResolve || unresolvedStops.length === 0 || isAutoResolving) {
      return;
    }

    setIsAutoResolving(true);
    setStatusMessage('Resolving unknown stops...');

    let resolvedCount = 0;
    let notFoundCount = 0;
    let errorCount = 0;
    const nextAutoStops = {};

    try {
      const batches = chunkArray(unresolvedStops, AUTO_RESOLVE_BATCH_SIZE);

      for (const batch of batches) {
        const payload = await geocodeStopsBatch(geocodeApiUrl, batch, 'NL');
        const results = Array.isArray(payload?.results) ? payload.results : [];

        for (const result of results) {
          if (result?.status === 'resolved') {
            const lat = Number(result.lat);
            const lng = Number(result.lng);
            if (Number.isFinite(lat) && Number.isFinite(lng) && result.name) {
              nextAutoStops[result.name] = {
                lat,
                lng,
                label: result.label || result.name,
                source: 'auto'
              };
              resolvedCount += 1;
            } else {
              errorCount += 1;
            }
          } else if (result?.status === 'not_found') {
            notFoundCount += 1;
          } else {
            errorCount += 1;
          }
        }
      }

      setAutoStops((current) => ({ ...current, ...nextAutoStops }));
      setStatusMessage(
        `Auto-resolve complete: ${resolvedCount} resolved, ${notFoundCount} not found, ${errorCount} errors.`
      );
    } catch (error) {
      setStatusMessage(error?.message || 'Auto-resolve failed.');
    } finally {
      setIsAutoResolving(false);
    }
  }

  function exportMappings() {
    const payload = buildMappingExport({ manualStops, autoStops });
    downloadBlob(
      JSON.stringify(payload, null, 2),
      'application/json',
      `${fileBaseName(dataset?.filename)}.stop-mappings.json`
    );
  }

  async function importMappings(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseMappingImport(text);

      setManualStops((current) => ({ ...current, ...parsed.manualStops }));
      setAutoStops((current) => ({ ...current, ...parsed.autoStops }));
      setStatusMessage(
        `Imported mappings: ${Object.keys(parsed.manualStops).length} manual, ${Object.keys(parsed.autoStops).length} auto.`
      );
    } catch (error) {
      setStatusMessage(error?.message || 'Failed to import mapping file.');
    } finally {
      event.target.value = '';
    }
  }

  function downloadEnrichedCsv() {
    if (!dataset) return;

    const customStopLookup = getCustomStopLookup({ manualStops, autoStops });
    const csv = createEnrichedCsv({
      headers: dataset.headers,
      originalRows: dataset.originalRows,
      customStopLookup
    });

    downloadBlob(csv, 'text/csv;charset=utf-8', `${fileBaseName(dataset.filename)}.enriched.csv`);
  }

  function openCsvPicker() {
    csvImportRef.current?.click();
  }

  function openMappingPicker() {
    mappingImportRef.current?.click();
  }

  return (
    <div className="app-shell">
      <input
        ref={csvImportRef}
        type="file"
        accept=".csv,text/csv"
        onChange={handleCsvUpload}
        className="hidden-input"
      />
      <input
        ref={mappingImportRef}
        type="file"
        accept="application/json"
        onChange={importMappings}
        className="hidden-input"
      />

      <aside className="sidebar">
        <header className="panel">
          <h1>Travel Lines</h1>
          <p>Upload your own CSV, resolve unknown stops, and download enriched output.</p>
          <button onClick={openCsvPicker} className="primary-btn" disabled={isUploading}>
            {isUploading ? 'Uploading...' : 'Upload CSV'}
          </button>
        </header>

        <section className="panel controls">
          <h2>Data Controls</h2>
          <div className="control-row">
            <label htmlFor="search">Search routes</label>
            <input
              id="search"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Amsterdam, Purmerend..."
            />
          </div>

          <div className="control-row inline">
            <label htmlFor="includeNonTrips">Include non-trip rows</label>
            <input
              id="includeNonTrips"
              type="checkbox"
              checked={includeNonTrips}
              onChange={(event) => setIncludeNonTrips(event.target.checked)}
            />
          </div>

          <div className="control-row">
            <label htmlFor="mapStyle">Map style</label>
            <select
              id="mapStyle"
              value={mapStyle}
              onChange={(event) => setMapStyle(event.target.value)}
            >
              {Object.entries(MAP_STYLES).map(([key, style]) => (
                <option key={key} value={key}>
                  {style.name}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="panel actions">
          <h2>Mappings & Export</h2>
          <div className="button-grid">
            <button onClick={openMappingPicker} disabled={!dataset}>
              Import Mappings
            </button>
            <button onClick={exportMappings} disabled={!dataset}>
              Export Mappings
            </button>
            <button onClick={downloadEnrichedCsv} disabled={!dataset}>
              Download Enriched CSV
            </button>
            {hasAutoResolve ? (
              <button
                onClick={autoResolveStops}
                disabled={!dataset || unresolvedStops.length === 0 || isAutoResolving}
              >
                {isAutoResolving ? 'Auto-Resolving...' : `Auto-Resolve (${unresolvedStops.length})`}
              </button>
            ) : (
              <p className="muted-note">
                Auto-resolve is disabled. Set <code>VITE_GEOCODE_API_URL</code> to enable backend geocoding.
              </p>
            )}
          </div>
        </section>

        <section className="panel stats">
          <h2>Dataset Summary</h2>
          <ul>
            <li>
              <span>File</span>
              <strong>{dataset?.filename || '-'}</strong>
            </li>
            <li>
              <span>Rows</span>
              <strong>{dataset ? dataset.originalRows.length : 0}</strong>
            </li>
            <li>
              <span>Trips</span>
              <strong>{analytics.stats.totalTrips}</strong>
            </li>
            <li>
              <span>Mapped Stops</span>
              <strong>{analytics.stats.uniqueStops}</strong>
            </li>
            <li>
              <span>Unresolved Stops</span>
              <strong>{unresolvedStops.length}</strong>
            </li>
            <li>
              <span>Routes</span>
              <strong>{analytics.stats.uniqueRoutes}</strong>
            </li>
          </ul>
        </section>

        {uploadError ? (
          <section className="panel error-panel">
            <h2>Upload Error</h2>
            <p>{uploadError}</p>
          </section>
        ) : null}

        {statusMessage ? (
          <section className="panel status-panel">
            <h2>Status</h2>
            <p>{statusMessage}</p>
          </section>
        ) : null}

        {dataset && unresolvedStops.length > 0 ? (
          <section className="panel unresolved-panel">
            <h2>Manual Resolve</h2>
            <p>Add latitude/longitude for unresolved stops. These values will be included in your enriched CSV.</p>
            <div className="unresolved-list">
              {unresolvedStops.map((stopName) => {
                const mapped = manualStops[stopName];

                return (
                  <div key={stopName} className="unresolved-card">
                    <h3>{stopName}</h3>
                    <div className="inline-fields">
                      <input
                        type="number"
                        step="any"
                        placeholder="Latitude"
                        value={getDraftValue(draftsByStop, stopName, 'lat')}
                        onChange={(event) => updateDraft(stopName, { lat: event.target.value })}
                      />
                      <input
                        type="number"
                        step="any"
                        placeholder="Longitude"
                        value={getDraftValue(draftsByStop, stopName, 'lng')}
                        onChange={(event) => updateDraft(stopName, { lng: event.target.value })}
                      />
                    </div>
                    <input
                      type="text"
                      placeholder="Label (optional)"
                      value={getDraftValue(draftsByStop, stopName, 'label')}
                      onChange={(event) => updateDraft(stopName, { label: event.target.value })}
                    />
                    <div className="inline-buttons">
                      <button onClick={() => saveManualMapping(stopName)}>Save</button>
                      <button onClick={() => removeManualMapping(stopName)} disabled={!mapped}>
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {dataset && customMappingEntries.length > 0 ? (
          <section className="panel">
            <h2>Custom Mappings</h2>
            <div className="custom-mapping-list">
              {customMappingEntries.map((entry) => (
                <div key={`${entry.source}-${entry.name}`} className="custom-mapping-item">
                  <div>
                    <strong>{entry.name}</strong>
                    <p>
                      {entry.lat.toFixed(6)}, {entry.lng.toFixed(6)} ({entry.source})
                    </p>
                  </div>
                  {entry.source === 'manual' ? (
                    <button onClick={() => removeManualMapping(entry.name)}>Remove</button>
                  ) : (
                    <button onClick={() => removeAutoMapping(entry.name)}>Remove</button>
                  )}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {analytics.products.length ? (
          <section className="panel">
            <h2>Products</h2>
            <div className="bars">
              {analytics.products.slice(0, 8).map((product) => (
                <div key={product.name} className="bar-row">
                  <div className="bar-meta">
                    <span>{product.name}</span>
                    <strong>{product.count}</strong>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: formatPercent(product.count, analytics.stats.totalRows) }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </aside>

      <main className="map-wrapper">
        <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} className="map-view" zoomControl>
          <TileLayer attribution={MAP_STYLES[mapStyle].attribution} url={MAP_STYLES[mapStyle].url} />

          {boundsPoints.length > 0 ? <FitBounds points={boundsPoints} /> : null}

          {analytics.routes.map((route) => {
            const ratio = route.count / maxRouteCount;
            const weight = 2 + ratio * 8;

            return (
              <Polyline
                key={route.id}
                positions={[
                  [route.fromCoord.lat, route.fromCoord.lng],
                  [route.toCoord.lat, route.toCoord.lng]
                ]}
                pathOptions={{
                  color: '#0f766e',
                  weight,
                  opacity: hoveredRouteId ? (hoveredRouteId === route.id ? 0.95 : 0.15) : 0.65
                }}
                eventHandlers={{
                  mouseover: () => setHoveredRouteId(route.id),
                  mouseout: () => setHoveredRouteId('')
                }}
              >
                <Tooltip sticky>{`${route.from} -> ${route.to} (${route.count})`}</Tooltip>
              </Polyline>
            );
          })}

          {analytics.stops.map((stop) => (
            <CircleMarker
              key={stop.name}
              center={[stop.coord.lat, stop.coord.lng]}
              radius={4 + (stop.count / maxStopCount) * 8}
              pathOptions={{
                color: '#1e293b',
                weight: 1,
                fillColor: '#e76f51',
                fillOpacity: 0.75
              }}
            >
              <Popup>
                <strong>{stop.name}</strong>
                <div>{stop.count} trips</div>
              </Popup>
            </CircleMarker>
          ))}
        </MapContainer>
      </main>
    </div>
  );
}

export default App;
