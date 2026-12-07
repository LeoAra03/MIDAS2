set -Eeuo pipefail
TD=$(mktemp -d /tmp/w2-cfg2.XXXXXX)
trap 'rm -rf "$TD"' EXIT
python3 - "$TD/compose.agent.yaml" <<'PY'
from pathlib import Path
import sys
s = Path("/opt/app/compose.agent.yaml").read_text()
s = s.replace(
    "    depends_on: { postgres: { condition: service_healthy } }",
    "    depends_on: { postgres: { condition: service_healthy, required: false } }",
)
old = """    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request,sys; r=urllib.request.urlopen('http://127.0.0.1:8080/health',timeout=3); sys.exit(0 if r.status in (200,503) else 1)"]
      interval: 30s
      timeout: 5s
      retries: 5
      start_period: 20s"""
new = """    healthcheck:
      test: ["CMD", "python", "-c", "import mail,sys; s=mail.config_status(); print(s); sys.exit(0 if s['ready'] else 1)"]
      interval: 60s
      timeout: 5s
      retries: 3
      start_period: 20s"""
assert old in s
s = s.replace(old, new)
s += """networks:
  private:
    external: true
    name: midas_private
  public:
    external: true
    name: midas_public
"""
Path(sys.argv[1]).write_text(s)
PY
cd /opt/app
echo "=== config -q SOLO candidato ==="
docker compose --project-directory /opt/app --env-file .env.prod -f "$TD/compose.agent.yaml" config -q && echo "solo_q=OK"
echo "=== config -q COMBINADO candidato ==="
docker compose --project-directory /opt/app --env-file .env.prod -f /opt/app/compose.prod.yaml -f "$TD/compose.agent.yaml" config -q && echo "comb_q=OK"
echo "=== depends_on y healthcheck renderizados en combinado ==="
docker compose --project-directory /opt/app --env-file .env.prod -f /opt/app/compose.prod.yaml -f "$TD/compose.agent.yaml" config --no-interpolate | sed -n '/^  agent:/,/^  [a-z]/p' | sed -n '/depends_on:/,/environment:/p; /healthcheck:/,/mem_limit:/p'
echo "=== Healthcheck exit 0 con ready=True y exit 1 con ready=False ==="
docker run --rm --network none -e SENDER_EMAIL=u@example.cl -e SMTP_HOST=smtp.gmail.com -e SMTP_USER=u -e SMTP_PASS=p midas-agent:latest \
  python -c "import mail,sys; s=mail.config_status(); print(s); sys.exit(0 if s['ready'] else 1)"; echo "hc_ready_true_rc=$?"
set +e
docker run --rm --network none -e SENDER_EMAIL= -e SMTP_HOST= -e SMTP_USER= -e SMTP_PASS= -e BREVO_API_KEY= midas-agent:latest \
  python -c "import mail,sys; s=mail.config_status(); print(s); sys.exit(0 if s['ready'] else 1)" >/dev/null
echo "hc_ready_false_rc=$?"
set -e
echo "=== diff candidato ==="
diff -u /opt/app/compose.agent.yaml "$TD/compose.agent.yaml" || true
