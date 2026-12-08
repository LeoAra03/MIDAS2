#!/usr/bin/env bash
set +e; set -o pipefail
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_exit=$RC"
echo "EXIT=$?"
