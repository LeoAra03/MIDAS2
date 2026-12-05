set -euo pipefail
cd /opt/app

echo "=== 1) Cron único reconciliado (preserva arena-key.sh) ==="
crontab -l 2>/dev/null | grep -vE 'midas-(disk|watch|paid|backup)|agent\.cycle|bounces\.sh|selfcheck\.py|docker (builder|image) prune' | crontab - || true
cat > /etc/cron.d/midas-ops <<'CRON'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
23 3 * * * root /opt/app/backup.sh >> /var/log/midas-backup-cron.log 2>&1
37 3 * * * root /opt/app/deploy/vps/security-updates.sh --security-only >> /var/log/midas-security-updates.log 2>&1
*/5 * * * * root /opt/app/watch.sh >> /var/log/midas-watch.log 2>&1
*/5 * * * * root /opt/app/deploy/vps/paid-watch.sh >> /var/log/midas-paid.log 2>&1
*/30 * * * * root /opt/app/deploy/vps/disk-guard.sh
40 * * * * root /opt/app/deploy/vps/bounces.sh >> /var/log/midas-bounces.log 2>&1
17 4 * * * root docker exec midas-agent-1 python -u /app/selfcheck.py > /root/DIAGNOSTICO.txt 2>&1
0 4 * * 0 root docker builder prune -af && docker image prune -f
CRON
chmod 644 /etc/cron.d/midas-ops
echo "root crontab:"; crontab -l 2>/dev/null || echo "(vacío)"

echo "=== 2) Normalización + backup + restore-check ==="
docker exec midas-agent-1 python -c 'import db; db.init(); print("normalizacion:", db.normalize_states()); print("purgados:", db.purge_dead_leads(90))'
bash /opt/app/backup.sh
bash /opt/app/deploy/vps/restore-check.sh 2>&1 | tail -6

echo "=== 3) F8 E2E real plan p05 por HTTPS público ==="
# PDF de prueba generado con Ghostscript real dentro del worker
docker exec midas-worker-1 sh -c 'gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -sOutputFile=/tmp/f8-src.pdf -c "/Helvetica findfont 18 scalefont setfont 1 1 12 { 72 720 moveto (MIDAS F8 verificacion de compresion documental) show 72 700 moveto (Linea de prueba con texto repetido para medir salida.) show showpage } for" && ls -l /tmp/f8-src.pdf'
docker cp midas-worker-1:/tmp/f8-src.pdf /tmp/f8-src.pdf >/dev/null
docker exec midas-worker-1 rm -f /tmp/f8-src.pdf

python3 - <<'PY'
import json, os, subprocess, time, urllib.parse, urllib.request, uuid
from pathlib import Path

BASE = 'https://midas-leoara.duckdns.org'
env = {}
for line in Path('/opt/app/.env.prod').read_text().splitlines():
    if '=' in line and not line.strip().startswith('#'):
        k, v = line.split('=', 1)
        env[k.strip()] = v.strip().strip('"').strip("'")

def req(method, url, data=None, headers=None, raw=False):
    r = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(r, timeout=25) as res:
            b = res.read()
            return res.status, b if raw else json.loads(b.decode('utf-8', 'replace') or '{}'), dict(res.headers)
    except urllib.error.HTTPError as e:
        b = e.read()
        if raw: return e.code, b, dict(e.headers)
        try: return e.code, json.loads(b.decode('utf-8', 'replace') or '{}'), dict(e.headers)
        except Exception: return e.code, {'raw_len': len(b)}, dict(e.headers)

def post_json(path, payload, headers=None):
    return req('POST', BASE + path, json.dumps(payload).encode(), {'Content-Type': 'application/json', **(headers or {})})

ref = None
try:
    # Catálogo
    st, cat, _ = req('GET', BASE + '/v1/products')
    assert st == 200 and len(cat['products']) == 9, f'catalogo {st}'
    print('F8.1 catalogo_9_planes=OK', [(p['key'], p['usd'], p['clp']) for p in cat['products']])
    caps = cat['payments']['plans']
    print('F8.4 medios_por_plan=', {k: [m for m, on in v.items() if on] for k, v in caps.items()})
    print('F8.privacidad supportEmail_publicado=', bool(cat['payments'].get('supportEmail')))

    # diagnostic-lead sin consentimiento debe rechazar
    st_d, body_d, _ = post_json('/v1/diagnostic-lead', {'email': 'probe@example.com', 'summary': {'bytes': 1000, 'pages': 1, 'levels': ['ok']}})
    print('F8.diagnostic_sin_consentimiento=', st_d, body_d.get('error'))

    # Crear orden real MP (no se paga; se activa por ops para probar pipeline documental)
    st, order, _ = post_json('/v1/orders', {'plan': 'p05', 'provider': 'mp'})
    assert st == 201, f'POST /v1/orders -> {st} {order}'
    ref = order['ref']
    host = urllib.parse.urlparse(order['init_point']).hostname or ''
    assert ref.startswith('MD-') and ('mercadopago.' in host or 'mercadolibre.' in host), f'link MP invalido: {host}'
    print(f'F8.2 orden_creada={ref} usd={order["usd"]} clp={order["clp"]} mp_host={host}')

    st, act, _ = post_json('/v1/ops/orders/activate', {'ref': ref, 'paymentId': 'f8-selftest'}, {'x-ops-token': env['OPS_TOKEN']})
    assert st == 200 and act.get('ok'), f'activate {st} {act}'
    st, stat, _ = req('GET', f'{BASE}/v1/orders/status?ref={ref}')
    assert st == 200 and stat['status'] == 'paid' and stat.get('token'), f'status {st}'
    order_token = stat['token']
    print('F8.2 activacion_y_token=OK remaining=', stat['remaining'])

    pdf = Path('/tmp/f8-src.pdf').read_bytes()
    boundary = '----midasf8' + uuid.uuid4().hex
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="f8.pdf"\r\n'
        f'Content-Type: application/pdf\r\n\r\n'
    ).encode() + pdf + f'\r\n--{boundary}--\r\n'.encode()
    st, job, _ = req('POST', BASE + '/v1/jobs', body, {'Content-Type': f'multipart/form-data; boundary={boundary}', 'x-order-token': order_token})
    assert st == 202, f'POST /v1/jobs -> {st} {job}'
    jid, jtok = job['id'], job['token']
    result = {}
    for _ in range(40):
        stj, result, _ = req('GET', f'{BASE}/v1/jobs/{jid}', headers={'x-job-token': jtok})
        assert stj == 200
        if result['status'] in ('done', 'failed', 'expired'):
            break
        time.sleep(0.5)
    assert result['status'] == 'done', f'job no terminó en done: {result}'
    dl = urllib.parse.urlparse(result['downloadUrl'])
    std, out_bytes, _ = req('GET', f'{BASE}{dl.path}?{dl.query}', raw=True)
    assert std == 200 and out_bytes.startswith(b'%PDF-'), f'download {std}'
    ratio = (1 - len(out_bytes) / len(pdf)) * 100
    print(f'F8.2 job=done processingMs={result.get("processingMs")} in={len(pdf)}B out={len(out_bytes)}B delta={ratio:.1f}%')

    stx, _, _ = req('DELETE', f'{BASE}/v1/jobs/{jid}', headers={'x-job-token': jtok})
    stg, gafter, _ = req('GET', f'{BASE}/v1/jobs/{jid}', headers={'x-job-token': jtok})
    assert stx == 204 and gafter['status'] == 'deleted'
    print('F8.2 purga_DELETE=204 estado_posterior=deleted')
