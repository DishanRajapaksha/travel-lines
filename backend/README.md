# Travel Lines Backend (Optional Auto-Resolve API)

This backend is a standalone Go service that resolves stop names via OpenCage and caches successful results in SQLite.

## Endpoints

- `GET /healthz`
- `POST /v1/geocode/batch`

Request:

```json
{
  "stops": [
    { "name": "Amsterdam Centraal", "countryHint": "NL" }
  ]
}
```

Response:

```json
{
  "results": [
    {
      "name": "Amsterdam Centraal",
      "status": "resolved",
      "lat": 52.379128,
      "lng": 4.899507,
      "label": "Amsterdam Centraal, Stationsplein, Amsterdam, Netherlands",
      "source": "cache"
    }
  ]
}
```

`status` values: `resolved`, `not_found`, `error`.

## Cache behavior

- Successful geocodes are persisted in SQLite and reused across restarts/deploys.
- `not_found` results are **not** cached.

## Local run

```bash
cd backend
cp .env.example .env
# set OPENCAGE_API_KEY in your shell or .env loader
go run ./cmd/server
```

The service defaults to `http://localhost:8080`.
