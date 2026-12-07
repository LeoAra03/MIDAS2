set -euo pipefail

echo "=== PASO 1: inspeccionar arena/run1 vs main y origin/main ==="
cd /opt/app
git log --oneline -5 HEAD
git branch -vv | head -15
git fetch -q origin main
echo "main_local=$(git rev-parse main) origin_main=$(git rev-parse origin/main) head=$(git rev-parse HEAD)"
git log --oneline main..HEAD || true
echo "--- diff main..HEAD --stat ---"
git diff --stat main..HEAD || true
git ls-remote origin refs/heads/arena/run1 refs/heads/main | awk '{print "remoto:", $1, $2}'

echo "=== PASO 2: restaurar /opt/app a main sin perder commits ==="
if [ -z "$(git status --porcelain)" ]; then
  REMOTE_R1=$(git ls-remote origin refs/heads/arena/run1 | awk '{print $1}')
  if [ "$(git rev-parse HEAD)" != "238b6fd9d0000000000000000000000000000000" ] && [ -n "$REMOTE_R1" ]; then
    echo "arena/run1 respaldada en origin: $REMOTE_R1"
  else
    git branch -f respaldo/arena-run1-20261207 HEAD 2>/dev/null || git branch respaldo/arena-run1-20261207 HEAD
    echo "respaldo local creado: respaldo/arena-run1-20261207 -> $(git rev-parse --short HEAD)"
  fi
  git checkout main
  if [ "$(git rev-parse main)" = "$(git rev-parse origin/main)" ]; then
    echo "main alineado con origin/main: $(git log -1 --oneline)"
  else
    echo "AVISO: main local=$(git rev-parse --short main) difiere de origin/main=$(git rev-parse --short origin/main); no se fuerza reset"
  fi
else
  echo "ABORTADO: /opt/app tiene cambios sin commitear"
  exit 1
fi

echo "=== PASO 3: bitacora preflight en /root/BITACORA.md ==="
printf '%s\n' '2026-12-07 17:45 [PREFLIGHT-2] gate_exit=4 (pass=42 fail=4 n/a=4, /root/GO-LIVE-20261207-174240.txt): C13 fuera de main (/opt/app estaba en arena/run1@238b6fd, limpio; se devuelve a main con respaldo), C19 Brevo 401 (BREVO_API_KEY len=0 en .env.prod), C22 salud 85 (2 ciclos fallidos en send), C38 0 envios 30h. Disco 73%. midas-tech.tech devuelve NXDOMAIN (status=3) en A/TXT/_dmarc/mail._domainkey/s1/s2/sib1/sib2/r/img: zona aun no delegada/publicada en proveedor; panel pegado sin valores Copy. failed reencolables sent_at IS NULL = 44 (1 failed con sent_at NO nulo se excluye). Ordenes: 0 MD-%; 1 PAID historica 29cb5016 (suelto, 4990 CLP, priceUsd=0) + 7 PENDING hex con priceUsd=0. midas-api: latest 279765e6330a es build local (RepoDigest == image ID, 2026-12-06T04:02:23Z), no indice GHCR.' >> /root/BITACORA.md
chmod 600 /root/BITACORA.md

echo "=== PASO 4: verificacion C13 sin correr todo el gate ==="
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
docker ps --format '{{.Names}} {{.Status}}'
echo "run_exit=0"
