set -euo pipefail
cd /opt/app
V3="ghcr.io/leoara03/midas-api:sha-8cc8c2491ed61bca7db6b9d7dccdbd59efdc0e44"
V3_ID="f71b1220ec52"
OLD_ID=$(docker inspect midas-api-1 --format '{{.Image}}')
OLD_DIGEST_REF=$(docker image inspect "$OLD_ID" --format '{{index .RepoDigests 0}}')
CF="docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml"

echo "=== PASO 0: estado, disco actual, umbral C25 y verificacion de rollback en GHCR ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
df -h / | tail -1
grep -n 'C25' /root/go-live.sh
echo "old_id=$OLD_ID old_digest_ref=$OLD_DIGEST_REF"
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC_BEFORE=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=' || true
echo "gate_antes_exit=$RC_BEFORE"
set -e
if docker pull "$OLD_DIGEST_REF" >/tmp/w3-rollback-pull.log 2>&1; then
  tail -2 /tmp/w3-rollback-pull.log
  echo "rollback_ghcr_disponible=SI"
else
  echo "rollback_ghcr_disponible=NO"
  tail -3 /tmp/w3-rollback-pull.log
  echo "ABORTADO: sin rollback remoto verificable no se retira la imagen vieja con disco >75%"
  docker rmi "$V3" >/dev/null 2>&1 || true
  exit 1
fi
rm -f /tmp/w3-rollback-pull.log
if [ "$(docker image inspect "$V3" --format '{{.Size}}')" -ge 400000000 ]; then
  echo "ABORTADO: v3 >= 400 MB"
  exit 1
fi

echo "=== PASO 1: smoke PDF real con flags worker.ts + arranque api (node, read_only, noexec) ==="
TMPENV=$(mktemp /tmp/w3-v3-env.XXXXXX)
chmod 600 "$TMPENV"
cleanup_smoke() {
  rm -f "$TMPENV"
  docker exec midas-postgres-1 psql -U filekit -d filekit -qc "DROP SCHEMA IF EXISTS w3check CASCADE" >/dev/null 2>&1 || true
}
trap cleanup_smoke EXIT
python3 - "$TMPENV" <<'PY'
import sys, urllib.parse
out = []
for line in open("/opt/app/.env.prod"):
    line = line.rstrip("\r\n")
    if line.startswith("DATABASE_URL="):
        raw = line.split("=", 1)[1].strip().strip('"').strip("'")
        u = urllib.parse.urlsplit(raw)
        q = [(k, v) for k, v in urllib.parse.parse_qsl(u.query) if k != "schema"] + [("schema", "w3check")]
        line = "DATABASE_URL=" + urllib.parse.urlunsplit((u.scheme, u.netloc, u.path, urllib.parse.urlencode(q), u.fragment))
    elif line.startswith(("BREVO_", "GEMINI_API_KEY=", "MP_ACCESS_TOKEN=", "ALERT_EMAIL=", "OPS_EMAIL=")):
        continue
    out.append(line)
