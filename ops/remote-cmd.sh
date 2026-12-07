set -uo pipefail
cd /opt/app
echo "=== Version compose ==="
docker compose version
echo "=== config -q solo compose.agent.yaml (actual) ==="
docker compose --env-file .env.prod -f compose.agent.yaml config -q 2>&1; echo "rc_solo=$?"
echo "--- config (sin secretos: solo servicios/redes/depends_on) ---"
docker compose --env-file .env.prod -f compose.agent.yaml config 2>&1 | grep -vE ':[[:space:]]+[A-Za-z0-9_+/=.-]{12,}$' | head -60 || true
echo "=== config -q combinado actual ==="
docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml config -q 2>&1; echo "rc_comb=$?"
echo "=== Redes existentes y labels de proyecto ==="
docker network ls --format '{{.Name}} | {{.Driver}}' | grep midas
docker ps --format '{{.Names}}' | while read -r c; do
  docker inspect "$c" --format '{{.Name}} project={{index .Config.Labels "com.docker.compose.project"}} svc={{index .Config.Labels "com.docker.compose.service"}} cfg={{index .Config.Labels "com.docker.compose.project.config_files"}}'
done
echo "=== Redes declaradas en redes docker ==="
for n in midas_private midas_public; do docker network inspect "$n" --format '{{.Name}} external_label={{index .Labels "com.docker.compose.network"}} containers={{len .Containers}}'; done
