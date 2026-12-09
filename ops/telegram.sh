#!/usr/bin/env bash
set -Eeuo pipefail

CONF="/etc/midas-alerts.conf"
if [ ! -r "$CONF" ]; then
  echo "telegram_status=MISSING_CONF"
  exit 1
fi

set -a
# shellcheck disable=SC1091
. "$CONF"
set +a

if [ -z "${TG_TOKEN:-}" ] || [ -z "${TG_CHAT:-}" ]; then
  echo "telegram_status=MISSING_CREDENTIALS"
  exit 1
fi

TEXT="MIDAS Fase 0: bot operativo | $(date -Is)"
curl -fsS -m 8 -X POST "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TG_CHAT}" \
  --data-urlencode "text=${TEXT}" >/dev/null
echo "telegram_status=SENT"
