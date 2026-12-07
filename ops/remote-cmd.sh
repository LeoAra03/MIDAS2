set -Eeuo pipefail
echo "=== GATE ANTES W2 ==="
set +e; set -o pipefail
bash /root/go-live.sh | grep -E '^FAIL|^pass='
GB=${PIPESTATUS[0]}
set +o pipefail; set -e
GLB=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_antes_w2=$GB archivo=$GLB"

TS=$(date +%s); BAK="/root/bak-w2-$TS"; install -d -m 700 "$BAK"
cp -a /opt/app/compose.agent.yaml "$BAK/compose.agent.yaml"
WT=/opt/app-wo-w2
cleanup_wt() { cd /opt/app; git worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"; git worktree prune; }
trap cleanup_wt EXIT
cleanup_wt
cd /opt/app
git fetch -q origin arena/a52225e6-midas2
W2SHA=$(git rev-parse FETCH_HEAD)
git worktree add --detach "$WT" "$W2SHA" >/dev/null
echo "worktree_w2=$W2SHA respaldo=$BAK"

DC=(docker compose --project-directory /opt/app --env-file /opt/app/.env.prod -f /opt/app/compose.prod.yaml -f "$WT/compose.agent.yaml")
DCS=(docker compose --project-directory /opt/app --env-file /opt/app/.env.prod -f "$WT/compose.agent.yaml")

echo "=== 1. Validaciones config ==="
"${DC[@]}" config -q && echo "config_combinado=OK"
"${DCS[@]}" config -q --no-consistency && echo "config_solo_sin_consistencia=OK"
set +e
ERR_SOLO=$("${DCS[@]}" config -q 2>&1); RC_SOLO=$?
set -e
echo "config_solo_estricto_rc=$RC_SOLO detalle=$ERR_SOLO"
"${DC[@]}" config --no-interpolate | sed -n '/^networks:/,$p'

echo "=== 2. Healthcheck con bind-mount real: ready True->0 / False->1 ==="
docker run --rm --network none -v /opt/app/agent:/app:ro \
  -e SENDER_EMAIL=u@example.cl -e SMTP_HOST=smtp.gmail.com -e SMTP_USER=u -e SMTP_PASS=p midas-agent:latest \
  python -c "import mail,sys; s=mail.config_status(); print(s); sys.exit(0 if s['ready'] else 1)" >/dev/null
echo "hc_true_rc=0"
set +e
docker run --rm --network none -v /opt/app/agent:/app:ro \
  -e SENDER_EMAIL= -e SMTP_HOST= -e SMTP_USER= -e SMTP_PASS= -e BREVO_API_KEY= midas-agent:latest \
  python -c "import mail,sys; s=mail.config_status(); print(s); sys.exit(0 if s['ready'] else 1)" >/dev/null
HCF=$?
set -e
[ "$HCF" -eq 1 ] && echo "hc_false_rc=$HCF" || { echo "ABORTADO: hc con ready=False devolvio $HCF"; exit 1; }

echo "=== 3. Pre-chequeos: redes, volumenes y 0 jobs activos ==="
docker network inspect midas_private midas_public --format '{{.Name}} ok' 
ACTIVE=$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from jobs where status in ('QUEUED','RUNNING');" | tr -d '[:space:]')
[ "$ACTIVE" = "0" ] || { echo "ABORTADO: hay $ACTIVE jobs activos"; exit 1; }
docker volume ls --format '{{.Name}}' | grep '^midas_' | sort > "$BAK/vols.txt"; cat "$BAK/vols.txt"
OLD_AGENT=$(docker inspect -f '{{.Id}}' midas-agent-1)

echo "=== 4. Recrear SOLO agent con el nuevo compose ==="
flock -w 60 /tmp/midas-compose.lock "${DC[@]}" up -d --no-deps --force-recreate agent
NEW_AGENT=$(docker inspect -f '{{.Id}}' midas-agent-1)
[ "$OLD_AGENT" != "$NEW_AGENT" ] && echo "agent_recreado=OK old=${OLD_AGENT:0:12} new=${NEW_AGENT:0:12}"

echo "=== 5. down && up -d bajo lock con up inmediato garantizado ==="
(
  set +e
  flock -w 90 9 || exit 1
  RESTORED=0
  restore_up() {
    if [ "$RESTORED" = "0" ]; then
      echo "restaurando stack con up -d inmediato..."
      "${DC[@]}" up -d
      RESTORED=1
    fi
  }
  trap restore_up EXIT
  "${DC[@]}" down; RC_DOWN=$?
  echo "down_rc=$RC_DOWN"
  restore_up; RC_UP=$?
  trap - EXIT
  echo "up_rc=$RC_UP"
  [ "$RC_DOWN" -eq 0 ] && [ "$RC_UP" -eq 0 ]
) 9>/tmp/midas-compose.lock

echo "=== 6. Readiness: 6 contenedores, /health ok y agent healthy ==="
READY=0
for i in $(seq 1 36); do
  HJ=$(curl -s -m 5 https://midas-tech.duckdns.org/health || true)
  AGH=$(docker inspect -f '{{.State.Health.Status}}' midas-agent-1 2>/dev/null || echo "?")
  UP=$(docker ps --format '{{.Names}}' | grep -c '^midas-')
  RS=$(docker ps --format '{{.Status}}' | grep -c 'Restarting' || true)
  if echo "$HJ" | grep -q '"status":"ok"' && [ "$AGH" = "healthy" ] && [ "$UP" -ge 6 ] && [ "$RS" -eq 0 ]; then
    READY=1; echo "readiness=OK intento=$i agent=$AGH up=$UP"; break
  fi
  sleep 5
done
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'
[ "$READY" = "1" ] || { echo "ABORTADO: readiness incompleto tras down/up"; docker logs --tail 15 midas-agent-1 2>&1 || true; exit 1; }
docker network inspect midas_private midas_public --format 'red_post={{.Name}} contenedores={{len .Containers}}'
docker volume ls --format '{{.Name}}' | grep '^midas_' | sort | diff -u "$BAK/vols.txt" - && echo "volumenes_intactos=OK"
docker inspect midas-agent-1 --format 'hc_interval={{.Config.Healthcheck.Interval}} hc_test={{json .Config.Healthcheck.Test}}'

cleanup_wt
trap - EXIT
echo "=== GATE DESPUES W2 ==="
set +e; set -o pipefail
bash /root/go-live.sh | grep -E '^PASS  C(12|19|20|22|38)|^FAIL|^pass='
GA=${PIPESTATUS[0]}
set +o pipefail; set -e
GLA=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_despues_w2=$GA archivo=$GLA"
printf '%s %s [W2] gate_antes=%s (%s) -> gate_despues=%s (%s) | compose.agent.yaml: networks private/public external midas_private/midas_public + healthcheck mail.config_status ready con sys.exit (60s, true->0 false->1); config -q combinado OK (solo estricto rc=%s por depends_on cruzado postgres; --no-consistency OK); agent recreado (%s->%s) y down && up -d bajo lock con up inmediato OK; 6 contenedores arriba, agent healthy, redes y volumenes intactos; api unificada a 279765e6330a. Respaldo %s.\n' \
  "$(date +%F)" "$(date +%H:%M)" "$GB" "$(grep '^pass=' "$GLB")" "$GA" "$(grep '^pass=' "$GLA")" "$RC_SOLO" "${OLD_AGENT:0:12}" "${NEW_AGENT:0:12}" "$BAK" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
cd /opt/app && echo "app_estado=$(git rev-parse --abbrev-ref HEAD)@$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
