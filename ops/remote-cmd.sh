set -e
# Fase 0 — reconocer el terreno (con secret VPS_PASS ya creado)
hostname; uptime; df -h / | tail -1; docker ps --format '{{.Names}} {{.Status}}'; git -C /opt/app log --oneline -1
