set -e
# Fase 0 — reconocer el terreno (reintento 1/1 con captura de error de transporte)
hostname; uptime; df -h / | tail -1; docker ps --format '{{.Names}} {{.Status}}'; git -C /opt/app log --oneline -1
