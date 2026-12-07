# Bitácora operativa MIDAS

Registro por work order (WO) de la puesta en verde para facturar. Árbitro: `bash /root/go-live.sh` en el VPS (`138.68.17.10`), midiendo el `exit` real de `go-live.sh` (`${PIPESTATUS[0]}` si se filtra con `grep`), nunca el de `grep`.

## Plantilla por WO

```text
### <YYYY-MM-DD HH:MM UTC> — <WO>: <título>
- Rama WO: `wo/<id>` (publicada desde la rama de sesión Arena; squash a `main` sólo con gate `exit=0`).
- Gate antes: `exit=<n>` (`pass=… fail=… n/a=…`, archivo `/root/GO-LIVE-<ts>.txt`, run Actions `<id>`).
- Qué cambió: <archivos, comandos aplicados, respaldo previo>.
- Decisión: <criterio tomado ante ambigüedad y por qué>.
- Gate después: `exit=<n>` (`pass=… fail=… n/a=…`, archivo `/root/GO-LIVE-<ts>.txt`, run Actions `<id>`).
- Estado: <cerrado / abierto> · Riesgos o pendientes: <…>.
```

## Reglas de sincronización de ramas (decisión de sesión)

Arena fija la rama de trabajo local en `arena/a52225e6-midas2` y no permite cambiar de rama local. Para cumplir a la vez esa restricción y la regla `wo/<id>` + `git merge --squash` en `main`:

1. Cada WO se prepara sobre `arena/a52225e6-midas2` partiendo del `origin/main` vigente y se publica como `refs/heads/wo/<id>` (`git push origin HEAD:refs/heads/wo/<id>`), con `ops/remote-cmd.sh` incluido para operar por el workflow `remote`.
2. Las pruebas en VPS que requieran código nuevo se montan en un worktree temporal `/opt/app-wo-<id>` (o sobre `/root/go-live.sh`, que vive fuera del repo) para que `/opt/app` permanezca limpio en `main` (`C13`).
3. Sólo si `go-live.sh` termina con `exit=0` se deja `/opt/app` limpio en `main`, se restaura `ops/remote-cmd.sh` a no-op y se publica un único commit squash `<WO>: <qué>` en `main` (`git push origin <sha>:main`). CI verde dispara `deploy.yml`, que hace `git merge --ff-only` y `deploy/vps/apply.sh` con `pg_dump` verificado.
4. Con `exit≠0` se revierte lo aplicado en el VPS desde el respaldo o el worktree y el WO queda abierto, documentado aquí y en `/root/ARENA-REPORTE.md`.

---

