#!/usr/bin/env bash
# Vigilancia ligera del VPS: web pública (siguiendo 301), /health local y disco.
# Sólo reinicia api/worker si /health local falla 2 veces seguidas; nunca por un 301 o DNS externo.
set -Eeuo pipefail

cd /opt/app
PUBLIC_URL="$(grep -E '^PUBLIC_BASE_URL=' .env.prod 2>/dev/null | cut -d= -f2- | tr -d '"'"'"' \r' || true)"
PUBLIC_URL="${PUBLIC_URL:-https://midas-leoara.duckdns.org}"
FALLBACK_URL="${FALLBACK_URL:-https://midas-leoara.duckdns.org}"
STATE_FILE="${WATCH_STATE_FILE:-/var/tmp/midas-watch-last-alert}"
FAIL_FILE="${WATCH_FAIL_FILE:-/var/tmp/midas-watch-local-fails}"
THROTTLE_SECONDS=1800

WEB_CODE="$(curl -sL -o /dev/null -w '%{http_code}' -m 12 "$PUBLIC_URL/" || echo 000)"
if [ "$WEB_CODE" != "200" ] && [ "$PUBLIC_URL" != "$FALLBACK_URL" ]; then
  WEB_CODE="$(curl -sL -o /dev/null -w '%{http_code}' -m 12 "$FALLBACK_URL/" || echo 000)"
fi
HEALTH_JSON="$(curl -s -m 8 http://127.0.0.1:8090/health 2>/dev/null || true)"
if [ -z "$HEALTH_JSON" ]; then
  HEALTH_JSON="$(curl -sL -m 10 "$FALLBACK_URL/health" || true)"
fi
HEALTH_STATUS="$(printf '%s' "$HEALTH_JSON" | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("status","invalid"))
except Exception: print("unreachable")' 2>/dev/null || echo unreachable)"
DISK_PCT="$(df --output=pcent / | awk 'NR==2{gsub(/%/,"",$1);print $1}')"

# Auto-recuperación local acotada: sólo ante fallo local repetido y contenedor corriendo.
if [ "$HEALTH_STATUS" != "ok" ] && [ "$HEALTH_STATUS" != "degraded" ]; then
  LOCAL_API="$(curl -s -o /dev/null -w '%{http_code}' -m 5 http://127.0.0.1:8090/health || echo 000)"
  if [ "$LOCAL_API" = "000" ]; then
    FAILS="$(( $(cat "$FAIL_FILE" 2>/dev/null || echo 0) + 1 ))"
    echo "$FAILS" > "$FAIL_FILE"
    if [ "$FAILS" -ge 2 ]; then
      if flock -w 15 /tmp/midas-compose.lock true 2>/dev/null; then
        logger -t midas "health local sin respuesta ($FAILS seguidos); recreando api worker"
        flock /tmp/midas-compose.lock docker compose --env-file .env.prod -f compose.prod.yaml up -d --no-deps --force-recreate api worker >/dev/null 2>&1 || true
      else
        logger -t midas "deploy en curso (lock ocupado); watch no interfiere"
      fi
      echo 0 > "$FAIL_FILE"
    fi
  fi
else
  echo 0 > "$FAIL_FILE"
fi

REASONS=""
[ "$WEB_CODE" = "200" ] || REASONS="${REASONS} web_http=$WEB_CODE"
[ "$HEALTH_STATUS" = "ok" ] || [ "$HEALTH_STATUS" = "degraded" ] || REASONS="${REASONS} health=$HEALTH_STATUS"
[ "${DISK_PCT:-0}" -le 90 ] || REASONS="${REASONS} disco=${DISK_PCT}%"
[ -z "$REASONS" ] && exit 0

NOW="$(date +%s)"
LAST="$(cat "$STATE_FILE" 2>/dev/null || echo 0)"
[ $((NOW - LAST)) -lt "$THROTTLE_SECONDS" ] && exit 0
echo "$NOW" > "$STATE_FILE"

DETAIL="ALERTA MIDAS:${REASONS} | $(uptime -p 2>/dev/null || true)"
echo "$(date -Is) $DETAIL" >&2

if [ -f /etc/midas-alerts.conf ]; then
  set -a
  # shellcheck disable=SC1091
  . /etc/midas-alerts.conf
  set +a
  if [ -n "${TG_TOKEN:-}" ] && [ -n "${TG_CHAT:-}" ]; then
    curl -fsS -m 8 -X POST "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" \
      --data-urlencode "chat_id=${TG_CHAT}" --data-urlencode "text=${DETAIL}" >/dev/null || true
  fi
fi

# Respaldo por Brevo desde dentro del contenedor (la API key nunca queda en argv ni logs del host).
docker exec -e WATCH_DETAIL="$DETAIL" midas-api-1 node -e '
const key = process.env.BREVO_API_KEY;
const to = process.env.ALERT_EMAIL || process.env.OPS_EMAIL;
const from = process.env.SENDER_EMAIL || process.env.SUPPORT_EMAIL;
if (!key || !to || !from) process.exit(0);
fetch("https://api.brevo.com/v3/smtp/email", {
  method: "POST",
  headers: { "api-key": key, "content-type": "application/json" },
  body: JSON.stringify({
    sender: { email: from, name: "MIDAS Watch" },
    to: [{ email: to }],
    subject: process.env.WATCH_DETAIL.slice(0, 140),
    textContent: process.env.WATCH_DETAIL,
  }),
}).then(r => { if (!r.ok) console.error("brevo http", r.status); }).catch(e => console.error("brevo error", e.message));
' || true
