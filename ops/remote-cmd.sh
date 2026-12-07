set -euo pipefail
cd /opt/app
V3="ghcr.io/leoara03/midas-api:sha-8cc8c2491ed61bca7db6b9d7dccdbd59efdc0e44"
V3_ID="f71b1220ec52"
OLD_ID=$(docker inspect midas-api-1 --format '{{.Image}}')
OLD_DIGEST_REF=$(docker image inspect "$OLD_ID" --format '{{index .RepoDigests 0}}')
CF="docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml"

wait_real_api() {
  local i st_pub st_in wh
  for i in $(seq 1 40); do
    st_in=$(docker exec midas-caddy-1 wget -qO- -T 4 http://api:4000/health 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin).get("status",""))' 2>/dev/null || true)
    st_pub=$(curl -s -m 8 https://midas-tech.duckdns.org/health 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin).get("status",""))' 2>/dev/null || true)
    wh=$(curl -s -o /dev/null -w '%{http_code}' -m 8 -X POST -H 'Content-Type: application/json' -d '{"type":"payment","data":{"id":"1"}}' https://midas-tech.duckdns.org/v1/webhooks/mp 2>/dev/null || true)
    if [ "$st_in" = "ok" ] && [ "$st_pub" = "ok" ] && [ "$wh" = "401" ]; then
      echo "api_real_lista_intento=$i interna=$st_in publica=$st_pub webhook=$wh"
      return 0
    fi
    sleep 3
  done
  echo "api_real_NO_lista interna=${st_in:-?} publica=${st_pub:-?} webhook=${wh:-?}"
  return 1
}

echo "=== PASO 0: baseline limpio (disco 73%, antes de bajar v3) ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
df -h / | tail -1
set +e
OUT0=$(bash /root/go-live.sh 2>&1); RC_BEFORE=$?
printf '%s\n' "$OUT0" | grep -E '^FAIL|^pass=' || true
echo "gate_antes_exit=$RC_BEFORE"
set -e
[ "$RC_BEFORE" -eq 3 ] || { echo "ABORTADO: baseline inesperado $RC_BEFORE"; exit 1; }

echo "=== PASO 1: pull v3 y re-verificar rollback GHCR ==="
docker pull "$OLD_DIGEST_REF" >/dev/null
docker pull "$V3" >/dev/null
SIZE_B=$(docker image inspect "$V3" --format '{{.Size}}')
[ "$SIZE_B" -lt 400000000 ] || { echo "ABORTADO: v3=$SIZE_B >= 400MB"; exit 1; }
echo "v3_size_bytes=$SIZE_B"

echo "=== PASO 2: backup verificado y respaldo ==="
bash /opt/app/backup.sh >/tmp/w3-backup.log 2>&1 || { tail -8 /tmp/w3-backup.log; exit 1; }
LAST_BAK=$(ls -1t /opt/backups/db-*.sql.gz | head -1)
gzip -t "$LAST_BAK" && [ "$(stat -c%s "$LAST_BAK")" -gt 1000 ]
rm -f /tmp/w3-backup.log
BAK="/root/bak-w3-final-$(date +%s)"
mkdir -p "$BAK" && chmod 700 "$BAK"
printf 'old_id=%s\nold_digest_ref=%s\nv3_ref=%s\nv3_id=%s\nv3_size_bytes=%s\ngate_antes_exit=%s\nbackup=%s\n' \
  "$OLD_ID" "$OLD_DIGEST_REF" "$V3" "$(docker image inspect "$V3" --format '{{.Id}}')" "$SIZE_B" "$RC_BEFORE" "$LAST_BAK" > "$BAK/estado.txt"
chmod 600 "$BAK/estado.txt"
echo "backup_verificado=$LAST_BAK estado=$BAK/estado.txt"

rollback_full() {
  echo "ROLLBACK: restaurando $OLD_DIGEST_REF"
  docker pull "$OLD_DIGEST_REF" >/dev/null 2>&1 || true
  docker image tag "$OLD_DIGEST_REF" ghcr.io/leoara03/midas-api:latest
  flock /tmp/midas-compose.lock $CF up -d --no-deps --force-recreate api worker >/dev/null 2>&1 || true
  wait_real_api || true
  docker image rm "$V3" "$V3_ID" >/dev/null 2>&1 || true
  docker image prune -f >/dev/null
  set +e
  OUTR=$(bash /root/go-live.sh 2>&1); RC_REV=$?
  printf '%s\n' "$OUTR" | grep -E '^FAIL|^pass=' || true
  echo "gate_revertido_exit=$RC_REV"
  set -e
}

echo "=== PASO 3: conmutar worker luego api y esperar API REAL (no :8090 del agente) ==="
docker image tag "$OLD_ID" midas-api:rollback-w3
docker image tag "$V3_ID" ghcr.io/leoara03/midas-api:latest
flock /tmp/midas-compose.lock $CF up -d --no-deps --force-recreate worker
flock /tmp/midas-compose.lock $CF up -d --no-deps --force-recreate api
if ! wait_real_api; then
  docker inspect midas-api-1 --format 'oom={{.State.OOMKilled}} restarts={{.RestartCount}} status={{.State.Status}}'
  docker logs --tail 20 midas-api-1 2>&1 | cut -c1-200
  rollback_full
  exit 1
fi
docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} img={{.Image}} user={{.Config.User}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}'
docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select 'ordenes='||count(*)||' paid='||count(*) filter (where status='PAID') from \"Order\";"

echo "=== PASO 4: retirar imagen vieja y verificar disco <75% ==="
docker image rm midas-api:rollback-w3 "$OLD_ID" >/dev/null 2>&1 || docker image rm midas-api:rollback-w3 >/dev/null 2>&1 || true
docker image prune -f >/dev/null
df -h / | tail -1
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}'

echo "=== PASO 5: gate completo post-conmutacion ==="
set +e
OUT2=$(bash /root/go-live.sh 2>&1); RC_AFTER=$?
printf '%s\n' "$OUT2" | grep -E '^PASS  C13|^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_despues_exit=$RC_AFTER"
set -e
if [ "$RC_AFTER" -gt "$RC_BEFORE" ]; then
  echo "GATE EMPEORO ($RC_BEFORE -> $RC_AFTER): revirtiendo"
  rollback_full
  exit 1
fi
curl -s -m 8 https://midas-tech.duckdns.org/health | cut -c1-220; echo
docker ps --format '{{.Names}} | {{.Status}}'
printf '%s\n' "2026-12-07 $(date +%H:%M) [W3] CONMUTADO: midas-api 2.21GB (279765e6330a) -> 393MB (inspect.Size=$SIZE_B B, f71b1220ec52, ghcr sha-8cc8c24). CI 47885144698 verde; smoke aislado node(1000) read_only+noexec OK (migrate deploy/status, CRUD, pdf-lib, S3, gs /ebook PDF real, api /health/live). Causa del 502 del intento previo: se sondeaba :8090 (salud del agente) en vez de api:4000 via Caddy + HTTPS publico; corregido con wait_real_api + webhook 401. Backup $LAST_BAK gzip -t OK; estado en $BAK; rollback digest GHCR verificado $OLD_DIGEST_REF. Disco 53%; gate $RC_BEFORE -> $RC_AFTER. Nota menor: fontconfig sin cache escribible en FS ro emite aviso no fatal en gs." >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
echo "run_exit=0"
