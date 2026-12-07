set -Eeuo pipefail
TS=$(date +%s)
BAK="/root/bak-f0-$TS"
install -d -m 700 "$BAK"
cp -a /root/go-live.sh "$BAK/go-live.sh"
cp -a /root/.ssh/authorized_keys "$BAK/authorized_keys"
echo "respaldo_f0=$BAK"

echo "=== 0. Backup DB previo + gzip -t ==="
bash /opt/app/backup.sh
BL=$(ls -1t /opt/backups/db-*.sql.gz | head -1)
gzip -t "$BL"
echo "gzip_ok=$BL bytes=$(stat -c%s "$BL")"

echo "=== 1. Limpieza apt con guardia y journald ==="
if apt-cache show llvm-18 >/dev/null 2>&1; then
  PURGE_PKGS="llvm-18"
else
  PURGE_PKGS="libllvm18 libclang1-18 libclang-cpp18"
fi
check_plan() {
  local sim="$1"
  if printf '%s\n' "$sim" | grep -E '^(Remv|Purg) (postgresql[a-z0-9.-]*|nodejs|docker-ce[a-z-]*|docker\.io|containerd[a-z.]*|redis-server|caddy)\b' >/dev/null; then
    echo "ABORTADO: apt propone quitar paquete critico:" >&2
    printf '%s\n' "$sim" | grep -E '^(Remv|Purg)' >&2
    exit 1
  fi
}
SIM_P=$(apt-get -s purge $PURGE_PKGS 2>&1); check_plan "$SIM_P"
printf '%s\n' "$SIM_P" | grep -E '^(Remv|Purg|[0-9]+ upgraded)'
DEBIAN_FRONTEND=noninteractive apt-get purge -y $PURGE_PKGS >/var/log/f0-apt-purge.log 2>&1 || { tail -20 /var/log/f0-apt-purge.log; exit 1; }
SIM_A=$(apt-get -s autoremove 2>&1); check_plan "$SIM_A"
printf '%s\n' "$SIM_A" | grep -E '^(Remv|Purg|[0-9]+ upgraded)' || true
DEBIAN_FRONTEND=noninteractive apt-get autoremove -y --purge >/var/log/f0-apt-autoremove.log 2>&1 || { tail -20 /var/log/f0-apt-autoremove.log; exit 1; }
apt-get clean
journalctl --vacuum-size=10M 2>&1 | tail -3
[ -f /opt/app/.env ] && chmod 600 /opt/app/.env
df -h / | tail -1
echo "disco_pct=$(df --output=pcent / | tail -1 | tr -dc '0-9')"

echo "=== 2. Parche /root/go-live.sh + bash -n ==="
python3 - <<'PY'
from pathlib import Path
p = Path("/root/go-live.sh")
s = p.read_text()

def sub_once(old: str, new: str) -> None:
    global s
    if new in s and old not in s:
        return
    if s.count(old) != 1:
        raise SystemExit(f"ancla no unica ({s.count(old)}): {old[:70]}")
    s = s.replace(old, new, 1)

