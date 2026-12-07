set -Eeuo pipefail
cleanup() {
  docker rm -f w3-base-a w3-base-b >/dev/null 2>&1 || true
  docker image rm -f w3-base-a:test w3-base-b:test >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

echo "=== A: debian:bookworm-slim + Node oficial v22.23.5 (sin yarn/corepack/curl/gnupg) + GS ==="
timeout -k 3 180 docker run --name w3-base-a --network bridge debian:bookworm-slim sh -euxc '
  apt-get update -qq
  apt-get install -y --no-install-recommends ca-certificates curl xz-utils ghostscript openssl >/dev/null
  curl -fsSL https://nodejs.org/dist/v22.23.5/node-v22.23.5-linux-x64.tar.xz -o /tmp/node.tar.xz
  tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --exclude=*/include --exclude=*/share --exclude=*/lib/node_modules/corepack --exclude=*/bin/corepack
  rm -f /tmp/node.tar.xz
  apt-get purge -y curl xz-utils >/dev/null
  apt-get autoremove -y --purge >/dev/null
  rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* /tmp/*
  node -v; npm -v; gs --version; openssl version
' >/tmp/w3a.log 2>&1 || { tail -15 /tmp/w3a.log; exit 1; }
tail -4 /tmp/w3a.log
docker commit --change 'USER root' w3-base-a w3-base-a:test >/dev/null
docker rm w3-base-a >/dev/null

echo "=== B: alpine:3.21 + nodejs 22 + npm + ghostscript + fuentes ==="
timeout -k 3 180 docker run --name w3-base-b --network bridge alpine:3.21 sh -euxc '
  apk add --no-cache "nodejs<23" npm ghostscript openssl ca-certificates font-freefont >/dev/null 2>&1 \
    || apk add --no-cache "nodejs<23" npm ghostscript openssl ca-certificates >/dev/null
  node -v; npm -v; gs --version; openssl version
  apk info -v nodejs ghostscript
  fc-list 2>/dev/null | head -2 || true
' >/tmp/w3b.log 2>&1 || { tail -15 /tmp/w3b.log; exit 1; }
tail -6 /tmp/w3b.log
docker commit w3-base-b w3-base-b:test >/dev/null
docker rm w3-base-b >/dev/null

echo "=== Tamanos docker images (containerd) ==="
docker images --format '{{.Repository}}:{{.Tag}} | {{.Size}}' | grep -E 'w3-base|node:22'
rm -f /tmp/w3a.log /tmp/w3b.log
