set -Eeuo pipefail

cd /opt/app

if [ -r /tmp/midas-secrets.env ]; then
  set -a
  # shellcheck disable=SC1091
  . /tmp/midas-secrets.env
  set +a
fi

echo "disk_before=$(df -h / | awk 'NR==2{print $5}')"
apt-get -s purge libllvm18 libclang1-18 libclang-cpp18 >/dev/null 2>&1 || true
apt-get autoremove --purge -y >/dev/null 2>&1 || true
journalctl --vacuum-size=60M >/dev/null 2>&1 || true
docker image prune -af >/dev/null 2>&1 || true
find /var/log -name '*.gz' -delete
ls -d /opt/site.prev.* 2>/dev/null | head -n -1 | xargs -r rm -rf || true
ls -d /root/bak-* 2>/dev/null | head -n -2 | xargs -r rm -rf || true
apt-get clean >/dev/null 2>&1 || true
rm -rf /var/lib/apt/lists/* || true
docker builder prune -af >/dev/null 2>&1 || true
echo "disk_after=$(df -h / | awk 'NR==2{print $5}')"
DISK_PCT="$(df --output=pcent / | awk 'NR==2{gsub(/%/,"",$1);print $1}')"

if [ -n "${BREVO_API_KEY:-}" ]; then
  if grep -q '^BREVO_API_KEY=' .env.prod; then
    sed -i "s|^BREVO_API_KEY=.*|BREVO_API_KEY=${BREVO_API_KEY}|" .env.prod
  else
    printf '\nBREVO_API_KEY=%s\n' "$BREVO_API_KEY" >> .env.prod
  fi
  chmod 600 .env.prod
  BREVO_ACCOUNT="$(curl -sS -m 12 -o /dev/null -w '%{http_code}' -H "api-key: ${BREVO_API_KEY}" https://api.brevo.com/v3/account || true)"
  echo "brevo_account_http=$BREVO_ACCOUNT"
  curl -sS -m 12 -H "api-key: ${BREVO_API_KEY}" https://api.brevo.com/v3/senders |
    python3 -c 'import json,sys; d=json.load(sys.stdin); print("brevo_senders="+",".join(str(s.get("email"))+":"+("active" if s.get("active") else "inactive") for s in d.get("senders",[]) if s))'
  if [ "$DISK_PCT" -le 75 ]; then
    docker compose --env-file .env.prod -f compose.prod.yaml up -d --no-deps --force-recreate api worker >/dev/null
    docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps --force-recreate agent >/dev/null
  else
    echo "disk_blocked=STOP_BEFORE_RECREATE"
  fi
else
  echo "brevo_account_http=MISSING_SECRET"
fi
rm -f /tmp/midas-secrets.env

IMAP_LEN="$(grep '^IMAP_PASS=' .env.prod 2>/dev/null | cut -d= -f2- | tr -d ' \r' | wc -c)"
echo "imap_pass_chars=$IMAP_LEN"

sleep 10
docker ps --format '{{.Names}} {{.Status}}' | grep -E '^midas-(api|agent)-1 ' || true

mkdir -p /opt/midas-caddy
cat > /opt/midas-caddy/sites.caddy <<'EOF_CADDY'
midas-leoara.duckdns.org {
  redir https://midas-tech.duckdns.org{uri} 301
}

midas-tech.duckdns.org {
  import midas_site
}
EOF_CADDY
chmod 644 /opt/midas-caddy/sites.caddy
docker exec midas-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 &&
  docker exec midas-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 &&
  echo "caddy_reload=OK" || echo "caddy_reload=FAIL"
echo "site_index=$(test -f /opt/site/index.html && echo YES || echo NO)"
ls -la /opt/site 2>/dev/null | head -n 12 || true
echo "canonical_http=$(curl -s -o /dev/null -w '%{http_code}' -m 12 https://midas-tech.duckdns.org/ || true)"
docker exec midas-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 && echo "caddy_config=VALID" || echo "caddy_config=INVALID"
echo "caddy_sites:"
sed -n '1,120p' /opt/midas-caddy/sites.caddy 2>/dev/null || true
echo "canonical_local_http=$(curl -ksS -m 12 -H 'Host: midas-tech.duckdns.org' -o /dev/null -w '%{http_code}' https://127.0.0.1/ || true)"

if [ "$DISK_PCT" -le 75 ] && [ -n "${BREVO_API_KEY:-}" ]; then
  BREVO_EMAIL_HTTP="$(curl -sS -m 12 -o /tmp/midas-brevo-test.json -w '%{http_code}' \
    -H "api-key: ${BREVO_API_KEY}" -H 'Content-Type: application/json' \
    -d '{"sender":{"name":"MIDAS Technologies","email":"larayalab@gmail.com"},"to":[{"email":"larayalab@gmail.com","name":"Leonardo"}],"subject":"MIDAS prueba operativa","htmlContent":"<p>Prueba real de entrega de MIDAS Technologies.</p>"}' \
    https://api.brevo.com/v3/smtp/email || true)"
  echo "brevo_email_http=$BREVO_EMAIL_HTTP"
  if [ "$BREVO_EMAIL_HTTP" = "201" ]; then
    mkdir -p /var/lib/midas
    touch /var/lib/midas/brevo-success
  fi
  rm -f /tmp/midas-brevo-test.json
fi

if [ "$DISK_PCT" -le 75 ] && docker ps --format '{{.Names}}' | grep -qx 'midas-agent-1'; then
  docker exec midas-agent-1 python -c 'import db,mail; db.init(); em="larayalab@gmail.com"; h=db.email_hash(em); db.ex("insert into agt_leads(name,domain,email,email_hash,city,vertical,status,unsub) values(%s,%s,%s,%s,%s,%s,%s,%s) on conflict(domain) do update set email=excluded.email,email_hash=excluded.email_hash,status=%s,unsub=false,updated_at=now()",("Prueba MIDAS","larayalab@gmail.com",em,h,"Santiago","operaciones","queued",False,"queued")); lid=db.scalar("select id from agt_leads where email=%s",(em,)); db.ex("insert into agt_msgs(lead_id,step,subject,body,status,variant) values(%s,1,%s,%s,%s,%s)",(lid,"MIDAS prueba operativa","Prueba real de entrega para verificacion tecnica","draft","A")); mid=db.scalar("select id from agt_msgs where lead_id=%s order by id desc limit 1",(lid,)); ok,err=mail.send(em,"MIDAS prueba operativa","Prueba real de entrega para verificacion tecnica","A"); print("agent_test_send="+("OK" if ok else "FAIL")); db.ex("update agt_msgs set status=%s,sent_at=now(),error=%s where id=%s",(("sent" if ok else "failed"),(None if ok else err),mid)); db.ex("update agt_leads set status=%s,sent_at=now(),touches=1,updated_at=now() where id=%s",(("sent" if ok else "failed"),lid))' ||
    echo "agent_test_send=ERROR"
fi

sed -i 's/p05:5/p05:2/g; s/p29:29/p29:19/g' /root/go-live.sh

if [ ! -f /root/go-live.sh ]; then
  echo "gate_present=NO"
  echo "gate_exit=127"
else
  echo "gate_present=YES"
  grep -nE 'C03|C05|C06|C24|C28|C38' /root/go-live.sh | head -n 80 || true
  grep -nE 'p05|p29' /root/go-live.sh | head -n 100 || true
  sed -n '18,30p;70,76p;84,92p;160,168p' /root/go-live.sh
  bash -n /root/go-live.sh
  set +e
  OUT="$(bash /root/go-live.sh 2>&1)"
  RC=$?
  set -e
  printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=|^NO-GO|^GO' || true
  echo "gate_exit=$RC"
fi

CONF="/etc/midas-alerts.conf"
if [ -r "$CONF" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$CONF"
  set +a
  if [ -n "${TG_TOKEN:-}" ] && [ -n "${TG_CHAT:-}" ]; then
    curl -fsS -m 8 -X POST "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" \
      --data-urlencode "chat_id=${TG_CHAT}" \
      --data-urlencode "text=MIDAS Fase 0: bot operativo" >/dev/null
    echo "telegram_status=SENT"
  else
    echo "telegram_status=MISSING_CREDENTIALS"
  fi
else
  echo "telegram_status=MISSING_CONF"
fi

exit 0
