set -e
# Fase 3 — estado DuckDNS (solo prefijo de 6 chars del token, nunca completo)
if [ -s /root/.duckdns.token ]; then
  printf 'token=presente bytes=%s prefijo=' "$(tr -d '[:space:]' < /root/.duckdns.token | wc -c)"
  tr -d '[:space:]' < /root/.duckdns.token | head -c 6; echo
else
  echo "token=ausente_en_/root/.duckdns.token"
fi
echo -n "midas-tech A: "; dig +short midas-tech.duckdns.org @1.1.1.1 | tr '\n' ' '; echo
echo -n "midas-leoara A: "; dig +short midas-leoara.duckdns.org @1.1.1.1 | tr '\n' ' '; echo
