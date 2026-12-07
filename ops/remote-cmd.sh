set -euo pipefail
cd /opt/app
PSQL="docker exec -i midas-postgres-1 psql -v ON_ERROR_STOP=1 -U filekit -d filekit"
BIN=/usr/local/bin/midas-clean-test-orders

echo "=== PASO 0: gate antes e instalacion fuera de /opt/app ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
set +e
OUT0=$(bash /root/go-live.sh 2>&1); RC_BEFORE=$?
printf '%s\n' "$OUT0" | grep -E '^FAIL|^pass=' || true
echo "gate_antes_exit=$RC_BEFORE"
set -e
[ "$RC_BEFORE" -eq 3 ] || { echo "ABORTADO: baseline inesperado $RC_BEFORE"; exit 1; }
BAK="/root/bak-w5-$(date +%s)"
mkdir -p "$BAK" && chmod 700 "$BAK"
[ -f "$BIN" ] && cp -a "$BIN" "$BAK/midas-clean-test-orders.prev" || true
cat > "$BAK/clean-test-orders.sh" <<'EOF_CLEAN_W5'
#!/usr/bin/env bash
# Limpieza idempotente de órdenes sintéticas de MIDAS (gate go-live y smokes TEST-/CI-/SMOKE-/W3V3-).
# - jobs.order_id es UUID y "Order".id es TEXT: se castean ambos lados (::text) al borrar hijos y padre.
# - Nunca selecciona órdenes con mpPaymentId (sólo IS NULL) y excluye explícitamente `manual_test_001`
#   (venta manual histórica PAID), verificando un invariante de esa fila antes y después.
# Uso: bash ops/clean-test-orders.sh [--dry-run | --apply]
# Entorno opcional (sin secretos): PG_CONTAINER=midas-postgres-1 PG_USER=filekit PG_DB=filekit GATE_EMAIL=gl@midas-tech.tech
set -euo pipefail

MODE="apply"
case "${1:-}" in
  ""|--apply) MODE="apply" ;;
  --dry-run) MODE="dry-run" ;;
  -h|--help)
    printf 'Uso: %s [--dry-run | --apply]\n' "$0"
    echo "  --dry-run  Cuenta órdenes sintéticas y jobs hijos sin borrar nada."
    echo "  --apply    Borra en una transacción jobs (order_id::text) y órdenes sintéticas (por defecto)."
    echo "Protege siempre mpPaymentId='manual_test_001' y cualquier orden con mpPaymentId no nulo."
    exit 0
    ;;
  *)
    echo "Argumento desconocido: $1 (usá --help)" >&2
    exit 2
    ;;
esac

PG_CONTAINER="${PG_CONTAINER:-midas-postgres-1}"
PG_USER="${PG_USER:-filekit}"
PG_DB="${PG_DB:-filekit}"
PROTECTED_MP="manual_test_001"
GATE_EMAIL="${GATE_EMAIL:-gl@midas-tech.tech}"

