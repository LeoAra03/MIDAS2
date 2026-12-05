set -e; hostname; uptime; df -h / | tail -1; docker ps --format '{{.Names}} {{.Status}}'; git -C /opt/app log --oneline -1
