set -Eeuo pipefail
OLD="ghcr.io/leoara03/midas-api:sha-c4dcec77ea6c065eee6839e020e907884546ee24"
echo "=== Desglose /usr del candidato v1 antes de retirarlo ==="
timeout -k 3 40 docker run --rm --user 0 --network none --entrypoint sh "$OLD" -c '
  du -sm /usr/share/* /usr/lib/node_modules/* /usr/lib/* 2>/dev/null | sort -rn | head -14
  find /workspace/node_modules -type f | wc -l
' || true
INUSE=$(docker ps -a --filter "ancestor=$OLD" --format '{{.Names}}')
[ -z "$INUSE" ] && docker image rm "$OLD" >/dev/null 2>&1 || true
docker image prune -f >/dev/null 2>&1 || true
df -h / | tail -1
docker system df
