set -e
# Fase 2 — liberar disco sin tocar volúmenes (pgdata protegido)
docker image prune -af
docker builder prune -f
journalctl --vacuum-size=80M
apt-get clean
df -h / | tail -1
df --output=pcent / | tail -1
