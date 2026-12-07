set -uo pipefail
echo "=== Repro C24 exacta ==="
DOM=midas-tech.duckdns.org
set -a; . /etc/midas-alerts.conf 2>/dev/null; set +a
BOT=$(curl -s -m 10 "https://api.telegram.org/bot$TG_TOKEN/getMe" | grep -o '"username":"[^"]*"' | cut -d'"' -f4)
HOMEH=$(curl -s -m 10 https://$DOM/)
echo "BOT=$BOT HOMEH_len=${#HOMEH}"
printf '%s' "$HOMEH" | grep -q "t.me/$BOT"; echo "grep_rc=$?"
printf '%s' "$HOMEH" | grep -o "t.me/[A-Za-z0-9_]*" | sort -u
echo "--- nombres de vars en /etc/midas-alerts.conf ---"
grep -oE '^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=' /etc/midas-alerts.conf 2>/dev/null | sed 's/=$//' || true

echo "=== SMTP IPv4 vs IPv6 (sin login ni envio) ==="
docker exec midas-agent-1 python - <<'PY'
import socket
for fam, label in ((socket.AF_INET, "IPv4"), (socket.AF_INET6, "IPv6")):
    try:
        infos = socket.getaddrinfo("smtp.gmail.com", 587, fam, socket.SOCK_STREAM)
        ip = infos[0][4][0]
        s = socket.create_connection((ip, 587), 6)
        banner = s.recv(80).decode("ascii", "replace").strip()
        s.close()
        print(f"{label} {ip}: OK banner={banner[:40]}")
    except Exception as exc:
        print(f"{label}: {type(exc).__name__}: {exc}")
PY

echo "=== Docker uso real de disco y montajes ==="
docker system df
findmnt -no TARGET,SOURCE,FSTYPE / /var/lib/docker /var/lib/docker/overlay2 2>/dev/null || true
ls -la /var/lib/docker | head -20
du -xhd1 /var/lib 2>/dev/null | sort -h | tail -8

echo "=== Lista completa apt -s autoremove y purge libllvm18 ==="
apt-get -s autoremove 2>&1 | tail -15
echo "---"
apt-get -s purge libllvm18 libclang1-18 libclang-cpp18 2>&1 | tail -25

echo "=== /health de API publica (C07/C08) y download contract ==="
curl -s -m 10 https://midas-tech.duckdns.org/health | head -c 400; echo
