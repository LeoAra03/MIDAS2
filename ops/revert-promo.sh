#!/usr/bin/env bash
set -Eeuo pipefail

FILE="$(cd "$(dirname "$0")/.." && pwd)/server/catalog.ts"
sed -i \
  -e 's/usd: 2, clp: 1990/usd: 5, clp: 4990/' \
  -e 's/usd: 19, clp: 18990/usd: 29, clp: 27990/' \
  "$FILE"
echo "PROMO_REVERTED=YES"
