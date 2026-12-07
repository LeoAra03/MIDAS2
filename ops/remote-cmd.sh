set -Eeuo pipefail
IMG=ghcr.io/leoara03/midas-api:latest
echo "=== docker images y containerd ==="
docker images -a --format '{{.ID}} | {{.Repository}}:{{.Tag}} | {{.Size}}'
docker system df
df -h / | tail -1
echo "=== history de midas-api ==="
docker history --no-trunc --format '{{.Size}}\t{{.CreatedBy}}' "$IMG" | cut -c1-170 | head -25
echo "=== Uso real dentro de la imagen (sin arrancar red ni env) ==="
timeout -k 3 60 docker run --rm --network none --entrypoint sh "$IMG" -c '
  echo "-- / y /usr --"; du -xsm /workspace /usr /lib /opt /root /home 2>/dev/null
  echo "-- /workspace/node_modules top --"; du -xsm /workspace/node_modules/* /workspace/node_modules/@*/* /workspace/node_modules/.prisma 2>/dev/null | sort -rn | head -22
  echo "-- /usr top --"; du -xsm /usr/* 2>/dev/null | sort -rn | head -8
  echo "-- dpkg grandes --"; dpkg-query -W -f="\${Installed-Size}\t\${Package}\n" 2>/dev/null | sort -rn | head -18
  echo "-- prisma engines --"; find /workspace/node_modules -maxdepth 4 -type f \( -name "*engine*" -o -name "libquery*" \) -exec ls -lh {} \; 2>/dev/null | awk "{print \$5, \$9}" | head -12
  echo "-- user / gs / node --"; id; node -v; gs --version; cat /etc/os-release | head -2
'
echo "=== paquetes candidatos en bookworm-slim (tamaños) ==="
docker run --rm --network none --entrypoint sh node:22-bookworm-slim -c 'du -xsm /usr /lib 2>/dev/null' 2>&1 || echo "node:22-bookworm-slim no esta en cache local"
