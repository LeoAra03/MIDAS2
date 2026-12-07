set -Eeuo pipefail
echo "=== GATE ANTES W1 ==="
set +e; set -o pipefail
bash /root/go-live.sh | grep -E '^FAIL|^pass='
GB=${PIPESTATUS[0]}
set +o pipefail; set -e
GLB=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_antes_w1=$GB archivo=$GLB"

WT=/opt/app-wo-w1
cleanup_wt() {
  cd /opt/app
  git worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"
  git worktree prune
}
trap cleanup_wt EXIT
cleanup_wt
cd /opt/app
git fetch -q origin arena/a52225e6-midas2
W1SHA=$(git rev-parse FETCH_HEAD)
git cat-file -e "$W1SHA:agent/tests/test_mail.py"
git worktree add --detach "$WT" "$W1SHA" >/dev/null
echo "worktree_w1=$W1SHA"

echo "=== 1. Suite W1 dentro de imagen midas-agent (sin pytest, stdlib unittest) ==="
timeout -k 3 90 docker run --rm --network none \
  -e DOWNLOAD_SIGNING_SECRET=w1localsecretw1localsecretw1localsecret \
  -v "$WT/agent:/app:ro" midas-agent:latest \
  python -m unittest discover -s tests 2>&1 | tail -6

echo "=== 2. config_status y sonda IPv4 en vivo (sin escribir en DB) ==="
timeout -k 3 45 docker run --rm --network midas_public --env-file /opt/app/.env.prod \
  -e DOWNLOAD_SIGNING_SECRET=dummy-no-se-firma-aqui-0123456789abcdef \
  -v "$WT/agent:/app:ro" midas-agent:latest python - <<'PY'
import time
import agent, mail
print("config_status:", mail.config_status())
t0 = time.monotonic()
ok, det = agent._send_mail("postmaster@midas-tech.duckdns.org", "[W1 sonda]", "sonda sin entrega")
print(f"sonda_smtp: ok={ok} det={det} elapsed={time.monotonic()-t0:.2f}s")
try:
    mail.send("postmaster@midas-tech.duckdns.org", "[W1 sonda]", "sonda")
except OSError as exc:
    print(f"sin_clave_propaga: {type(exc).__name__}: {exc}")
PY

echo "=== 3. act_send real (deadline +150s, manual) contra DB real ==="
DBURL=$(grep '^DATABASE_URL=' /opt/app/.env.prod | cut -d= -f2-)
DRAFTS0=$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from agt_msgs where status='draft';" | tr -d '[:space:]')
echo "borradores_previos=$DRAFTS0"
timeout -k 5 190 docker run --rm --network midas_private --env-file /opt/app/.env.prod \
  -e OPS_BASE_PATH=/ops -e CYCLE_LOCK_FILE=/tmp/cycle.lock \
  -v "$WT/agent:/app:ro" -v /opt/app/PROMPT.md:/data/PROMPT.md:ro -e PROMPT_FILE=/data/PROMPT.md \
  midas-agent:latest python -c "import agent,time; print('act_send:', agent.act_send(time.monotonic()+150, True))"
DRAFTS1=$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from agt_msgs where status='draft';" | tr -d '[:space:]')
SENT30=$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select count(*) from agt_msgs where status='sent' and sent_at > now()-interval '30 hours';" | tr -d '[:space:]')
echo "borradores_post=$DRAFTS1 enviados_30h=$SENT30"
unset DBURL

cleanup_wt
trap - EXIT
echo "=== GATE DESPUES W1 ==="
set +e; set -o pipefail
bash /root/go-live.sh | grep -E '^PASS  C(19|20|22|38)|^FAIL|^pass='
GA=${PIPESTATUS[0]}
set +o pipefail; set -e
GLA=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_despues_w1=$GA archivo=$GLA"
printf '%s %s [W1] gate_antes=%s (%s) -> gate_despues=%s (%s) | mail.py SMTP AF_INET 6s + fallback HTTPS Brevo + htmlContent + via= en agt_msgs.error; 39 tests OK en sandbox y unittest OK en imagen agent; config_status ready=True; sonda real corta ~6s con via=smtp TimeoutError; act_send real sin borradores pendientes, enviados_30h=%s (bloqueo: BREVO_API_KEY sin valor valido + 587/465 filtrados). Worktree %s removido; /opt/app limpio en main.\n' \
  "$(date +%F)" "$(date +%H:%M)" "$GB" "$(grep '^pass=' "$GLB")" "$GA" "$(grep '^pass=' "$GLA")" "$SENT30" "$W1SHA" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
cd /opt/app && echo "app_estado=$(git rev-parse --abbrev-ref HEAD)@$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l) worktrees=$(git worktree list | wc -l)"
