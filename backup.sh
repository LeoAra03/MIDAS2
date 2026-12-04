#!/usr/bin/env bash
# Backup diario comprimido de PostgreSQL con verificación gzip, lock y retención de 7 días (máx. 14 archivos).
# Uso: bash /opt/app/backup.sh   (cron sugerido: 23 3 * * * /opt/app/backup.sh)
set -Eeuo pipefail

BACKUP_DIR="${BACKUP_DIR:-/opt/backups}"
PG_CONTAINER="${PG_CONTAINER:-midas-postgres-1}"
PG_USER="${PG_USER:-filekit}"
PG_DB="${PG_DB:-filekit}"
LOG_FILE="$BACKUP_DIR/backup.log"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

exec 9>"$BACKUP_DIR/.backup.lock"
if ! flock -n 9; then
  echo "$(date -Is) omitido: otro backup sigue en ejecución" >>"$LOG_FILE"
  exit 0
fi

USED_PCT="$(df --output=pcent / | awk 'NR==2{gsub(/%/,"",$1);print $1}')"
if [ "${USED_PCT:-0}" -ge 90 ]; then
  echo "$(date -Is) ERROR: disco al ${USED_PCT}% (>=90%); se omite backup para no llenar el volumen" >>"$LOG_FILE"
  exit 1
fi

STAMP="$(date +%F-%H%M%S)"
TMP_FILE="$BACKUP_DIR/.db-${STAMP}.sql.gz.part"
FINAL_FILE="$BACKUP_DIR/db-${STAMP}.sql.gz"
trap 'rm -f "$TMP_FILE"' EXIT

docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-privileges | gzip -1 >"$TMP_FILE"
gzip -t "$TMP_FILE"
[ -s "$TMP_FILE" ]
mv -f "$TMP_FILE" "$FINAL_FILE"
chmod 600 "$FINAL_FILE"

# Rotación: borra archivos de más de 7 días y mantiene como máximo los 14 más recientes.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'db-*.sql.gz' -mtime +7 -delete
# shellcheck disable=SC2012
ls -1t "$BACKUP_DIR"/db-*.sql.gz 2>/dev/null | tail -n +15 | xargs -r rm -f --

SIZE_HUMAN="$(du -h "$FINAL_FILE" | cut -f1)"
echo "$(date -Is) OK $FINAL_FILE ($SIZE_HUMAN) disco=${USED_PCT}%" >>"$LOG_FILE"
tail -n 200 "$LOG_FILE" >"$LOG_FILE.tmp" && mv "$LOG_FILE.tmp" "$LOG_FILE"
echo "Backup OK: $FINAL_FILE ($SIZE_HUMAN)"
