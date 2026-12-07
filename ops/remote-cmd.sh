set -uo pipefail
TD=$(mktemp -d /tmp/w2-cfg.XXXXXX)
trap 'rm -rf "$TD"' EXIT
cp /opt/app/compose.agent.yaml "$TD/compose.agent.yaml"
cat >> "$TD/compose.agent.yaml" <<'YAML'
networks:
  private: { external: true, name: midas_private }
  public: { external: true, name: midas_public }
YAML
echo "=== config -q candidato W2 (solo networks) ==="
cd /opt/app
docker compose --env-file .env.prod -f "$TD/compose.agent.yaml" config -q 2>&1; echo "rc_q=$?"
echo "--- config completo (errores si los hay) ---"
docker compose --env-file .env.prod -f "$TD/compose.agent.yaml" config --no-interpolate 2>&1 | tail -8; echo "rc_full=${PIPESTATUS[0]}"
echo "=== config -q combinado con candidato ==="
docker compose --env-file .env.prod -f compose.prod.yaml -f "$TD/compose.agent.yaml" config -q 2>&1; echo "rc_comb=$?"

echo "=== Jobs activos antes de evaluar recreacion ==="
docker exec midas-postgres-1 psql -U filekit -d filekit -c "select status, count(*) from jobs where status in ('QUEUED','RUNNING') group by 1;"
docker exec midas-redis-1 redis-cli info keyspace 2>/dev/null || true
