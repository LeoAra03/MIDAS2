set -euo pipefail
cd /opt/app

echo "=== PASO 1: respaldo y ajuste fino F0 de /root/go-live.sh ==="
echo "pre: rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
BAK="/root/bak-f0-fine-$(date +%s)"
mkdir -p "$BAK" && chmod 700 "$BAK"
cp -a /root/go-live.sh "$BAK/go-live.sh"
sed -n '54,62p' /root/go-live.sh
echo "---"
sed -n '80,99p' /root/go-live.sh
python3 - <<'PY'
from pathlib import Path
p = Path("/root/go-live.sh")
s = p.read_text()
old_c19 = """BK=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | cut -d= -f2-); BC=$(curl -s -o /dev/null -w '%{http_code}' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account); [ "$BC" = "200" ] && p C19 "API Brevo 200" || f C19 "API Brevo HTTP $BC" """.rstrip()
new_c19 = """BK=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | tail -1 | cut -d= -f2- | tr -d '"'"'"' \\r'); if [ -z "$BK" ]; then f C19 "BREVO_API_KEY vacia en .env.prod (clave vacia o invalida)"; else BC=$(curl -s -o /dev/null -w '%{http_code}' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account); if [ "$BC" = "200" ]; then p C19 "API Brevo 200"; elif [ "$BC" = "401" ]; then f C19 "API Brevo HTTP 401 (clave vacia o invalida)"; else f C19 "API Brevo HTTP $BC"; fi; fi; unset BK"""
if old_c19 in s:
    s = s.replace(old_c19, new_c19, 1)
    print("patch C19: aplicado")
else:
    print("patch C19: patron exacto no encontrado, se revisa linea")
s = s.replace(
    "for kk in p05:5 p29:29 p49:49 p79:79; do",
    "for kk in p05:5 p29:29 p49:49 p79:79 p120:120 p190:190 p350:350 p450:450 p690:690; do",
    1,
)
s = s.replace('curl -s -m 15 "https://$DOM/v1/orders/status?ref=$REF"', 'curl -sL -m 15 "https://$DOM/v1/orders/status?ref=$REF"')
s = s.replace('curl -s -m 10 -H "x-job-token: $JT" https://$DOM/v1/jobs/$JID', 'curl -sL -m 10 -H "x-job-token: $JT" https://$DOM/v1/jobs/$JID')
s = s.replace('curl -s -m 15 -H "x-job-token: $JT" https://$DOM/v1/jobs/$JID', 'curl -sL -m 15 -H "x-job-token: $JT" https://$DOM/v1/jobs/$JID')
p.write_text(s)
PY
chmod 700 /root/go-live.sh
bash -n /root/go-live.sh && echo "bash_n=OK"
grep -n -E 'C19|for kk in|curl -sL' /root/go-live.sh

echo "=== PASO 2: gate completo tras devolver /opt/app a main ==="
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^PASS  C13|^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_exit=$RC"
set -e

echo "=== PASO 3: medicion exacta candidato W3-v2 en containerd (sin ejecutar api) ==="
IMG="ghcr.io/leoara03/midas-api:sha-7c03da4d8cf603844891ea4ac51dea6e75baafd6"
if docker pull "$IMG" >/dev/null; then
  docker images --no-trunc --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}' | grep -E 'midas-api'
  docker image inspect "$IMG" --format 'inspect_Size_bytes={{.Size}}'
  docker history --no-trunc --format '{{.Size}} | {{.CreatedBy}}' "$IMG" | cut -c1-180
  docker run --rm --user 0 --entrypoint sh "$IMG" -c '
    echo "du_sk_total: $(du -skx / | tail -1)"
    du -skx /workspace/node_modules /usr /lib 2>/dev/null
    echo "--- top node_modules (kB) ---"
    du -sk /workspace/node_modules/.prisma /workspace/node_modules/.prisma/* /workspace/node_modules/* /workspace/node_modules/@*/* 2>/dev/null | sort -rn | head -25
    echo "--- archivos >4MB (kB) ---"
    find / -xdev -type f -size +4096k -exec ls -lk {} + 2>/dev/null | sort -k5 -rn | head -25
  '
  docker rmi "$IMG" >/dev/null && echo "v2_eliminado=OK"
else
  echo "pull_v2=fallo"
fi
df -h / | tail -1
echo "run_exit=0"
