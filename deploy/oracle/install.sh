#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Ejecuta este instalador como root." >&2
  exit 1
fi

command -v docker >/dev/null || { echo "Docker no está instalado." >&2; exit 1; }
docker compose version >/dev/null || { echo "Docker Compose v2 no está disponible." >&2; exit 1; }

if [[ ! -f .env ]]; then
  echo "Falta $ROOT_DIR/.env. Copia .env.example, completa secretos y protege el archivo." >&2
  exit 1
fi
if [[ "$(stat -c '%a' .env)" != "600" ]]; then
  echo ".env debe tener permisos 600." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

required=(POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD DOWNLOAD_SIGNING_SECRET S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY S3_SECRET_KEY PUBLIC_API_URL FRONTEND_ORIGIN)
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" || "${!name}" == replace-* ]]; then
    echo "Variable requerida ausente o sin reemplazar: $name" >&2
    exit 1
  fi
done
chmod 700 install.sh health-loop.sh backup-loop.sh restore-check.sh agent-loop.sh
if (( ${#DOWNLOAD_SIGNING_SECRET} < 32 )); then
  echo "DOWNLOAD_SIGNING_SECRET debe tener al menos 32 caracteres." >&2
  exit 1
fi

docker compose --env-file .env -f compose.yaml config --quiet
docker compose --env-file .env -f compose.yaml build --pull
docker compose --env-file .env -f compose.yaml up -d

for attempt in {1..30}; do
  if docker compose --env-file .env -f compose.yaml exec -T api node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    echo "Liko está operativo."
    exit 0
  fi
  sleep 2
done

docker compose --env-file .env -f compose.yaml logs --tail=80 api worker
echo "Liko no alcanzó estado saludable." >&2
exit 1
