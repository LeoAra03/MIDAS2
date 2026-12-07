set -euo pipefail
cd /opt/app
PSQL="docker exec -i midas-postgres-1 psql -v ON_ERROR_STOP=1 -U filekit -d filekit"

echo "=== PASO 1: estado plataforma, imagenes y disco ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}'
df -h / | tail -1
free -m | head -2
LAST_BAK=$(ls -1t /opt/backups/db-*.sql.gz | head -1); gzip -t "$LAST_BAK" && echo "ultimo_backup_ok=$LAST_BAK"

echo "=== PASO 2: Brevo saneado y DNS midas-tech.tech ==="
BK=$(grep '^BREVO_API_KEY=' .env.prod | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
echo "BREVO_len=${#BK} DAILY_CAP_env=$(grep '^DAILY_CAP=' .env.prod | cut -d= -f2-)"
unset BK
docker exec midas-agent-1 python -c 'import mail; s=mail.config_status(); print("agent_mail_ready=", s.get("ready"), "brevo_api=", s.get("brevo_api"), "smtp=", s.get("smtp"))'
python3 - <<'PY'
import json, urllib.parse, urllib.request
for name, rtype in [("midas-tech.tech","NS"),("midas-tech.tech","A"),("_dmarc.midas-tech.tech","TXT"),("midas-tech.duckdns.org","A")]:
    u = "https://dns.google/resolve?" + urllib.parse.urlencode({"name": name, "type": rtype})
    with urllib.request.urlopen(u, timeout=6) as r: d = json.load(r)
    ans = [a.get("data","")[:90] for a in d.get("Answer",[]) if a.get("type") != 46]
    print(f"DNS {name} {rtype}: status={d.get('Status')} ans={ans if ans else '<vacio>'}")
PY

echo "=== PASO 3: cohorte failed sent_at IS NULL y elegibilidad real de reintento ==="
$PSQL <<'SQL'
select 'daily_cap_setting=' || coalesce((select v from agt_settings where k='daily_cap' limit 1),'<sin_clave>') as cap;
select m.status, m.sent_at is null as sin_fecha, m.tries, count(*) from agt_msgs m group by 1,2,3 order by 1,2,3;
with f as (
  select m.id, m.lead_id, l.status as lead_status, l.unsub, l.email, m.tries, m.error,
    exists (select 1 from agt_suppressions s where s.email_hash = encode(sha256(convert_to(lower(trim(l.email)),'UTF8')),'hex') or lower(s.email)=lower(trim(l.email))) as suprimido,
    exists (select 1 from agt_msgs s where s.lead_id=m.lead_id and s.step=1 and s.status='sent') as ya_step1_sent
  from agt_msgs m join agt_leads l on l.id=m.lead_id
  where m.status='failed' and m.sent_at is null
)
select lead_status, unsub, suprimido, ya_step1_sent, count(*) from f group by 1,2,3,4 order by 1,2,3,4;
with f as (
  select m.id, l.status as lead_status, l.unsub, l.email, m.error,
    exists (select 1 from agt_suppressions s where s.email_hash = encode(sha256(convert_to(lower(trim(l.email)),'UTF8')),'hex') or lower(s.email)=lower(trim(l.email))) as suprimido,
    exists (select 1 from agt_msgs s where s.lead_id=m.lead_id and s.step=1 and s.status='sent') as ya_step1_sent
  from agt_msgs m join agt_leads l on l.id=m.lead_id
  where m.status='failed' and m.sent_at is null
)
select case when error ilike '%401%' then 'brevo_401'
            when error ilike '%TimeoutError%' or error ilike '%timed out%' then 'timeout_red'
            when error ilike '%ENETUNREACH%' then 'ipv6_enetunreach'
            else 'otro' end as clase_error, count(*)
from f group by 1 order by 2 desc;
with f as (
  select m.id, l.status as lead_status, l.unsub, l.email,
    exists (select 1 from agt_suppressions s where s.email_hash = encode(sha256(convert_to(lower(trim(l.email)),'UTF8')),'hex') or lower(s.email)=lower(trim(l.email))) as suprimido,
    exists (select 1 from agt_msgs s where s.lead_id=m.lead_id and s.step=1 and s.status='sent') as ya_step1_sent
  from agt_msgs m join agt_leads l on l.id=m.lead_id
  where m.status='failed' and m.sent_at is null
)
select 'elegibles_reintento=' || count(*) from f
where not unsub and not suprimido and not ya_step1_sent and lead_status not in ('dead','unsub','converted','replied');
select 'supresiones_totales=' || count(*) from agt_suppressions;
SQL

echo "=== PASO 4: ordenes y gate final W6 ==="
$PSQL -c 'select plan, status, "priceUsd", "priceClp", count(*) from "Order" group by 1,2,3,4 order by 1,2;'
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=|^NO-GO|^GO|ventas reales acumuladas|ingresos USD' || true
echo "gate_exit=$RC"
set -e
echo "run_exit=0"