finally:
    if ref:
        # Elimina la orden sintética y sus jobs para no contaminar ingresos ni SLO reales
        subprocess.run(['docker', 'exec', 'midas-postgres-1', 'psql', '-U', 'filekit', '-d', 'filekit', '-v', 'ON_ERROR_STOP=1', '-c',
                        f'DELETE FROM "Order" WHERE "publicRef" = \'{ref}\';'], check=True, stdout=subprocess.DEVNULL)
        subprocess.run(['rm', '-f', '/tmp/f8-src.pdf'], check=False)
        print('F8.limpieza orden sintética eliminada de métricas')

# MP: tipo de cuenta sin exponer nombre ni email
r = urllib.request.Request('https://api.mercadopago.com/users/me', headers={'Authorization': f'Bearer {env["MP_ACCESS_TOKEN"]}'})
try:
    with urllib.request.urlopen(r, timeout=10) as res:
        me = json.loads(res.read().decode())
        print('F8.3 MP users/me HTTP=200 site_id=', me.get('site_id'), 'user_type=', me.get('user_type'), 'live_mode_token=APP_USR')
except Exception as e:
    print('F8.3 MP users/me error:', type(e).__name__)
PY

echo "=== 4) Webhook MP vivo en borde (sin firma debe rechazar 400/401, nunca 404/502) ==="
curl -s -o /dev/null -w 'webhook_mp_sin_firma HTTP %{http_code}\n' -m 10 -X POST 'https://midas-leoara.duckdns.org/v1/webhooks/mp?data.id=1&type=payment' -H 'Content-Type: application/json' -d '{}'

echo "=== 5) Sembrar paid-watch y generar DIAGNOSTICO.txt ==="
bash /opt/app/deploy/vps/paid-watch.sh
docker exec midas-agent-1 python -u /app/selfcheck.py > /root/DIAGNOSTICO.txt 2>&1 || true
chmod 600 /root/DIAGNOSTICO.txt
head -c 2200 /root/DIAGNOSTICO.txt | sed -E 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<email>/g'; echo

echo "=== 6) ESTADO.txt y BITACORA.md ==="
printf '%s %s [FASE-4] — Cron /etc/cron.d/midas-ops único instalado (sin agent.cycle duplicado; arena-key.sh preservado). LEER /root/DIAGNOSTICO.txt a diario.\n' "$(date +%F)" "$(date +%H:%M)" >> /root/BITACORA.md
printf '%s %s [FASE-8] — E2E p05 por HTTPS verificado: orden MD + link MP real + activación + PDF Ghostscript done + descarga + DELETE; orden sintética purgada.\n' "$(date +%F)" "$(date +%H:%M)" >> /root/BITACORA.md
chmod 600 /root/BITACORA.md
{
  echo "MIDAS — ESTADO OPERATIVO ($(date -Is))"
  echo "Commit desplegado: $(git rev-parse HEAD)"
  echo "Backups verificados: /root/bak-1796442128 (F1), $(ls -1td /root/bak-* | head -1) (F6)"
  echo "Dominio activo: midas-leoara.duckdns.org -> $(dig +short midas-leoara.duckdns.org @1.1.1.1 | head -1) (200 + HSTS/CSP)"
  echo "Dominio midas-tech.duckdns.org -> $(dig +short midas-tech.duckdns.org @1.1.1.1 | head -1) (PENDIENTE: sin token DuckDNS; Caddy NO redirige hasta migrar)"
  echo "Disco raíz usado: $(df --output=pcent / | tail -1 | tr -d ' ')"
  echo "--- docker ps ---"
  docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}'
  echo "--- /health ---"
  curl -s -m 10 https://midas-leoara.duckdns.org/health; echo
} > /root/ESTADO.txt
chmod 600 /root/ESTADO.txt
cat /root/ESTADO.txt
tail -n 6 /root/BITACORA.md
