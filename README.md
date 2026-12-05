# MIDAS Technologies

Plataforma operativa de **MIDAS Technologies**: procesamiento documental PDF con borrado automático a las 24 h, diagnósticos técnicos de seguridad y desarrollo de automatizaciones/agentes, con **checkout real** (MercadoPago, PayPal y USDT TRC-20), espacio de seguimiento de pedidos sin contraseña y un **agente comercial B2B** escrito en Python sobre la API oficial de Google Gemini y Brevo.

Dominio principal objetivo: `https://midas-tech.duckdns.org` (`midas-leoara.duckdns.org` redirige con **301 permanente** conservando `?ref=`, `?o=` y `?v=`).

---

## 1. Qué incluye

| Pieza | Ruta | Función |
|---|---|---|
| Web estática (Next.js 15 export) | `src/app/`, `src/components/` | Portada, catálogo desde una sola fuente (`server/catalog.ts`), checkout con aviso explícito de cobro total en `p690`, espacio de orden (`/?ref=MD-…`), soporte real y diagnóstico PDF local de 6 puntos en `/playground/` (100% en el navegador con `pdf-lib`, sin subir archivos). |
| API y worker (Fastify 5 + TS) | `server/` | Órdenes, cupones, webhooks firmados de MercadoPago, comprobantes PayPal/USDT, activación ops, cola BullMQ, compresión Ghostscript `/ebook` (150 dpi, nunca devuelve un PDF más pesado que el original), descarga firmada, purga por TTL/`DELETE`, `/health`, `/v1/unsubscribe` (RFC 8058) y telemetría `/v1/track/visit`. |
| Agente comercial y `/ops` | `agent/`, `PROMPT.md` | Prospección con verificación MX por DoH (sin inventar `info@`), redacción con Gemini + fallback automático, guardarraíl de precios/copy contra el catálogo real, experimento A/B 50/50 con promoción semanal, panel `/ops/` cerrado con cookie HMAC, alertas por correo tras 2 fallos de ciclo y `selfcheck.py`. |
| Borde TLS | `Caddyfile` | HTTPS automático, HSTS, CSP, límite de subida de 55 MB, proxy `/v1/*` → `api:4000`, `/health*` → `api:4000`, `handle_path /ops/*` → `agent:8080` y estáticos desde `/opt/site`. |

### Catálogo y reglas de cobro (`server/catalog.ts`)

Única fuente de verdad: `server/catalog.ts`, expuesto en `GET /v1/products`. Los 9 planes vigentes (todos con `totalUpfront: true`, pago único por adelantado):

| Clave | Pilar | Servicio | USD | CLP (MercadoPago) | SLA |
|---|---|---|---:|---:|---:|
| `p05` | Docs | Pack Compresión PDF (20 documentos de ≤50 MB c/u) | $5 | $4.990 | Inmediato (24 h de ventana de descarga) |
| `p29` | Security | Auditoría Express de un Flujo (informe 1 pág. + 3 riesgos) | $29 | $27.990 | 24 h |
| `p49` | Labs | Landing de una Sección | $49 | $46.990 | 72 h |
| `p79` | Labs | Automatización Simple (n8n / Make, 1 flujo) | $79 | $75.990 | 72 h |
| `p120` | Security | Diagnóstico Técnico y Cumplimiento (6 puntos) | $120 | $115.000 | 48 h |
| `p190` | Labs | Agente de Atención WhatsApp / Telegram | $190 | $182.000 | 120 h |
| `p350` | Labs | Implementación de Agente Completa (RAG + 2 flujos) | $350 | $335.000 | 168 h |
| `p450` | Labs | Scraping y Pipeline de Datos | $450 | $430.000 | 168 h |
| `p690` | Labs | **Sistema Completo: web + pagos + agente** | **$690** | **$660.000** | 240 h |

- **`p690` cobra el 100% del proyecto en un único pago**: NO es seña ni suscripción.
- Archivos rechazados al subir en `p05` (no PDF o >50 MB → `413 FILE_TOO_LARGE`) no consumen cupo. Originales y salidas se borran a las 24 h.
- PayPal usa enlaces de monto fijo (`PAYPAL_<PLAN>`: `P05, P29, P49, P79, P120, P190, P350, P450, P690`). Si falta el enlace de un plan, el botón se deshabilita en vez de cobrar un monto errado. Los cupones no aplican a enlaces fijos de PayPal.
- **WhatsApp CTA**: se muestra sólo si la variable de repo `NEXT_PUBLIC_WHATSAPP` tiene el número con código de país en dígitos (p. ej. `569XXXXXXXX`). Nunca se inventa un número.
- **Soporte público**: `/v1/products` expone `supportEmail` sólo desde `SUPPORT_EMAIL` (nunca publica `SENDER_EMAIL` si éste es privado). El formulario `/v1/support` llega a `ALERT_EMAIL`/`OPS_EMAIL` sin revelar el buzón.

