#!/usr/bin/env bash
# Aplicación idempotente en el VPS (root@138.68.17.10).
# Uso: cd /opt/app && bash deploy/vps/apply.sh
# Reglas: backup verificado ANTES de tocar nada; nunca imprime secretos; Caddy sólo redirige a
# midas-tech.duckdns.org cuando su DNS apunta a 138.68.17.10 y la configuración valida.
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/app}"
VPS_IP="${VPS_IP:-138.68.17.10}"
PRIMARY_DOMAIN="${PRIMARY_DOMAIN:-midas-tech.duckdns.org}"
LEGACY_DOMAIN="${LEGACY_DOMAIN:-midas-leoara.duckdns.org}"
SITE_DIR="/opt/site"
CADDY_STATE_DIR="/opt/midas-caddy"

if [ "${EUID}" -ne 0 ]; then
  echo "Ejecutar como root." >&2
  exit 1
fi
cd "$APP_DIR"
git config core.fileMode false
# Serializa con watch.sh y deploy.yml para que un cron nunca compita con un despliegue.
exec 9>/tmp/midas-compose.lock
flock -w 180 9

BAK="/root/bak-$(date +%s)"
mkdir -p "$BAK"
chmod 700 "$BAK"
echo "== Respaldo previo en $BAK =="
for f in Caddyfile compose.prod.yaml compose.agent.yaml .env.prod PROMPT.md backup.sh watch.sh /etc/crontab /etc/cron.d/midas-ops /root/ESTADO.txt /root/BITACORA.md; do
  if [ -f "$f" ]; then
    dest="$BAK/$(echo "$f" | sed 's#^/##; s#/#__#g')"
    cp -a "$f" "$dest"
  fi
done
crontab -l 2>/dev/null > "$BAK/root-crontab.txt" || true
chmod 600 "$BAK/root-crontab.txt"
if [ -f "$CADDY_STATE_DIR/sites.caddy" ]; then
  cp -a "$CADDY_STATE_DIR/sites.caddy" "$BAK/sites.caddy"
fi
if [ -d /opt/site ]; then
  mkdir -p "$BAK/site"
  cp -a /opt/site/. "$BAK/site/"
fi

mkdir -p /opt/backups
chmod 700 /opt/backups
if docker ps --format '{{.Names}}' | grep -qx 'midas-postgres-1'; then
  TMP_DUMP="$BAK/.pre-apply-filekit.sql.gz.part"
  docker exec midas-postgres-1 pg_dump -U filekit -d filekit --no-owner --no-privileges | gzip -1 > "$TMP_DUMP"
  gzip -t "$TMP_DUMP"
  [ "$(stat -c%s "$TMP_DUMP")" -gt 1000 ]
  mv "$TMP_DUMP" "$BAK/pre-apply-filekit.sql.gz"
  chmod 600 "$BAK/pre-apply-filekit.sql.gz"
  echo "pg_dump verificado: $BAK/pre-apply-filekit.sql.gz ($(du -h "$BAK/pre-apply-filekit.sql.gz" | cut -f1))"
else
  echo "ABORTADO: midas-postgres-1 no está corriendo; sin dump previo no se aplica." >&2
  exit 1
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