sub_once(
    "delete from jobs where order_id=(select id",
    "delete from jobs where order_id::text=(select id",
)
sub_once(
    "grep -q '^BREVO_API_KEY=$' $E && p C14 \"Brevo vacio (usa SMTP)\" || f C14 \"BREVO_API_KEY no vacia\"",
    r"""BK14=$(grep '^BREVO_API_KEY=' $E | tail -1 | cut -d= -f2- | tr -d "\"' \r")
if [ -n "$BK14" ]; then p C14 "Brevo API configurada (HTTPS)"
elif grep -q '^SMTP_HOST=' $E; then p C14 "Brevo vacio (usa SMTP)"
else f C14 "sin Brevo ni SMTP"; fi
unset BK14""",
)
sub_once(
    r"""TCP=$(docker exec midas-agent-1 python -c "import socket;socket.create_connection(('smtp.gmail.com',587),8);print('ok')" 2>&1 | tail -1)
case "$TCP" in ok) p C19 "TCP 587 alcanzable";; *) f C19 "TCP 587: $(echo "$TCP" | cut -c1-90)";; esac""",
    r"""BK=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | cut -d= -f2-); BC=$(curl -s -o /dev/null -w '%{http_code}' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account); [ "$BC" = "200" ] && p C19 "API Brevo 200" || f C19 "API Brevo HTTP $BC"
unset BK""",
)
sub_once(
    "HOMEH=$(curl -s -m 10 https://$DOM/)",
    "HOMEH=$(curl -s -m 15 --retry 2 https://$DOM/)",
)
sub_once(
    """        CT=$(curl -s -L -m 20 -H "x-job-token: $JT" -o /tmp/gl.out -w '%{content_type}' https://$DOM/v1/jobs/$JID/download)""",
    """        # Contrato /v1: GET /v1/jobs/:id entrega downloadUrl firmada (?expires=&sig=).
        DL=$(curl -s -m 15 -H "x-job-token: $JT" https://$DOM/v1/jobs/$JID | grep -o '"downloadUrl":"[^"]*"' | cut -d'"' -f4 | sed -E 's#^https?://[^/]+##')
        case "$DL" in /v1/jobs/*) DL="https://$DOM$DL";; *) DL="";; esac
        if [ -n "$DL" ]; then
          CT=$(curl -s -L -m 20 -o /tmp/gl.out -w '%{content_type}' "$DL")
        else
          CT=$(curl -s -L -m 20 -H "x-job-token: $JT" -o /tmp/gl.out -w '%{content_type}' https://$DOM/v1/jobs/$JID/download)
        fi""",
)
p.write_text(s)
print("go-live.sh parcheado")
PY
bash -n /root/go-live.sh && echo "bash_n=OK"
diff -u "$BAK/go-live.sh" /root/go-live.sh || true

echo "=== 3. Borrado de sinteticas MD-% sin mpPaymentId ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -v ON_ERROR_STOP=1 <<'SQL'
begin;
delete from jobs where order_id::text in (select id from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null);
delete from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null;
commit;
select count(*) as md_sin_mp_restantes from "Order" where "publicRef" like 'MD-%' and "mpPaymentId" is null;
select "publicRef", plan, "priceUsd", "priceClp", status, provider, left("mpPaymentId",7) as mp_prefijo from "Order" where status='PAID';
SQL

echo "=== 4. Revocar clave root@MIDAS expuesta en chat ==="
python3 - <<'PY'
from pathlib import Path
import subprocess
ak = Path("/root/.ssh/authorized_keys")
target = "SHA256:as/QTPOi4tZpEG4GY6SdbXmVsTtv8qmq1ERxsP1NhcI"
kept, removed = [], 0
for line in ak.read_text().splitlines(True):
    if not line.strip():
        continue
    r = subprocess.run(["ssh-keygen", "-lf", "-"], input=line, text=True, capture_output=True)
    fp = r.stdout.split()[1] if r.returncode == 0 and len(r.stdout.split()) > 1 else ""
    if fp == target:
        removed += 1
    else:
        kept.append(line)
if len(kept) < 2:
    raise SystemExit("ABORTADO: quedarian menos de 2 claves autorizadas")
ak.write_text("".join(kept))
print(f"claves_revocadas={removed} claves_conservadas={len(kept)}")
PY
chmod 600 /root/.ssh/authorized_keys
rm -f /root/arena_key /root/arena_key.pub
awk '{print NR": "$NF}' /root/.ssh/authorized_keys

echo "=== 5. Sonda informativa SMTP IPv4/IPv6 para W1 (sin login ni envio) ==="
docker exec -i midas-agent-1 python - <<'PY'
import socket
for fam, label in ((socket.AF_INET, "IPv4"), (socket.AF_INET6, "IPv6")):
    try:
        infos = socket.getaddrinfo("smtp.gmail.com", 587, fam, socket.SOCK_STREAM)
        ip = infos[0][4][0]
        with socket.create_connection((ip, 587), 6) as s:
            banner = s.recv(80).decode("ascii", "replace").strip()
        print(f"{label} {ip}: OK banner={banner[:40]}")
    except Exception as exc:
        print(f"{label}: {type(exc).__name__}: {exc}")
PY

echo "=== 6. GATE POST-F0 ==="
set +e
GOUT=$(bash /root/go-live.sh 2>&1); GRC=$?
set -e
printf '%s\n' "$GOUT" | grep -E '^PASS  C(14|19|24|25|33|35)|^FAIL|^pass=|^GO |^NO-GO' || true
echo "gate_exit=$GRC"
df -h / | tail -1
cd /opt/app && echo "app_branch=$(git rev-parse --abbrev-ref HEAD)@$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
