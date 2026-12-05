set -e
cd /opt/app
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "ABORTADO: /opt/app tiene cambios en archivos versionados"
  git status --short --untracked-files=no
  exit 1
fi
cp -a .env.prod /root/bak-1796442128/env.pre-f5
chmod 600 /root/bak-1796442128/env.pre-f5
git checkout main
git pull --ff-only origin main
echo -n "HEAD=/opt/app "; git log --oneline -1

python3 - <<'PY'
import os, re, secrets, subprocess
from pathlib import Path
from urllib.parse import quote

p = Path('/opt/app/.env.prod')
lines = p.read_text(encoding='utf-8').splitlines()
data = {}
order = []
for raw in lines:
    s = raw.strip()
    if not s or s.startswith('#') or '=' not in s:
        continue
    k, v = s.split('=', 1)
    k = k.strip()
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in ('"', "'"):
        v = v[1:-1]
    data[k] = v
    if k not in order:
        order.append(k)

example = subprocess.check_output(['git', 'show', 'HEAD:deploy/vps/.env.prod.example'], text=True)
ex_defaults = {}
for raw in example.splitlines():
    s = raw.strip()
    if s and not s.startswith('#') and '=' in s:
        k, v = s.split('=', 1)
        ex_defaults[k.strip()] = v.strip()

def put(k, v):
    data[k] = v
    if k not in order:
        order.append(k)

# 1) Alias Gemini sin exponer clave
if not data.get('GEMINI_API_KEY') and data.get('GEMINI_KEY'):
    put('GEMINI_API_KEY', data['GEMINI_KEY'])

# 2) Alertas y Reply-To al buzón verificado ya existente (SUPPORT_EMAIL queda vacío para no publicarlo)
sender = data.get('SENDER_EMAIL', '').strip()
for k in ('ALERT_EMAIL', 'OPS_EMAIL', 'REPLY_TO'):
    if not data.get(k) and sender:
        put(k, sender)

# 3) Tokens operativos fuertes
put('OPS_TOKEN', secrets.token_hex(24))
if not data.get('BREVO_WEBHOOK_TOKEN'):
    put('BREVO_WEBHOOK_TOKEN', secrets.token_hex(16))
if len(data.get('DOWNLOAD_SIGNING_SECRET', '')) < 32:
    put('DOWNLOAD_SIGNING_SECRET', secrets.token_hex(32))

# 4) Defaults operativos seguros del example (sólo claves ausentes; nunca REEMPLAZAR_*)
safe_defaults = {
    'PRIMARY_DOMAIN': 'midas-tech.duckdns.org',
    'LEGACY_DOMAIN': 'midas-leoara.duckdns.org',
    'FRONTEND_ORIGIN': 'https://midas-tech.duckdns.org,https://midas-leoara.duckdns.org',
    'POSTGRES_USER': 'filekit',
    'POSTGRES_DB': 'filekit',
    'ALLOW_OPEN_OPS': '0',
    'COUPONS_JSON': '{}',
    'LLM_MAX_TRY': '1',
    'LLM_TIMEOUT': '12',
    'LLM_COOLDOWN': '300',
    'CYCLE_DEADLINE': '240',
    'MANUAL_CYCLE_DEADLINE': '45',
    'RUN_EVERY_MIN': '180',
    'DAILY_CAP': data.get('DAILY_CAP') or '15',
    'SEND_GAP': '6',
    'GUESS_INFO_EMAIL': '0',
    'AB_MIN_SAMPLE': '40',
    'AB_MATURE_DAYS': '5',
    'JOB_TTL_SECONDS': '86400',
    'ORDER_TTL_SECONDS': '86400',
    'MAX_FILE_BYTES': '52428800',
    'JOB_TIMEOUT_MS': '120000',
    'WORKER_CONCURRENCY': '1',
    'QUEUE_RATE_MAX': '2',
    'CLEANUP_INTERVAL_MS': '60000',
    'HEALTH_STRICT_LLM': '0',
}
for k, v in safe_defaults.items():
    if k not in data or not data[k]:
        put(k, v)
