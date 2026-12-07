# RUNBOOK operativo MIDAS — salida a `GO` y operación diaria

Actualizado: **2026-12-07** (W6). Ámbito: VPS `138.68.17.10` (`/opt/app`), GitHub `LeoAra03/MIDAS2` y GHCR `ghcr.io/leoara03/*`.
Nunca pegues secretos en commits, issues/PR, `ops/remote-cmd.sh`, logs ni bitácoras. De `.env*` sólo se imprimen **nombres de clave, longitudes y booleanos**.

---

## 1. Mapa real de producción

| Pieza | Dónde / valor actual | Notas operativas |
|---|---|---|
| Repo en VPS | `/opt/app` en `main` (`9f1afe4`), limpio | `C13` exige rama `main` y `git status --porcelain` vacío (incluye no trackeados). |
| Compose | `docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml …` | Usar **siempre ambos `-f`** bajo `flock /tmp/midas-compose.lock` (proyecto `midas`). |
| Redes | `midas_private` (6 contenedores) y `midas_public` (Caddy) | Overlay W2 en `compose.agent.yaml`; validar combinado (`config -q` aislado de `compose.agent.yaml` falla por `depends_on`). |
| `api` / `worker` | `ghcr.io/leoara03/midas-api:latest` → `f71b1220ec52` (**393 MB**, `inspect.Size=393.432.613 B`) | Multi-stage Alpine 3.21, `USER node` (1000), `read_only: true`, `tmpfs /tmp` `noexec`. Tag inmutable origen: `…:sha-8cc8c2491ed61bca7db6b9d7dccdbd59efdc0e44`. |
| Sitio / TLS | Caddy sirve `/opt/site` + `reverse_proxy api:4000` | Público activo: `https://midas-tech.duckdns.org` (`A=138.68.17.10`). `midas-tech.tech` hoy da **`NXDOMAIN`**. No tocar `Caddyfile` ni `/opt/midas-caddy/sites.caddy`. |
| Agente | `midas-agent-1` (`healthy`), healthcheck cada 60 s (`ready`) | **`http://127.0.0.1:8090/health` es la salud del AGENTE, NO de la API.** Salud API real: `http://api:4000/health` desde `midas-caddy-1` o `https://midas-tech.duckdns.org/health`. |
| Recursos VPS | Disco **53%** (4,1 GB libres de 8,7 GB); RAM 458 MB + swap 1 GB | `C25` exige disco **<75%**; `backup.sh` se omite a ≥90%. No construir devDeps/stack CI en el VPS: publicar en Actions y hacer `pull`. |
| Cron | `/etc/cron.d/midas-ops` | Backup 03:23 (retención 7 d / máx. 14), security updates 03:37, `watch.sh` + `paid-watch.sh` */5 min, `disk-guard.sh` */30 min, `bounces.sh` :40, selfcheck 04:17 → `/root/DIAGNOSTICO.txt`, prune dominical (`builder prune -af` + `image prune -f`). |

---

## 2. Reglas duras (no negociables)

1. **Nunca** `docker system prune -a`. Limpiar sólo por tag/ID/digest sin contenedores (`docker image rm`, `docker image prune -f`, `docker builder prune`).
2. **Nunca** `docker compose down` del stack sin `up -d` inmediato con ambos `-f`. Para recrear sólo el agente:
   ```bash
   docker rm -f midas-agent-1
   docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps agent
   ```
3. **Antes de cualquier migración o cambio de datos**: `bash /opt/app/backup.sh` y `gzip -t` sobre el `.sql.gz` resultante (`>1000` bytes). Si falla, **no** migrar ni modificar datos.
4. `.env.prod` (`chmod 600`): en esta misión sólo se modifica `BREVO_API_KEY` cuando el usuario la entregue en chat (o la cargue él). Cambiar `SENDER_EMAIL` (hoy `@gmail.com`) u otra clave requiere autorización/valor explícito del usuario.
5. No tocar DNS ni entrar a consolas web con contraseña/2FA del usuario. Si se genera un `.txt` temporal con registros/secretos (`600`), **borrarlo** apenas se publique/use.
6. No simular `C19`, no maquillar el gate ni cambiar el contrato público `/v1/*`.
7. Si un WO **empeora** el `exit` real del gate vs su baseline, **revertir en el acto**. Dos fallos por la misma causa → partir el WO.

