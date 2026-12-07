# syntax=docker/dockerfile:1
# Imagen compartida de API y worker MIDAS (<400 MB descomprimidos en containerd).
# Build con devDependencies + prisma generate; final --omit=dev, sin toolchain y usuario no root.
# Alpine 3.21 con Node 22 LTS distribuido (libnode compartida) evita los >329 MB de node:22-bookworm-slim
# antes de instalar dependencias; mantiene Node 22, npm/npx, Prisma (motor musl OpenSSL 3) y `gs` /ebook.
FROM alpine:3.21 AS build
ENV NODE_OPTIONS=--max-old-space-size=192 \
    PRISMA_HIDE_UPDATE_MESSAGE=1
RUN apk add --no-cache "nodejs<23" npm openssl ca-certificates
WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
# Genera el cliente nativo de esta misma base y deja sólo dependencias de producción.
# Poda verificada contra PostgreSQL real (migrate deploy/status + CRUD PrismaClient + gs + /health):
# - sourcemaps y declaraciones de tipos; peer opcional `typescript` (tsx usa esbuild);
# - copias redundantes de libquery_engine fuera de .prisma/client y cliente/generador duplicados;
#   @prisma/engines conserva un HARDLINK al mismo motor de .prisma/client: si falta allí, el CLI
#   intenta re-descargarlo al arrancar como `node` y falla en FS read_only ("Can't write to @prisma/engines").
# - WASM/base64 de query/compiler/schema engine (runtime y migrate usan los binarios nativos;
#   se conserva prisma_schema_build_bg.wasm, requerido por el CLI para leer el schema);
# - effect/dist/esm y effect/src (@prisma/config CJS carga dist/cjs; exports nunca apunta a src),
#   formatos extra de pdf-lib y esbuild duplicado.
RUN npx prisma generate \
    && npm prune --omit=dev \
    && npm cache clean --force \
    && rm -rf /root/.npm /tmp/* \
    && find node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete \
    && for db in mysql sqlite sqlserver cockroachdb postgresql; do \
         rm -f "node_modules/@prisma/client/runtime/query_engine_bg.${db}.wasm-base64.js" \
               "node_modules/@prisma/client/runtime/query_engine_bg.${db}.wasm-base64.mjs" \
               "node_modules/@prisma/client/runtime/query_compiler_bg.${db}.wasm-base64.js" \
               "node_modules/@prisma/client/runtime/query_compiler_bg.${db}.wasm-base64.mjs"; \
       done \
    && rm -rf node_modules/typescript \
              node_modules/prisma/prisma-client \
              node_modules/@prisma/client/generator-build \
              node_modules/effect/dist/esm node_modules/effect/src \
              node_modules/pdf-lib/es node_modules/pdf-lib/src \
              node_modules/pdf-lib/ts3.4 node_modules/pdf-lib/dist node_modules/pdf-lib/yarn.lock \
    && for eng in node_modules/.prisma/client/libquery_engine-*.so.node; do \
         base="$(basename "$eng")"; \
         dst="node_modules/@prisma/engines/$base"; \
         if [ -f "$dst" ] && ! cmp -s "$eng" "$dst"; then \
           echo "motor divergente entre .prisma/client y @prisma/engines: $base" >&2; exit 1; \
         fi; \
         rm -f "$dst" && ln "$eng" "$dst" && test "$eng" -ef "$dst"; \
       done \
    && rm -f node_modules/prisma/libquery_engine-*.so.node \
             node_modules/@prisma/client/libquery_engine-*.so.node \
             node_modules/@prisma/client/runtime/libquery_engine-*.so.node \
             node_modules/.prisma/client/query_engine_bg.wasm \
             node_modules/prisma/build/query_engine_bg.*.wasm \
             node_modules/prisma/build/query_compiler_bg.*.wasm \
             node_modules/prisma/build/schema_engine_bg.wasm \
    && if [ -f node_modules/@esbuild/linux-x64/bin/esbuild ] && [ -f node_modules/esbuild/bin/esbuild ]; then \
         rm -f node_modules/esbuild/bin/esbuild \
         && ln -s ../@esbuild/linux-x64/bin/esbuild node_modules/esbuild/bin/esbuild; \
       fi \
    && test -f node_modules/.prisma/client/index.js \
    && ls node_modules/.prisma/client/libquery_engine-*.so.node >/dev/null \
    && ls node_modules/@prisma/engines/libquery_engine-*.so.node >/dev/null \
    && ls node_modules/@prisma/engines/schema-engine-* >/dev/null
COPY server ./server

FROM alpine:3.21 AS runtime
# npm_config_cache en /tmp (tmpfs en compose) permite `npx prisma migrate deploy` con read_only: true.
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=192 \
    npm_config_cache=/tmp/npm-cache \
    PRISMA_HIDE_UPDATE_MESSAGE=1
RUN apk add --no-cache "nodejs<23" npm ghostscript openssl ca-certificates font-freefont \
    && rm -rf /usr/share/doc /usr/share/man /usr/share/info /usr/share/locale \
              /usr/share/aclocal /usr/share/bash-completion /usr/share/zsh \
              /usr/lib/node_modules/npm/docs /usr/lib/node_modules/npm/man \
              /usr/lib/node_modules/npm/changelogs /var/cache/apk/* \
    && addgroup -g 1000 -S node \
    && adduser -u 1000 -S -D -H -G node -s /sbin/nologin node
WORKDIR /workspace
COPY --chown=root:root package.json package-lock.json ./
COPY --from=build --chown=root:root /workspace/node_modules ./node_modules
COPY --from=build --chown=root:root /workspace/prisma ./prisma
COPY --from=build --chown=root:root /workspace/server ./server
USER node
EXPOSE 4000
CMD ["npm", "run", "api"]