for plan in ('P05', 'P29', 'P49', 'P79', 'P120', 'P190', 'P350', 'P450', 'P690'):
    put(f'PAYPAL_{plan}', data.get(f'PAYPAL_{plan}', ''))
for k in ('GEMINI_MODEL', 'GEMINI_FALLBACK', 'SUPPORT_EMAIL', 'AGENT_VERTS', 'AGENT_AREAS'):
    if k not in data:
        put(k, ex_defaults.get(k, ''))

# 5) Mientras midas-tech no apunte al VPS, webhooks MP y enlaces de baja usan el dominio vivo
primary_ip = subprocess.run(['dig', '+short', 'midas-tech.duckdns.org', '@1.1.1.1'], capture_output=True, text=True).stdout.strip()
if primary_ip != '138.68.17.10':
    for k in ('PUBLIC_BASE_URL', 'SITE_URL', 'PUBLIC_API_URL'):
        put(k, 'https://midas-leoara.duckdns.org')
    print('urls_publicas=midas-leoara.duckdns.org (midas-tech resuelve', primary_ip or 'nada', ')')
else:
    for k in ('PUBLIC_BASE_URL', 'SITE_URL', 'PUBLIC_API_URL'):
        put(k, 'https://midas-tech.duckdns.org')
    print('urls_publicas=midas-tech.duckdns.org')

# 6) Coherencia PG_PASSWORD <-> DATABASE_URL (sin imprimir secretos)
pg = data.get('PG_PASSWORD', '')
db_url = data.get('DATABASE_URL', '')
m = re.match(r'^postgresql://([^:]+):([^@]*)@(.+)$', db_url)
print('pg_url_match=' + ('yes' if m and m.group(2) == pg else 'no'))
if pg and (not m or m.group(2) != pg):
    user = m.group(1) if m else 'filekit'
    rest = m.group(3) if m else 'postgres:5432/filekit?schema=public'
    put('DATABASE_URL', f'postgresql://{user}:{quote(pg, safe="")}@{rest}')
    print('pg_url_match_reparado=yes')

out = []
seen = set()
for raw in lines:
    s = raw.strip()
    if not s or s.startswith('#') or '=' not in s:
        out.append(raw)
        continue
    k = s.split('=', 1)[0].strip()
    if k in data and k not in seen:
        v = data[k]
        if any(c in v for c in (' ', '#', '"', "'")):
            v = '"' + v.replace('"', '\\"') + '"'
        out.append(f'{k}={v}')
        seen.add(k)
for k in order:
    if k not in seen:
        v = data[k]
        if any(c in v for c in (' ', '#', '"', "'")):
            v = '"' + v.replace('"', '\\"') + '"'
        out.append(f'{k}={v}')
p.write_text('\n'.join(out) + '\n', encoding='utf-8')
os.chmod(p, 0o600)
print('env_keys_total=', len(seen) + (len(order) - len(seen)))
PY

chmod 600 /opt/app/.env.prod
echo "--- faltantes restantes vs .env.prod.example (solo nombres) ---"
comm -23 <(grep -oE '^[A-Z_][A-Z0-9_]*=' deploy/vps/.env.prod.example | sort -u) <(grep -oE '^[A-Z_][A-Z0-9_]*=' .env.prod | sort -u) | tr '\n' ' '; echo
echo "--- sobrantes en .env.prod que no están en .example (solo nombres) ---"
comm -13 <(grep -oE '^[A-Z_][A-Z0-9_]*=' deploy/vps/.env.prod.example | sort -u) <(grep -oE '^[A-Z_][A-Z0-9_]*=' .env.prod | sort -u) | tr '\n' ' '; echo
stat -c 'env_perms=%a' /opt/app/.env.prod
