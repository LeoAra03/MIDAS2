set -Eeuo pipefail
echo "=== GATE ANTES W3 ==="
set +e; set -o pipefail
bash /root/go-live.sh | grep -E '^FAIL|^pass='
GB=${PIPESTATUS[0]}
set +o pipefail; set -e
GLB=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_antes_w3=$GB archivo=$GLB"

WT=/opt/app-wo-w3
IMG=midas-api:w3-candidate
TENV=""
cleanup() {
  set +e
  docker rm -f midas-w3-api >/dev/null 2>&1
  [ -n "$TENV" ] && rm -f "$TENV"
  docker exec midas-postgres-1 psql -U filekit -d filekit -qc 'drop schema if exists w3check cascade;' >/dev/null 2>&1
  cd /opt/app && git worktree remove --force "$WT" >/dev/null 2>&1 || rm -rf "$WT"
  git worktree prune
}
trap cleanup EXIT
cleanup
set -e
cd /opt/app
git fetch -q origin arena/a52225e6-midas2
W3SHA=$(git rev-parse FETCH_HEAD)
git worktree add --detach "$WT" "$W3SHA" >/dev/null
echo "worktree_w3=$W3SHA"
df -h / | tail -1

echo "=== 1. Build candidato multi-stage ==="
timeout -k 5 700 docker build --progress=plain -f "$WT/server.Dockerfile" -t "$IMG" "$WT" > /tmp/w3-build.log 2>&1 || { tail -35 /tmp/w3-build.log; exit 1; }
tail -12 /tmp/w3-build.log
docker images --format '{{.Repository}}:{{.Tag}} | {{.ID}} | {{.Size}}' | grep -E 'w3-candidate|midas-api'

echo "=== 2. Inspeccion runtime: no root, sin toolchain, versiones ==="
timeout -k 3 60 docker run --rm --network none --entrypoint sh "$IMG" -c '
  id; node -v; npm -v; gs --version; openssl version
  for b in gcc g++ cc make python3 git cargo rustc; do command -v "$b" >/dev/null && echo "TOOLCHAIN_PRESENTE=$b" && exit 1 || true; done
  [ ! -d /workspace/node_modules/next ] && echo "sin_next=OK"
  du -sm /workspace/node_modules
  ls /workspace/node_modules/.prisma/client/libquery_engine-*.so.node | sed "s#.*/##"
  ls /workspace/node_modules/@prisma/engines/*engine* 2>/dev/null | sed "s#.*/##" || true
'

echo "=== 3. Prisma migrate deploy + CRUD en schema aislado w3check ==="
TENV=$(mktemp /tmp/w3-env.XXXXXX); chmod 600 "$TENV"
python3 - "$TENV" <<'PY'
from pathlib import Path
import sys
lines = Path("/opt/app/.env.prod").read_text().splitlines()
out = []
for line in lines:
    if line.startswith("DATABASE_URL="):
        k, v = line.split("=", 1)
        if "schema=" in v:
            import re
            v = re.sub(r"schema=[^&]*", "schema=w3check", v)
        else:
            v += ("&" if "?" in v else "?") + "schema=w3check"
        line = f"{k}={v}"
    out.append(line)
Path(sys.argv[1]).write_text("\n".join(out) + "\n")
PY
timeout -k 3 90 docker run --rm --network midas_private --env-file "$TENV" --read-only --tmpfs /tmp:size=48m \
  --entrypoint sh "$IMG" -c 'npx prisma migrate deploy && npx prisma migrate status' 2>&1 | tail -10
timeout -k 3 60 docker run --rm --network midas_private --env-file "$TENV" --read-only --tmpfs /tmp:size=48m \
  --entrypoint node "$IMG" --input-type=module -e '
    import { PrismaClient } from "@prisma/client";
    const p = new PrismaClient();
    const ref = "W3-CHECK-" + Date.now();
    const exp = new Date(Date.now() + 3600e3);
    await p.order.create({ data: { publicRef: ref, plan: "p05", maxFiles: 20, priceClp: 4990, priceUsd: 5, expiresAt: exp } });
    const got = await p.order.findUnique({ where: { publicRef: ref }, select: { publicRef: true, priceUsd: true } });
    await p.order.delete({ where: { publicRef: ref } });
    await p.$disconnect();
    console.log("prisma_crud=OK", JSON.stringify(got));
  '

echo "=== 4. Compresion real PDF con pdf-lib + flags exactos de worker.ts ==="
timeout -k 3 60 docker run --rm --network none --read-only --tmpfs /tmp:size=48m --entrypoint node "$IMG" --input-type=module -e '
  import { PDFDocument, StandardFonts } from "pdf-lib";
  import { writeFile, readFile } from "node:fs/promises";
  import { execFile } from "node:child_process";
  import { promisify } from "node:util";
  const run = promisify(execFile);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText("MIDAS W3 compresión real en Alpine — página " + (i + 1) + " " + "texto de prueba ".repeat(40), { x: 40, y: 760, size: 10, font });
  }
  const bytes = Buffer.from(await doc.save());
  await writeFile("/tmp/in.pdf", bytes);
  await run("gs", ["-dSAFER","-dBufferSpace=2000000","-dMaxBitmap=100000000","-dBATCH","-dNOPAUSE","-dQUIET","-sDEVICE=pdfwrite","-dCompatibilityLevel=1.5","-dPDFSETTINGS=/ebook","-dDetectDuplicateImages=true","-dCompressFonts=true","-dSubsetFonts=true","-sOutputFile=/tmp/out.pdf","/tmp/in.pdf"]);
  const out = await readFile("/tmp/out.pdf");
  const loaded = await PDFDocument.load(out);
  if (out.subarray(0,5).toString() !== "%PDF-" || loaded.getPageCount() !== 3) throw new Error("salida invalida");
  console.log(`gs_roundtrip=OK in=${bytes.length}B out=${out.length}B pages=${loaded.getPageCount()}`);
'

echo "=== 5. /health real del candidato (read_only + cap_drop ALL como prod) ==="
docker run -d --name midas-w3-api --network midas_private --env-file "$TENV" \
  --read-only --tmpfs /tmp:size=48m,noexec,nosuid,nodev --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 180m --entrypoint sh "$IMG" -c "npx prisma migrate deploy && npm run api" >/dev/null
HOK=0
for i in $(seq 1 24); do
  HJ=$(docker exec midas-w3-api wget -qO- -T 5 http://127.0.0.1:4000/health 2>/dev/null || true)
  if echo "$HJ" | grep -q '"status":"ok"' && echo "$HJ" | grep -q '"degraded":\[\]'; then HOK=1; break; fi
  sleep 3
done
echo "candidato_health=$HJ"
[ "$HOK" = "1" ] || { docker logs --tail 25 midas-w3-api 2>&1; exit 1; }
docker rm -f midas-w3-api >/dev/null
docker exec midas-postgres-1 psql -U filekit -d filekit -qc 'drop schema if exists w3check cascade;'
rm -f "$TENV"; TENV=""
echo "smoke_w3=OK"
