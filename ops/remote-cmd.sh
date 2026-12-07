set -uo pipefail
echo "=== Procesos relacionados con el run previo ==="
timeout -k 2 8 ps -eo pid,ppid,stat,etime,wchan:22,args | grep -E 'rc\.sh|psql|go-live|dev/tcp|timeout 4|docker exec|curl' | grep -v grep | cut -c1-220 || true

echo "=== Actividad PG (sin secretos) ==="
timeout -k 2 10 docker exec midas-postgres-1 psql -U filekit -d filekit -c "select pid, state, wait_event_type, wait_event, now()-query_start as esperando, left(query,110) as query from pg_stat_activity where datname='filekit' and pid<>pg_backend_pid();" 2>&1 || true
timeout -k 2 10 docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select 'md_sin_mp='||count(*) from \"Order\" where \"publicRef\" like 'MD-%' and \"mpPaymentId\" is null;" 2>&1 || true

echo "=== Cortar solo sondas /dev/tcp o rc.sh atascado del run previo ==="
OLD=$(timeout -k 2 8 ps -eo pid,ppid,etime,args | grep -E 'bash -l /tmp/rc\.sh|/bin/bash -l /tmp/rc\.sh' | grep -v grep || true)
printf '%s\n' "$OLD"
OLDPID=$(printf '%s\n' "$OLD" | awk 'NR==1{print $1}')
if [ -n "${OLDPID:-}" ]; then
  CHILDREN=$(pgrep -P "$OLDPID" || true)
  GRAND=""
  for c in $CHILDREN; do GRAND="$GRAND $(pgrep -P "$c" || true)"; done
  echo "hijos=$CHILDREN nietos=$GRAND"
  # Solo corta procesos hijos de nuestro propio rc.sh previo (nunca dockerd/postgres/systemd).
  kill -TERM $GRAND $CHILDREN "$OLDPID" 2>/dev/null || true
  sleep 2
  kill -KILL $GRAND $CHILDREN "$OLDPID" 2>/dev/null || true
  echo "senal_enviada_a=$OLDPID"
fi
rm -f /tmp/rc.sh
echo "diag_fin=OK"
