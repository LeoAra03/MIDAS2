set -Eeuo pipefail
echo "=== Ultimos reportes GO-LIVE en VPS ==="
ls -1t /root/GO-LIVE-*.txt | head -3
LASTGL=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "ultimo=$LASTGL mtime=$(stat -c %y "$LASTGL")"
grep -E '^PASS  C(14|19|24|25|33|35)|^FAIL|^pass=|^GO |^NO-GO' "$LASTGL" || true

echo "=== Integridad DB tras borrado ==="
timeout -k 2 10 docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select 'md_sin_mp='||count(*) from \"Order\" where \"publicRef\" like 'MD-%' and \"mpPaymentId\" is null;"
timeout -k 2 10 docker exec midas-postgres-1 psql -U filekit -d filekit -c "select \"publicRef\", plan, \"priceUsd\", \"priceClp\", status, coalesce(provider,'-') as provider, left(coalesce(\"mpPaymentId\",''),7) as mp_prefijo from \"Order\" where status='PAID' or \"mpPaymentId\" is not null;"
df -h / | tail -1
echo "--- /root/BITACORA.md cola ---"; tail -3 /root/BITACORA.md 2>/dev/null || true
echo "--- procesos sshd/rc.sh activos ---"; ps -eo pid,ppid,etime,args | grep -E 'rc\.sh|go-live' | grep -v grep || true
