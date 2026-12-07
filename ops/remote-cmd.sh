set -uo pipefail
echo "=== Clave Brevo ya presente en /opt/app/.env (sin imprimirla) ==="
stat -c '%n %y %s bytes %a' /opt/app/.env /opt/app/.env.prod
BK=$(grep '^BREVO_API_KEY=' /opt/app/.env | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
if [ -n "$BK" ]; then
  curl -s -o /dev/null -w 'env_BREVO_account_http=%{http_code}\n' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account
fi
unset BK
echo "--- Nombres de variables (sin valores) en .env vs .env.prod ---"
comm -3 <(grep -E '^[A-Z0-9_]+=' /opt/app/.env | cut -d= -f1 | sort -u) <(grep -E '^[A-Z0-9_]+=' /opt/app/.env.prod | cut -d= -f1 | sort -u) || true
echo "--- Longitudes de vars sensibles en .env.prod (sin valores) ---"
awk -F= '/^(BREVO_API_KEY|SMTP_HOST|SMTP_PORT|SMTP_USER|SENDER_EMAIL|DAILY_CAP|SEND_GAP|RUN_EVERY_MIN|GEMINI_MODEL|ALLOW_OPEN|OPS_ALLOW_OPEN)=/{if ($1 ~ /KEY|PASS|TOKEN/) printf "%s len=%d\n",$1,length($2); else print}' /opt/app/.env.prod

echo "=== arena-key.sh / ROTACION-PENDIENTE / cron (saneado) ==="
sed -E 's/(ssh-ed25519|ssh-rsa) [A-Za-z0-9+\/=]+/<clave-redactada>/g; s/(xkeysib|xsmtpsib|APP_USR-|ghp_|github_pat_)[A-Za-z0-9_-]+/<redactado>/g' /root/arena-key.sh
echo "--- ROTACION-PENDIENTE (solo encabezados/lineas sin secretos) ---"
sed -E 's/=.*/=<redactado>/; s/(xkeysib|xsmtpsib|APP_USR-|ghp_|github_pat_)[A-Za-z0-9_-]+/<redactado>/g' /root/ROTACION-PENDIENTE.txt | head -40
echo "--- crontab ---"; crontab -l 2>/dev/null || true
ls /etc/cron.d/ 2>/dev/null

echo "=== Docker root y disco real ==="
docker info --format 'DockerRootDir={{.DockerRootDir}}'
du -xhd1 /var /usr / 2>/dev/null | sort -h | tail -14
echo "--- simulate purge libllvm18 libclang1-18 libclang-cpp18 ---"
apt-get -s purge libllvm18 libclang1-18 libclang-cpp18 2>&1 | grep -E '^(Remv|[0-9]+ upgraded|The following|E:)' | head -50

echo "=== Ultimos agt_runs ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select id, started_at, ok, duration_ms, left(coalesce(summary,''),220) as summary from agt_runs order by id desc limit 5;"
echo "--- agt_msgs failed: muestra de errores (sin emails) ---"
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select left(coalesce(error,''),110) as err, tries, count(*) from agt_msgs where status='failed' group by 1,2 order by 3 desc limit 6;"

echo "=== CTA Telegram en home servida ==="
curl -s -m 10 https://midas-tech.duckdns.org/ | grep -oiE 't\.me/[A-Za-z0-9_]+' | sort -u || echo "ningun t.me en home"
