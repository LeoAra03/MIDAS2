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
