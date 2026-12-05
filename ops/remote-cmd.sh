set -euo pipefail
cd /opt/app
echo "=== ESTADO.txt post-deploy ==="
cat /root/ESTADO.txt
echo "=== BITACORA tail ==="
tail -n 8 /root/BITACORA.md
echo "=== Último ciclo manual del deploy (saneado) ==="
LAST_BAK=$(ls -1td /root/bak-* | head -1)
[ -f "$LAST_BAK/manual-cycle.json" ] && cat "$LAST_BAK/manual-cycle.json" | sed -E 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<email>/g' || echo "sin manual-cycle.json"
echo
echo "=== Regenerar DIAGNOSTICO.txt con guarda IMAP ==="
docker exec midas-agent-1 python -u /app/selfcheck.py > /root/DIAGNOSTICO.txt 2>&1 || true
chmod 600 /root/DIAGNOSTICO.txt
python3 - <<'PY'
import json
d = json.load(open('/root/DIAGNOSTICO.txt'))
print('salud=', d.get('salud'))
print('problemas=', d.get('problemas'))
print('acciones=', d.get('acciones'))
print('imap=', d.get('chequeos', {}).get('imap'))
print('llm_resumen=', d.get('llm_resumen'))
print('msgs_por_estado=', d.get('msgs_por_estado'))
PY
echo "=== Servicios al arranque y clave arena-audit ==="
for s in docker containerd cron; do printf '%s=' "$s"; systemctl is-enabled "$s" || true; done
echo "arena_audit_keys=$(grep -c 'arena-audit' /root/.ssh/authorized_keys 2>/dev/null || echo 0)"
echo "uptime_antes_reboot: $(uptime -p)"

cat > /root/ROTACION-PENDIENTE.txt <<'ROT'
MIDAS — ROTACIONES OBLIGATORIAS PENDIENTES (NO EJECUTADAS por el agente)
Repo público: LeoAra03/MIDAS2 · Actualizar en /opt/app/.env.prod (chmod 600) y recrear contenedores.

1) GitHub PAT comprometido (pegado en chat y docs viejos del historial):
   - Revocar YA en https://github.com/settings/tokens (y fine-grained tokens).
   - Los paquetes GHCR midas-api/midas-web ya son públicos: no hace falta PAT nuevo para pull en el VPS.
   - Borrar la GitHub Variable VPS_PASS si quedó con la contraseña antigua (mantener sólo Repository Secret si se usa modo pass temporal).

2) Contraseña de root del VPS (apareció en historial git y chat):
   - En consola local SSH con clave (arena-audit intacta): passwd
   - Actualizar Repository Secret VPS_PASS desde tu PC:
       gh secret set VPS_PASS -R LeoAra03/MIDAS2
   - Recomendado tras verificar login con clave dedicada midas-github-deploy:
       /etc/ssh/sshd_config.d/00-auth.conf -> PasswordAuthentication no ; systemctl reload ssh

3) Brevo API key (filtrada previamente en agent/mail.py.bak en historial):
   - Brevo → SMTP & API → API Keys → generar nueva y revocar la anterior (xkeysib-...).
   - En VPS: python3 para reemplazar sólo BREVO_API_KEY= (y SMTP_PASS si aplica) en /opt/app/.env.prod sin imprimirla.
   - Aplicar: cd /opt/app && docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps --force-recreate api agent
   - Configurar en Brevo → Transactional → Webhooks eventos (hardBounce, spam, unsubscribe) hacia:
       https://midas-tech.duckdns.org/v1/webhooks/brevo?token=<BREVO_WEBHOOK_TOKEN>

4) MercadoPago Access Token + Webhook Secret (verificar titular comercial en panel MP; users/me dio user_type=normal, site_id=MLC):
   - MP Developers → Tus integraciones → Credenciales de producción (cuenta comercial) → rotar MP_ACCESS_TOKEN y MP_SIGNATURE_SECRET.
   - URL webhook productiva tras migrar DNS: https://midas-tech.duckdns.org/v1/webhooks/mp (hoy operativa también en https://midas-leoara.duckdns.org/v1/webhooks/mp vía notification_url por preferencia).
   - Recrear: docker compose --env-file .env.prod -f compose.prod.yaml up -d --no-deps --force-recreate api worker

5) Cloudflare R2 (S3_ACCESS_KEY / S3_SECRET_KEY presentes en docs viejos):
   - R2 → Manage API Tokens → crear token Object Read & Write limitado al bucket actual → revocar el anterior.
   - Actualizar S3_ACCESS_KEY y S3_SECRET_KEY en /opt/app/.env.prod y recrear api worker:
       cd /opt/app && docker compose --env-file .env.prod -f compose.prod.yaml up -d --no-deps --force-recreate api worker

6) Gmail App Password para IMAP (hoy AUTHENTICATIONFAILED):
   - Cuenta Google → Seguridad → Verificación en 2 pasos → Contraseñas de aplicaciones → generar nueva de 16 letras.
   - Actualizar IMAP_PASS= en /opt/app/.env.prod (sin espacios) y recrear agent:
       cd /opt/app && docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps --force-recreate agent
   - Verificar: docker exec midas-agent-1 python -c 'import agent,time; print(agent.act_scan(time.monotonic()+20))'

7) DuckDNS midas-tech (hoy apunta a 190.5.43.139):
   - Guardar token con chmod 600 en /root/.duckdns.token (sin pegarlo en chat) o actualizar A record a 138.68.17.10 en duckdns.org.
   - Luego actualizar PUBLIC_BASE_URL/SITE_URL/PUBLIC_API_URL a https://midas-tech.duckdns.org en .env.prod y:
       cd /opt/app && bash deploy/vps/apply.sh
ROT
chmod 600 /root/ROTACION-PENDIENTE.txt
printf '%s %s [FASE-10] — Pre-reboot OK en %s; /root/ROTACION-PENDIENTE.txt escrito (rotaciones NO ejecutadas). Reinicio programado.\n' "$(date +%F)" "$(date +%H:%M)" "$(git rev-parse --short HEAD)" >> /root/BITACORA.md
echo "PROGRAMANDO_REBOOT_EN_2S"
nohup sh -c 'sleep 2; systemctl reboot' >/dev/null 2>&1 &
echo "reboot_programado=OK"
