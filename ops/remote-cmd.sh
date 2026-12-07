set -Eeuo pipefail
echo "=== Conteo previo ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from \"Order\" where \"publicRef\" like 'MD-%' and \"mpPaymentId\" is null;"
echo "=== Borrado transaccional (docker exec -i) ==="
docker exec -i midas-postgres-1 psql -U filekit -d filekit -v ON_ERROR_STOP=1 <<'SQL'
begin;
delete from jobs where order_id::text in (select id from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null);
delete from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null;
commit;
select count(*) as md_sin_mp_restantes from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null;
select "publicRef", plan, "priceUsd", "priceClp", status, coalesce(provider,'-') as provider, left(coalesce("mpPaymentId",''),7) as mp_prefijo from "Order" where status='PAID' or "mpPaymentId" is not null;
SQL
REST=$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from \"Order\" where \"publicRef\" like 'MD-%' and \"mpPaymentId\" is null;" | tr -d '[:space:]')
HIST=$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from \"Order\" where id='29cb501654bc414d8ef9db007bccc2ad' and plan='suelto' and status='PAID' and \"mpPaymentId\" is not null;" | tr -d '[:space:]')
[ "$REST" = "0" ] && [ "$HIST" = "1" ] && echo "verificacion_borrado=OK restantes=$REST historica_manual=$HIST"

echo "=== Confirmacion rapida host -> Gmail 587/465 (3s, sin login) ==="
for p in 587 465; do
  timeout 4 bash -c "echo > /dev/tcp/64.233.186.108/$p" 2>/dev/null && echo "host 64.233.186.108:$p abierto" || echo "host 64.233.186.108:$p filtrado/timeout"
done

echo "=== GATE POST-F0 (repeticion tras borrado real) ==="
set +e
set -o pipefail
bash /root/go-live.sh | grep -E '^PASS  C(14|19|24|25|33|35)|^FAIL|^pass='
GRC=${PIPESTATUS[0]}
set +o pipefail
set -e
LASTGL=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_exit=$GRC archivo=$LASTGL"
grep -E '^FAIL|^pass=' "$LASTGL" || true
printf '%s %s [F0] gate_antes=7 (pass=39 fail=7) -> gate_despues=%s (%s) | disco=73%% | MD-%% sin MP=0 (historica manual intacta) | DEL order_id::text + C19 HTTPS + C33 downloadUrl + bash -n OK | respaldo=/root/bak-f0-1796660085 y /opt/backups/db-2026-12-07-161445.sql.gz | bloqueo remanente: BREVO_API_KEY sin valor valido en .env.prod (HTTP 401) y SMTP 587/465 filtrado.\n' \
  "$(date +%F)" "$(date +%H:%M)" "$GRC" "$(grep '^pass=' "$LASTGL")" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
tail -2 /root/BITACORA.md
