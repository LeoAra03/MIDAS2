set -euo pipefail
cd /opt/app
cat > /opt/midas-caddy/sites.caddy <<'EOF'
midas-leoara.duckdns.org {
	import midas_site
}
EOF
chmod 644 /opt/midas-caddy/sites.caddy
echo "--- validar Caddy con dominio literal ---"
docker run --rm -v /opt/app/Caddyfile:/etc/caddy/Caddyfile:ro -v /opt/midas-caddy:/etc/caddy/conf.d:ro caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | grep -E 'Valid|error' || true
docker run --rm -v /opt/app/Caddyfile:/etc/caddy/Caddyfile:ro -v /opt/midas-caddy:/etc/caddy/conf.d:ro caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1
docker restart midas-caddy-1 >/dev/null
sleep 6
docker ps --format '{{.Names}} | {{.Status}}'
echo "--- verificación inmediata sitio ---"
curl -sI -m 12 https://midas-leoara.duckdns.org/ | grep -iE '^HTTP/|strict-transport|content-security|x-content-type|x-frame'
curl -s -m 15 https://midas-leoara.duckdns.org/health; echo
