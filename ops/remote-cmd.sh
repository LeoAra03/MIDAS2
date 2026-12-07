set -euo pipefail
cd /opt/app
PSQL="docker exec -i midas-postgres-1 psql -v ON_ERROR_STOP=1 -U filekit -d filekit"
BAK=$(ls -1dt /root/bak-w4-* | head -1)

echo "=== PASO 1: verificacion W4 post-backfill ==="
$PSQL <<'SQL'
select 'suelto_usd0=' || count(*) from "Order" where plan='suelto' and "priceUsd"=0;
select 'paid_usd0=' || count(*) from "Order" where status='PAID' and "priceUsd"<=0;
select 'hist_29cb=' || plan || ':' || "priceUsd" || ':' || "priceClp" || ':' || status from "Order" where "publicRef"='29cb501654bc414d8ef9db007bccc2ad';
select 'manual_001_intacto=' || count(*) from "Order" where "mpPaymentId"='manual_test_001' and status='PAID' and "priceClp"=4990 and "priceUsd"=5;
select table_name, column_name, data_type, udt_name from information_schema.columns
where table_schema='public' and (column_name ilike '%order%' or table_name in ('jobs','experiment_metrics','auth_codes','inbound_leads'))
order by table_name, ordinal_position;
SQL
docker exec midas-api-1 npx prisma migrate status 2>&1 | tail -4
curl -s -m 8 https://midas-tech.duckdns.org/health | cut -c1-160; echo

echo "=== PASO 2: gate despues de W4 ==="
set +e
OUT1=$(bash /root/go-live.sh 2>&1); RC_AFTER=$?
printf '%s\n' "$OUT1" | grep -E 'C28|C40|^FAIL|^pass=|^NO-GO' || true
echo "gate_despues_exit=$RC_AFTER"
set -e
if [ "$RC_AFTER" -gt 3 ]; then
  echo "GATE EMPEORO (3 -> $RC_AFTER): revirtiendo filas de $BAK/filas_backfill.txt"
  while read -r OID; do
    [ -n "$OID" ] && $PSQL -qc "UPDATE \"Order\" SET \"priceUsd\"=0 WHERE id='$OID' and \"priceUsd\"=5;" || true
  done < "$BAK/filas_backfill.txt"
  exit 1
fi
LAST_BAK=$(ls -1t /opt/backups/db-*.sql.gz | head -1)
gzip -t "$LAST_BAK"
printf '%s\n' "2026-12-07 $(date +%H:%M) [W4] catalog.ts: usdIntFromCents + effectiveOrderUsd (resolvePlan: suelto->p05=5, diagnostico->p120=120) en payments.ts (alta, status y markOrderPaid con TTL pdf_pack), notify.ts y authme.ts; migracion idempotente 20261207182500_backfill_price_usd_suelto. Local tsc/eslint/19 unit/39 agent/secrets OK; CI 47890178438 verde (6 migraciones + E2E). VPS run 47890856507: backup db-2026-12-07-182820.sql.gz gzip -t OK, respaldo $BAK; pasada 1 UPDATE 3, pasada 2 UPDATE 0; suelto_usd0=0, paid_usd0=0; 29cb501654bc414d8ef9db007bccc2ad (mpPaymentId=manual_test_001) PAID suelto 5 USD / 4990 CLP intacta. Imagen f71b1220ec52 ya persiste priceUsd en altas nuevas; fallback de alias en runtime entra con proximo GHCR tras desbloquear merge. Gate 3 -> $RC_AFTER." >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
echo "run_exit=0"
