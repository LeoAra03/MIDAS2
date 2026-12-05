set -e
echo "--- /opt/site* ---"
ls -ld /opt/site /opt/site.prev.* /opt/site.new.* 2>/dev/null || true
echo "--- /opt/app HEAD y status ---"
cd /opt/app && git log --oneline -1 && git status --short --untracked-files=no || true
echo "--- docker ps -a ---"
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}}'
echo "--- ultimos /root/bak-* ---"
ls -1td /root/bak-* | head -3
echo "--- ESTADO.txt (si existe) ---"
[ -f /root/ESTADO.txt ] && head -12 /root/ESTADO.txt || echo "sin ESTADO.txt"
echo "--- /opt/midas-caddy ---"
ls -la /opt/midas-caddy 2>/dev/null || true
echo "--- free -m / df ---"
free -m | head -2
df -h / | tail -1
echo "--- LLM_BASE_URL host (sin claves) ---"
python3 - <<'PY'
from urllib.parse import urlparse
for line in open('/opt/app/.env.prod'):
    if line.startswith('LLM_BASE_URL='):
        v = line.split('=',1)[1].strip().strip('"')
        print('LLM_BASE_URL host:', urlparse(v).hostname or ('vacío' if not v else 'no-url'), 'lleno=' + str(bool(v)))
    if line.startswith('LLM_API_KEY='):
        v = line.split('=',1)[1].strip().strip('"')
        print('LLM_API_KEY lleno=', bool(v))
PY
