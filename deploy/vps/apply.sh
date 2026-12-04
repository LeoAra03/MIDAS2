#!/usr/bin/env bash
# Aplicación idempotente en el VPS (root@138.68.17.10).
# Uso: cd /opt/app && bash deploy/vps/apply.sh
# Reglas: copia a /root/bak-$(date +%s)/ + pg_dump ANTES de tocar archivos; nunca imprime secretos;
# no recarga Caddy con midas-tech.duckdns.org hasta que dig +short apunte a 138.68.17.10.
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/app}"
VPS_IP="${VPS_IP:-138.68.17.10}"
PRIMARY_DOMAIN="midas-tech.duckdns.org"
LEGACY_DOMAIN="midas-leoara.duckdns.org"
SITE_DIR="/opt/site"

if [ "${EUID}" -ne 0 ]; then
  echo "Ejecutar como root." >&2
  exit 1
fi
cd "$APP_DIR"

BAK="/root/bak-$(date +%s)"
mkdir -p "$BAK"
chmod 700 "$BAK"
echo "== Respaldo previo en $BAK =="
for f in Caddyfile compose.prod.yaml compose.agent.yaml .env.prod PROMPT.md backup.sh watch.sh /etc/crontab /etc/cron.d/midas-ops /root/fix.sh /root/ESTADO.txt /root/BITACORA.md; do
  if [ -f "$f" ]; then
    dest="$BAK/$(echo "$f" | sed 's#^/##; s#/#__#g')"
    cp -a "$f" "$dest"
  fi
done

mkdir -p /opt/backups
chmod 700 /opt/backups
if docker ps --format '{{.Names}}' | grep -qx 'midas-postgres-1'; then
  docker exec midas-postgres-1 pg_dump -U filekit -d filekit --no-owner --no-privileges | gzip -1 >"$BAK/pre-apply-filekit.sql.gz"
  gzip -t "$BAK/pre-apply-filekit.sql.gz"
  chmod 600 "$BAK/pre-apply-filekit.sql.gz"
  echo "pg_dump verificado: $BAK/pre-apply-filekit.sql.gz ($(du -h "$BAK/pre-apply-filekit.sql.gz" | cut -f1))"
else
  echo "AVISO: midas-postgres-1 no está corriendo; se registró en ESTADO.txt."
fi

PENDIENTES=()
log_bitacora() {
  local fase="$1" detalle="$2"
  touch /root/BITACORA.md
  chmod 600 /root/BITACORA.md
  local marker="[$fase]"
  if ! grep -qF "$marker" /root/BITACORA.md 2>/dev/null; then
    printf '%s %s %s — %s\n' "$(date +%F)" "$(date +%H:%M)" "$marker" "$detalle" >> /root/BITACORA.md
  fi
}

