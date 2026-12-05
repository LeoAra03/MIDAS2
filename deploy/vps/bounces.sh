#!/usr/bin/env bash
# Sincroniza rebotes duros, quejas de spam y bajas de Brevo hacia la lista de supresión (SQL parametrizado).
# Reemplaza al bounces.sh heredado que interpolaba emails en SQL sin escapar.
set -Eeuo pipefail

docker exec -i midas-agent-1 python - <<'PY'
import json
import os
import urllib.parse
import urllib.request

import db

key = os.environ.get("BREVO_API_KEY", "").strip()
if not key:
    print("bounces: BREVO_API_KEY ausente; omitido")
    raise SystemExit(0)

db.init()
marked = 0
for event in ("hardBounces", "spam", "unsubscribed", "blocked", "invalidEmail"):
    qs = urllib.parse.urlencode({"days": 2, "event": event, "limit": 100})
    req = urllib.request.Request(
        f"https://api.brevo.com/v3/smtp/statistics/events?{qs}",
        headers={"api-key": key, "Accept": "application/json", "User-Agent": "MIDAS-Bounces/1.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as res:
            events = json.loads(res.read().decode("utf-8", "replace")).get("events", [])
    except Exception as exc:
        print(f"bounces {event}: {type(exc).__name__}")
        continue
    for ev in events:
        email = str(ev.get("email") or "").strip().lower()
        if "@" not in email:
            continue
        db.suppress(email, reason=f"brevo:{event}")
        marked += 1
print(f"bounces: {marked} eventos procesados")
PY
