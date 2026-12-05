#!/usr/bin/env bash
# Guardia de disco: poda sólo caché/imágenes colgadas si quedan <700 MB libres. Nunca toca volúmenes (pgdata).
set -Eeuo pipefail

AVAIL_MB="$(df --output=avail -m / | awk 'NR==2{print $1}')"
if [ "${AVAIL_MB:-9999}" -lt 700 ]; then
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f >/dev/null 2>&1 || true
  journalctl --vacuum-size=80M >/dev/null 2>&1 || true
  apt-get clean || true
fi
