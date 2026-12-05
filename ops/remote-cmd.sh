set -euo pipefail
cd /opt/app
LAST_BAK=$(ls -1td /root/bak-* | head -1)
echo "=== Ciclo manual del deploy PR #6 ($LAST_BAK) ==="
[ -f "$LAST_BAK/manual-cycle.json" ] && cat "$LAST_BAK/manual-cycle.json" | sed -E 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<email>/g'; echo
echo "=== Borradores A/B generados (sin destinatarios) ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select status, variant, prompt_version, llm_model, count(*) from agt_msgs group by 1,2,3,4 order by 1,2;"
echo "=== Muestra de borrador real (sin email ni link de baja) ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -tA -c "select variant || ' | ' || subject || E'\n' || split_part(body, E'\n\nMIDAS', 1) from agt_msgs where status='draft' order by id desc limit 2;"

docker exec midas-agent-1 python -u /app/selfcheck.py > /root/DIAGNOSTICO.txt 2>&1 || true
chmod 600 /root/DIAGNOSTICO.txt
python3 - <<'PY'
import json
d = json.load(open('/root/DIAGNOSTICO.txt'))
print('=== DIAGNOSTICO FINAL ===')
print('salud=', d['salud'])
print('problemas=', d['problemas'])
print('acciones=', d['acciones'])
print('brevo_live=', d['chequeos'].get('brevo_live'))
print('imap=', d['chequeos'].get('imap'))
print('backlog_queued_sin_borrador=', d['chequeos'].get('backlog_queued_sin_borrador'))
PY

printf '%s %s [FASE-10] — Cierre verificado en 0965181 tras reboot: 6 contenedores auto-start, /health ok, drafts A/B activos; PENDIENTES: Brevo 401, IMAP AUTH, DuckDNS midas-tech y disco 73%% (>=65%%).\n' "$(date +%F)" "$(date +%H:%M)" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md

cat >> /root/ESTADO.txt <<EOF

=== CIERRE FASE 10 ($(date -Is)) ===
SHA final desplegado: $(git rev-parse HEAD)
Uptime post-reboot: $(uptime -p)
Backups verificados: /root/bak-1796442128 (F1) · $LAST_BAK (deploy PR #6) · /opt/backups/db-2026-12-05-043348.sql.gz (restore-check OK: 9 tablas)
Runbook de rotaciones (NO ejecutadas): /root/ROTACION-PENDIENTE.txt
Plan comercial: /opt/app/PLAN-30-DIAS.md
PENDIENTES DEL DUEÑO:
 1. BREVO_API_KEY responde HTTP 401 (envíos/agente/alertas email detenidos; borradores A/B se conservan en draft y salen solos al rotar). /v1/support guarda en /ops sin perder consultas.
 2. IMAP_PASS inválido (Gmail App Password): seguimientos paso 2/3 en pausa segura anti-BAJA hasta actualizar IMAP_PASS.
 3. DuckDNS midas-tech.duckdns.org apunta a 190.5.43.139 y no hay token en el VPS: guardar token en /root/.duckdns.token (600) o cambiar A a 138.68.17.10; luego PUBLIC_BASE_URL/SITE_URL -> midas-tech y bash deploy/vps/apply.sh.
 4. Disco al 73% (>=65%): fail2ban y apt upgrade aplazados por guardia (podar cachés o ampliar disco del droplet 625036357).
 5. Confirmar en panel MercadoPago titular comercial (API /users/me: MLC, user_type=normal, token APP_USR producción válido).
 6. Definir GitHub Variable NEXT_PUBLIC_WHATSAPP (con código país, sólo dígitos) para activar CTA WhatsApp y SUPPORT_EMAIL comercial público si se desea mostrar correo en web.
 7. Confirmar si widget Ko-fi E4L22BU66P va como apoyo opcional o se descarta (fue pegado en chat).
EOF
chmod 600 /root/ESTADO.txt
echo "=== ESTADO.txt (cierre) ==="
tail -n 22 /root/ESTADO.txt
echo "=== BITACORA (últimas 6) ==="
tail -n 6 /root/BITACORA.md
echo "=== Salud pública final ==="
curl -s -o /dev/null -w 'home HTTP %{http_code}\n' -m 10 https://midas-leoara.duckdns.org/
curl -s -m 12 https://midas-leoara.duckdns.org/health; echo
df -h / | tail -1
free -m | awk 'NR==2{print "mem_used_MB="$3" mem_available_MB="$7}'
