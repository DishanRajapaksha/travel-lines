# Backend Deployment (Container PaaS)

## Build and push image

```bash
BACKEND_IMAGE=ghcr.io/<org>/trains-backend:latest ./scripts/deploy-backend-image.sh
```

## Required environment variables

- `PORT=8080`
- `OPENCAGE_API_KEY=<key>`
- `GEOCODE_DB_PATH=/data/geocode-cache.sqlite`
- `ALLOWED_ORIGINS=https://<your-domain>`
- `MAX_DAILY_OPENCAGE_REQUESTS=2200`

Optional tuning:

- `IP_RATE_LIMIT`
- `IP_RATE_WINDOW_SECONDS`
- `MAX_REQUEST_BODY_BYTES`
- `MAX_BATCH_STOPS`
- `GEOCODE_THROTTLE_MS`

## Persistent cache requirement

Attach a persistent volume mounted at `/data` so previously resolved geocodes remain cached across restarts/deploys.

## Verify

- `GET https://api.<your-domain>/healthz` returns `{ "status": "ok" }`.
- Frontend can auto-resolve unknown stops when `VITE_GEOCODE_API_URL` points to this backend.