---

## 3. Gate `go-live.sh`: medición correcta y lectura

Siempre medir el `exit` real del script, **nunca** el de `grep`/`tee`:

```bash
set +e
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=' || true
echo "gate_exit=$RC"
set -e
# Ruta del informe completo:
printf '%s\n' "$OUT" | tail -2
```

- `exit=0` → **GO**. `exit=N>0` → `N` chequeos en `FAIL` (`N/A` no suma al exit).
- Estado al cierre de W6: **`exit=3` (`pass=58 fail=3 n/a=4`)**, `/root/GO-LIVE-20261207-184943.txt`:
  - `FAIL C19`: `BREVO_API_KEY vacia en .env.prod (clave vacia o invalida)` (con clave presente distingue `HTTP 401` de otros códigos).
  - `FAIL C22`: salud agente 85 (`2 ciclos consecutivos fallidos` por `send` sin canal válido; puede sumar `IMAP TimeoutError` transitorio → 75). Se recupera tras **2 ciclos sanos** con envío funcionando.
  - `FAIL C38`: `sin envios exitosos en 30h` (`agt_msgs status='sent' AND sent_at > now() - interval '30 hours'`). Requiere **al menos 1 envío real** exitoso.
- Chequeos clave ya verdes: `C13` (`main` limpio), `C25` (disco <75%), `C27–C29` (los **9 planes** `p05:5 p29:29 p49:49 p79:79 p120:120 p190:190 p350:350 p450:450 p690:690`, borrando cada orden de prueba con `DEL`), `C30–C35` (entrega PDF real E2E + bóveda AuthMe + purga), `C40` (ventas reales con importe >0).
- `C40`/`C41` e `ingresos USD reales` cuentan `status='PAID' AND mpPaymentId IS NOT NULL AND mpPaymentId NOT LIKE 'manual%'`. La histórica `29cb501654bc414d8ef9db007bccc2ad` (`suelto`, 5 USD / $4.990 CLP, `mpPaymentId='manual_test_001'`) se conserva, pero **no** cuenta como primera venta online.

---

## 4. Puente remoto desde Arena (sin SSH directo)

1. Escribir `ops/remote-cmd.sh` con `set -euo pipefail`, pasos `=== PASO n ===` y `echo "run_exit=0"` al final (sin secretos; `.env` temporal sólo `mktemp` `600` + `trap` de borrado).
2. Commit en español `<WO>: <qué>` (sin firma, sin `--amend` de commits ya pusheados) y `git push origin arena/a52225e6-midas2`.
3. Localizar el run de `remote` **por `headSha == HEAD`** (CI también dispara en push), esperar con intervalo ≤15 s (máx. 40 polls; `remote.yml` tiene `group: remote-${{ github.ref }}` y `timeout-minutes: 15`).
4. Leer `out/<RUN_ID>.log` desde `arena/out` vía API:
   ```bash
   gh api -H "Accept: application/vnd.github.raw" \
     "repos/LeoAra03/MIDAS2/contents/out/${RID}.log?ref=arena/out"
   ```
   (El clon local es single-branch: `git show origin/arena/out` falla; los logs de jobs en `*.blob.core.windows.net` dan `EOF` por allowlist — para tests usar anotaciones `::error::` vía `tests/gha-reporter.mjs` y `/check-runs/<id>/annotations`.)
5. Dos fallos seguidos del puente → modo diff sin mergear. Al cerrar cada WO: dejar `ops/remote-cmd.sh` con `echo bridge-idle` y commitear.

Trampas ya resueltas:
- `docker run` / `docker exec` que leen stdin requieren **`-i`** y verificación de salida real.
- En `psql -tA`, `BEGIN`/`COMMIT` explícitos imprimen sus etiquetas: filtrar la fila exacta (`grep -E '^[0-9]+\|[0-9]+$'`).
- En SQL, literales con comillas simples (`'texto'`); comillas dobles son identificadores. Preferir heredocs `<<'SQL'` y variables `-v nombre=valor` con `:'nombre'`.
- En healthchecks usar `sys.exit(0 if cond else 1)`; un `print(...)` siempre sale `0`.