chmod 755 backup.sh watch.sh deploy/vps/*.sh 2>/dev/null || true
if [ -f .env.prod ]; then
  chmod 600 .env.prod
else
  echo "ABORTADO: falta /opt/app/.env.prod" >&2
  exit 1
fi
[ -f PROMPT.md ] && chown 10001:10001 PROMPT.md 2>/dev/null || true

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

resolve_a() {
  dig +short +time=3 +tries=1 "$1" @1.1.1.1 2>/dev/null | grep -E '^[0-9.]+$' | head -n1 || true
}

echo "== Fase 2: DuckDNS $PRIMARY_DOMAIN =="
PRIMARY_IP="$(resolve_a "$PRIMARY_DOMAIN")"
LEGACY_IP="$(resolve_a "$LEGACY_DOMAIN")"
if [ "$PRIMARY_IP" != "$VPS_IP" ]; then
  DUCK_TOKEN=""
  if [ -s /root/.duckdns.token ]; then
    DUCK_TOKEN="$(tr -d '[:space:]' < /root/.duckdns.token)"
  else
    DUCK_FILE="$(grep -rIl --exclude-dir=.git --exclude-dir='bak-*' --exclude='*.sql*' --exclude='*.gz' 'duckdns.org/update' /root /etc/cron.d /etc/crontab /usr/local/bin 2>/dev/null | head -n1 || true)"
    if [ -n "$DUCK_FILE" ]; then
      DUCK_TOKEN="$(grep -oE 'token=[0-9a-fA-F-]{30,}' "$DUCK_FILE" | head -n1 | cut -d= -f2 || true)"
    fi
  fi
  if [ -n "$DUCK_TOKEN" ]; then
    RESP="$(curl -fsS -m 10 "https://www.duckdns.org/update?domains=midas-tech,midas-leoara&token=${DUCK_TOKEN}&ip=${VPS_IP}" || echo ERR)"
    if [ "$RESP" = "OK" ]; then
      echo "DuckDNS actualizado a $VPS_IP; esperando propagación (máx. 45 s)…"
      for _ in 1 2 3 4 5 6 7 8 9; do
        sleep 5
        PRIMARY_IP="$(resolve_a "$PRIMARY_DOMAIN")"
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
  PENDIENTES+=("Actualizar IP DuckDNS de midas-tech: guardar token en /root/.duckdns.token (chmod 600) o ejecutar curl -s 'https://www.duckdns.org/update?domains=midas-tech&token=<TOKEN_DUCKDNS>&ip=${VPS_IP}' (hoy resuelve ${PRIMARY_IP:-sin_registro}) y reejecutar bash /opt/app/deploy/vps/apply.sh")
fi

echo "== Generar y validar bloques Caddy ANTES de levantar servicios =="
mkdir -p "$CADDY_STATE_DIR"
chmod 755 "$CADDY_STATE_DIR"
SITES_TMP="$CADDY_STATE_DIR/.sites.caddy.new"
# Dominios literales (NUNCA {dominio}: Caddy interpreta llaves simples como placeholders de request).
if [ "$DOMAIN_READY" = "1" ]; then
  cat > "$SITES_TMP" <<EOF_SITES
${LEGACY_DOMAIN} {
	redir https://${PRIMARY_DOMAIN}{uri} 301
}

${PRIMARY_DOMAIN} {
	import midas_site
}
EOF_SITES
else
  SERVE_HOSTS=""
  [ "$LEGACY_IP" = "$VPS_IP" ] && SERVE_HOSTS="$LEGACY_DOMAIN"
  if [ -z "$SERVE_HOSTS" ]; then
    echo "AVISO: ni $PRIMARY_DOMAIN ni $LEGACY_DOMAIN resuelven a $VPS_IP; Caddy conserva $LEGACY_DOMAIN local."
    SERVE_HOSTS="$LEGACY_DOMAIN"
  fi
  cat > "$SITES_TMP" <<EOF_SITES
${SERVE_HOSTS} {
	import midas_site
}
EOF_SITES
fi
chmod 644 "$SITES_TMP"
if ! docker run --rm \
  -v "$APP_DIR/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$CADDY_STATE_DIR:/etc/caddy/conf.d:ro" \
  -e PRIMARY_DOMAIN="$PRIMARY_DOMAIN" \
  -e LEGACY_DOMAIN="$LEGACY_DOMAIN" \
  caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > "$BAK/caddy-validate.log" 2>&1; then
  echo "ABORTADO: caddy validate falló; NO se reemplazó sites.caddy ni se tocó el stack:" >&2
  tail -8 "$BAK/caddy-validate.log" >&2
  rm -f "$SITES_TMP"
  exit 1
fi
mv "$SITES_TMP" "$CADDY_STATE_DIR/sites.caddy"

echo "== Fase 1/3: imágenes GHCR, servicios Docker y migraciones =="
docker rm -f midas-web-1 >/dev/null 2>&1 || true
docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml pull api worker \
  || echo "AVISO: pull GHCR falló (red/cuota); se usan las imágenes locales disponibles."
docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --remove-orphans
sleep 10
if docker ps --format '{{.Names}}' | grep -qx 'midas-agent-1'; then
  docker exec midas-agent-1 python -c 'import db; db.init(); print("normalizacion:", db.normalize_states()); print("leads_muertos_purgados:", db.purge_dead_leads(90))'
fi

echo "== Caddy: recargar configuración ya validada =="
if docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
  sleep 5
  if [ "$DOMAIN_READY" = "1" ]; then
    NEW_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 12 "https://$PRIMARY_DOMAIN/" || echo 000)"
    OLD_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 12 "https://$LEGACY_DOMAIN/" || echo 000)"
    echo "Verificación HTTP: nuevo=$NEW_CODE (esperado 200) · viejo=$OLD_CODE (esperado 301)"
    if [ "$NEW_CODE" = "200" ] && [ "$OLD_CODE" = "301" ]; then
      log_bitacora "FASE-2" "Dominio $PRIMARY_DOMAIN activo con 200 y 301 permanente desde $LEGACY_DOMAIN; Caddy validado y recargado."
    else
      PENDIENTES+=("Revisar emisión TLS de Caddy: docker logs --tail 80 midas-caddy-1 (nuevo=$NEW_CODE viejo=$OLD_CODE)")
    fi
  else
    LIVE_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 12 "https://$LEGACY_DOMAIN/" || echo 000)"
    echo "Verificación HTTP en dominio activo $LEGACY_DOMAIN: $LIVE_CODE (sin 301 hasta que $PRIMARY_DOMAIN apunte al VPS)"
    log_bitacora "FASE-2-PEND" "Caddy sirve el stack nuevo en $LEGACY_DOMAIN (HTTP $LIVE_CODE) sin redirigir a $PRIMARY_DOMAIN hasta migrar DNS."
  fi
else
  echo "caddy reload falló: revisar docker logs --tail 80 midas-caddy-1" >&2
fi

echo "== Fase 3/4: cron operativo reconciliado (preserva /root/arena-key.sh) =="
# Quita del crontab personal las tareas MIDAS heredadas (incluido el ciclo horario duplicado con otro lock)
# y conserva intactas las líneas ajenas a MIDAS, en particular arena-key.sh.
crontab -l 2>/dev/null | grep -vE 'midas-(disk|watch|paid|backup)|agent\.cycle|bounces\.sh|selfcheck\.py|docker (builder|image) prune' | crontab - || true
cat > /etc/cron.d/midas-ops <<'CRON'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
23 3 * * * root /opt/app/backup.sh >> /var/log/midas-backup-cron.log 2>&1
37 3 * * * root /opt/app/deploy/vps/security-updates.sh --security-only >> /var/log/midas-security-updates.log 2>&1
*/5 * * * * root /opt/app/watch.sh >> /var/log/midas-watch.log 2>&1
*/5 * * * * root /opt/app/deploy/vps/paid-watch.sh >> /var/log/midas-paid.log 2>&1
*/30 * * * * root /opt/app/deploy/vps/disk-guard.sh
40 * * * * root /opt/app/deploy/vps/bounces.sh >> /var/log/midas-bounces.log 2>&1
17 4 * * * root docker exec midas-agent-1 python -u /app/selfcheck.py > /root/DIAGNOSTICO.txt 2>&1
0 4 * * 0 root docker builder prune -af && docker image prune -f
CRON
chmod 644 /etc/cron.d/midas-ops
# El scheduler interno del contenedor agent ya corre cada RUN_EVERY_MIN con /tmp/cycle.lock y deadlines;
# no debe haber un segundo agent.cycle() en cron.
bash /opt/app/backup.sh || PENDIENTES+=("Backup diario falló: revisar /opt/backups/backup.log y espacio en disco")

