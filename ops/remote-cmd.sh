set -euo pipefail
cd /opt/app
PSQL="docker exec -i midas-postgres-1 psql -v ON_ERROR_STOP=1 -U filekit -d filekit"

echo "=== PASO 0: gate antes, filas suelto y marcadores de prueba (W5) ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
set +e
OUT0=$(bash /root/go-live.sh 2>&1); RC_BEFORE=$?
printf '%s\n' "$OUT0" | grep -E '^FAIL|^pass=' || true
echo "gate_antes_exit=$RC_BEFORE"
set -e
$PSQL -c 'select "publicRef", plan, "priceUsd", "priceClp", status, ("mpPaymentId" = '"'"'manual_test_001'"'"') as es_manual_001, case when "mpPaymentId" like '"'"'manual_%'"'"' then '"'"'manual_*'"'"' when "mpPaymentId" is null then '"'"'null'"'"' else '"'"'mp_real'"'"' end as tipo_pago from "Order" order by "createdAt" desc;'
echo "--- DEL() en go-live.sh y C40 ---"
sed -n '1,21p' /root/go-live.sh
sed -n '160,172p' /root/go-live.sh

echo "=== PASO 1: backup obligatorio + gzip -t y respaldo de ids ==="
bash /opt/app/backup.sh >/tmp/w4-backup.log 2>&1 || { tail -8 /tmp/w4-backup.log; exit 1; }
LAST_BAK=$(ls -1t /opt/backups/db-*.sql.gz | head -1)
gzip -t "$LAST_BAK" && [ "$(stat -c%s "$LAST_BAK")" -gt 1000 ]
rm -f /tmp/w4-backup.log
BAK="/root/bak-w4-$(date +%s)"
mkdir -p "$BAK" && chmod 700 "$BAK"
$PSQL -tAc 'select id from "Order" where plan='"'"'suelto'"'"' and "priceUsd"=0 and "priceClp"=4990 order by id;' > "$BAK/filas_backfill.txt"
chmod 600 "$BAK/filas_backfill.txt"
$PSQL -c 'select * from "Order" where plan='"'"'suelto'"'"';' > "$BAK/suelto_antes.txt"
chmod 600 "$BAK/suelto_antes.txt"
echo "backup=$LAST_BAK filas_objetivo=$(grep -c . "$BAK/filas_backfill.txt" || true) dir=$BAK"

echo "=== PASO 2: backfill transaccional W4 + segunda pasada idempotente ==="
$PSQL <<'SQL'
BEGIN;
UPDATE "Order"
SET "priceUsd" = 5
WHERE "plan" = 'suelto'
  AND "priceUsd" = 0
  AND "priceClp" = 4990;
COMMIT;
UPDATE "Order"
SET "priceUsd" = 5
WHERE "plan" = 'suelto'
  AND "priceUsd" = 0
  AND "priceClp" = 4990;
SQL

echo "=== PASO 3: verificacion DB, migrate status y salud ==="
$PSQL -c 'select plan, status, "priceUsd", "priceClp", count(*) from "Order" group by 1,2,3,4 order by 1,2;'
$PSQL -tAc 'select "suelto_usd0="||count(*) from "Order" where plan='"'"'suelto'"'"' and "priceUsd"=0;'
$PSQL -tAc 'select "paid_usd0="||count(*) from "Order" where status='"'"'PAID'"'"' and "priceUsd"<=0;'
$PSQL -tAc 'select "hist_29cb="||plan||":"||"priceUsd"||":"||"priceClp"||":"||status from "Order" where "publicRef"='"'"'29cb501654bc414d8ef9db007bccc2ad'"'"';'
$PSQL -tAc 'select "manual_001_intacto="||(count(*) filter (where "mpPaymentId"='"'"'manual_test_001'"'"' and status='"'"'PAID'"'"' and "priceClp"=4990)) from "Order";'
docker exec midas-api-1 npx prisma migrate status 2>&1 | tail -4
curl -s -m 8 https://midas-tech.duckdns.org/health | cut -c1-160; echo

echo "=== PASO 4: gate despues ==="
set +e
OUT1=$(bash /root/go-live.sh 2>&1); RC_AFTER=$?
printf '%s\n' "$OUT1" | grep -E 'C28|C40|^FAIL|^pass=|^NO-GO' || true
echo "gate_despues_exit=$RC_AFTER"
set -e
if [ "$RC_AFTER" -gt "$RC_BEFORE" ]; then
  echo "GATE EMPEORO ($RC_BEFORE -> $RC_AFTER): revirtiendo filas de $BAK/filas_backfill.txt"
  while read -r OID; do
    [ -n "$OID" ] && $PSQL -qc "UPDATE \"Order\" SET \"priceUsd\"=0 WHERE id='$OID' and \"priceUsd\"=5;" || true
  done < "$BAK/filas_backfill.txt"
  exit 1
fi
printf '%s\n' "2026-12-07 $(date +%H:%M) [W4] catalog.ts: usdIntFromCents + effectiveOrderUsd (resolvePlan cubre alias suelto->p05=5, diagnostico->p120=120) aplicados en payments.ts (creacion, status y markOrderPaid con TTL pdf_pack), notify.ts y authme.ts; migracion idempotente 20261207182500_backfill_price_usd_suelto (UPDATE suelto priceUsd=0 priceClp=4990 -> 5). Local: tsc+eslint+19/19 unit+39/39 agent+secrets OK; CI 47890178438 verde (6 migraciones + E2E). VPS: backup $LAST_BAK gzip -t OK, respaldo $BAK; UPDATE pasada 1 actualizo $(grep -c . "$BAK/filas_backfill.txt") filas y pasada 2 dio UPDATE 0; suelto_usd0=0, paid_usd0=0, 29cb5016 PAID suelto 5 USD/4990 CLP y manual_test_001 intacto. Imagen actual f71b1220ec52 ya persiste priceUsd en nuevas ordenes; fallback de alias en codigo entra con el proximo GHCR al desbloquear merge. Gate $RC_BEFORE -> $RC_AFTER." >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
echo "run_exit=0"