---

## 5. Verificaciones locales, CI y política de PR/merge

Runners reales (no hay Vitest ni pytest como requisito):

```bash
npm run lint            # ESLint --max-warnings=0
npm run typecheck       # tsc --noEmit (requiere prisma generate previo)
npm run test:unit       # tsx --test + gha-reporter (24 tests al cierre W6)
npm run test:agent      # python3 -m unittest discover -s agent/tests -v (39 tests)
npm run scan:secrets    # node scripts/scan-secrets.mjs
```

En sandbox sin descarga TLS de motores Prisma, para `tsc` local:
`PRISMA_GENERATE_NO_ENGINE=1 PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_QUERY_ENGINE_LIBRARY=/bin/true npx prisma generate`.
Los motores reales (`musl-openssl-3.0.x`) se validan en CI (`Integración real` con `compose.ci.yaml`: Postgres + Redis + S3Mock + Ghostscript) y en smoke aislado en VPS contra `schema=w3check` (eliminar el schema al salir).

- Cada WO documenta en `docs/BITACORA.md`: qué cambió, decisión, **gate antes/después con `exit` real** y riesgos (plantilla en §10), y en `/root/BITACORA.md` (`600`) una línea `[<WO>]`.
- Merge squash `<WO>: <qué>` a `main` **sólo** con **gate `exit=0` y CI verde**. Con `exit≠0`, el PR queda **abierto y reportado** (o se revierte si empeora el gate). Al mergear, `ci.yml` publica `midas-api`/`midas-web` en GHCR sólo sobre `main` verde.
- No incluir workflows/triggers temporales de publicación candidata en el squash a `main` (el de W3 ya fue retirado tras publicar el tag inmutable).

---

## 6. Imágenes `midas-api` (<400 MB), despliegue y rollback

`server.Dockerfile` multi-stage (`alpine:3.21`):
- `build`: `npm ci` → `prisma generate` → `npm prune --omit=dev` + poda verificada (`.map`/`.d.*`, `typescript`, `prisma/prisma-client`, `@prisma/client/generator-build`, `effect/dist/esm` y `effect/src`, WASM/base64 no usados conservando `prisma_schema_build_bg.wasm` y `schema-engine-*`, formatos extra de `pdf-lib`).
- **`libquery_engine` debe existir en `@prisma/engines`**: se conserva como **hardlink (`ln`)** verificado con `cmp -s` y `test -ef` al motor de `.prisma/client` (mismo inodo, +~0 MB). Si se borra de `@prisma/engines`, el CLI intenta re-descargarlo como `node` y falla con `Can't write to /workspace/node_modules/@prisma/engines` en FS `read_only`.
- `runtime`: `nodejs<23`, `npm`, `ghostscript`, `openssl`, `ca-certificates`, `font-freefont`, limpieza de docs/man/locales en la misma capa `apk`, `npm_config_cache=/tmp/npm-cache`, `USER node` (1000).

Medir **siempre** en el VPS con `docker pull` + `docker images` / `docker image inspect --format '{{.Size}}'` (containerd mide más que `du /`: v1 tenía `du /` 387 MB y `docker images` **535 MB**; v3 mide **393 MB** con `inspect.Size=393.432.613 B`).

Conmutación controlada (patrón validado en run `47888677755`):
1. Gate antes **antes** de bajar el candidato (para no mezclar un `C25` transitorio >75% con el baseline).
2. Verificar rollback remoto: `docker pull ghcr.io/leoara03/midas-api@sha256:<digest_anterior>`.
3. Smoke aislado (`--network midas_private --read-only --cap-drop ALL --tmpfs /tmp:...,noexec,...` como `node`, `DATABASE_URL` con `schema=w3check`): `npx prisma migrate deploy`, `migrate status`, CRUD Prisma, `pdf-lib`/S3, `gs` `/ebook` con PDF real y arranque `api` + `/health/live`. Limpiar `w3check` y env temporal.
4. `backup.sh` + `gzip -t`; guardar `/root/bak-<wo>-<ts>/estado.txt`.
5. Bajo `flock`: recrear `worker` y luego `api` (`up -d --no-deps --force-recreate`) con ambos `-f`.
6. **Esperar la API real** (hasta ~120 s en host con swap), no `:8090`:
   - `docker exec midas-caddy-1 wget -qO- -T 4 http://api:4000/health` → `"status":"ok"`;
   - `curl -s https://midas-tech.duckdns.org/health` → `"status":"ok"` y `degraded:[]`;
   - `POST /v1/webhooks/mp` sin firma válida → `401`.