### 2026-12-07 16:02 UTC — F0: Base limpia (inicio)
- Rama WO: `wo/f0` (en preparación desde `arena/a52225e6-midas2` sobre `main@9f1afe4`).
- Gate antes: `exit=7` (`pass=39 fail=7 n/a=4`, `/root/GO-LIVE-20261207-160220.txt`, run `47861362240`). Fallos: `C19` (TCP 587 `ENETUNREACH`), `C22` (salud 85, 2 ciclos fallidos), `C24` (transitorio: repro aislado `grep_rc=0`, `HOMEH` 49464 B con `t.me/ARTEMISMIDASBOT`), `C25` (disco 76%), `C33` (`DOWNLOAD_LINK_EXPIRED`, 33 B), `C35` (33 sintéticas `MD-%` sin borrar), `C38` (0 envíos en 30 h).
- Qué cambió (relevo previo sin mutación): runs `47861362240`, `47862182608`, `47862618484`, `47863105205`; ningún cambio aplicado aún.
- Decisiones registradas al abrir F0:
  1. En Ubuntu 24.04 no existe paquete `llvm-18` (`Unable to locate package`). Los archivos de `/usr/lib/llvm-18` (180 MB) pertenecen a `libllvm18`, `libclang1-18` y `libclang-cpp18`. `apt-get -s purge libllvm18 libclang1-18 libclang-cpp18` retira además `bpfcc-tools`, `bpftrace`, `libbpfcc`, `python3-bpfcc`; `autoremove -s` sólo `squashfs-tools` (y luego `ieee-data`, `python3-netaddr`). Ninguno es postgres, node, docker ni containerd; se aplicará con guardia previa que aborta si la simulación los incluye.
  2. `C33` llamaba `GET /v1/jobs/:id/download` sin `?expires=&sig=`, contraviniendo el contrato vigente de `server/api.ts` (`downloadUrl` firmada en `GET /v1/jobs/:id`). Se corrige el gate para seguir `downloadUrl` sin modificar `/v1/*`.
  3. `C14` fallaba si `BREVO_API_KEY` dejaba de estar vacía, en contradicción con `C19` (HTTPS `/v3/account`). Se alinea `C14`: pasa con `Brevo vacio (usa SMTP)` si está vacía o `Brevo API configurada (HTTPS)` si tiene valor, y falla sólo si no hay ni Brevo ni SMTP.
  4. `BREVO_API_KEY` en `/opt/app/.env.prod` está vacía (largo 0); la clave antigua de `/opt/app/.env` (largo 89) responde `HTTP 401` y ya figura en `/root/ROTACION-PENDIENTE.txt`. No se copia ni se modifica `.env.prod` (regla 6: no llegó clave nueva por chat). Si `C19` queda en `HTTP 000`, quedará explícito como bloqueo externo de credencial Brevo.
  5. La privada `/root/arena_key` fue pegada en chat y su pública (`root@MIDAS`, huella `SHA256:as/QTPOi4tZpEG4GY6SdbXmVsTtv8qmq1ERxsP1NhcI`) ya estaba en `authorized_keys[3]`. No se usa ni se guarda; se revoca esa línea conservando `leo@LeoPC` y `arena-audit-2026-12-04` (`/root/arena-key.sh` sólo reinstala `arena-audit`).
  6. `docs/BITACORA.md` se versiona en git: crearlo sin trackear en `/opt/app/docs/` haría fallar `C13` (`git status --porcelain` cuenta no trackeados).
- Qué cambió (aplicado en runs `47863971870`, `47864505644` y lectura `47867361449`):
  - Respaldo `/root/bak-f0-1796660085` (`go-live.sh`, `authorized_keys`) y `bash /opt/app/backup.sh` → `/opt/backups/db-2026-12-07-161445.sql.gz` (22 596 B) con `gzip -t` OK antes de borrar filas.
  - `apt-get purge -y libllvm18 libclang1-18 libclang-cpp18` (7 paquetes) + `apt-get autoremove -y --purge` (3 paquetes) + `apt-get clean` + `journalctl --vacuum-size=10M` (10,6 MB liberados de journal): `/` bajó de **76% a 73%** (`C25` PASS). `/opt/app/.env` quedó en `600`.
  - `/root/go-live.sh`: `DEL()` con `order_id::text`, `C19` por HTTPS `https://api.brevo.com/v3/account`, `C14` coherente con Brevo/SMTP, `C24` con `-m 15 --retry 2`, `C33` siguiendo `downloadUrl` firmada de `GET /v1/jobs/:id`. `bash -n /root/go-live.sh` OK.
  - Borrado transaccional (`docker exec -i`, corregido tras detectar que sin `-i` psql no recibía el heredoc): `md_sin_mp=0` (`C35` PASS); orden histórica `29cb501654bc414d8ef9db007bccc2ad` (`suelto`, PAID, `manual_…`, `priceClp=4990`, `priceUsd=0`) intacta para backfill en W4.
  - Revocada `authorized_keys` de `root@MIDAS` (huella `SHA256:as/QTPOi…`) y eliminados `/root/arena_key{,.pub}`; quedan 2 claves (`leo@LeoPC`, `arena-audit-2026-12-04`).
  - Puente `remote.yml` (sólo rama Arena por ahora): `concurrency.group` por `github.ref` y `timeout-minutes: 8`, tras un runner de Actions (`47864505644`) que quedó `in_progress` pese a terminar en VPS a las 16:19:53 UTC y no poder cancelarse por API (403).
