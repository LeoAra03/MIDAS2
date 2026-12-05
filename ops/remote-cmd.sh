set -e
# Fase 5a — comparar SOLO nombres de claves de entorno (nunca valores)
cd /opt/app
echo "--- claves actuales en .env.prod (solo nombres) ---"
grep -oE '^[A-Z_][A-Z0-9_]*=' .env.prod | sort -u | tr '\n' ' '; echo
echo "--- faltantes respecto de deploy/vps/.env.prod.example en origin/main ---"
comm -23 <(git show origin/main:deploy/vps/.env.prod.example | grep -oE '^[A-Z_][A-Z0-9_]*=' | sort -u) <(grep -oE '^[A-Z_][A-Z0-9_]*=' .env.prod | sort -u) | tr '\n' ' '; echo
echo "--- claves no vacías relevantes (solo nombre=SET/EMPTY) ---"
python3 - <<'PY'
keys = ["MP_ACCESS_TOKEN","MP_SIGNATURE_SECRET","BREVO_API_KEY","GEMINI_API_KEY","GEMINI_KEY","SENDER_EMAIL","SUPPORT_EMAIL","ALERT_EMAIL","OPS_EMAIL","REPLY_TO","USDT_ADDRESS","DOWNLOAD_SIGNING_SECRET","OPS_TOKEN","S3_ENDPOINT","S3_ACCESS_KEY","S3_SECRET_KEY","IMAP_HOST","IMAP_USER","WHATSAPP","WA_NUMBER","PAYPAL_P05","PAYPAL_P10","PAYPAL_P25","PAYPAL_P99","PAYPAL_P120","PAYPAL_P240","PAYPAL_P290","PAYPAL_P350","PAYPAL_P690"]
d = {}
for line in open('/opt/app/.env.prod', encoding='utf-8', errors='ignore'):
    line = line.strip()
    if not line or line.startswith('#') or '=' not in line: continue
    k, v = line.split('=', 1)
    d[k.strip()] = v.strip().strip('"').strip("'")
for k in keys:
    v = d.get(k)
    if v is None: print(f"{k}=AUSENTE")
    elif not v: print(f"{k}=VACIO")
    elif k in ("MP_ACCESS_TOKEN",): print(f"{k}=SET(prefijo {'TEST' if v.startswith('TEST-') else 'APP_USR' if v.startswith('APP_USR-') else 'OTRO'})")
    else: print(f"{k}=SET(len={len(v)})")
PY
echo "--- telegram conf presente (sin valores) ---"
[ -f /etc/midas-alerts.conf ] && grep -oE '^[A-Z_]+=' /etc/midas-alerts.conf | tr '\n' ' ' || echo "sin /etc/midas-alerts.conf"; echo
