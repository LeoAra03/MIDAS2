set -e
cd /opt/app
git config core.fileMode false
echo "git_dirty_tracked=$(git status --porcelain --untracked-files=no | wc -l)"
docker rm -f midas-web-1 >/dev/null 2>&1 || true
docker image prune -af >/dev/null 2>&1 || true
echo -n "disco_tras_prune="; df --output=pcent / | tail -1 | tr -d ' '; echo

echo "=== apply.sh ==="
bash deploy/vps/apply.sh 2>&1 | tail -35

echo "=== F7: /root/ESTADO.txt ==="
cat /root/ESTADO.txt
echo "=== F7: BITACORA tail ==="
tail -n 8 /root/BITACORA.md
echo "=== F7: HTTP headers dominio activo ==="
curl -sI -m 12 https://midas-leoara.duckdns.org/ | grep -iE '^HTTP/|strict-transport|content-security|x-content-type|x-frame'
echo "=== F7: /health público ==="
curl -s -m 15 https://midas-leoara.duckdns.org/health; echo
echo "=== F7: midas-tech (esperado: NO apunta al VPS todavía) ==="
echo -n "midas-tech A="; dig +short midas-tech.duckdns.org @1.1.1.1 | tr '\n' ' '; echo
echo "=== F7: /v1/products resumen (9 planes + medios, sin links) ==="
curl -s -m 10 https://midas-leoara.duckdns.org/v1/products | python3 -c '
import sys, json
d = json.load(sys.stdin)
print("planes:", [(p["key"], p["usd"], p["clp"], p["totalUpfront"]) for p in d["products"]])
print("capabilities:", d["payments"]["plans"])
print("supportEmail_publicado:", bool(d["payments"].get("supportEmail")), "opsConfigured:", d["payments"].get("opsConfigured"))
'
echo "=== crontab root reconciliado ==="
crontab -l 2>/dev/null || echo "(vacío)"
echo "=== /etc/cron.d/midas-ops ==="
cat /etc/cron.d/midas-ops