7. Retirar la imagen vieja sólo con rollback por digest GHCR confirmado (para volver a <75%) y correr gate completo. Si `RC_AFTER > RC_BEFORE`: `docker pull` del digest anterior, retag `:latest`, recrear `api worker`, **esperar API real**, quitar candidato y repetir gate.

Nota temporal mientras el PR esté bloqueado por `gate=3`: `:latest` local apunta a `f71b1220ec52` (`sha-8cc8c24…`), pero GHCR `:latest` sigue en `279765e6330a` (2,21 GB) hasta mergear a `main`. `watch.sh` no hace `pull`; `deploy/vps/apply.sh` sí hace `pull api worker` y puede traer el `:latest` viejo de GHCR hasta que W3 se mergee. Aviso menor conocido: `gs` bajo FS `read_only` emite `Fontconfig error: No writable cache directories` (no fatal; salida PDF verificada).

---

## 7. Desbloqueo de correo: Brevo (`C19`) y dominio `midas-tech.tech`

### Diagnóstico vigente
- `.env.prod`: `BREVO_API_KEY` vacía (`len=0`); `.env` conserva una clave vieja que responde `401`. `DAILY_CAP=15`, `SENDER_EMAIL` en `@gmail.com`.
- SMTP saliente `587`/`465` del VPS filtrado (IPv4 `TimeoutError` ~6 s; IPv6 `ENETUNREACH`): la vía operativa es **Brevo HTTPS `api.brevo.com` (443)**.
- `midas-tech.tech` devuelve **`NXDOMAIN` (`Status=3`)** incluso en `NS`, `A`, `TXT` y `_dmarc` (Google DoH desde VPS). Por eso el panel Brevo marca *Brevo code*, *DKIM 1/2*, *Branded*, *Redirection* e *Image Redirection* en *mismatch* y *DMARC* ausente. La propagación puede tomar hasta 48 h tras delegar/publicar la zona.
- **No inventar hosts ni valores**: los prefijos de *Branded / Redirection / Image Redirection*, *Brevo code* y claves DKIM dependen de la cuenta/dominio en Brevo; deben copiarse de los botones **Copy** del panel o leerse de la API de Brevo con permiso de dominios/remitentes.

### Procedimiento cuando haya `BREVO_API_KEY` nueva (pegada en chat o cargada por el usuario en `.env.prod`)
1. Actualizar **sólo** `BREVO_API_KEY` en `/opt/app/.env.prod` (sin imprimirla; `chmod 600 .env.prod`) y verificar `C19`:
   ```bash
   BK=$(grep '^BREVO_API_KEY=' /opt/app/.env.prod | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
   echo "len=${#BK}"
   curl -s -o /dev/null -w 'brevo_account_http=%{http_code}\n' -m 10 \
     -H "api-key: $BK" https://api.brevo.com/v3/account   # debe ser 200
   ```
2. Auditar dominios y remitentes sin exponer la clave y dejar instrucciones DNS exactas en un temporal `600` para cargar en el proveedor DNS del usuario:
   ```bash
   umask 077
   curl -fsS -m 12 -H "api-key: $BK" https://api.brevo.com/v3/senders/domains > /root/brevo-dominios.json
   curl -fsS -m 12 -H "api-key: $BK" https://api.brevo.com/v3/senders > /root/brevo-senders.json
   unset BK
   python3 - <<'PY'
   import json
   for d in json.load(open('/root/brevo-dominios.json')).get('domains', []):
       print('dominio:', d.get('name'), 'verified=', d.get('verified'), 'authenticated=', d.get('authenticated'))
   for s in json.load(open('/root/brevo-senders.json')).get('senders', []):
       em = str(s.get('email',''))
       print('sender:', em.split('@')[0][:2] + '***@' + em.split('@')[-1], 'active=', s.get('active'))
   PY
   ```
   Volcar a `/root/brevo-dns-midas-tech.tech.txt` los pares **Type / Name / Value** tal como los devuelve Brevo (o pegarlos desde Copy del panel), contrastarlos contra DoH (`https://dns.google/resolve?name=<fqdn>&type=<TXT|CNAME>`) y **borrar** los `.json`/`.txt` temporales tras publicar DNS.
