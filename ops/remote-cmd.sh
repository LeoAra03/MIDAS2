set -Eeuo pipefail
CAND="ghcr.io/leoara03/midas-api:sha-c4dcec77ea6c065eee6839e020e907884546ee24"
LATEST="ghcr.io/leoara03/midas-api:latest"
RBK="midas-api:rollback-pre-w3"
TENV=""
cleanup() {
  set +e
  docker rm -f midas-w3-api >/dev/null 2>&1
  [ -n "$TENV" ] && rm -f "$TENV"
  docker exec midas-postgres-1 psql -U filekit -d filekit -qc 'drop schema if exists w3check cascade;' >/dev/null 2>&1
}
trap cleanup EXIT

echo "=== 1. Pull artefacto CI y medir tamano en docker images ==="
timeout -k 5 240 docker pull "$CAND" 2>&1 | tail -4
NEW_ID=$(docker image inspect -f '{{.Id}}' "$CAND")
OLD_ID=$(docker image inspect -f '{{.Id}}' "$LATEST")
SZ_LINE=$(docker images --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.Size}}' | grep "sha-c4dcec77" | head -1)
echo "candidato=$SZ_LINE id=${NEW_ID#sha256:}"
echo "$SZ_LINE" | python3 -c '
import re, sys
size = sys.stdin.read().strip().split("|")[-1]
m = re.match(r"^([0-9.]+)\s*([kKmMgG]B|B)$", size)
if not m: raise SystemExit(f"formato tamano desconocido: {size}")
n, u = float(m.group(1)), m.group(2).upper()
mb = n * {"B": 1e-6, "KB": 1e-3, "MB": 1.0, "GB": 1000.0}[u]
print(f"size_mb_aprox={mb:.1f}")
if mb >= 400: raise SystemExit(f"ABORTADO antes de produccion: {size} >= 400 MB")
'

echo "=== 2. Runtime: no root, sin toolchain, sin next ==="
timeout -k 3 60 docker run --rm --network none --entrypoint sh "$CAND" -c '
  id; node -v; npm -v; gs --version; openssl version
  for b in gcc g++ cc make python3 git cargo rustc; do command -v "$b" >/dev/null && echo "TOOLCHAIN_PRESENTE=$b" && exit 1 || true; done
  [ ! -d /workspace/node_modules/next ] && echo "sin_next=OK"
  du -sm /workspace/node_modules
  find /workspace/node_modules -name "*engine*linux-musl*" -exec ls -lh {} \; | awk "{print \$5, \$9}"
'

echo "=== 3. Prisma migrate deploy + status + CRUD en schema w3check ==="
TENV=$(mktemp /tmp/w3-env.XXXXXX); chmod 600 "$TENV"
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
timeout -k 3 90 docker run --rm --network midas_private --env-file "$TENV" --read-only --tmpfs /tmp:size=48m \
  --entrypoint sh "$CAND" -c 'npx prisma migrate deploy && npx prisma migrate status' 2>&1 | tail -8
timeout -k 3 60 docker run --rm --network midas_private --env-file "$TENV" --read-only --tmpfs /tmp:size=48m \
  --entrypoint node "$CAND" --input-type=module -e '
    import { PrismaClient } from "@prisma/client";
    const p = new PrismaClient();
    const ref = "W3-CHECK-" + Date.now();
    await p.order.create({ data: { publicRef: ref, plan: "p05", maxFiles: 20, priceClp: 4990, priceUsd: 5, expiresAt: new Date(Date.now()+3600e3) } });
    const got = await p.order.findUnique({ where: { publicRef: ref }, select: { publicRef: true, priceUsd: true } });
    await p.order.delete({ where: { publicRef: ref } });
    await p.$disconnect();
    console.log("prisma_crud=OK", JSON.stringify(got));
  '

echo "=== 4. Compresion real PDF con flags exactos de worker.ts ==="
timeout -k 3 60 docker run --rm --network none --read-only --tmpfs /tmp:size=48m --entrypoint node "$CAND" --input-type=module -e '
  import { PDFDocument, StandardFonts } from "pdf-lib";
  import { writeFile, readFile } from "node:fs/promises";
  import { execFile } from "node:child_process";
  import { promisify } from "node:util";
  const run = promisify(execFile);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText("MIDAS W3 compresión real — pág. " + (i + 1) + " " + "texto ".repeat(50), { x: 40, y: 760, size: 10, font });
  }
  const bytes = Buffer.from(await doc.save());
  await writeFile("/tmp/in.pdf", bytes);
  await run("gs", ["-dSAFER","-dBufferSpace=2000000","-dMaxBitmap=100000000","-dBATCH","-dNOPAUSE","-dQUIET","-sDEVICE=pdfwrite","-dCompatibilityLevel=1.5","-dPDFSETTINGS=/ebook","-dDetectDuplicateImages=true","-dCompressFonts=true","-dSubsetFonts=true","-sOutputFile=/tmp/out.pdf","/tmp/in.pdf"]);
  const out = await readFile("/tmp/out.pdf");
  const loaded = await PDFDocument.load(out);
  if (out.subarray(0,5).toString() !== "%PDF-" || loaded.getPageCount() !== 3) throw new Error("salida invalida");
  console.log(`gs_roundtrip=OK in=${bytes.length}B out=${out.length}B pages=${loaded.getPageCount()}`);