- Gate después: `exit=3` (`pass=43 fail=3 n/a=4`, `/root/GO-LIVE-20261207-161723.txt`). Pasan `C14`, `C24`, `C25`, `C33`, `C35`. Fallan `C19` (`API Brevo HTTP 401`), `C22` (salud 85, 2 ciclos fallidos en `send`), `C38` (0 envíos en 30 h).
- Decisión de cierre parcial: los 5 ítems técnicos de F0 están aplicados y verificados; no se hace squash a `main` porque `exit=3≠0` (regla 3). Los 3 bloqueos restantes comparten causa externa: `BREVO_API_KEY` vacía en `.env.prod` (vieja de `.env` da 401) y salida TCP 587/465 filtrada por el proveedor del VPS (IPv4 `TimeoutError` a ~6 s; IPv6 `ENETUNREACH`). Mientras el gate no sea 0, el espejo operativo en VPS se escribe en `/root/BITACORA.md` (ya respaldado por `apply.sh`) y esta bitácora viaja en git para no romper `C13` con no trackeados en `/opt/app`.
- Estado: aplicado en VPS, abierto por credencial de correo · Riesgos: sin canal de salida real hasta cargar `BREVO_API_KEY` vigente en `.env.prod` (ítem 3 de `/root/ROTACION-PENDIENTE.txt`) o habilitar SMTP saliente.

### 2026-12-07 16:40 UTC — W1: Envío SMTP IPv4 con fallback HTTPS Brevo (inicio)
- Rama WO: `wo/w1` (desde `arena/a52225e6-midas2`).
- Gate antes: `exit=3` (`pass=43 fail=3 n/a=4`, `/root/GO-LIVE-20261207-161723.txt`).
- Qué cambió: `agent/mail.py`, `agent/agent.py`, nuevo `agent/tests/test_mail.py`.
- Decisión:
  1. El enunciado menciona `pytest`, pero `package.json` y CI usan `unittest` stdlib: `test_mail.py` se escribe en `unittest` para pasar ambos sin añadir dependencias Python (regla 8).
  2. `mail.send()` conserva la tupla `(ok, detalle)` para no romper callers ni mocks; `send_detailed()` expone `(ok, detalle, canal)`. En éxito `detalle='via=smtp'|'via=brevo'` y `act_send`/`act_followups` lo guardan en `agt_msgs.error` (en fallo, `via=<canal> <error>`).
  3. Sin `BREVO_API_KEY`, `OSError`/`TimeoutError`/`SMTPAuthenticationError` se relanzan originales desde `mail`; `agent._send_mail()` los acota a `via=smtp …` en `agt_msgs.error` para que el ciclo no aborte por excepción.
  4. En Python 3 `SMTPException` hereda de `OSError`: se exceptúa primero `SMTPAuthenticationError` y luego otros `SMTPException` (p. ej. 550 destinatario) para que un rechazo de buzón NO caiga a Brevo; y si DATA ya fue aceptado, un fallo en `QUIT` no dispara reenvío duplicado.
  5. Payload Brevo incluye `sender`, `to`, `subject`, `htmlContent` (escapado) y conserva `textContent`, `List-Unsubscribe` RFC 8058 y tags A/B.
- Verificación local: `pytest agent/tests -q` → **39 passed**; `python3 -m unittest discover -s agent/tests` → **39 OK**; `ruff check agent/` limpio; `scan:secrets` OK. Durante los tests nuevos se detectó y corrigió que `SMTPException` hereda de `OSError`, lo que habría enviado también `SMTPRecipientsRefused` al fallback.
- Verificación VPS (runs `47869548121` y `47870054044`, worktree temporal `/opt/app-wo-w1` @ `1fe1412`/`65bc40b`, removido al terminar):
  - `python -m unittest discover -s tests` dentro de `midas-agent:latest`: **39 tests OK**.
  - `mail.config_status()`: `{'ready': True, 'from_configured': True, 'brevo_api': False, 'smtp': True, 'smtp_family': 'ipv4', ...}`.
  - Sonda real sin escritura en DB (corregida con `docker run -i` tras un primer intento sin `-i` que no ejecutó stdin): `_send_mail` → `ok=False det=via=smtp TimeoutError: timed out elapsed=6.06s`; `mail.send` sin clave → propaga `TimeoutError: timed out elapsed=6.01s`. Desaparece el engañoso `ENETUNREACH` de IPv6 y el corte queda acotado a 6 s.
  - `agent.act_send(time.monotonic()+150, True)` real: `0 enviados` (0 borradores previos y posteriores; `enviados_30h=0`; no se quemaron `tries` ni se simularon envíos en DB).
