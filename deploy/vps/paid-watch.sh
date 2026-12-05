#!/usr/bin/env bash
# Aviso de nuevos pagos PAID por Telegram (si /etc/midas-alerts.conf existe). Nunca imprime secretos.
set -Eeuo pipefail

STATE_FILE="${PAID_STATE_FILE:-/var/lib/midas-last}"
N="$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc 'select count(*) from "Order" where status=$$PAID$$' 2>/dev/null | tr -d ' \r\n' || true)"
[[ "$N" =~ ^[0-9]+$ ]] || exit 0

if [ ! -f "$STATE_FILE" ]; then
  # Primera ejecución tras instalar: siembra el contador sin re-notificar todo el historial.
  echo "$N" > "$STATE_FILE"
  chmod 600 "$STATE_FILE"
  exit 0
fi

L="$(cat "$STATE_FILE" 2>/dev/null || echo "$N")"
[[ "$L" =~ ^[0-9]+$ ]] || L="$N"

if [ "$N" -gt "$L" ] && [ -f /etc/midas-alerts.conf ]; then
  set -a
  # shellcheck disable=SC1091
  . /etc/midas-alerts.conf
  set +a
  if [ -n "${TG_TOKEN:-}" ] && [ -n "${TG_CHAT:-}" ]; then
    REFS="$(docker exec midas-postgres-1 psql -U filekit -d filekit -tAc 'select "publicRef" || $$ ($$ || plan || $$)$$ from "Order" where status=$$PAID$$ order by "paidAt" desc nulls last limit 3' 2>/dev/null | tr '\n' ' ' || true)"
    curl -fsS -m 8 -X POST "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" \
      --data-urlencode "chat_id=${TG_CHAT}" \
      --data-urlencode "text=MIDAS: PAGO APROBADO (+$((N - L)), total ${N}). Últimas: ${REFS}. Revisa /ops." >/dev/null || true
  fi
fi
echo "$N" > "$STATE_FILE"
chmod 600 "$STATE_FILE"
