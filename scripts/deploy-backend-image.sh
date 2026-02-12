#!/usr/bin/env bash
set -euo pipefail

: "${BACKEND_IMAGE:?Set BACKEND_IMAGE, e.g. ghcr.io/<org>/trains-backend:latest}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "Building backend container image ${BACKEND_IMAGE}..."
docker build -t "${BACKEND_IMAGE}" "${REPO_ROOT}/backend"

echo "Pushing ${BACKEND_IMAGE}..."
docker push "${BACKEND_IMAGE}"

echo "Deploy this image in your container PaaS and mount a persistent volume for /data."
