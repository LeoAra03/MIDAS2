#!/usr/bin/env bash
# Vigilancia ligera del VPS: web pública, /health real y disco.
# Las credenciales de Brevo se leen SOLO dentro del contenedor api (nunca en argv ni logs del host).
# Cron sugerido: */5 * * * * /opt/app/watch.sh
set -Eeuo pipefail

SITE_URL="${SITE_URL:-https://midas-tech.duckdns.org}"
STATE_FILE="${WATCH_STATE_FILE:-/var/tmp/midas-watch-last-alert}"
THROTTLE_SECONDS=1800

WEB_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 10 "$SITE_URL/" || echo 000)"
HEALTH_JSON="$(curl -s -m 10 "$SITE_URL/health" || true)"
HEALTH_STATUS="$(printf '%s' "$HEALTH_JSON" | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("status","invalid"))
except Exception: print("unreachable")' 2>/dev/null || echo unreachable)"
DISK_PCT="$(df / | awk 'NR==2{gsub(/%/,"",$5);print $5}')"

REASONS=""
[ "$WEB_CODE" = "200" ] || REASONS="${REASONS} web_http=$WEB_CODE"
[ "$HEALTH_STATUS" = "ok" ] || [ "$HEALTH_STATUS" = "degraded" ] || REASONS="${REASONS} health=$HEALTH_STATUS"
[ "${DISK_PCT:-0}" -le 90 ] || REASONS="${REASONS} disco=${DISK_PCT}%"

if [ -z "$REASONS" ]; then
  exit 0
fi

NOW="$(date +%s)"
LAST="$(cat "$STATE_FILE" 2>/dev/null || echo 0)"
if [ $((NOW - LAST)) -lt "$THROTTLE_SECONDS" ]; then
  exit 0
fi
echo "$NOW" >"$STATE_FILE"

DETAIL="ALERTA MIDAS:${REASONS} | uptime=$(uptime -p 2>/dev/null || true)"
echo "$(date -Is)$DETAIL" >&2

# Envía por Brevo desde dentro del contenedor usando sus variables de entorno; no expone la API key en ps/logs.
docker exec -e WATCH_DETAIL="$DETAIL" midas-api-1 node -e '
const key = process.env.BREVO_API_KEY;
const to = process.env.ALERT_EMAIL || process.env.OPS_EMAIL;
const from = process.env.SENDER_EMAIL || process.env.SUPPORT_EMAIL;
if (!key || !to || !from) { console.error("alerta no enviada: faltan BREVO_API_KEY / ALERT_EMAIL / SENDER_EMAIL"); process.exit(0); }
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
