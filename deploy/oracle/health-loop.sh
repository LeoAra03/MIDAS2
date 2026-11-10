#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  echo "Falta .env" >&2
  exit 1
fi

if curl --fail --silent --show-error http://127.0.0.1:4000/health >/dev/null; then
  exit 0
fi

echo "Healthcheck falló; reiniciando API y worker." >&2
docker compose --env-file .env -f compose.yaml restart api worker
sleep 10
curl --fail --silent --show-error http://127.0.0.1:4000/health >/dev/null