echo "== Endurecimiento de SO (sólo con disco <65%) =="
if [ "${USED_PCT:-100}" -lt 65 ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq fail2ban unattended-upgrades
  mkdir -p /etc/fail2ban/jail.d
  cat > /etc/fail2ban/jail.d/midas-sshd.local <<'F2B'
[sshd]
enabled = true
port = ssh
maxretry = 5
findtime = 10m
bantime = 1h
F2B
  cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "0";
APT
  systemctl enable --now fail2ban
  bash /opt/app/deploy/vps/security-updates.sh
  log_bitacora "FASE-3-SEG" "fail2ban sshd activo y apt upgrade aplicado con disco al ${USED_PCT}% (<65%)."
else
  PENDIENTES+=("Disco al ${USED_PCT}% (>=65%): upgrades de SO y fail2ban aplazados por guardia de disco; podar imágenes locales viejas tras confirmar GHCR y reejecutar apply.sh")
fi

echo "== Verificación del agente y salud =="
HEALTH_BODY="$(curl -s -m 8 http://127.0.0.1:8090/health 2>/dev/null || true)"
if docker ps --format '{{.Names}}' | grep -qx 'midas-agent-1'; then
  docker exec midas-agent-1 python -c 'import agent,json; print(json.dumps(agent.cycle(manual=True), default=str))' > "$BAK/manual-cycle.json" 2>&1 || true
fi

log_bitacora "FASE-1" "Respaldo en $BAK, stack actualizado ($(git rev-parse --short HEAD)), agt_* normalizado y retención de leads muertos 90d."
log_bitacora "FASE-4" "Cron /etc/cron.d/midas-ops único: backup 03:23 (7d), watch+pagos 5 min, rebotes Brevo horario, selfcheck 04:17 -> /root/DIAGNOSTICO.txt. LEER /root/DIAGNOSTICO.txt a diario."

{
  echo "MIDAS — ESTADO OPERATIVO ($(date -Is))"
  echo "Commit desplegado: $(git rev-parse HEAD)"
  echo "Backup de esta corrida: $BAK"
  echo "Sitio estático: $SITE_DIR (montado en Caddy :ro)"
  echo "Dominio principal $PRIMARY_DOMAIN -> ${PRIMARY_IP:-sin DNS} (listo=$DOMAIN_READY)"
  echo "Dominio legado $LEGACY_DOMAIN -> ${LEGACY_IP:-sin DNS}"
  echo "Disco raíz usado: ${USED_PCT}%"
  echo "--- docker ps ---"
  docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'
  echo "--- api /health ---"
  echo "${HEALTH_BODY:-sin respuesta}"
  echo "--- último backup ---"
  ls -1t /opt/backups/db-*.sql.gz 2>/dev/null | head -n 3 || echo "ninguno"
  echo "--- PENDIENTES ---"
  if [ "${#PENDIENTES[@]}" -eq 0 ]; then
    echo "(ninguno detectado por apply.sh; revisar rotación de secretos en README.md y PLAN-30-DIAS.md)"
  else
    printf ' - %s\n' "${PENDIENTES[@]}"
  fi
} > /root/ESTADO.txt
chmod 600 /root/ESTADO.txt

echo "Listo. Resumen en /root/ESTADO.txt y bitácora en /root/BITACORA.md."
