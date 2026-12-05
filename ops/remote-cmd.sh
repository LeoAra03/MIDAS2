set -e
# Fase 2c — autoremove de paquetes huérfanos / kernels viejos (no toca datos ni volúmenes)
export DEBIAN_FRONTEND=noninteractive
apt-get -y autoremove --purge | tail -5
apt-get clean
ls /var/lib/containerd 2>/dev/null || true
df -h / | tail -1
df --output=pcent / | tail -1
