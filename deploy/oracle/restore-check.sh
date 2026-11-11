#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  echo "Falta .env" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

: "${BACKUP_DIR:?Configura BACKUP_DIR en .env}"
: "${POSTGRES_USER:?Configura POSTGRES_USER en .env}"
latest="$(find "$BACKUP_DIR" -type f -name "${POSTGRES_DB:?}-*.sql.gz" -printf '%T@ %p\n' | sort -nr | head -n 1 | cut -d' ' -f2-)"
if [[ -z "$latest" || ! -f "$latest" ]]; then
  echo "No hay un backup para restaurar." >&2
  exit 1
fi

restore_db="filekit_restore_check"
cleanup() {
  docker compose --env-file .env -f compose.yaml exec -T postgres \
    dropdb --if-exists -U "$POSTGRES_USER" "$restore_db" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker compose --env-file .env -f compose.yaml exec -T postgres \
  createdb -U "$POSTGRES_USER" "$restore_db"
gzip -dc "$latest" | docker compose --env-file .env -f compose.yaml exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$restore_db" >/dev/null
docker compose --env-file .env -f compose.yaml exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$restore_db" -c 'SELECT 1' >/dev/null
echo "Restore verificado: $latest"
