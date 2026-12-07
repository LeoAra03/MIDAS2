set -Eeuo pipefail
echo "=== RAM y disco antes de evaluar W3 ==="
free -m
df -h / | tail -1
echo "=== Medir node:22-alpine + ghostscript + openssl + ca-certificates (contenedor efimero) ==="
timeout -k 3 120 docker run --rm --network bridge --entrypoint sh node:22-alpine -c '
  apk add --no-cache ghostscript openssl ca-certificates >/dev/null
  echo -n "total_mb_excl_proc_sys_dev="; du -xsm / 2>/dev/null | cut -f1
  du -xsm /usr /lib /etc /var /root /opt 2>/dev/null
  node -v; gs --version; openssl version
  apk info -v ghostscript
  fc-list 2>/dev/null | head -3 || true
' 2>&1 | tail -20
echo "=== Imagen base alpine y bookworm en docker images ==="
docker images --format '{{.Repository}}:{{.Tag}} | {{.Size}}' | grep -E 'node:22|midas-api'
