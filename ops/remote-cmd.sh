set -e
cd /opt/app
chmod 755 backup.sh watch.sh deploy/vps/*.sh
echo "--- git status versionados ---"
git status --short --untracked-files=no || true
echo "--- sites.caddy ---"
cat /opt/midas-caddy/sites.caddy
echo "--- docker compose pull api worker ---"
docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml pull api worker 2>&1 | tail -12 || echo "PULL_FALLÓ (se intenta con local)"
echo "--- docker compose up -d --remove-orphans (intento único diagnóstico) ---"
if ! docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --remove-orphans 2>&1 | tail -35; then
  echo "UP_FALLÓ -> rollback de /opt/site desde /opt/site.prev.1796444715"
  if [ -d /opt/site.prev.1796444715 ]; then
    mv /opt/site /opt/site.failed.$(date +%s)
    mv /opt/site.prev.1796444715 /opt/site
    echo "ROLLBACK_SITE_OK"
  fi
  exit 1
fi
echo "UP_OK"
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'
