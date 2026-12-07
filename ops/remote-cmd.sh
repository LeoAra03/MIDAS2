set -euo pipefail
cd /opt/app

echo "=== PASO 1: diagnostico contenedores, OOM, redes y RAM ==="
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}}'
docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} img={{.Image}} status={{.State.Status}} running={{.State.Running}} oom={{.State.OOMKilled}} exit={{.State.ExitCode}} restarts={{.RestartCount}} started={{.State.StartedAt}} ip_priv={{index .NetworkSettings.Networks "midas_private" "IPAddress"}}'
free -m
df -h / | tail -1
docker network inspect midas_private --format '{{range $k,$v := .Containers}}{{$v.Name}}={{$v.IPv4Address}} {{end}}'
echo "--- logs api (25) ---"
docker logs --tail 25 midas-api-1 2>&1 | sed -E 's/(xkeysib|xsmtpsib|APP_USR-|AKIA)[A-Za-z0-9_-]+/<redactado>/g' | cut -c1-220
echo "--- logs worker (12) ---"
docker logs --tail 12 midas-worker-1 2>&1 | cut -c1-220
echo "--- logs caddy (12) ---"
docker logs --tail 12 midas-caddy-1 2>&1 | cut -c1-220

echo "=== PASO 2: esperar api real via red privada y Caddy publico ==="
for i in $(seq 1 30); do
  IN=$(docker exec midas-caddy-1 wget -qO- -T 4 http://api:4000/health 2>/dev/null || true)
  PUB=$(curl -s -m 8 https://midas-tech.duckdns.org/health 2>/dev/null || true)
  if [ -n "$IN" ] && [ -n "$PUB" ]; then break; fi
  sleep 3
done
echo "desde_caddy_api4000=$(printf '%s' "${IN:-}" | cut -c1-220)"
echo "local_8090=$(curl -s -m 5 http://127.0.0.1:8090/health 2>/dev/null | cut -c1-180)"
echo "local_443_host=$(curl -sk -m 8 -H 'Host: midas-tech.duckdns.org' https://127.0.0.1/health | cut -c1-220)"
echo "publico=$(printf '%s' "${PUB:-}" | cut -c1-220)"
echo "dns_publico=$(getent ahostsv4 midas-tech.duckdns.org | head -2 | awk '{print $1}' | tr '\n' ' ')"
echo "webhook_code=$(curl -s -o /dev/null -w '%{http_code}' -m 10 -X POST -H 'Content-Type: application/json' -d '{"type":"payment","data":{"id":"1"}}' https://midas-tech.duckdns.org/v1/webhooks/mp)"

echo "=== PASO 3: liberar imagen inactiva para C25 <75% ==="
ACTIVE=$(docker inspect midas-api-1 --format '{{.Image}}')
echo "activa=$ACTIVE"
docker image rm ghcr.io/leoara03/midas-api:sha-8cc8c2491ed61bca7db6b9d7dccdbd59efdc0e44 f71b1220ec52 >/dev/null 2>&1 || true
docker image prune -f >/dev/null
df -h / | tail -1
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}'

echo "=== PASO 4: gate de estabilizacion ==="
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_estabilizado_exit=$RC"
set -e
printf '%s\n' "2026-12-07 $(date +%H:%M) [W3-INTENTO] Conmutacion a f71b1220ec52 (393MB) paso smoke aislado (gs /ebook PDF real + api read_only + migrate + CRUD) y backup db-2026-12-07-180840.sql.gz OK, pero gate publico dio 502 (C07/C08/C09) tras recrear api; guarda revirtio a 279765e6330a y se estabilizo esperando Caddy->api:4000 y liberando imagen inactiva. Diagnostico: ver run actual. gate_estabilizado_exit=$RC" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
echo "run_exit=0"