3. Requisitos del lado del usuario / proveedor DNS (no se tocan desde el agente):
   - Dominio `midas-tech.tech` con **delegación NS activa** y zona pública resolviendo (hoy `NXDOMAIN`).
   - Cargar **Brevo code (TXT)**, **DKIM 1 y DKIM 2**, **DMARC (`_dmarc`, TXT)**, y los **CNAME** de *Branded*, *Redirection* e *Image Redirection* con los valores exactos de Brevo (en proveedores que aplanan CNAME en raíz, respetar si el registro es subdominio o CNAME en zona).
   - Pulsar *Authenticate/Verify* en Brevo y confirmar `verified`/`authenticated` y que el remitente `...@midas-tech.tech` quede **activo**. Mientras `@midas-tech.tech` no esté verificado, un remitente Gmail autenticado en Brevo puede enviar por API si Brevo lo tiene como sender verificado; para enviar como `@midas-tech.tech` hace falta además que el usuario autorice/fije `SENDER_EMAIL` (y alinear `REPLY_TO`/`SUPPORT_EMAIL` si corresponde).
4. Aplicar al agente y medir:
   ```bash
   docker rm -f midas-agent-1
   docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps agent
   docker exec midas-agent-1 python -c 'import mail; print(mail.live_check(5))'
   bash /opt/app/deploy/vps/bounces.sh
   ```
   Si `api`/`worker` usan `BREVO_API_KEY` para notificaciones (`notify.ts`/`watch.sh`), recrearlos con el patrón de §6 y espera de API real.
5. Con 1 envío real exitoso (`C38`) y 2 ciclos consecutivos sanos (`C22`), el gate pasa de `3` a **`0`** si no hay nuevos `FAIL`.

---

## 8. Reencolado de `agt_msgs` `failed` (`sent_at IS NULL`) — **sólo con `C19` verde**

Estado medido (`47895162283`): `sent=28`; `failed=45` → **44 con `sent_at IS NULL` (`tries=3`) y 1 con `sent_at` NO nulo** (éste último **no** se toca: riesgo de doble envío). Los **44** tienen hoy `agt_leads.status='queued'`, `unsub=false`, `suprimido=false` y **sin** otro mensaje `step=1` `sent`; `agt_suppressions=0`.

Contrato real de `act_send` (`agent/agent.py`):
- Selecciona **`m.status='draft' AND m.tries < 3 AND l.status='queued' AND NOT l.unsub`**, sin `step=1` `sent` previo, y salta/suprime emails en `agt_suppressions`.
- `CAP = int(DAILY_CAP)` (hoy `15`); `room = CAP - sent_today()`. Con `manual=True`, `room = min(room, 5)` por llamada → **3 tandas manuales de ≤5** cubren hasta 15/día (o dejar que el scheduler automático consuma `room`). `SEND_GAP` por defecto 6 s entre envíos: dar `deadline ≥ 45 s` por tanda manual.
- Ante `401/402/403/535/auth` no quema `tries`; ante `429` corta la tanda; ante rebote/baja `bounces.sh` marca `agt_suppressions` y `unsub`.
- **No subir `DAILY_CAP` por encima de 15** hasta verificar tasa de rebote duro **<2%** (`hardBounces / enviados` en Brevo `statistics/events` + `agt_suppressions`).

