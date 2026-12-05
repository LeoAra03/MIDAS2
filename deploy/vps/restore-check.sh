#!/usr/bin/env bash
# Verifica el backup más reciente restaurándolo en una base temporal y eliminándola después.
# NO toca la base productiva `filekit`.
set -Eeuo pipefail

BACKUP_DIR="${BACKUP_DIR:-/opt/backups}"
PG_CONTAINER="${PG_CONTAINER:-midas-postgres-1}"
PG_USER="${PG_USER:-filekit}"
CHECK_DB="filekit_restore_check"

LATEST="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'db-*.sql.gz' -printf '%T@ %p\n' | sort -nr | head -n 1 | cut -d' ' -f2-)"
if [ -z "${LATEST:-}" ] || [ ! -f "$LATEST" ]; then
  echo "No hay backups db-*.sql.gz en $BACKUP_DIR" >&2
  exit 1
fi

gzip -t "$LATEST"
cleanup() {
  docker exec "$PG_CONTAINER" dropdb --if-exists -U "$PG_USER" "$CHECK_DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker exec "$PG_CONTAINER" dropdb --if-exists -U "$PG_USER" "$CHECK_DB" >/dev/null
docker exec "$PG_CONTAINER" createdb -U "$PG_USER" "$CHECK_DB"
gzip -dc "$LATEST" | docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$CHECK_DB" >/dev/null
TABLES="$(docker exec "$PG_CONTAINER" psql -tA -U "$PG_USER" -d "$CHECK_DB" -c "select count(*) from information_schema.tables where table_schema='public'")"
JOBS="$(docker exec "$PG_CONTAINER" psql -tA -U "$PG_USER" -d "$CHECK_DB" -c "select count(*) from jobs" 2>/dev/null || echo 0)"
echo "Restore verificado OK: $(basename "$LATEST") -> ${TABLES} tablas públicas, ${JOBS} jobs."
