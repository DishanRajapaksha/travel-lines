# Travel Lines

A trip map visualizer with:

- CSV upload (client-side parsing)
- Route/stops map rendering
- Manual stop resolution
- Optional backend auto-resolve geocoding
- Enriched CSV download (original rows + appended geocode columns)

## Repo layout

- Frontend app: `frontend/`
- Backend app: `backend/`

## Frontend quick start

```bash
cd frontend
npm ci
npm run dev
```

Optional `.env` values (see `frontend/.env.example`):

- `VITE_BASE_PATH=/`
- `VITE_GEOCODE_API_URL=http://localhost:8080`

If `VITE_GEOCODE_API_URL` is unset, auto-resolve is hidden and manual resolve still works.

## Backend quick start

```bash
cd backend
cp .env.example .env
# set OPENCAGE_API_KEY in environment
go run ./cmd/server
```

## Local full-stack with Docker

```bash
docker compose -f docker/docker-compose.yml up --build
```

Frontend: `http://localhost:5173`

Backend: `http://localhost:8080`

## Enriched CSV export behavior

Download output preserves the original uploaded CSV rows and column order, and appends:

- `Vertrek_lat`
- `Vertrek_lng`
- `Bestemming_lat`
- `Bestemming_lng`

These appended fields are populated only for stops resolved via manual mapping or backend auto-resolve (`manual` / `auto`). Bundled/default coordinates are intentionally left blank.
