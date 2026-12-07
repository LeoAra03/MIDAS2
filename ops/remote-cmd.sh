set -euo pipefail
cd /opt/app
IMG="ghcr.io/leoara03/midas-api:sha-8cc8c2491ed61bca7db6b9d7dccdbd59efdc0e44"

echo "=== PASO 0: estado previo y gate ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=' || true
echo "gate_antes_exit=$RC"
set -e

echo "=== PASO 1: pull y tamano real v3 en containerd ==="
docker pull "$IMG" >/dev/null
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}' | grep midas-api
SIZE_B=$(docker image inspect "$IMG" --format '{{.Size}}')
IID=$(docker image inspect "$IMG" --format '{{.Id}}')
echo "v3_id=$IID inspect_Size_bytes=$SIZE_B"

echo "=== PASO 2: smoke aislado USER node + read_only contra schema=w3check ==="
TMPENV=$(mktemp /tmp/w3-v3-env.XXXXXX)
chmod 600 "$TMPENV"
trap 'rm -f "$TMPENV"; docker exec midas-postgres-1 psql -U filekit -d filekit -qc "DROP SCHEMA IF EXISTS w3check CASCADE" >/dev/null 2>&1 || true' EXIT
python3 - "$TMPENV" <<'PY'
import sys, urllib.parse
out = []
for line in open("/opt/app/.env.prod"):
    line = line.rstrip("\r\n")
    if line.startswith("DATABASE_URL="):
        raw = line.split("=", 1)[1].strip().strip('"').strip("'")
        u = urllib.parse.urlsplit(raw)
        q = urllib.parse.parse_qsl(u.query)
        q = [(k, v) for k, v in q if k != "schema"] + [("schema", "w3check")]
        line = "DATABASE_URL=" + urllib.parse.urlunsplit((u.scheme, u.netloc, u.path, urllib.parse.urlencode(q), u.fragment))
    elif line.startswith("BREVO_") or line.startswith("GEMINI_API_KEY=") or line.startswith("MP_ACCESS_TOKEN="):
        continue
    out.append(line)
open(sys.argv[1], "w").write("\n".join(out) + "\n")
PY
docker run --rm --network midas_private --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:size=48m,noexec,nosuid,nodev --memory 180m --env-file "$TMPENV" \
  -e NODE_ENV=production -e NODE_OPTIONS=--max-old-space-size=112 "$IMG" \
  sh -c '
    set -e
    echo "whoami=$(id -u):$(id -g)"
    ls -li node_modules/.prisma/client/libquery_engine-*.so.node node_modules/@prisma/engines/libquery_engine-*.so.node
    npx prisma migrate deploy
    npx prisma migrate status
    node --input-type=module -e "
      import { PrismaClient } from \"@prisma/client\";
      import { PDFDocument } from \"pdf-lib\";
      import { S3Client } from \"@aws-sdk/client-s3\";
      const p = new PrismaClient();
      const ref = \"W3V3-\" + Date.now().toString(36).toUpperCase();
      const o = await p.order.create({ data: { publicRef: ref, plan: \"p05\", priceUsd: 5, priceClp: 4990, maxFiles: 20, expiresAt: new Date(Date.now()+3600e3) } });
      const got = await p.order.findUnique({ where: { id: o.id }, select: { plan: true, priceUsd: true } });
      await p.order.delete({ where: { id: o.id } });
      await p.\$disconnect();
      const pdf = await PDFDocument.create();
      if (!got || got.priceUsd !== 5 || pdf.getPageCount() !== 0 || typeof S3Client !== \"function\") process.exit(1);
      console.log(\"crud_prisma_pdf_s3=OK\");
    "
    gs -q -dNOPAUSE -dBATCH -sDEVICE=nullpage /dev/null && echo "gs_exec=OK"
  '
rm -f "$TMPENV"
docker exec midas-postgres-1 psql -U filekit -d filekit -qc "DROP SCHEMA IF EXISTS w3check CASCADE"
trap - EXIT
echo "smoke_aislado=OK"

echo "=== PASO 3: produccion sigue intacta y watch.sh / aplicacion ==="
docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} {{.Image}} {{.State.Status}}'
curl -s -m 8 https://midas-tech.duckdns.org/health | cut -c1-220; echo
grep -n -E 'pull|up -d|image|prune|git ' /opt/app/watch.sh | head -30
df -h / | tail -1
echo "run_exit=0"
