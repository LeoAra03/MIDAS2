set -euo pipefail
echo "=== PASO 1: /opt/app en main y secciones C19/planes/job de go-live.sh ==="
cd /opt/app
echo "rama=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD) suciedad=$(git status --porcelain | wc -l)"
grep -n -E 'C19|C24|C26|C40|p05|p29|p49|p79|v1/jobs|v1/orders|curl ' /root/go-live.sh | head -60
echo "run_exit=0"
