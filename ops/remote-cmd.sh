set -Eeuo pipefail
CAND="ghcr.io/leoara03/midas-api:sha-c4dcec77ea6c065eee6839e020e907884546ee24"
echo "=== Archivos >1.5MB en node_modules y /usr ==="
timeout -k 3 60 docker run --rm --user 0 --network none --entrypoint sh "$CAND" -c '
  find /workspace/node_modules -type f -size +1536k -exec ls -l {} \; | awk "{printf \"%6.1fMB %s\n\", \$5/1048576, \$9}" | sort -rn | head -30
  echo "-- /usr/bin y /usr/lib/node_modules --"
  find /usr/bin /usr/lib /usr/share -maxdepth 3 -type f -size +3072k -exec ls -l {} \; 2>/dev/null | awk "{printf \"%6.1fMB %s\n\", \$5/1048576, \$9}" | sort -rn | head -15
  du -sm /workspace/node_modules/effect/dist/* /workspace/node_modules/prisma/* /workspace/node_modules/@prisma/* 2>/dev/null | sort -rn | head -15
  grep -o "effect/[A-Za-z/_-]*" /workspace/node_modules/@prisma/config/dist/index.js | sort -u | head -12
'

echo "=== Prueba de poda agresiva EN CONTENEDOR EFIMERO contra DB real (schema w3check) ==="
TENV=$(mktemp /tmp/w3-env.XXXXXX); chmod 600 "$TENV"
cleanup() {
  set +e
  docker rm -f midas-w3-prune >/dev/null 2>&1
  rm -f "$TENV"
  docker exec midas-postgres-1 psql -U filekit -d filekit -qc 'drop schema if exists w3check cascade;' >/dev/null 2>&1
}
trap cleanup EXIT
python3 - "$TENV" <<'PY'
from pathlib import Path
import re, sys
out = []
for line in Path("/opt/app/.env.prod").read_text().splitlines():
    if line.startswith("DATABASE_URL="):
        k, v = line.split("=", 1)
        v = re.sub(r"schema=[^&]*", "schema=w3check", v) if "schema=" in v else v + ("&" if "?" in v else "?") + "schema=w3check"
        line = f"{k}={v}"
    out.append(line)
Path(sys.argv[1]).write_text("\n".join(out) + "\n")
PY

PRUNE_SH='
set -eu
cd /workspace
du -sm node_modules
rm -rf node_modules/typescript \
  node_modules/prisma/prisma-client \
  node_modules/effect/dist/esm \
  node_modules/pdf-lib/dist
rm -f node_modules/prisma/libquery_engine-*.so.node \
  node_modules/@prisma/engines/libquery_engine-*.so.node \
  node_modules/@prisma/client/libquery_engine-*.so.node \
  node_modules/@prisma/client/runtime/libquery_engine-*.so.node \
  node_modules/@prisma/client/runtime/query_engine_bg.*.wasm-base64.js \
  node_modules/@prisma/client/runtime/query_engine_bg.*.wasm-base64.mjs \
  node_modules/@prisma/client/runtime/query_compiler_bg.*.wasm-base64.js \
  node_modules/@prisma/client/runtime/query_compiler_bg.*.wasm-base64.mjs \
  node_modules/prisma/build/query_engine_bg.*.wasm \
  node_modules/prisma/build/schema_engine_bg.wasm
echo -n "node_modules_tras_poda_mb="; du -sm node_modules | cut -f1
find node_modules -name "*engine*linux-musl*" -exec ls -lh {} \; | awk "{print \$5, \$9}"
npx prisma migrate deploy
npx prisma migrate status
node --input-type=module -e "
  import { PrismaClient } from \"@prisma/client\";
  const p = new PrismaClient();
  const ref = \"W3-PRUNE-\" + Date.now();
  await p.order.create({ data: { publicRef: ref, plan: \"p05\", maxFiles: 20, priceClp: 4990, priceUsd: 5, expiresAt: new Date(Date.now()+3600e3) } });
  const got = await p.order.findUnique({ where: { publicRef: ref }, select: { publicRef: true, priceUsd: true } });
  await p.order.delete({ where: { publicRef: ref } });
  await p.\$disconnect();
  console.log(\"crud_tras_poda=OK\", JSON.stringify(got));
"
'
timeout -k 3 120 docker run --rm --network midas_private --env-file "$TENV" --user 0 --entrypoint sh "$CAND" -c "$PRUNE_SH" 2>&1 | tail -20
echo "prueba_poda_rc=$?"
cleanup
trap - EXIT