chmod 700 backup.sh watch.sh deploy/vps/*.sh 2>/dev/null || true
if [ -f .env.prod ]; then
  chmod 600 .env.prod
else
  PENDIENTES+=("Crear /opt/app/.env.prod desde deploy/vps/.env.prod.example con secretos rotados y ejecutar chmod 600 /opt/app/.env.prod")
fi
[ -f PROMPT.md ] && chown 10001:10001 PROMPT.md || true

echo "== Fase 0: inventario =="
USED_PCT="$(df --output=pcent / | awk 'NR==2{gsub(/%/,"",$1);print $1}')"
docker ps --format 'table {{.Names}}\t{{.Status}}'

echo "== DNS persistente (systemd-resolved) =="
if systemctl is-active --quiet systemd-resolved 2>/dev/null; then
  mkdir -p /etc/systemd/resolved.conf.d
  if [ ! -f /etc/systemd/resolved.conf.d/dns.conf ]; then
    printf '[Resolve]\nDNS=1.1.1.1 8.8.8.8\nFallbackDNS=9.9.9.9\n' > /etc/systemd/resolved.conf.d/dns.conf
    systemctl restart systemd-resolved
  fi
fi

echo "== Fase 2: DuckDNS $PRIMARY_DOMAIN =="
PRIMARY_IP="$(dig +short +time=3 +tries=1 "$PRIMARY_DOMAIN" @1.1.1.1 2>/dev/null | grep -E '^[0-9.]+$' | head -n1 || true)"
if [ "$PRIMARY_IP" != "$VPS_IP" ]; then
  DUCK_FILE="$(grep -rIl --exclude='*.sql*' --exclude='*.gz' 'duckdns.org/update' /root /etc/cron.d /etc/crontab /opt/app 2>/dev/null | grep -v "^$BAK" | head -n1 || true)"
  DUCK_TOKEN=""
  if [ -n "$DUCK_FILE" ]; then
    DUCK_TOKEN="$(grep -oE 'token=[0-9a-fA-F-]{30,}' "$DUCK_FILE" | head -n1 | cut -d= -f2 || true)"
  fi
  if [ -n "$DUCK_TOKEN" ]; then
    RESP="$(curl -fsS -m 10 "https://www.duckdns.org/update?domains=midas-tech&token=${DUCK_TOKEN}&ip=${VPS_IP}" || echo ERR)"
    if [ "$RESP" = "OK" ]; then
      echo "DuckDNS midas-tech actualizado a $VPS_IP; esperando propagación (máx. 45 s)…"
      for _ in 1 2 3 4 5 6 7 8 9; do
        sleep 5
        PRIMARY_IP="$(dig +short +time=3 +tries=1 "$PRIMARY_DOMAIN" @1.1.1.1 2>/dev/null | grep -E '^[0-9.]+$' | head -n1 || true)"
        [ "$PRIMARY_IP" = "$VPS_IP" ] && break
      done
    fi
  else
    echo "No se encontró token DuckDNS en el servidor."
  fi
fi
unset DUCK_TOKEN

DOMAIN_READY=0
if [ "$PRIMARY_IP" = "$VPS_IP" ]; then
  DOMAIN_READY=1
else
  PENDIENTES+=("Actualizar IP DuckDNS de midas-tech: curl -s 'https://www.duckdns.org/update?domains=midas-tech&token=<TOKEN_DUCKDNS>&ip=${VPS_IP}' (hoy resuelve ${PRIMARY_IP:-sin_registro}) y reejecutar bash /opt/app/deploy/vps/apply.sh")
fi

echo "== Fase 1/3: servicios Docker y migraciones =="
if [ -f .env.prod ]; then
  docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --remove-orphans
  sleep 8
  if docker ps --format '{{.Names}}' | grep -qx 'midas-agent-1'; then
    docker exec midas-agent-1 python -c 'import db; db.init(); print("normalizacion:", db.normalize_states()); print("leads_muertos_purgados:", db.purge_dead_leads(90))'
  fi
fi

echo "== Caddy: validar antes de recargar =="
if [ "$DOMAIN_READY" = "1" ] && [ -f .env.prod ]; then
  if docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml exec -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile; then
    docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
    sleep 4
    NEW_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 10 "https://$PRIMARY_DOMAIN/" || echo 000)"
    OLD_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 10 "https://$LEGACY_DOMAIN/" || echo 000)"
    echo "Verificación HTTP: nuevo=$NEW_CODE (esperado 200) · viejo=$OLD_CODE (esperado 301)"
    if [ "$NEW_CODE" = "200" ] && [ "$OLD_CODE" = "301" ]; then
      log_bitacora "FASE-2" "Dominio $PRIMARY_DOMAIN activo con 200 y 301 permanente desde $LEGACY_DOMAIN; Caddy validado y recargado."
    else
      PENDIENTES+=("Revisar emisión TLS de Caddy: docker logs --tail 80 midas-caddy-1 (nuevo=$NEW_CODE viejo=$OLD_CODE)")
    fi
  else
    echo "caddy validate falló: NO se recargó Caddy." >&2
  fi
else
  echo "Caddy NO recargado con dominio nuevo: $PRIMARY_DOMAIN resuelve '${PRIMARY_IP:-nada}' != $VPS_IP."
fi

echo "== Fase 3/4: cron operativo, backups y auto-diagnóstico =="
cat > /etc/cron.d/midas-ops <<'CRON'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
23 3 * * * root /opt/app/backup.sh >> /var/log/midas-backup-cron.log 2>&1
37 3 * * * root /opt/app/deploy/vps/security-updates.sh --security-only >> /var/log/midas-security-updates.log 2>&1
*/5 * * * * root /opt/app/watch.sh >> /var/log/midas-watch.log 2>&1
17 4 * * * root docker exec midas-agent-1 python -u /app/selfcheck.py > /root/DIAGNOSTICO.txt 2>&1
CRON
chmod 644 /etc/cron.d/midas-ops
bash /opt/app/backup.sh || PENDIENTES+=("Backup falló: revisar /opt/backups/backup.log y espacio en disco")

