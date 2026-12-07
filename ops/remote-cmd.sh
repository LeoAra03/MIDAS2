set -Eeuo pipefail
echo "=== Liberar cache BuildKit restante (mismo criterio que cron de apply.sh: builder prune -af) ==="
df -h / | tail -1
docker builder prune -af 2>&1 | tail -4
docker system df
df -h / | tail -1
echo "disco_pct=$(df --output=pcent / | tail -1 | tr -dc '0-9')"
docker ps --format '{{.Names}} | {{.Status}}'
curl -s -o /dev/null -w 'home_http=%{http_code}\n' -m 10 https://midas-tech.duckdns.org/
