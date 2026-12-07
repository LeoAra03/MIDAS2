#!/bin/bash
# Genera /opt/midas-caddy/sites.caddy.
# Sólo declara dominios que HOY resuelven al VPS: un 301 hacia un dominio caído
# o un certificado imposible deja Caddy en Restarting.
set -euo pipefail
CANON="${CANONICAL_DOMAIN:-midas-tech.tech}"
SITE=/opt/midas-caddy/sites.caddy
mkdir -p /opt/midas-caddy
{
  printf '%s {\n  import midas_site\n}\n\n' "$CANON"
  for d in midas-tech.duckdns.org midas-leoara.duckdns.org; do
    [ "$d" = "$CANON" ] && continue
    getent hosts "$d" >/dev/null 2>&1 || continue
    printf '%s {\n  redir https://%s{uri} 301\n}\n\n' "$d" "$CANON"
  done
} > "$SITE"
