set -Eeuo pipefail
CAND="ghcr.io/leoara03/midas-api:sha-c4dcec77ea6c065eee6839e020e907884546ee24"
df -h / | tail -1
echo "=== history candidato 535MB ==="
docker history --format '{{.Size}} | {{.CreatedBy}}' "$CAND" | cut -c1-150
echo "=== du real como root dentro del candidato ==="
timeout -k 3 60 docker run --rm --user 0 --network none --entrypoint sh "$CAND" -c '
  du -xsm / 2>/dev/null
  du -xsm /usr /lib /var /etc /opt /workspace /workspace/node_modules 2>/dev/null
  echo "-- /usr y /lib --"; du -xsm /usr/* /usr/lib/* /lib/* 2>/dev/null | sort -rn | head -15
  echo "-- node_modules top --"; du -sm /workspace/node_modules/* /workspace/node_modules/@*/* /workspace/node_modules/.prisma 2>/dev/null | sort -rn | head -22
  echo "-- archivos >2MB en node_modules --"; find /workspace/node_modules -type f -size +2M -exec ls -l {} \; | awk "{printf \"%6.1fMB %s\n\", \$5/1048576, \$9}" | sort -rn | head -25
  echo "-- paquetes apk >3MB --"; awk "/^P:/{p=\$0}/^S:/{s=substr(\$0,3)+0; if(s>3145728) printf \"%6.1fMB %s\n\", s/1048576, substr(p,3)}" /lib/apk/db/installed | sort -rn | head -20
'
echo "=== system df tras pull ==="
docker system df
