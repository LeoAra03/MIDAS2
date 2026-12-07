set -euo pipefail

echo "=== PASO 1: git en /opt/app ==="
cd /opt/app
git log -1 --oneline
DIRTY=$(git status --porcelain)
if [ -n "$DIRTY" ]; then printf '%s\n' "$DIRTY"; else echo "<git status --porcelain vacio>"; fi
echo "rama=$(git rev-parse --abbrev-ref HEAD)"

echo "=== PASO 2: gate go-live y exit real ==="
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=' || true
echo "gate_exit=$RC"
set -e
printf '%s\n' "$OUT" | tail -2
df -h / | tail -1

echo "=== PASO 3: contenedores e imagenes (local vs GHCR) ==="
docker ps --format '{{.Names}} {{.Status}}'
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}'
docker inspect midas-api-1 midas-worker-1 --format '{{.Name}} Config.Image={{.Config.Image}} Image={{.Image}}'
docker image inspect ghcr.io/leoara03/midas-api:latest --format 'latest_id={{.Id}} RepoDigests={{json .RepoDigests}} os={{.Os}} creada={{.Created}}' 2>/dev/null || true

echo "=== PASO 4: compose config -q ==="
set +e
docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml config -q
CE=$?
set -e
echo "compose_exit=$CE"

echo "=== PASO 5: agent/mail.py (100-160) y live_check/act_send en /opt/app@main ==="
sed -n '100,160p' agent/mail.py
grep -n 'live_check\|act_send' agent/agent.py

echo "=== PASO 6: Brevo en .env.prod (sin valores) y DNS publico midas-tech.tech ==="
BK=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
SE=$(grep '^SENDER_EMAIL=' /opt/app/.env.prod | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
echo "env_prod_BREVO_len=${#BK} sender_dominio=${SE#*@} DAILY_CAP=$(grep '^DAILY_CAP=' /opt/app/.env.prod | cut -d= -f2-)"
if [ -n "$BK" ]; then
  set +e
  BC=$(curl -s -o /tmp/preflight-brevo-acct.json -w '%{http_code}' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account)
  set -e
  chmod 600 /tmp/preflight-brevo-acct.json
  echo "brevo_account_http=$BC"
  if [ "$BC" = "200" ]; then
    curl -s -m 10 -H "api-key: $BK" https://api.brevo.com/v3/senders/domains -o /root/brevo-dominios.json
    chmod 600 /root/brevo-dominios.json
    python3 - <<'PY'
import json
try:
    d = json.load(open("/root/brevo-dominios.json"))
    for dom in d.get("domains", []):
        print("dominio_brevo:", dom.get("name"), "verified=", dom.get("verified"), "authenticated=", dom.get("authenticated"))
except Exception as exc:
    print("parse_dominios:", type(exc).__name__)
PY
  fi
  rm -f /tmp/preflight-brevo-acct.json
else
  echo "brevo_account_http=sin_clave_en_env_prod"
fi
unset BK
ls -la /root/ | grep -iE 'brevo|dns|dkim|dmarc' || echo "<sin archivos brevo/dns nuevos en /root>"
python3 - <<'PY'
import json, urllib.parse, urllib.request
names = [
    ("midas-tech.tech", "A"),
    ("midas-tech.tech", "TXT"),
    ("_dmarc.midas-tech.tech", "TXT"),
    ("mail._domainkey.midas-tech.tech", "TXT"),
    ("s1._domainkey.midas-tech.tech", "CNAME"),
    ("s2._domainkey.midas-tech.tech", "CNAME"),
    ("sib1.midas-tech.tech", "CNAME"),
    ("sib2.midas-tech.tech", "CNAME"),
    ("r.midas-tech.tech", "CNAME"),
    ("img.midas-tech.tech", "CNAME"),
]
for name, rtype in names:
    url = "https://dns.google/resolve?" + urllib.parse.urlencode({"name": name, "type": rtype})
    try:
        with urllib.request.urlopen(url, timeout=6) as r:
            d = json.load(r)
        ans = [a.get("data", "")[:150] for a in d.get("Answer", []) if a.get("type") != 46]
        print(f"DNS {name} {rtype}: status={d.get('Status')} ans={ans if ans else '<vacio>'}")
    except Exception as exc:
        print(f"DNS {name} {rtype}: {type(exc).__name__}")
PY

echo "=== PASO 7: conteos reales agt_msgs y ordenes ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select status, (sent_at is null) as sent_at_nulo, tries, count(*) from agt_msgs group by 1,2,3 order by 1,2,3;"
docker exec midas-postgres-1 psql -U filekit -d filekit -tAc "select 'failed_reencolables='||count(*) from agt_msgs where status='failed' and sent_at is null;"
docker exec midas-postgres-1 psql -U filekit -d filekit -c 'select "publicRef", plan, "priceUsd", "priceClp", status, coalesce(provider,'"'"'-'"'"') as provider, ("mpPaymentId" is not null) as tiene_mp from "Order" order by "createdAt" desc;'

echo "run_exit=0"
