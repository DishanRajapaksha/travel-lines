# Frontend Deployment (GitHub Pages)

## 1. Configure repository settings

- Enable GitHub Pages source: **GitHub Actions**.
- Set your custom domain in Pages settings.

## 2. Environment

- Optional: `VITE_GEOCODE_API_URL` repository variable for build-time backend URL.
- Optional: `VITE_BASE_PATH` repository variable.
  - For project pages (for example `https://<user>.github.io/travel-lines/`), leave it unset and the workflow auto-uses `/<repo>/`.
  - For custom domain root (for example `https://example.com/`), set `VITE_BASE_PATH=/`.

## 3. Deploy

- Push to `main`.
- Workflow: `.github/workflows/frontend-pages.yml` builds `frontend/` and deploys `frontend/dist` to Pages.

## 4. Verify

- Open your domain root.
- Upload CSV and confirm map renders.
- Confirm auto-resolve button appears only when `VITE_GEOCODE_API_URL` is configured.
- If you still see 404 asset errors, confirm the Pages `VITE_BASE_PATH` variable matches your URL path.