out += ["ALERT_EMAIL=", "CLEANUP_INTERVAL_MS=3600000"]
open(sys.argv[1], "w").write("\n".join(out) + "\n")
PY
docker run --rm --network midas_private --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:size=96m,noexec,nosuid,nodev --memory 200m --env-file "$TMPENV" \
  -e NODE_ENV=production -e NODE_OPTIONS=--max-old-space-size=112 -e PORT=4100 "$V3" \
  sh -c '
    set -e
    npx prisma migrate deploy >/dev/null && echo "migrate_deploy=OK"
    node --input-type=module -e "
      import { PDFDocument, StandardFonts, rgb } from \"pdf-lib\";
      import { execFileSync } from \"node:child_process\";
      import { readFileSync, writeFileSync } from \"node:fs\";
      const pdf = await PDFDocument.create();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      for (let i = 0; i < 6; i++) {
        const pg = pdf.addPage([595, 842]);
        pg.drawText(\"MIDAS W3 smoke \" + i + \" \".repeat(40), { x: 40, y: 760, size: 11, font, color: rgb(0.1, 0.2, 0.3) });
        pg.drawRectangle({ x: 50, y: 120, width: 480, height: 500, color: rgb(0.85, 0.9, 0.95) });
      }
      const input = Buffer.from(await pdf.save());
      writeFileSync(\"/tmp/in.pdf\", input);
      execFileSync(\"gs\", [\"-dSAFER\",\"-dBufferSpace=2000000\",\"-dMaxBitmap=100000000\",\"-dBATCH\",\"-dNOPAUSE\",\"-dQUIET\",\"-sDEVICE=pdfwrite\",\"-dCompatibilityLevel=1.5\",\"-dPDFSETTINGS=/ebook\",\"-dDetectDuplicateImages=true\",\"-dCompressFonts=true\",\"-dSubsetFonts=true\",\"-sOutputFile=/tmp/out.pdf\",\"/tmp/in.pdf\"], { timeout: 60000 });
      const out = readFileSync(\"/tmp/out.pdf\");
      const loaded = await PDFDocument.load(out);
      if (out.subarray(0,5).toString() !== \"%PDF-\" || loaded.getPageCount() !== 6) process.exit(1);
      console.log(\"gs_ebook_real_pdf=OK in=\" + input.length + \" out=\" + out.length + \" pages=\" + loaded.getPageCount());
    "
    (npm run api >/tmp/api-smoke.log 2>&1 &) 
    ok=0
    for i in $(seq 1 25); do
      if node -e "fetch(\"http://127.0.0.1:4100/health/live\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then ok=1; break; fi
      sleep 1
    done
    if [ "$ok" != "1" ]; then tail -20 /tmp/api-smoke.log; exit 1; fi
    node -e "fetch(\"http://127.0.0.1:4100/health\").then(r=>r.json()).then(j=>console.log(\"api_boot_health=\", j.status, \"db=\", j.checks?.db ?? j.db ?? \"n/d\"))"
    pkill -f "tsx server/api.ts" || true
  '
cleanup_smoke
trap - EXIT
echo "smoke_v3_completo=OK"

echo "=== PASO 2: backup verificado y respaldo de estado previo ==="
bash /opt/app/backup.sh >/tmp/w3-backup.log 2>&1 || { tail -10 /tmp/w3-backup.log; exit 1; }
LAST_BAK=$(ls -1t /opt/backups/db-*.sql.gz | head -1)
gzip -t "$LAST_BAK"
[ "$(stat -c%s "$LAST_BAK")" -gt 1000 ]
echo "backup_verificado=$LAST_BAK ($(stat -c%s "$LAST_BAK") bytes)"
rm -f /tmp/w3-backup.log
BAK="/root/bak-w3-$(date +%s)"
mkdir -p "$BAK" && chmod 700 "$BAK"
{
  echo "old_id=$OLD_ID"
  echo "old_digest_ref=$OLD_DIGEST_REF"
  echo "v3_ref=$V3"
  echo "v3_id=$(docker image inspect "$V3" --format '{{.Id}}')"
  echo "v3_size_bytes=$(docker image inspect "$V3" --format '{{.Size}}')"
  echo "gate_antes_exit=$RC_BEFORE"
  echo "backup=$LAST_BAK"
} > "$BAK/estado.txt"
chmod 600 "$BAK/estado.txt"
cp -a /root/go-live.sh compose.prod.yaml compose.agent.yaml "$BAK/"
docker image tag "$OLD_ID" midas-api:rollback-w3

rollback() {
  echo "EJECUTANDO ROLLBACK a $OLD_DIGEST_REF"
  docker pull "$OLD_DIGEST_REF" >/dev/null 2>&1 || true
  docker image tag "$OLD_DIGEST_REF" ghcr.io/leoara03/midas-api:latest
  flock /tmp/midas-compose.lock $CF up -d --no-deps --force-recreate api worker >/dev/null 2>&1 || true
  sleep 8
  docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} {{.Image}} {{.State.Status}}'
}

echo "=== PASO 3: conmutacion controlada de worker y api bajo lock ==="
docker image tag "$V3_ID" ghcr.io/leoara03/midas-api:latest
if ! flock /tmp/midas-compose.lock $CF up -d --no-deps --force-recreate worker; then rollback; exit 1; fi
if ! flock /tmp/midas-compose.lock $CF up -d --no-deps --force-recreate api; then rollback; exit 1; fi
HOK=0
for i in $(seq 1 30); do
  ST=$(curl -s -m 5 http://127.0.0.1:8090/health 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin).get("status",""))' 2>/dev/null || true)
  if [ "$ST" = "ok" ] || [ "$ST" = "degraded" ]; then HOK=1; break; fi
  sleep 2
done
if [ "$HOK" != "1" ]; then
  docker logs --tail 25 midas-api-1 2>&1 | cut -c1-200
  rollback
  exit 1
fi
docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} img={{.Image}} user={{.Config.User}} estado={{.State.Status}}'
docker exec midas-api-1 id
docker exec midas-worker-1 gs --version
docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select 'ordenes='||count(*)||' paid='||count(*) filter (where status='PAID') from \"Order\";"
echo "health_publico=$(curl -s -m 8 https://midas-tech.duckdns.org/health | cut -c1-200)"

echo "=== PASO 4: retirar imagen vieja (rollback garantizado por digest GHCR) y medir disco ==="
docker image rm midas-api:rollback-w3 "$OLD_ID" >/dev/null 2>&1 || docker image rm midas-api:rollback-w3 >/dev/null 2>&1 || true
docker image prune -f >/dev/null
df -h / | tail -1
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}'

echo "=== PASO 5: gate completo post-conmutacion ==="
set +e
OUT2=$(bash /root/go-live.sh 2>&1); RC_AFTER=$?
printf '%s\n' "$OUT2" | grep -E '^PASS  C13|^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_despues_exit=$RC_AFTER"
set -e
if [ "$RC_AFTER" -gt "$RC_BEFORE" ]; then
  echo "GATE EMPEORO ($RC_BEFORE -> $RC_AFTER): revirtiendo"
  rollback
  set +e
  OUT3=$(bash /root/go-live.sh 2>&1); RC_REV=$?
  printf '%s\n' "$OUT3" | grep -E '^FAIL|^pass=' || true
  echo "gate_revertido_exit=$RC_REV"
  set -e
  echo "run_exit=1"
  exit 1
fi
printf '%s\n' "2026-12-07 $(date +%H:%M) [W3] server.Dockerfile multi-stage Alpine + .dockerignore: midas-api 2.21GB (279765e6330a) -> 393MB (inspect.Size=393432613 B, f71b1220ec52, sha-8cc8c24). CI 47885144698 verde (incl. Integracion real). Smoke aislado node(1000) read_only+noexec: 5 migraciones, migrate status, CRUD Prisma, pdf-lib, S3, gs /ebook PDF real y api /health/live OK. Hardlink libquery_engine .prisma/client <-> @prisma/engines evita re-descarga en FS ro. Backup $LAST_BAK gzip -t OK; estado en $BAK; rollback remoto verificado $OLD_DIGEST_REF. Gate $RC_BEFORE -> $RC_AFTER." >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
echo "run_exit=0"
