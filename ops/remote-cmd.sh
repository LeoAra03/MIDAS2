set -Eeuo pipefail

cd /opt/app

if [ ! -f /root/go-live.sh ]; then
  echo "gate_present=NO"
  echo "gate_exit=127"
else
  echo "gate_present=YES"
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
