set -uo pipefail
echo "=== /opt/midas-handoff ==="
for f in /opt/midas-handoff/*.md /opt/midas-handoff/*.sh; do
  echo "--- $f ---"
  sed -E 's/(xkeysib|xsmtpsib|APP_USR-|ghp_|github_pat_)[A-Za-z0-9_-]+/<redactado>/g' "$f"
done

echo "=== Presencia de BREVO_API_KEY (solo longitud/origen) ==="
for f in /opt/app/.env.prod /opt/app/.env /etc/midas-alerts.conf /root/.env /root/brevo.key /root/BREVO_API_KEY; do
  [ -f "$f" ] || continue
  V=$(grep '^BREVO_API_KEY=' "$f" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
  [ -n "$V" ] && echo "$f: longitud=${#V}" || true
done
ls -la /root/ | grep -iE 'brevo|mail|smtp|key|rotacion|arena|handoff' || true

echo "=== Simulacion apt (solo -s) ==="
apt-get -s autoremove 2>&1 | grep -E '^(Remv|Inst|[0-9]+ upgraded|The following)' | head -40
echo "--- purge llvm-18 ---"
apt-get -s purge llvm-18 2>&1 | grep -E '^(Remv|Inst|[0-9]+ upgraded|The following|E:)' | head -40
echo "--- paquetes llvm/clang instalados ---"
dpkg -l | awk '/^ii/ && ($2 ~ /llvm|clang/) {print $2, $3, $5}'

echo "=== Uso de disco ==="
journalctl --disk-usage 2>&1 | tail -1
du -xsh /var/cache/apt /var/lib/docker /root /opt /usr/lib/llvm* 2>/dev/null

echo "=== Imagenes docker (dangling incluidas) ==="
docker images -a --format '{{.ID}} | {{.Repository}}:{{.Tag}} | {{.CreatedSince}} | {{.Size}}'
docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} image={{.Image}} created={{.Created}}'

echo "=== Clave arena_key: comentario y match en authorized_keys ==="
[ -f /root/arena_key.pub ] && awk '{print "arena_key.pub comment:", $NF}' /root/arena_key.pub || echo "sin /root/arena_key.pub"
ssh-keygen -lf /root/arena_key.pub 2>/dev/null | awk '{print "arena_key.pub fp:", $2}'
i=0; while IFS= read -r line; do i=$((i+1)); fp=$(printf '%s\n' "$line" | sed -E 's/^(restrict|command=[^ ]+|no-[a-z-]+,?)+[[:space:]]*//' | ssh-keygen -lf - 2>/dev/null | awk '{print $2}'); echo "authorized_keys[$i] fp=${fp:-?} comment=$(printf '%s\n' "$line" | awk '{print $NF}')"; done < /root/.ssh/authorized_keys

echo "=== Ultimos ciclos y drafts del agente ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c 'select id, started_at, ok, left(coalesce(summary,error,'"'"''"'"'),140) as detalle from agt_runs order by id desc limit 4;' 2>&1 || docker exec midas-postgres-1 psql -U filekit -d filekit -c '\d agt_runs'
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select count(*) as leads_queued from agt_leads where status='queued' and not unsub and email is not null;"
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select count(*) as drafts from agt_msgs where status='draft';"
docker exec midas-agent-1 python -u selfcheck.py 2>/dev/null | python3 -c 'import sys,json; d=json.load(sys.stdin); print("salud",d.get("salud"),"fallos",d.get("fallos_consecutivos"),"problemas",d.get("problemas"))' || true

echo "=== Bitacora existente en /opt/app/docs ==="
[ -f /opt/app/docs/BITACORA.md ] && tail -40 /opt/app/docs/BITACORA.md || echo "sin docs/BITACORA.md en /opt/app"