'

echo "=== 5. /health efimero read_only + cap_drop ALL ==="
docker run -d --name midas-w3-api --network midas_private --env-file "$TENV" \
  --read-only --tmpfs /tmp:size=48m,noexec,nosuid,nodev --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 180m --entrypoint sh "$CAND" -c "npx prisma migrate deploy && npm run api" >/dev/null
HOK=0
for i in $(seq 1 24); do
  HJ=$(docker exec midas-w3-api wget -qO- -T 5 http://127.0.0.1:4000/health 2>/dev/null || true)
  if echo "$HJ" | grep -q '"status":"ok"' && echo "$HJ" | grep -q '"degraded":\[\]'; then HOK=1; break; fi
  sleep 3
done
echo "candidato_health=$HJ"
[ "$HOK" = "1" ] || { docker logs --tail 25 midas-w3-api 2>&1; exit 1; }
cleanup
trap - EXIT

echo "=== 6. Corte api+worker bajo lock con rollback automatico ==="
if [ "$OLD_ID" != "$NEW_ID" ]; then docker tag "$LATEST" "$RBK"; fi
docker tag "$CAND" "$LATEST"
DC=(docker compose --project-directory /opt/app --env-file /opt/app/.env.prod -f /opt/app/compose.prod.yaml -f /opt/app/compose.agent.yaml)
CUTOVER_OK=0
rollback() {
  if [ "$CUTOVER_OK" != "1" ] && docker image inspect "$RBK" >/dev/null 2>&1; then
    echo "ROLLBACK: restaurando imagen previa en api+worker"
    docker tag "$RBK" "$LATEST"
    "${DC[@]}" up -d --no-deps --force-recreate api worker || true
  fi
}
trap rollback EXIT
flock -w 90 /tmp/midas-compose.lock "${DC[@]}" up -d --no-deps --force-recreate api worker
for i in $(seq 1 36); do
  AI=$(docker inspect -f '{{.Image}}' midas-api-1 2>/dev/null || echo "")
  WI=$(docker inspect -f '{{.Image}}' midas-worker-1 2>/dev/null || echo "")
  PH=$(curl -s -m 6 https://midas-tech.duckdns.org/health || true)
  WR=$(docker logs --tail 20 midas-worker-1 2>&1 | grep -c 'worker_ready' || true)
  if [ "$AI" = "$NEW_ID" ] && [ "$WI" = "$NEW_ID" ] && echo "$PH" | grep -q '"status":"ok"' && echo "$PH" | grep -q '"degraded":\[\]' && [ "$WR" -ge 1 ]; then
    CUTOVER_OK=1; echo "cutover=OK intento=$i"; break
  fi
  sleep 4
done
[ "$CUTOVER_OK" = "1" ] || { docker logs --tail 20 midas-api-1 2>&1; exit 1; }
trap - EXIT
echo "prod_health=$(curl -s -m 8 https://midas-tech.duckdns.org/health)"

echo "=== 7. Retirar imagen vieja ya sin contenedores ==="
docker image rm "$RBK" >/dev/null 2>&1 || true
if [ "$OLD_ID" != "$NEW_ID" ]; then docker image rm "$OLD_ID" >/dev/null 2>&1 || true; fi
docker image prune -f >/dev/null 2>&1 || true
docker images -a --format '{{.ID}} | {{.Repository}}:{{.Tag}} | {{.Size}}'
df -h / | tail -1
echo "disco_pct=$(df --output=pcent / | tail -1 | tr -dc '0-9')"
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'

echo "=== 8. GATE DESPUES W3 ==="
set +e; set -o pipefail
bash /root/go-live.sh | grep -E '^PASS  C(07|12|25|32|33)|^FAIL|^pass='
GA=${PIPESTATUS[0]}
set +o pipefail; set -e
GLA=$(ls -1t /root/GO-LIVE-*.txt | head -1)
echo "gate_despues_w3=$GA archivo=$GLA"
printf '%s %s [W3] gate_antes=4 (incl. C25 76%% por bases de medicion) -> gate_despues=%s (%s) | server.Dockerfile multi-stage Alpine 3.21 Node22+GS+Prisma --omit=dev sin toolchain USER node; CI 47875529566 E2E OK y GHCR sha-c4dcec77 publicado (run 47877699779); tamano %s (<400MB); smoke migrate deploy/status + CRUD Prisma + gs /ebook + /health read_only OK; api+worker conmutados a %s; disco=%s%%. Sigue bloqueo correo (C19/C22/C38).\n' \
  "$(date +%F)" "$(date +%H:%M)" "$GA" "$(grep '^pass=' "$GLA")" "${SZ_LINE##*|}" "${NEW_ID:7:12}" "$(df --output=pcent / | tail -1 | tr -dc '0-9')" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
cd /opt/app && echo "app_estado=$(git rev-parse --abbrev-ref HEAD)@$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
