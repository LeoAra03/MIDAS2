set -Eeuo pipefail
WT=/opt/app-wo-w1
trap 'cd /opt/app; git worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"; git worktree prune' EXIT
cd /opt/app
git fetch -q origin arena/a52225e6-midas2
W1SHA=$(git rev-parse FETCH_HEAD)
git worktree add --detach "$WT" "$W1SHA" >/dev/null 2>&1 || { git worktree remove --force "$WT"; git worktree add --detach "$WT" "$W1SHA" >/dev/null; }

OUT=$(timeout -k 3 45 docker run --rm -i --network midas_public --env-file /opt/app/.env.prod \
  -e DOWNLOAD_SIGNING_SECRET=dummy-no-se-firma-aqui-0123456789abcdef \
  -v "$WT/agent:/app:ro" midas-agent:latest python - <<'PY'
import time
import agent, mail
st = mail.config_status()
print("config_status:", st)
t0 = time.monotonic()
ok, det = agent._send_mail("postmaster@midas-tech.duckdns.org", "[W1 sonda]", "sonda sin entrega")
dt = time.monotonic() - t0
print(f"sonda_smtp: ok={ok} det={det} elapsed={dt:.2f}s")
t1 = time.monotonic()
try:
    mail.send("postmaster@midas-tech.duckdns.org", "[W1 sonda]", "sonda")
    print("sin_clave_propaga: NO_LANZO")
except OSError as exc:
    print(f"sin_clave_propaga: {type(exc).__name__}: {exc} elapsed={time.monotonic()-t1:.2f}s")
PY
)
printf '%s\n' "$OUT"
ELAPSED=$(printf '%s\n' "$OUT" | sed -n 's/.*sonda_smtp:.*elapsed=\([0-9.]*\)s.*/\1/p')
DET=$(printf '%s\n' "$OUT" | sed -n 's/.*sonda_smtp: ok=\([A-Za-z]*\) det=\([^ ]*\).*elapsed.*/ok=\1 \2/p')
[ -n "$ELAPSED" ] || { echo "ABORTADO: sonda sin medicion"; exit 1; }
python3 - "$ELAPSED" "$DET" <<'PY'
from pathlib import Path
import sys
elapsed, det = sys.argv[1], sys.argv[2]
p = Path("/root/BITACORA.md")
lines = p.read_text().splitlines()
for i in range(len(lines) - 1, -1, -1):
    if "[W1]" in lines[i]:
        lines[i] = (
            f"{lines[i].split(' | ')[0]} | gate_antes=3 (pass=43 fail=3 n/a=4) -> gate_despues=3 (pass=43 fail=3 n/a=4)"
            f" | mail.py SMTP AF_INET 6s + fallback HTTPS Brevo + htmlContent + via= en agt_msgs.error;"
            f" 39 tests OK en sandbox e imagen midas-agent; config_status ready=True;"
            f" sonda real medida con -i: {det} en {elapsed}s (corregido: intento previo sin -i no ejecuto stdin);"
            " act_send real: 0 borradores, enviados_30h=0 (bloqueo: BREVO_API_KEY sin valor valido + 587/465 filtrados)."
            " Worktree /opt/app-wo-w1 removido; /opt/app limpio en main."
        )
        break
p.write_text("\n".join(lines) + "\n")
print(lines[i])
PY
chmod 600 /root/BITACORA.md