Procedimiento:
1. Confirmar `C19` PASS (`/v3/account` = 200) y remitente activo. `backup.sh` + `gzip -t` y `bash /opt/app/deploy/vps/bounces.sh`.
2. Guardar respaldo e IDs elegibles en `/root/bak-requeue-$(date +%s)/ids.txt` (`600`) con la consulta de elegibilidad:
   ```sql
   select m.id
   from agt_msgs m join agt_leads l on l.id = m.lead_id
   where m.status = 'failed' and m.sent_at is null
     and not l.unsub and l.status not in ('dead','unsub','converted','replied')
     and not exists (select 1 from agt_suppressions s
                     where s.email_hash = encode(sha256(convert_to(lower(trim(l.email)),'UTF8')),'hex')
                        or lower(s.email) = lower(trim(l.email)))
     and not exists (select 1 from agt_msgs s where s.lead_id = m.lead_id and s.step = 1 and s.status = 'sent')
   order by m.id;
   ```
3. Reencolar en transacción **sólo esos IDs** (con `ON_ERROR_STOP=1`):
   ```sql
   begin;
   create temp table requeue_ids(id int primary key);
   -- copiar/cargar los ids de ids.txt (p. ej. \copy requeue_ids from '/ruta/ids.txt' vía docker exec -i o INSERT explícito)
   update agt_leads l set status='queued', updated_at=now()
     from agt_msgs m where m.lead_id = l.id and m.id in (select id from requeue_ids)
       and l.status = 'failed' and not l.unsub and l.sent_at is null;
   update agt_msgs set status='draft', tries=0, error=null
     where sent_at is null and id in (select id from requeue_ids);
   commit;
   ```
   Reversa **antes** de enviar: `update agt_msgs set status='failed', tries=3 where sent_at is null and status='draft' and id in (...)` (nunca revertir filas ya `sent`).
4. Enviar en tandas acotadas y verificar salida real (`N enviados`, no `otro ciclo en curso`):
   ```bash
   for i in 1 2 3; do
     docker exec midas-agent-1 python -c \
       "import agent,time; print('tanda', $i, agent.act_send(time.monotonic()+50, manual=True))"
     sleep 5
   done
   ```
   No superar `DAILY_CAP - enviados_hoy` en el día; continuar en días siguientes con el mismo tope mientras queden `draft` reencolados (44 mensajes ≈ 3 días a 15/día si no hay bajas).
5. Verificar en DB y Brevo:
   - `sent` nuevos con `sent_at` real y `error` `via=brevo`/`via=smtp`; `failed` con `sent_at` no nulo sigue intacto en 1; sin leads con doble `step=1` `sent`.
   - `bash /opt/app/deploy/vps/bounces.sh` y eventos Brevo `hardBounces`/`spam`: rebote duro **<2%** antes de cualquier subida de tope; suprimidos nunca se reencolan.
   - Gate: `C19`, `C38` y (tras 2 ciclos sanos) `C22` en PASS → `gate_exit=0`.

---

## 9. Cobro real, precios (`W4`) y limpieza de órdenes sintéticas (`W5`)

- **Fuente única de precios**: `server/catalog.ts` (`PRODUCTS` 9 planes + `PLAN_ALIASES`: `suelto→p05`, `lote→p29`, `express→p79`, `diagnostico→p120`, `agente→p350`). `usdIntFromCents(quote.usdCents)` persiste `Order.priceUsd` en `POST /v1/orders`; `effectiveOrderUsd(plan, priceUsd)` resuelve claves y alias en `payments.ts` (incluye TTL `pdf_pack` 24 h y completado de `priceUsd` al pagar una orden legada en 0), `notify.ts` y `authme.ts`.
- **Backfill `suelto`**: migración `prisma/migrations/20261207182500_backfill_price_usd_suelto/migration.sql` (`UPDATE "Order" SET "priceUsd"=5 WHERE plan='suelto' AND "priceUsd"=0 AND "priceClp"=4990`). En VPS ya aplicada con backup verificado: `UPDATE 3` y segunda pasada `UPDATE 0`; `29cb5016…` (`manual_test_001`) quedó `suelto:5:4990:PAID`. Cuando la imagen con W4 se publique desde `main`, `migrate deploy` registrará la 6.ª migración sin cambiar más filas.
- **Verificar primera venta online real**:
  1. Alta real desde la web (`POST /v1/orders` con `provider='mp'`): respuesta 201 con `ref` `MD-…`, `usd`/`clp` del catálogo y link `mercadopago`; en DB `priceUsd > 0` y `priceClp` esperado.
  2. Pago aprobado en MercadoPago → webhook firmado (`verifyMpSignature`, HMAC `id:…;request-id:…;ts:…;`) marca `PAID` con `mpPaymentId` numérico real (`NOT LIKE 'manual%'`), `paidAt`, `tokenHash` y expiración (24 h si `pdf_pack`, 30 d servicios). `paid-watch.sh` (cada 5 min) avisa por Telegram si `/etc/midas-alerts.conf` está configurado.
  3. Comprobar en DB:
     ```sql
     select "publicRef", plan, "priceUsd", "priceClp", status, provider,
            ("mpPaymentId" is not null and "mpPaymentId" not like 'manual%') as pago_online_real, "paidAt"
     from "Order" where status='PAID' order by "paidAt" desc nulls last;
     ```
     y, para `p05`, subida de un PDF real → `Job` `DONE` con salida `%PDF-` ≤ original (`gs` `/ebook` con fallback `pdf-lib`/original); para servicios, brief y notificación ops. `C40` PASS y `C41 ≥ 1` / `ingresos USD reales ≥ 5` en el gate.
  4. Nunca marcar `PAID` manualmente una venta para pasar el gate: las activaciones manuales legadas usan `manual…` y no cuentan como cobro online.