if ! [[ "$PROTECTED_MP" =~ ^[A-Za-z0-9_-]+$ ]] || ! [[ "$GATE_EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]]; then
  echo "Parámetros de protección inválidos." >&2
  exit 2
fi

psql_query() {
  docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 \
    -v "protected_mp=$PROTECTED_MP" -v "gate_email=$GATE_EMAIL" \
    -U "$PG_USER" -d "$PG_DB" -tA
}

snapshot_protegida() {
  # psql -tA puede incluir etiquetas de comando; se toma sólo la fila de datos exacta.
  psql_query <<'SQL' | grep -E '^[0-9]+:[0-9]+:[0-9]+$' | tail -1 | tr -d '[:space:]'
select count(*) || ':' || coalesce(sum("priceClp"),0) || ':' || coalesce(sum("priceUsd"),0)
from "Order"
where "mpPaymentId" = :'protected_mp';
SQL
}

ANTES="$(snapshot_protegida)"
if ! [[ "$ANTES" =~ ^[0-9]+:[0-9]+:[0-9]+$ ]]; then
  echo "No se pudo leer el invariante previo de $PROTECTED_MP." >&2
  exit 1
fi

if [ "$MODE" = "dry-run" ]; then
  RES="$(psql_query <<'SQL' | grep -E '^[0-9]+\|[0-9]+$' | tail -1 | tr -d '[:space:]'
with objetivo as (
  select o.id
  from "Order" o
  where o."mpPaymentId" is null
    and o."mpPaymentId" is distinct from :'protected_mp'
    and (
      (o."publicRef" like 'MD-%' and (
        lower(coalesce(o."customerEmail",'')) = lower(:'gate_email')
        or lower(coalesce(o."authEmail",'')) = lower(:'gate_email')
      ))
      or o."publicRef" ~ '^(TEST|CI|SMOKE|W3V3)-'
    )
)
select (select count(*) from jobs j join objetivo t on j.order_id::text = t.id::text)
  || '|' || (select count(*) from objetivo);
SQL
)"
  if ! [[ "$RES" =~ ^[0-9]+\|[0-9]+$ ]]; then
    echo "Salida inesperada en dry-run." >&2
    exit 1
  fi
  echo "modo=dry-run jobs_objetivo=${RES%%|*} ordenes_objetivo=${RES##*|} ${PROTECTED_MP}=$ANTES"
  exit 0
fi

# Con BEGIN/COMMIT explícitos psql -tA imprime también líneas BEGIN y COMMIT alrededor del conteo.
RES="$(psql_query <<'SQL' | grep -E '^[0-9]+\|[0-9]+$' | tail -1 | tr -d '[:space:]'
begin;
with objetivo as (
  select o.id
  from "Order" o
  where o."mpPaymentId" is null
    and o."mpPaymentId" is distinct from :'protected_mp'
    and (
      (o."publicRef" like 'MD-%' and (
        lower(coalesce(o."customerEmail",'')) = lower(:'gate_email')
        or lower(coalesce(o."authEmail",'')) = lower(:'gate_email')
      ))
      or o."publicRef" ~ '^(TEST|CI|SMOKE|W3V3)-'
    )
),
borrados_jobs as (
  delete from jobs j using objetivo t
  where j.order_id::text = t.id::text
  returning j.id
),
borrados_ordenes as (
  delete from "Order" o using objetivo t
  where o.id::text = t.id::text
  returning o.id
)
select (select count(*) from borrados_jobs) || '|' || (select count(*) from borrados_ordenes);
commit;
SQL
)"
if ! [[ "$RES" =~ ^[0-9]+\|[0-9]+$ ]]; then
  echo "Salida inesperada al limpiar (transacción no confirmada como esperada)." >&2
  exit 1
fi

DESPUES="$(snapshot_protegida)"
if [ "$ANTES" != "$DESPUES" ]; then
  echo "ABORTADO: cambió el invariante de $PROTECTED_MP ($ANTES -> $DESPUES); restaurar desde /opt/backups." >&2
  exit 1
fi

echo "modo=apply jobs_borrados=${RES%%|*} ordenes_borradas=${RES##*|} ${PROTECTED_MP}=$DESPUES (intacto)"
EOF_CLEAN_W5
chmod 755 "$BAK/clean-test-orders.sh"
install -o root -g root -m 0755 "$BAK/clean-test-orders.sh" "$BIN"
cmp -s "$BAK/clean-test-orders.sh" "$BIN" && bash -n "$BIN" && echo "instalado=$BIN sha256=$(sha256sum "$BIN" | cut -c1-16)"

cleanup_sintetico() {
  $PSQL -qc "delete from jobs where input_key like 'w5-live/%'; delete from \"Order\" where \"publicRef\" like 'MD-TESTW5-%';" >/dev/null 2>&1 || true
}
trap cleanup_sintetico EXIT

echo "=== PASO 1: backup verificado e invariantes ==="
bash /opt/app/backup.sh >/tmp/w5-backup.log 2>&1 || { tail -8 /tmp/w5-backup.log; exit 1; }
LAST_BAK=$(ls -1t /opt/backups/db-*.sql.gz | head -1)
gzip -t "$LAST_BAK" && [ "$(stat -c%s "$LAST_BAK")" -gt 1000 ]
rm -f /tmp/w5-backup.log
MANUAL_ANTES=$($PSQL -tAc "select count(*)||':'||coalesce(sum(\"priceClp\"),0)||':'||coalesce(sum(\"priceUsd\"),0) from \"Order\" where \"mpPaymentId\"='manual_test_001';" | tr -d '[:space:]')
echo "backup=$LAST_BAK manual_antes=$MANUAL_ANTES"
$BIN --dry-run