- Gate después: `exit=3` (`pass=43 fail=3 n/a=4`, `/root/GO-LIVE-20261207-164227.txt`; gate antes `exit=3` en `/root/GO-LIVE-20261207-164135.txt`). `C20` `mail ready` PASS.
- Estado: código y tests verificados; **abierto para squash** porque `exit=3≠0` y falta ≥1 envío real, bloqueado exclusivamente por ausencia de `BREVO_API_KEY` válida y filtrado saliente 587/465. `/opt/app` sigue `main@9f1afe4` con `suciedad=0`.

### 2026-12-07 16:55 UTC — W2: Redes externas y healthcheck real en compose.agent.yaml (inicio)
- Rama WO: `wo/w2`.
- Gate antes: `exit=3` (`/root/GO-LIVE-20261207-164227.txt`; se toma uno nuevo al abrir la ventana W2).
- Relevos sin mutación: runs `47870576589`, `47870855712`, `47871133303`.
- Qué cambió: `compose.agent.yaml` — bloque final `networks:` con `private: {external: true, name: midas_private}` y `public: {external: true, name: midas_public}`; healthcheck de `agent` a `python -c "import mail,sys; s=mail.config_status(); print(s); sys.exit(0 if s['ready'] else 1)"` con `interval: 60s`, `timeout: 5s`, `retries: 3`, `start_period: 20s`.
- Decisión:
  1. El comando sugerido `python -c "import mail;print(mail.config_status()['ready'])"` imprime `False` pero sale `0`, marcando healthy un agente sin correo; se usa `sys.exit(0 if s['ready'] else 1)` (verificado con `ready=True` → 0 y `ready=False` → 1). La salud de ciclos queda en `C22`/`selfcheck` y la supervisión del proceso en `restart: unless-stopped` sobre `app.py`.
  2. `compose.agent.yaml` es overlay de `compose.prod.yaml`: `config -q` en solitario falla en `depends_on: postgres` (servicio definido en `compose.prod.yaml`) aun con `required: false` en Compose v5.8.1, y `caddy:` es stub de merge sin imagen. Para no contaminar el merge productivo con perfiles ni duplicar `postgres`/`caddy` (WORKORDERS: "sin tocar servicios"), no se altera `depends_on`. Criterio de validación: `config -q` sobre la invocación real `-f compose.prod.yaml -f compose.agent.yaml` (exit 0) y `config -q --no-consistency` en solitario; queda documentada esta desviación del comando de un solo archivo.
  3. `docker compose down` opera por labels sobre TODO el proyecto `midas`. Un `down` con sólo `compose.agent.yaml` seguido de `up -d` de ese archivo dejaría 5 servicios abajo y fallaría en el stub `caddy`. Se ejecuta `down && up -d` sobre el proyecto combinado bajo `/tmp/midas-compose.lock`, con `up -d` inmediato garantizado por `trap` (regla 5), verificando antes 0 jobs `QUEUED`/`RUNNING` y redes/volúmenes intactos después.
  4. Se usa `--project-directory /opt/app` para no activar código W1 aún sin merge. Al recrear el stack, `midas-api-1` pasa de la imagen sin tag `6259042486d6` a `ghcr.io/leoara03/midas-api:latest` (`279765e6330a`, misma imagen que ya corre `midas-worker-1`); ambas de 2,21 GB hasta W3.
