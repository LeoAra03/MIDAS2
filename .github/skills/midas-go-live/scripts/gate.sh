#!/usr/bin/env bash
set -uo pipefail
cat > /tmp/_gate.sh <<'EOS'
set +e; set -o pipefail
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_exit=$RC"
EOS
SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$SKILL_DIR/remote.sh" "$(git branch --show-current)" /tmp/_gate.sh
