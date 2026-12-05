set -euo pipefail
cd /opt/app
python3 - <<'PY'
from pathlib import Path
p = Path('/opt/app/.env.prod')
lines = p.read_text(encoding='utf-8').splitlines()
out = []
placeholders = 0
for line in lines:
    if 'tudominio.com' in line or 'REEMPLAZAR_' in line:
        placeholders += 1
        k = line.split('=', 1)[0].strip()
        out.append(f'{k}=')
    else:
        out.append(line)
p.write_text('\n'.join(out) + '\n', encoding='utf-8')
print('placeholders_limpiados=', placeholders)
print('placeholders_restantes=', sum(1 for l in out if 'tudominio.com' in l or 'REEMPLAZAR_' in l))
PY
chmod 600 /opt/app/.env.prod
docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps --force-recreate api >/dev/null 2>&1
sleep 5
curl -s -m 10 https://midas-leoara.duckdns.org/v1/products | python3 -c 'import sys,json; d=json.load(sys.stdin)["payments"]; print("supportEmail_publicado=", repr(d.get("supportEmail")), "opsConfigured=", d.get("opsConfigured"))'

echo "=== Órdenes en BD (sin emails de clientes) ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c 'select "publicRef", plan, status, provider, "priceUsd", "priceClp", ("mpPaymentId" is not null) as tiene_mp_payment_id, ("payerRef" is not null) as tiene_comprobante, "createdAt", "paidAt" from "Order" order by "createdAt" desc limit 10;'

echo "=== F9: embudo y volumen del agente ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select status, count(*) from agt_leads group by 1 order by 2 desc;"
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select status, variant, count(*), min(sent_at)::date as primer_envio, max(sent_at)::date as ultimo_envio from agt_msgs group by 1,2 order by 1,2;"
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select sent_at::date as dia, count(*) as enviados from agt_msgs where status='sent' group by 1 order by 1 desc limit 10;"
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select count(*) filter (where clicked_at is not null) as visitas, count(*) filter (where opened_at is not null) as aperturas, count(*) as total_enviados from agt_msgs where status='sent';"
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select coalesce(notes,'(sin notas)') as fuente_o_nota, status, count(*) from agt_leads group by 1,2 order by 3 desc limit 12;"
echo "=== IMAP host (sin usuario/clave) ==="
python3 -c '
for l in open("/opt/app/.env.prod"):
    if l.startswith(("IMAP_HOST=", "IMAP_PORT=")): print(l.strip())
'
df -h / | tail -1
