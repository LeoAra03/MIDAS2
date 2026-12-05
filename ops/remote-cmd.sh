set -e
# Fase 3b — buscar token DuckDNS existente sin imprimir valores
echo "--- archivos con duckdns.org/update (excluyendo backups y repo .git) ---"
grep -rIl --exclude-dir=.git --exclude='*.sql*' --exclude='*.gz' 'duckdns.org/update' /etc/cron.d /etc/crontab /root/*.sh /opt/app/*.sh /usr/local/bin /etc/systemd/system 2>/dev/null | grep -v '/root/bak-' || echo "ninguno"
echo "--- claves DUCK* en /opt/app/.env.prod (solo nombres) ---"
grep -oE '^[A-Z_]*DUCK[A-Z_]*=' /opt/app/.env.prod 2>/dev/null || echo "ninguna"
echo "--- crontab root ---"
crontab -l 2>/dev/null | sed -E 's/token=[^ &]+/token=<redactado>/g' || echo "sin crontab"
echo "--- /etc/cron.d ---"
ls -la /etc/cron.d 2>/dev/null || true