---

## 2. Arquitectura en el VPS (DigitalOcean `138.68.17.10`, 458 MB RAM / 8.65 GB)

```text
Internet
   │  80 / 443 (h2, h3)
   ▼
Caddy ──┬── /opt/site (estático Next export, :ro)
        ├── /v1/*, /health* ──► api (Fastify :4000) ──► PostgreSQL 16 (pgdata)
        │                             │        └─────► S3 privado (Cloudflare R2)
        │                             ▼
        │                          Redis 7 (cola BullMQ) ◄── worker (Ghostscript -dSAFER, uid node)
        └── /ops/* ───────────► agent (Python :8080, uid 10001, read_only)
                                    ├─► Google Gemini API (x-goog-api-key)
                                    └─► Brevo API (correo + alertas)
```

- PostgreSQL y Redis **no publican puertos** al host. El agente publica `127.0.0.1:8090:8080` solo para sondeo local.
- Memoria acotada por servicio en `compose.prod.yaml` y `compose.agent.yaml` (Postgres 140 MB con `shared_buffers=16MB`, Redis 48 MB `noeviction`, API 180 MB, worker 220 MB con concurrencia 1, agente 160 MB).
- En esta máquina **nunca** se compila Next.js ni se corren dos builds en paralelo: el estático se compila en GitHub Actions y se copia a `/opt/site`.

---

## 3. Desarrollo local y pruebas

Requisitos: Node.js 22 LTS, Python 3.11+ y Docker Compose v2 (para integración).

```bash
npm ci
npx prisma generate
python3 -m venv .venv && .venv/bin/pip install -r agent/requirements.txt ruff==0.14.10

npm run lint           # ESLint con --max-warnings=0
npm run typecheck      # tsc --noEmit
npm run test:unit      # catálogo, cupones, tokens HMAC y firma webhook MP
npm run test:agent     # 17 tests Python sin red (deadlines, HMAC, A/B, migraciones)
npx ruff check agent   # lint Python (config en pyproject.toml)
npm run build          # export estático a out/
npm run scan:secrets   # bloquea claves Brevo/GitHub/MP/Cloudflare/Google/AWS/DuckDNS y .env versionados
```

### Suite de integración real (Postgres + Redis + S3Mock + Ghostscript)

```bash
docker compose -f compose.ci.yaml build api
docker compose -f compose.ci.yaml up --no-build --abort-on-container-exit --exit-code-from test test
docker compose -f compose.ci.yaml down -v
```

Ejecuta 100 PDFs reales en 5 packs de 20 (verifica SLO de procesamiento <15 s por PDF, agotamiento de cupo en el archivo 21, rechazo 413/415 sin gastar cupo, fallo estable en PDF corrupto, intake de servicios `p690`, baja firmada, `DELETE` inmediato y expiración). Los fallos se publican como anotaciones `::error` y resumen en el job de GitHub Actions.

---

## 4. CI/CD (`.github/workflows/ci.yml`)

En cada push y PR a `main`:
1. **Escaneo de secretos** (`scripts/scan-secrets.mjs`).
2. **Estático**: ESLint 0 warnings, `tsc --noEmit`, tests TS, Ruff y tests Python.
3. **Build estático Next.js**: sube `out/` como artefacto `midas-site` (retención 3 días).
4. **Integración real**: levanta Postgres 16, Redis 7, S3Mock y Ghostscript y corre la suite E2E.
5. **Imágenes GHCR (solo `main` verde)**: publica `ghcr.io/leoara03/midas-api:{latest,sha-<sha>}` y `midas-web:{latest,sha-<sha>}` únicamente cuando build e integración pasan. La imagen del agente se construye en el VPS desde `agent/Dockerfile` (ligera, sin build de Node).
6. **Deploy VPS (`.github/workflows/deploy.yml`, solo `main` con `ci` verde)**: descarga el artefacto `midas-site` de ese mismo run, hace swap atómico de `/opt/site` (conservando `/opt/site.prev.<ts>` 7 días para rollback) y ejecuta `deploy/vps/apply.sh`. Autentica con `VPS_SSH_KEY` + `VPS_HOST` (recomendado) o con `VPS_PASS` vía `sshpass`. Si `/opt/app` tiene cambios locales en archivos versionados, **aborta sin pisarlos** (ignora untracked como `site-src/`). Sin credenciales, termina con `::notice`.