- Gate después: pendiente.
- Estado: en curso.
- Resultado VPS (run `47871718544`, worktree `80f41d1` removido; respaldo `/root/bak-w2-1796662380`):
  - Gate antes: `exit=3` (`pass=43 fail=3 n/a=4`, `/root/GO-LIVE-20261207-165217.txt`).
  - `config -q` combinado OK; `config -q --no-consistency` en solitario OK; estricto en solitario `rc=1` sólo por `depends_on: postgres` cruzado (decisión 2).
  - Healthcheck con bind-mount `/opt/app/agent:/app:ro`: `ready=True` → `rc=0`; `ready=False` → `rc=1`.
  - Recreación aislada de `agent` OK (`d9a230a6e5b5` → `9a9583717339`). Luego `down_rc=0` + `up_rc=0` inmediato bajo `/tmp/midas-compose.lock`; readiness OK en ~20 s: 6 contenedores arriba, 0 reiniciando, `midas-agent-1` `(healthy)` con `hc_interval=1m0s` y el `sys.exit` nuevo; `midas_private` (6 contenedores) y `midas_public` (2) y los 4 volúmenes `midas_*` intactos.
  - `midas-api-1` quedó en `ghcr.io/leoara03/midas-api:latest` (`279765e6330a`), igual a `midas-worker-1`; la imagen vieja `6259042486d6` quedó sin contenedores (se gestionará en W3, nunca con `system prune -a`).
- Gate después: `exit=3` (`pass=43 fail=3 n/a=4`, `/root/GO-LIVE-20261207-165423.txt`). `C12` y `C20` PASS; siguen `C19`, `C22`, `C38` por credencial/egreso de correo.
- Estado: verificado en producción; **abierto para squash** por `exit=3≠0`.

### 2026-12-07 17:15 UTC — W3: Imagen midas-api multi-stage <400 MB (inicio)
- Rama WO: `wo/w3`.
- Gate antes: se toma al abrir la ventana W3 (último `exit=3`, `/root/GO-LIVE-20261207-165423.txt`).
- Qué cambió: `server.Dockerfile` (multi-stage), `.dockerignore`, `package.json` + `package-lock.json`.
- Decisión:
  1. **Archivo real**: el repo no tiene `Dockerfile` raíz; CI (`ci.yml` job `images`, matrix `{file: server.Dockerfile, name: api}`), `compose.ci.yaml`, `compose.yaml` y `compose.prod.yaml` (vía `ghcr.io/leoara03/midas-api:latest`) usan `server.Dockerfile`. Se implementa ahí en vez de crear un `Dockerfile` huérfano que CI ignoraría.
  2. **Diagnóstico de los 2,21 GB** (run `47872651697`): capa `npm ci` 1,19 GB (incluye caché npm y ~490 MB de `@next`/`next`/`@img`/`react`/`@heyputer` que `server/` no importa) + `prisma generate` 58,1 MB + base `node:22-bookworm-slim` 329 MB descomprimidos en containerd + GS 84,1 MB.
  3. **Frontend estático a `devDependencies`**: `next.config.mjs` usa `output: 'export'` y `web.Dockerfile`/`ci.yml` corren `npm ci` completo; `next`, `react`, `react-dom`, `@heyputer/puter.js` pasan a `devDependencies` con exactamente las mismas versiones (lockfile: sólo 71 flags `"dev": true`). Se mantiene `prisma` CLI en `dependencies` porque `api` arranca con `npx prisma migrate deploy && npm run api` (carga `@prisma/config`→`effect` de forma eager).
  4. **Base Alpine 3.21 (`nodejs<23` + `npm` + `ghostscript` + `openssl` + `ca-certificates` + `font-freefont`)**: medida en `docker images` de este VPS con containerd (runs `47873549102`, `47874173700`), `node:22-bookworm-slim` solo pesa 329 MB y `debian:bookworm-slim` + tarball Node oficial + GS 421 MB (imposible <400 MB con app); la base Alpine con GS y fuentes pesa **241 MB**. Cambia libc a musl y motor Prisma a `linux-musl-openssl-3.0.x` (oficial) y GS 10.00→10.08: se exige E2E funcional en CI y smoke real de `migrate deploy`, CRUD Prisma, `gs /ebook` y `/health` antes de cualquier corte productivo. Se añade `font-freefont` porque Alpine sin fuentes dejaba `fc-list` vacío.
  5. **Poda acotada en stage build**: `npm ci` (con devDeps) → `prisma generate` → `npm prune --omit=dev` → borrado de caché npm, `*.map`/`*.d.*` (66,5 MB), WASM base64 de MySQL/SQLite/SQLServer/CockroachDB (datasource es `postgresql`), `pdf-lib/{es,src,ts3.4,yarn.lock}` (`main` es `cjs/index.js`) y duplicado de `esbuild/bin/esbuild` (symlink a `@esbuild/linux-x64`). Runtime sin toolchain, `USER node` (UID/GID 1000) y `npm_config_cache=/tmp/npm-cache` para `npx` con `read_only: true`.
  6. `.dockerignore` cubre `.git`, `tests`, `docs`, `gpu-lab`, `site-src`, `tools`, `agent`, `ops`, `.env*`, `out/`, `coverage/`; conserva `src/`, `public/`, `prisma/` y `deploy/oracle/web.conf` (requerido por `web.Dockerfile`).
  7. VPS tiene 458 MB RAM (179 MB disponibles): `NODE_OPTIONS=--max-old-space-size=192` en build; no se levanta un segundo stack `midas-ci` en el VPS (la matriz E2E corre en el runner de GitHub Actions).
