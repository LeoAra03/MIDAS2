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
: "${POSTGRES_DB:?Configura POSTGRES_DB en .env}"
: "${POSTGRES_USER:?Configura POSTGRES_USER en .env}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
archive="$BACKUP_DIR/${POSTGRES_DB}-${stamp}.sql.gz"
docker compose --env-file .env -f compose.yaml exec -T postgres \
  pg_dump --clean --if-exists --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB" \
  | gzip -9 > "$archive"
chmod 600 "$archive"

find "$BACKUP_DIR" -type f -name "${POSTGRES_DB}-*.sql.gz" -mtime +7 -delete
echo "Backup creado: $archive"
