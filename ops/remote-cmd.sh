set -uo pipefail
echo "=== GATE BASE (antes de empezar) ==="
GOUT=$(bash /root/go-live.sh 2>&1); GRC=$?
printf '%s\n' "$GOUT" | grep -E '^FAIL|^pass=' || true
echo "gate_exit=$GRC"
echo "--- salida completa gate (saneada) ---"
printf '%s\n' "$GOUT" | sed -E 's/(xkeysib|xsmtpsib|APP_USR-|ghp_|github_pat_)[A-Za-z0-9_-]+/<redactado>/g' | cut -c1-220

echo "=== /root/go-live.sh (fuente) ==="
sed -E 's/(xkeysib|xsmtpsib|APP_USR-|ghp_|github_pat_)[A-Za-z0-9_-]+/<redactado>/g' /root/go-live.sh

echo "=== /opt/app estado ==="
cd /opt/app && git log --oneline -1 && git status --short | head -20
echo "--- /opt/midas-handoff ---"; ls -la /opt/midas-handoff 2>/dev/null | head -20 || echo "no existe"

echo "=== Disco / imágenes / contenedores ==="
df -h / | tail -1
docker images --format '{{.Repository}}:{{.Tag}} | {{.ID}} | {{.Size}}'
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'

echo "=== Tipos de columnas y órdenes (sin emails) ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select table_name, column_name, data_type from information_schema.columns where (table_name='jobs' and column_name in ('id','order_id')) or (table_name='Order' and column_name in ('id','publicRef','plan','priceUsd','priceClp','mpPaymentId')) order by 1,2;"
docker exec midas-postgres-1 psql -U filekit -d filekit -c 'select "publicRef", plan, "priceUsd", "priceClp", status, coalesce(provider,'"'"'-'"'"') as provider, ("mpPaymentId" is not null) as tiene_mp_id from "Order" order by "createdAt" desc;'
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select status, count(*), max(created_at) from agt_msgs group by 1;"

echo "=== Brevo HTTP (sin imprimir clave) ==="
BK=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | cut -d= -f2- | tr -d '"'"'"' \r')
[ -n "$BK" ] && curl -s -o /dev/null -w 'brevo_account_http=%{http_code}\n' -m 10 -H "api-key: $BK" https://api.brevo.com/v3/account || echo "brevo_key_vacia=1"
unset BK

echo "=== Comentarios de claves autorizadas (sin material) ==="
awk '{print NR": "$1" "$NF}' /root/.ssh/authorized_keys 2>/dev/null || true