- Verificación local: `tsc --noEmit` OK, `eslint . --max-warnings=0` OK, `test:unit` 17/17 OK, `scan:secrets` OK.
- Gate después: pendiente build candidato, smoke, E2E CI y corte de `api`/`worker`.
- Estado: en curso.

### 2026-12-07 17:42 UTC — Preflight actualizado (nuevo brief) y corrección de hechos
- Run preflight: `47881986246` (`run_exit=0`, commit `a1e90e5`), íntegramente read-only.
- **Gate baseline nuevo brief**: `gate_exit=4` (`pass=42 fail=4 n/a=4`, `/root/GO-LIVE-20261207-174240.txt`). **Baseline de referencia con `/opt/app` en `main`**: `exit=3` (los 3 fallos restantes son `C19`, `C22`, `C38`). El 4.º fallo (`C13`) apareció porque `/opt/app` estaba en `arena/run1` @ `238b6fd bridge: idle` (árbol limpio), fuera de los lotes de esta sesión; se preserva ese commit y se devuelve `/opt/app` a `main`.
- **Correcciones de hechos verificadas**:
  1. Disco **73%** (2,4 GB libres), no 76%, tras F0 y `builder prune -af` dirigido.
  2. `midas-api-1` y `midas-worker-1` corren `ghcr.io/leoara03/midas-api:latest` = `279765e6330a` (2,21 GB) con `RepoDigests=["…@sha256:279765e6…"]` idéntico al `Id` de imagen (no índice OCI de `build-push-action`) y `Created=2026-12-06T04:02:23Z`: **es build local etiquetado con el nombre de GHCR, tapando `:latest`**.
  3. `agt_msgs`: `sent=28`; `failed=45` → **44 reencolables** (`sent_at IS NULL`, `tries=3`) y **1 excluido** (`sent_at` no nulo, riesgo de doble envío). `enviados_30h=0`, `DAILY_CAP=15`.
  4. Órdenes: **0 `MD-%`**; 8 hex: 7 `PENDING` con `priceUsd=0` (`p05` ×4, `suelto` ×2, `diagnostico` ×1) y 1 `PAID` histórica `29cb501654bc414d8ef9db007bccc2ad` (`suelto`, `priceClp=4990`, `priceUsd=0`, `mpPaymentId` `manual_…`). W4 usa el brief corregido: backfill `suelto` con precio de `p05` (`5` USD; `$4.990 CLP`), conservando la histórica.
  5. **Brevo / `midas-tech.tech`**: `BREVO_API_KEY` en `.env.prod` sigue `len=0`; `SENDER_EMAIL` sigue en dominio `gmail.com`; no llegó clave nueva por chat. DNS público (Google DoH desde VPS) devuelve **`Status=3` (`NXDOMAIN`)** para `midas-tech.tech` (`A`, `TXT`), `_dmarc`, `mail._domainkey`, `s1._domainkey`, `s2._domainkey`, `sib1`, `sib2`, `r`, `img`: el dominio aún no tiene delegación/zona pública resolviendo. El texto del panel pegado por el usuario no trae los valores de los botones Copy. Sin credenciales de consola web/2FA (que no se piden ni usan) y con la prohibición de tocar DNS, el desbloqueo requiere: (a) `BREVO_API_KEY` válida en `.env.prod` (vía chat o cargada por el usuario), (b) zona DNS activa de `midas-tech.tech` con los registros exactos de Brevo (se puede generar `/root/brevo-dns-midas-tech.tech.txt` desde `GET /v3/senders/domains` apenas haya clave), y (c) decisión del usuario sobre `SENDER_EMAIL` si se migra de `@gmail.com` a `@midas-tech.tech` (`.env.prod` sólo se toca en `BREVO_API_KEY` según límite duro).
  6. `/opt/app@main` conserva `mail.py` previo a W1 (Brevo primero sin `AF_INET`/`via=`/6 s) porque W1/W2/W3 no se mergean sin `gate exit=0`.