- **Limpieza idempotente de sintéticas**:
  - Repo: `make clean-test-orders-dry` (previsualiza) y `make clean-test-orders` (aplica `ops/clean-test-orders.sh --apply`).
  - VPS (mientras el PR no esté en `main`): `/usr/local/bin/midas-clean-test-orders --dry-run` y `/usr/local/bin/midas-clean-test-orders --apply`.
  - Sólo toca `mpPaymentId IS NULL` con `MD-%` de `gl@midas-tech.tech` o refs `TEST-/CI-/SMOKE-/W3V3-`; borra `jobs` hijos con `order_id::text = id::text` en transacción y verifica invariante de **`manual_test_001`** (`1:4990:5`). Segunda pasada esperada: `jobs_borrados=0 ordenes_borradas=0`.

### Backups y restauración
- Diario: `/opt/backups/db-YYYY-MM-DD-HHMMSS.sql.gz` (`600`, lock no bloqueante, `gzip -t` integrado, retención 7 d / máx. 14). Respaldos de parches/estado en `/root/bak-<wo>-<ts>/` (`700`).
- Antes de restaurar en producción, validar el `.sql.gz` en una DB/schema temporal (`restore-check.sh` si aplica) y tomar un dump previo; restaurar con `gzip -dc archivo.sql.gz | docker exec -i midas-postgres-1 psql -v ON_ERROR_STOP=1 -U filekit -d filekit` sólo ante incidente confirmado.

---

## 10. Plantilla obligatoria por Work Order en `docs/BITACORA.md`

Copiar este bloque al iniciar/cerrar cada WO (completar siempre con `exit` reales, nunca estimados):

```markdown
### YYYY-MM-DD HH:MM UTC — <WO> <título>
- **Qué cambió** (archivos, migración SQL/DDL si aplica, flags/comandos y artefactos con digest/tag): …
- **Decisión y alternativas descartadas** (con medición que la justifica): …
- **Verificación**: local (lint/tsc/unit TS/unittest agente/secrets) = …; CI run `<id>` (`<sha>`) = …; smoke/VPS run `<id>` (`run_exit=…`) = …
- **Backup y reversa**: `/opt/backups/db-….sql.gz` (`gzip -t` OK/FALLO), `/root/bak-<wo>-<ts>/` y paso exacto de rollback: …
- **Gate**: antes `exit=<N>` (`pass/fail/n/a`, `/root/GO-LIVE-<ts>.txt`) → después `exit=<M>` (`pass/fail/n/a`, `/root/GO-LIVE-<ts>.txt`). Si `M > N`: revertido en run `<id>` y gate post-reversa `exit=<K>`.
- **Riesgos / deuda / pendiente externo** (secretos o acciones del usuario, sin valores sensibles): …
- **Cierre puente**: `ops/remote-cmd.sh` = `echo bridge-idle`; PR `<#>` abierto / squash `<WO>: <qué>` sólo si `exit=0` y CI verde.
```