echo "== Endurecimiento de SO (sólo con disco <65%) =="
if [ "${USED_PCT:-100}" -lt 65 ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq fail2ban unattended-upgrades
  cat > /etc/fail2ban/jail.d/midas-sshd.local <<'F2B'
[sshd]
enabled = true
port = ssh
maxretry = 5
findtime = 10m
bantime = 1h
F2B
  # Desactiva el timer diario sin guardia y deja sólo el cron con guardia de disco <65% (orígenes *-security).
  cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "0";
APT
  systemctl enable --now fail2ban
  bash /opt/app/deploy/vps/security-updates.sh
  log_bitacora "FASE-3-SEG" "fail2ban sshd activo y apt upgrade aplicado con disco al ${USED_PCT}% (<65%)."
else
  PENDIENTES+=("Disco al ${USED_PCT}% (>=65%): liberar espacio con 'docker image prune -f && journalctl --vacuum-size=80M && apt-get clean' (sin borrar volúmenes) y luego reejecutar bash /opt/app/deploy/vps/apply.sh para instalar fail2ban y aplicar los upgrades pendientes")
fi

echo "== Verificación del agente y salud =="
HEALTH_BODY="$(curl -s -m 8 http://127.0.0.1:8090/health 2>/dev/null || true)"
if [ -f .env.prod ] && docker ps --format '{{.Names}}' | grep -qx 'midas-agent-1'; then
  docker exec midas-agent-1 python -c 'import agent,json; print(json.dumps(agent.cycle(manual=True), default=str))' > "$BAK/manual-cycle.json" 2>&1 || true
fi

log_bitacora "FASE-1" "Respaldo en $BAK, stack actualizado, agt_* normalizado con índices y retención de leads muertos 90d."
log_bitacora "FASE-4" "Cron /etc/cron.d/midas-ops instalado: backup 03:23 (7d), watch 5 min, selfcheck 04:17 -> /root/DIAGNOSTICO.txt."

{
  echo "MIDAS — ESTADO OPERATIVO ($(date -Is))"
  echo "Backup de esta corrida: $BAK"
  echo "Sitio estático esperado: $SITE_DIR (montado en Caddy :ro)"
  echo "Dominio principal $PRIMARY_DOMAIN -> ${PRIMARY_IP:-sin DNS} (listo=$DOMAIN_READY)"
  echo "Disco raíz usado: ${USED_PCT}%"
  echo "--- docker ps ---"
  docker ps --format '{{.Names}} | {{.Status}}'
  echo "--- agente /health (127.0.0.1:8090) ---"
  echo "${HEALTH_BODY:-sin respuesta}"
  echo "--- último backup ---"
  ls -1t /opt/backups/db-*.sql.gz 2>/dev/null | head -n 3 || echo "ninguno"
  echo "--- PENDIENTES ---"
  if [ "${#PENDIENTES[@]}" -eq 0 ]; then
    echo "(ninguno detectado por apply.sh; revisar rotación de secretos en README.md)"
  else
    printf ' - %s\n' "${PENDIENTES[@]}"
  fi
} > /root/ESTADO.txt
chmod 600 /root/ESTADO.txt

echo "Listo. Resumen en /root/ESTADO.txt y bitácora en /root/BITACORA.md."
