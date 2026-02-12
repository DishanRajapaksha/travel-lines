# Frontend Deployment (GitHub Pages)

## 1. Configure repository settings

- Enable GitHub Pages source: **GitHub Actions**.
- Set your custom domain in Pages settings.

## 2. Environment

- Optional: `VITE_GEOCODE_API_URL` repository variable for build-time backend URL.
- Optional: `VITE_BASE_PATH` (defaults to `/`).

## 3. Deploy

- Push to `main`.
- Workflow: `.github/workflows/frontend-pages.yml` builds `frontend/` and deploys `frontend/dist` to Pages.

## 4. Verify

- Open your domain root.
- Upload CSV and confirm map renders.
- Confirm auto-resolve button appears only when `VITE_GEOCODE_API_URL` is configured.