Para habilitar el deploy automático desde tu PC (con `gh` autenticado como admin del repo):

```bash
# Clave dedicada SOLO para deploy (no reutilizar claves personales):
ssh-keygen -t ed25519 -f ~/.ssh/midas_deploy -N '' -C midas-github-deploy
ssh-copy-id -i ~/.ssh/midas_deploy.pub root@138.68.17.10
gh secret set VPS_SSH_KEY -R LeoAra03/MIDAS2 < ~/.ssh/midas_deploy
gh secret set VPS_HOST -R LeoAra03/MIDAS2 --body "138.68.17.10"
gh secret set VPS_USER -R LeoAra03/MIDAS2 --body "root"
ssh-keyscan -t ed25519 138.68.17.10 | gh secret set VPS_KNOWN_HOSTS -R LeoAra03/MIDAS2
```

> Los paquetes GHCR `leoara03/midas-api` y `leoara03/midas-web` son públicos (pull anónimo verificado con `HTTP 200`), por lo que el VPS no necesita PAT para bajar imágenes. Alternativa por contraseña temporal: Repository Secret `VPS_PASS` (no usar Variables). Si usas llave SSH dedicada, puedes borrar `VPS_PASS` tras rotar la contraseña de root y volver a `PasswordAuthentication no`.

---

## 5. Despliegue y operación en el VPS

### Primer despliegue o actualización desde `main` verde

```bash
ssh root@138.68.17.10
cd /opt/app
git fetch origin && git checkout main && git pull --ff-only origin main

# 1) Si falta .env.prod: cp deploy/vps/.env.prod.example .env.prod, editar y proteger
chmod 600 /opt/app/.env.prod

# 2) Publicar el estático compilado en CI (descargado como midas-site.zip desde Actions):
#    mkdir -p /opt/site.new && unzip -q midas-site.zip -d /opt/site.new
#    mv /opt/site /opt/site.prev.$(date +%s) && mv /opt/site.new /opt/site

# 3) Aplicación idempotente: crea /root/bak-$(date +%s)/ + pg_dump ANTES de tocar nada
bash /opt/app/deploy/vps/apply.sh
```

`apply.sh` realiza, en orden:
- Respaldo de configs/crontab y `pg_dump` comprimido con `gzip -t` en `/root/bak-<ts>/`.
- `chmod 600 .env.prod` y propiedad `10001:10001` de `PROMPT.md` (para el registro semanal A/B).
- DNS persistente en `systemd-resolved` (`/etc/systemd/resolved.conf.d/dns.conf`).
- Actualización de IP en DuckDNS **solo si encuentra el token en el servidor**, y recarga de Caddy **únicamente cuando `dig +short midas-tech.duckdns.org` devuelve `138.68.17.10`** y `caddy validate` pasa. Verifica `200` en el dominio nuevo y `301` en el viejo.
- `docker compose up -d`, migraciones Prisma + `agent/db.py` (índices `agt_leads(status)`, `agt_msgs(status, created_at)`, backfill seguro de `email_hash` con índice único) y retención de leads `dead` > 90 días.
- Instala `/etc/cron.d/midas-ops`:
  - `03:23` backup diario (`backup.sh`, rotación 7 días / máx. 14 archivos).
  - `03:37` actualizaciones de seguridad **solo si disco < 65%** (`deploy/vps/security-updates.sh`).
  - cada 5 min `watch.sh` (web + `/health` + disco, alerta Brevo con throttle 30 min, sin exponer claves en `ps`).
  - `04:17` `selfcheck.py` → `/root/DIAGNOSTICO.txt`.
- Instala `fail2ban` (sshd) y corre `apt upgrade` **solo cuando el disco está bajo el 65%**; si no, lo deja como `PENDIENTE` con el comando exacto.
- Escribe `/root/ESTADO.txt` y añade una línea por fase en `/root/BITACORA.md` (idempotente).

### Panel de operaciones `/ops/`

Requiere `OPS_TOKEN` en `.env.prod` (`ALLOW_OPEN_OPS=0` por defecto). Permite ejecutar un ciclo manual con deadline de 45 s, revisar borradores (`REVIEW`), activar con un clic órdenes PayPal/USDT verificadas en Tronscan/PayPal y ver briefs de clientes y métricas A/B. Compatible con `?t=<OPS_TOKEN>` (redirige 303 a URL limpia con cookie `HttpOnly; Secure; SameSite=Lax`).

---

## 6. Variables de entorno

