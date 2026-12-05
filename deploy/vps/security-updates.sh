#!/usr/bin/env bash
# Ejecuta actualizaciones SOLO si el disco raíz está bajo el 65% de uso (regla operativa del VPS de 8.65 GB).
set -Eeuo pipefail

USED_PCT="$(df --output=pcent / | awk 'NR==2{gsub(/%/,"",$1);print $1}')"
if [ "${USED_PCT:-100}" -ge 65 ]; then
  echo "$(date -Is) omitido: disco al ${USED_PCT}% (se exige <65% antes de apt upgrade/unattended-upgrade)"
  exit 0
fi

if [ "${1:-}" = "--security-only" ]; then
  command -v unattended-upgrade >/dev/null 2>&1 && unattended-upgrade --dry-run=false || true
else
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get -y upgrade
  apt-get autoremove -y
  apt-get clean
fi
