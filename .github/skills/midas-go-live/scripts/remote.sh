#!/usr/bin/env bash
# Puente: empuja un script, dispara remote.yml, devuelve el log.
# uso: scripts/remote.sh <rama> <archivo>
set -euo pipefail
BR=${1:?rama}; SRC=${2:?archivo}
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
cp "$SRC" ops/remote-cmd.sh
git add ops/remote-cmd.sh
git commit -q -m "ops: puente $(date -u +%H%M%S)" || true
git push -q origin "$BR"
gh workflow run remote.yml --ref "$BR"
sleep 8
ID=$(gh run list --workflow=remote.yml --limit 1 --json databaseId -q '.[0].databaseId')
gh run watch "$ID" --exit-status || true
git fetch -q origin arena/out || true
git show "origin/arena/out:$ID.log" 2>/dev/null || {
  mkdir -p /tmp/out
  rm -f "/tmp/out/$ID.log"
  gh run download "$ID" -R "$REPO" -n out -D /tmp/out || true
  cat "/tmp/out/$ID.log" 2>/dev/null || echo "SIN_LOG run=$ID"
}
