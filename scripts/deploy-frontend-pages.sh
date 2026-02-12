#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
FRONTEND_DIR="${REPO_ROOT}/frontend"

# Local smoke check. GitHub Actions handles actual Pages deployment.
echo "Installing frontend dependencies..."
cd "${FRONTEND_DIR}"
npm ci

echo "Building frontend..."
npm run build

echo "Build complete. Push to main to trigger .github/workflows/frontend-pages.yml"
