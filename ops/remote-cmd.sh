set -euo pipefail
cd /opt/app
echo "=== POST-REBOOT F7 ==="
uptime -p
git log --oneline -1
echo "git_dirty_tracked=$(git status --porcelain --untracked-files=no | wc -l)"
docker ps --format '{{.Names}} | {{.Status}}'
for _ in $(seq 1 15); do
  H=$(curl -s -m 5 https://midas-leoara.duckdns.org/health || true)
  echo "$H" | grep -q '"status":"ok"' && break
  sleep 3
done
curl -sI -m 10 https://midas-leoara.duckdns.org/ | grep -iE '^HTTP/|strict-transport|content-security' | cut -c1-90
curl -s -m 12 https://midas-leoara.duckdns.org/health; echo
curl -s -m 10 https://midas-leoara.duckdns.org/playground/ | grep -o '<title>[^<]*</title>' | head -1

echo "=== 36 failed del 1-dic: tries y error (sin destinatarios) ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select tries, (sent_at is not null) as tenia_sent_at, left(coalesce(error,'(sin error)'),80) as error, count(*) from agt_msgs where status='failed' group by 1,2,3 order by 4 desc;"

echo "=== Brevo conteo agregado 2026-12-01..2026-12-05 (sin emails) ==="
docker exec -i midas-agent-1 python - <<'PY'
import json, os, urllib.parse, urllib.request
from collections import Counter
key = os.environ.get("BREVO_API_KEY", "")
if not key:
    print("sin BREVO_API_KEY")
    raise SystemExit(0)
qs = urllib.parse.urlencode({"startDate": "2026-12-01", "endDate": "2026-12-05", "limit": 100, "sort": "asc"})
req = urllib.request.Request(f"https://api.brevo.com/v3/smtp/emails?{qs}", headers={"api-key": key, "Accept": "application/json"})
try:
    with urllib.request.urlopen(req, timeout=12) as r:
        data = json.loads(r.read().decode())
    emails = data.get("transactionalEmails", [])
    by_day_event = Counter((str(e.get("date", ""))[:10], str(e.get("event", ""))) for e in emails)
    print("count_reportado=", data.get("count"), "por_(fecha,evento)=", dict(sorted(by_day_event.items())))
except Exception as e:
    print("brevo stats error:", type(e).__name__, getattr(e, "code", ""))
PY