- **W3-v2 (`7c03da4`)**: CI `47879651238` falló en `Integración real` por `Error: Can't write to /workspace/node_modules/@prisma/engines` (`ps-a: api=exited(1)`): al eliminar `node_modules/@prisma/engines/libquery_engine-*.so.node`, Prisma intenta re-descargarlo al iniciar como `node`. Decisión W3-v3: conservar `libquery_engine` en `@prisma/engines` (además de `.prisma/client`), mantener sólo poda que no dispare descarga en `read_only`, y exigir CI verde + `docker images < 400 MB` antes de conmutar. Nunca se tocó `api`/`worker` productivos en W3.

### 2026-12-07 17:53 UTC — F0 ajuste fino y W3-v3 (medición exacta v2 + hardlink de motor)
- **F0 ajuste fino** (run `47884024673`, respaldo `/root/bak-f0-fine-*`): `/opt/app` restaurado a `main@9f1afe4` (`suciedad=0`; `arena/run1@238b6fd` preservado en `origin/arena/run1`). En `/root/go-live.sh`: `C19` sanea comillas/CR de `BREVO_API_KEY` y distingue `BREVO_API_KEY vacia en .env.prod (clave vacia o invalida)` de `HTTP 401`; `C27–C29` recorren los **9 planes** de `server/catalog.ts` (`p05:5 p29:29 p49:49 p79:79 p120:120 p190:190 p350:350 p450:450 p690:690`) borrando cada orden de prueba con `DEL "$RID"`; `curl -sL` en `/v1/orders/status` y `/v1/jobs/:id`. `bash -n` OK. **Gate antes `4` (42/4/4, `174240`) → después `3` (`58/3/4`, `/root/GO-LIVE-20261207-175300.txt`)**: `PASS C13`; sólo fallan `C19`, `C22`, `C38` por falta de clave Brevo válida. Se registra `[PREFLIGHT-2]` y ajuste en `/root/BITACORA.md`.
- **W3-v2 medido sin ejecutar `api`** (run `47884024673`, candidato `sha-7c03da4…` `cd2686a0c2b0`, eliminado tras medir): **`docker images` = 403 MB**, `inspect.Size = 403.197.352 B` (≥400 MB, además CI rojo). `du -skx /` = 300.692 kB (`/usr` 171.352 kB, `node_modules` 125.932 kB). Mayores archivos: `/usr/bin/node` 52,3 MB, `/usr/bin/gs` 23,1 MB, `libgs.so` 19,8 MB, `schema-engine` 19,6 MB, `.prisma/client/libquery_engine` 17,6 MB, `esbuild` 11,4 MB. Paquetes: `@prisma` 26,2 MB, `.prisma` 17,3 MB, `effect` 14,2 MB (incluía `src/`), `@esbuild` 11,2 MB, `prisma` 10,2 MB.
- **Decisión W3-v3**: (1) reincorporar `node_modules/@prisma/engines/libquery_engine-*.so.node` como **hardlink (`ln`) verificado con `cmp -s` y `test -ef`** al motor idéntico de `.prisma/client` antes del `COPY` — mismo inodo en la capa, +~0 MB y sin re-descarga en FS `read_only`; (2) podar `effect/src` (`exports` sólo usa `dist/{cjs,esm}`) y `@prisma/client/generator-build` (sólo `prisma generate`); (3) eliminar `doc/man/info/locale/aclocal/completions` y `npm/{docs,man,changelogs}` dentro del mismo `RUN apk`. Disco VPS tras borrar v2: **73%**. Gate no tocado por W3 (producción sigue en `279765e6330a`).