Plantilla completa y comentada en [`deploy/vps/.env.prod.example`](deploy/vps/.env.prod.example). Resumen de las críticas:

| Grupo | Variables | Notas |
|---|---|---|
| Dominio | `PRIMARY_DOMAIN`, `LEGACY_DOMAIN`, `PUBLIC_BASE_URL`, `FRONTEND_ORIGIN` | `PUBLIC_BASE_URL` se usa en webhooks MP, enlaces de baja y alertas. |
| Datos | `PG_PASSWORD`, `DATABASE_URL`, `REDIS_URL` | `DATABASE_URL` debe usar la misma clave que `PG_PASSWORD`. |
| S3 | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Bucket privado; obligatorio en producción. |
| Firmas | `DOWNLOAD_SIGNING_SECRET` (≥32 chars), `OPS_TOKEN` | Compartidos por API y agente para tokens de orden/baja y cookie `/ops`. |
| Pagos | `MP_ACCESS_TOKEN`, `MP_SIGNATURE_SECRET`, `PAYPAL_P05..PAYPAL_P690`, `USDT_ADDRESS`, `COUPONS_JSON` | Verificar firma `x-signature` de MP (`ts` en milisegundos). USDT solo red TRON TRC-20. |
| Correo | `BREVO_API_KEY`, `SENDER_EMAIL`, `SUPPORT_EMAIL`, `ALERT_EMAIL`, `REPLY_TO` | Remitente verificado en Brevo; sin exponer correos personales en código. |
| IA | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK`, `LLM_TIMEOUT=12`, `LLM_MAX_TRY=1` | Con `GEMINI_MODEL` vacío, tanto `agent/llm.py` como `/health` consultan `/v1beta/models` y eligen el modelo Gemini de texto estable más reciente disponible para esa clave (sin IDs fijos que queden obsoletos). La clave viaja en header `x-goog-api-key`, nunca en URL. |
| Agente | `CYCLE_DEADLINE=240`, `RUN_EVERY_MIN=180`, `DAILY_CAP=15`, `GUESS_INFO_EMAIL=0`, `AB_MIN_SAMPLE=40` | `flock` en `/tmp/cycle.lock` evita ciclos solapados. |

---

## 7. Backups y restauración

- **Crear backup ahora**: `bash /opt/app/backup.sh` → `/opt/backups/db-YYYY-MM-DD-HHMMSS.sql.gz` (permisos `600`, atómico, con `flock`, verificación `gzip -t` y omisión segura si el disco ≥ 90%).
- **Verificar restore sin tocar producción**: `bash /opt/app/deploy/vps/restore-check.sh` (restaura el último backup en `filekit_restore_check`, cuenta tablas/jobs y la elimina).
- **Restaurar en producción (destructivo — confirmar antes de ejecutar)**:
  ```bash
  # 1) Congelar escritores
  docker stop midas-api-1 midas-worker-1 midas-agent-1
  # 2) Respaldo de seguridad del estado actual
  bash /opt/app/backup.sh
  # 3) Restaurar sobre una base limpia
  BK=/opt/backups/db-YYYY-MM-DD-HHMMSS.sql.gz
  gzip -t "$BK"
  docker exec midas-postgres-1 dropdb -U filekit filekit
  docker exec midas-postgres-1 createdb -U filekit filekit
  gzip -dc "$BK" | docker exec -i midas-postgres-1 psql -v ON_ERROR_STOP=1 -U filekit -d filekit
  # 4) Reactivar servicios
  docker start midas-api-1 midas-worker-1 midas-agent-1
  curl -s https://midas-tech.duckdns.org/health
  ```

---

## 8. Runbook de incidentes

| Síntoma | Diagnóstico | Acción |
|---|---|---|
| Web devuelve 502 | `docker ps`; `docker logs --tail 80 midas-caddy-1 midas-api-1` | Si `api` está caído: `cd /opt/app && docker compose --env-file .env.prod -f compose.prod.yaml up -d api worker`. Verificar `/health/live` vs `/health`. |
| `/health` devuelve `down` | `curl -s https://midas-tech.duckdns.org/health` muestra qué chequeo falla (`postgres`, `redis`, `s3`). | Postgres/Redis: revisar `docker logs` y memoria (`free -m`, `dmesg -T | grep -i oom`). S3/R2: revisar credenciales rotadas y endpoint. |
| Gemini caído o sin cuota | `/health` muestra `degraded: ["gemini"]`; `docker exec midas-agent-1 python -c 'import llm; print(llm.healthcheck())'` | El agente rota solo al modelo fallback. Si todos fallan por cuota/clave, rotar `GEMINI_API_KEY` en `.env.prod` y `docker restart midas-agent-1 midas-api-1`. |
| Brevo `HTTP 401` / correos no salen | `/root/DIAGNOSTICO.txt` → `chequeos.brevo_live.ok=false` (`GET /v3/account` en vivo) | Los borradores se conservan en `draft` **sin quemar `tries`**: al poner una `BREVO_API_KEY` válida y recrear `api`+`agent`, los envíos retoman solos respetando `DAILY_CAP`. Mientras tanto `/v1/support` guarda la consulta en `inbound_leads` (visible en `/ops`) y responde `202 {queued:true}` en vez de perderla. Las alertas Telegram de `watch.sh`/`paid-watch.sh` no dependen de Brevo. |
| IMAP `AUTHENTICATIONFAILED` / seguimientos omitidos | `/root/DIAGNOSTICO.txt` → `chequeos.imap.ok != "1"` | `scan` corre siempre antes de `send`/`followups` y lee `(SINCE <7d>)` (incluye correos ya leídos en teléfono). Si IMAP está configurado y falla, **los seguimientos paso 2/3 se bloquean solos** para no reescribir a quien respondió BAJA. Actualizar `IMAP_PASS` con App Password vigente de Gmail (2FA → Contraseñas de aplicación) en `/opt/app/.env.prod` y `cd /opt/app && docker compose --env-file .env.prod -f compose.prod.yaml -f compose.agent.yaml up -d --no-deps --force-recreate agent`. |
| Ciclo del agente falla 2 veces seguidas | Alerta por correo `[MIDAS]` + `docker exec midas-agent-1 python -c 'import db; print(db.qd("select * from agt_runs order by id desc limit 3"))'` | Revisar `summary` del run. Reintentar manual desde `/ops/` o `docker exec midas-agent-1 python -c 'import agent; print(agent.cycle(manual=True))'`. |
| PDFs quedan en `queued`/`running` | `docker logs --tail 100 midas-worker-1`; uso de `/tmp` tmpfs (256 MB) | `docker restart midas-worker-1`. No subir `WORKER_CONCURRENCY` por encima de 1 en el VPS de 458 MB. |
| Pago MercadoPago no activa la orden | `docker logs --tail 100 midas-api-1 | grep -i webhook`; consultar pago en panel MP por `external_reference=MD-…` | Si la firma falla, corregir `MP_SIGNATURE_SECRET`. Si el pago está aprobado en MP pero el webhook no llegó, activar manual en `/ops/` con el `paymentId` real de MP. |
| Disco ≥ 75% (límite duro 90%) | `df -h`; `docker system df`; `du -sh /opt/backups /var/lib/docker/* /var/log/* 2>/dev/null | sort -h | tail` | **Seguro**: `docker image prune -f`, `docker builder prune -f`, `journalctl --vacuum-size=80M`, `apt-get clean`. **NUNCA** `docker volume prune` (borraría `pgdata`). Bajo 65%, reejecutar `deploy/vps/apply.sh` para `fail2ban` y `apt upgrade`. |
| Renovación TLS falla en dominio nuevo | `dig +short midas-tech.duckdns.org`; `docker logs --tail 80 midas-caddy-1` | Si DuckDNS apunta a otra IP (p. ej. la IP del hogar), corregir con el token DuckDNS antes de recargar Caddy. Mientras tanto el dominio viejo sigue sirviendo. |

---

## 9. Seguridad y rotación de secretos (acción requerida)

Este repositorio es **público**. El archivo histórico `agent/mail.py.bak` (eliminado en `a5e0f1d`) dejó una clave de **Brevo** en el historial de Git (`f727436..314792d`), y documentos operativos previos contenían tokens de MercadoPago, Cloudflare/R2, un PAT de GitHub y dirección TronLink. **Borrar el archivo no revoca las claves**:
1. Revocar y regenerar la API/SMTP key de **Brevo**.
2. Rotar `MP_ACCESS_TOKEN` y el secreto de webhook de **MercadoPago** (y confirmar que los cobros van a la cuenta comercial correcta, no a una cuenta personal).
3. Rotar credenciales de **Cloudflare R2** y cualquier **PAT de GitHub** expuesto.
4. Generar `DOWNLOAD_SIGNING_SECRET`, `OPS_TOKEN` y `PG_PASSWORD` nuevos (`openssl rand -hex 32`) si hubo exposición; al cambiar `PG_PASSWORD` actualizar también el rol en Postgres (`ALTER ROLE filekit WITH PASSWORD '…'`).

Ningún secreto debe ingresarse en commits, issues, PRs, URLs ni logs de CI.