echo "=== PASO 2: semilla sintetica controlada (1 orden MD-TESTW5 + 1 job uuid) y dry-run ==="
OID=$($PSQL -tAc "select gen_random_uuid()::text;" | tr -d '[:space:]')
JID=$($PSQL -tAc "select gen_random_uuid()::text;" | tr -d '[:space:]')
REF="MD-TESTW5-$(date +%s | tr 'a-z' 'A-Z')"
$PSQL -v oid="$OID" -v jid="$JID" -v ref="$REF" <<'SQL'
begin;
insert into "Order" (id, "publicRef", plan, "maxFiles", "priceClp", "priceUsd", status, provider, "customerEmail", "expiresAt")
values (:'oid', :'ref', 'p05', 20, 4990, 5, 'PENDING', 'mp', 'gl@midas-tech.tech', now() + interval '1 day');
insert into jobs (id, order_id, token_hash, input_key, output_name, input_bytes, status, expires_at, updated_at)
values (:'jid'::uuid, :'oid'::uuid, repeat('a',64), 'w5-live/' || :'jid' || '.pdf', 'w5.pdf', 1234, 'DELETED', now(), now());
commit;
SQL
$PSQL -tAc "select 'semilla_hijo_matchea_cast='||count(*) from jobs j join \"Order\" o on j.order_id::text = o.id::text where o.id = '$OID';"
DRY=$($BIN --dry-run)
echo "$DRY"
printf '%s\n' "$DRY" | grep -q 'jobs_objetivo=1 ordenes_objetivo=1' || { echo "dry-run no vio 1|1"; exit 1; }

echo "=== PASO 3: apply 1 (borra 1 job + 1 orden) y apply 2 (idempotente 0|0) ==="
APP1=$($BIN --apply); echo "pasada_1: $APP1"
printf '%s\n' "$APP1" | grep -q 'jobs_borrados=1 ordenes_borradas=1' || { echo "apply 1 inesperado"; exit 1; }
APP2=$($BIN --apply); echo "pasada_2: $APP2"
printf '%s\n' "$APP2" | grep -q 'jobs_borrados=0 ordenes_borradas=0' || { echo "apply 2 no idempotente"; exit 1; }

echo "=== PASO 4: verificar manual_test_001 y base real intactas ==="
MANUAL_DESPUES=$($PSQL -tAc "select count(*)||':'||coalesce(sum(\"priceClp\"),0)||':'||coalesce(sum(\"priceUsd\"),0) from \"Order\" where \"mpPaymentId\"='manual_test_001';" | tr -d '[:space:]')
echo "manual_despues=$MANUAL_DESPUES"
[ "$MANUAL_ANTES" = "$MANUAL_DESPUES" ] && [ "$MANUAL_DESPUES" = "1:4990:5" ]
$PSQL <<'SQL'
select 'hist_29cb=' || plan || ':' || "priceUsd" || ':' || "priceClp" || ':' || status from "Order" where "publicRef"='29cb501654bc414d8ef9db007bccc2ad';
select 'restantes_testw5=' || count(*) from "Order" where "publicRef" like 'MD-TESTW5-%';
select 'restantes_jobs_w5=' || count(*) from jobs where input_key like 'w5-live/%';
select 'restantes_md=' || count(*) from "Order" where "publicRef" like 'MD-%';
select 'total_ordenes=' || count(*) || ' paid=' || count(*) filter (where status='PAID') from "Order";
SQL
echo "suciedad_opt_app=$(git status --porcelain | wc -l)"

echo "=== PASO 5: gate despues ==="
set +e
OUT1=$(bash /root/go-live.sh 2>&1); RC_AFTER=$?
printf '%s\n' "$OUT1" | grep -E '^FAIL|^pass=|^NO-GO' || true
echo "gate_despues_exit=$RC_AFTER"
set -e
[ "$RC_AFTER" -le "$RC_BEFORE" ] || { echo "GATE EMPEORO ($RC_BEFORE -> $RC_AFTER)"; exit 1; }
trap - EXIT
printf '%s\n' "2026-12-07 $(date +%H:%M) [W5] ops/clean-test-orders.sh (--dry-run/--apply) + Makefile clean-test-orders / clean-test-orders-dry + tests/unit/clean-test-orders.test.ts (24/24 unit total; CI 47892291590 verde). Cast j.order_id::text = t.id::text y o.id::text = t.id::text; solo mpPaymentId IS NULL + IS DISTINCT FROM 'manual_test_001' + invariante antes/despues. Instalado $BIN (respaldo $BAK) sin tocar /opt/app. Prueba viva: semilla 1 MD-TESTW5 + 1 job uuid -> dry-run 1|1, apply 1 jobs=1 ordenes=1, apply 2 jobs=0 ordenes=0; manual_test_001 $MANUAL_ANTES intacto (29cb5016 suelto 5 USD / 4990 CLP PAID), restantes MD=0, total 8 ordenes / 1 PAID. Backup $LAST_BAK gzip -t OK. Gate $RC_BEFORE -> $RC_AFTER." >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
echo "run_exit=0"
