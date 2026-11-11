#!/usr/bin/env bash
set -Eeuo pipefail

INTERVAL="${AGENT_INTERVAL_SECONDS:-60}"
RUN_ONCE="${AGENT_RUN_ONCE:-/opt/liko/agent/run-once.sh}"

if ! [[ "$INTERVAL" =~ ^[1-9][0-9]*$ ]]; then
  echo "AGENT_INTERVAL_SECONDS debe ser un entero positivo." >&2
  exit 1
fi

while true; do
  if [[ -x "$RUN_ONCE" ]]; then
    timeout --signal=TERM --kill-after=10s "${AGENT_RUN_TIMEOUT_SECONDS:-300}" "$RUN_ONCE" \
      || echo "agent-loop: run-once falló o agotó su presupuesto; reintento en ${INTERVAL}s." >&2
  fi
  sleep "$INTERVAL"
done
