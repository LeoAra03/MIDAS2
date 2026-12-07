set -Eeuo pipefail
echo "=== Antes de limpieza dirigida ==="
df -h / | tail -1
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'
USED_IMGS=$(docker ps -a --format '{{.Image}}' | sort -u | tr '\n' ' ')
echo "imagenes_en_uso=$USED_IMGS"

echo "=== 1. Limpiar cache BuildKit del intento fallido y log temporal ==="
docker builder prune -f 2>&1 | tail -3 || true
rm -f /tmp/w3-build.log
docker image rm -f midas-api:w3-candidate >/dev/null 2>&1 || true

echo "=== 2. Quitar imagenes huérfanas/sin contenedor (dirigido por ID/repo) ==="
for ref in 6259042486d6 node:22-bookworm-slim node:22-alpine debian:bookworm-slim alpine:3.21; do
  INUSE=$(docker ps -a --filter "ancestor=$ref" --format '{{.Names}}' | tr '\n' ' ')
  if [ -z "$INUSE" ]; then
    docker image rm "$ref" 2>&1 | tail -3 || true
  else
    echo "conservada $ref (en uso por: $INUSE)"
  fi
done
# Cualquier <none>:<none> restante sin contenedores (equivalente a `image prune -f`, nunca -a)
docker image prune -f 2>&1 | tail -3 || true

echo "=== Despues ==="
df -h / | tail -1
echo "disco_pct=$(df --output=pcent / | tail -1 | tr -dc '0-9')"
docker images -a --format '{{.ID}} | {{.Repository}}:{{.Tag}} | {{.Size}}'
docker system df
free -m | head -2
curl -s -m 10 https://midas-tech.duckdns.org/health | head -c 220; echo
docker ps --format '{{.Names}} | {{.Status}}'