### 2026-12-07 18:19 UTC — W3 cerrado en VPS (393 MB, gate 3 → 3, disco 53%)
- **CI + publicación de `8cc8c24`**: CI `47885144698` **verde** en los 4 jobs (secretos, lint/tipos/unit, build Next e **Integración real**); `w3-publish` `47885144605` publicó `ghcr.io/leoara03/midas-api:sha-8cc8c2491ed61bca7db6b9d7dccdbd59efdc0e44` (`f71b1220ec52`).
- **Medición en containerd (VPS)**: **`docker images` = 393 MB**, `inspect.Size = 393.432.613 B` (<400 MB). Hardlink verificado en imagen: `.prisma/client/libquery_engine-…so.node` y `@prisma/engines/libquery_engine-…so.node` comparten inodo `305711` con `links=2`.
- **Smoke aislado (`node` 1000:1000, `--read-only`, `cap_drop ALL`, `/tmp` `noexec`, `schema=w3check`, runs `47885783505` y `47886826069`)**: 5 migraciones `migrate deploy`, `migrate status` up-to-date, CRUD `Order` con `priceUsd=5`, `pdf-lib`, `@aws-sdk/client-s3`, **`gs` `/ebook` con las flags exactas de `worker.ts` sobre PDF real de 6 páginas** y arranque `npm run api` + `/health/live` + `/health` `ok`. Schema y `.env` temporal eliminados por `trap`.
- **Intento abortado y revertido (`47886826069`)**: la guarda vio `4 → 6` (`C07/C08/C09` 502) y revirtió a `279765e6330a`. Diagnóstico y estabilización (`47888211714`): **causa propia del procedimiento**, no de la imagen — `http://127.0.0.1:8090/health` es la **salud del agente** (`counts`, `consecutive_failures`), no de la API; al ver `"degraded"` del agente se corrió el gate durante el arranque en frío de `api` (host con 458 MB RAM y swap). Sin OOM (`oom=false`, `restarts=0`). Estabilizado en `exit=3` (`58/3/4`, `181431`), `/health` `ok`, disco 73%.
- **Conmutación definitiva (`47888677755`, `run_exit=0`)**: baseline medido antes del pull `gate_antes_exit=3` (disco 73%); rollback remoto verificado con `docker pull ghcr.io/leoara03/midas-api@sha256:279765e6…`; backup `/opt/backups/db-2026-12-07-181835.sql.gz` con `gzip -t` OK; estado en `/root/bak-w3-final-1796667516/estado.txt`. Bajo `flock /tmp/midas-compose.lock` con ambos `-f`: recreación `worker` → `api` y `wait_real_api` exigiendo **`http://api:4000/health` desde `midas-caddy-1` = `ok`, `https://midas-tech.duckdns.org/health` = `ok` y webhook MP = `401`** (lista en intento 4, ~9 s). `midas-api-1` y `midas-worker-1` en `f71b1220ec52` (`user=node`, `oom=false`, `restarts=0`), `ordenes=8 paid=1`, `/health` `ok` con `degraded:[]`. Imagen vieja retirada → **disco 53% (4,1 GB libres)**. **Gate `3 → 3` (`58/3/4`, `/root/GO-LIVE-20261207-181920.txt`)**, incluyendo entrega PDF real E2E.
- **Riesgos / deuda menor**: (1) aviso no fatal `Fontconfig error: No writable cache directories` de `gs` bajo FS `read_only` (salida PDF verificada); (2) `:latest` local apunta a `f71b1220ec52` mientras W3 no pueda mergearse a `main` por `gate exit=3`; un `apply.sh` con `docker compose pull` traería el `:latest` viejo de GHCR hasta mergear W3; rollback documentado por digest GHCR; (3) se eliminan `.github/workflows/w3-publish.yml` y `ops/w3-publish.trigger` para que no entren a un futuro squash en `main` (el tag `sha-8cc8c24…` permanece inmutable en GHCR). `ops/remote-cmd.sh` vuelve a `echo bridge-idle`.
