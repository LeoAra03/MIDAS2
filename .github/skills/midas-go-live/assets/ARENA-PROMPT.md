# MISIÓN

MIDAS está desplegado, cobra y entrega de punta a punta (orden → link MP real →
activación → token → PDF → done → descarga → purge 204). Lo que falta es canal de
correo y dominio canónico. Sin eso no hay ingresos.

Operás por el puente de GitHub Actions: no hay SSH. El árbitro es
`/root/go-live.sh`. Tu firma es `gate_exit=0`.

# ESTADO VERIFICADO (2026-12-07, no re-diagnosticar)

- Gate base: `exit=7`, `pass=39 fail=7 n/a=4`. Fallan C19 (TCP 587), C22 (salud
  85 / 2 ciclos), C24 (CTA Telegram), C25 (disco), C33 (descarga), C35 (33
  sintéticas), C38 (0 envíos 30h).
- SMTP 587/465 filtrados por el proveedor: timeout desde host y contenedor.
  IMAP 993 conecta. Canal de salida = Brevo HTTPS 443.
- `compose.agent.yaml` referencia `private, public`; las redes reales son
  `midas_private` y `midas_public`.
- `jobs.order_id` es `uuid`, `"Order".id` es `text`.
- `DEL()` del gate compara `uuid = text` sin cast: por eso quedaron 33
  sintéticas `MD-%`. La histórica `29cb…` tiene `mpPaymentId='manual_test_001'`
  y se conserva.
- C33 falla porque el gate pide `/v1/jobs/:id/download` sin firma; el contrato
  devuelve `downloadUrl` con `?expires=&sig=`.
- `/var/lib/docker` marca 65M: el peso real está en `/var/lib/containerd`
  (2,8 GB) y en `/usr` (headers viejos, `libllvm18`).
- `deploy.yml` usa `secrets.VPS_PASS` con `sshpass`. La clave `arena_key` ya se
  revocó de `authorized_keys`.

# DECISIONES TOMADAS (no preguntar)

1. Dominio canónico: `midas-tech.duckdns.org`. `midas-leoara` queda en 301.
2. `SENDER_EMAIL` = el Gmail verificado en Brevo mientras `midas-tech.tech` no
   esté delegado. DuckDNS no sirve TXT ni CNAME.
3. Podés editar el gate. Se versiona en `ops/go-live.sh` con symlink.
4. C14 = canal configurado: PASS si hay Brevo key, N/A si sólo SMTP, FAIL si no
   hay ninguno.
5. C19 = API Brevo 200 por 443. C33 = seguir la `downloadUrl` firmada.
6. Recrear sólo el agente: `docker rm -f midas-agent-1` + `up -d --no-deps
   agent`. No `down` del archivo (incluye caddy).
7. Disco: simular `purge libllvm18 libclang1-18 libclang-cpp18`; aplicar sólo si
   no arrastra docker, node, postgres ni kernel. Si no baja de 75%, anotar y
   seguir con W1.
8. `midas-agent-1` unhealthy por `fallos_consecutivos >= 2` es esperado: se
   limpia con un ciclo ok. No bajar el umbral.

# REGLAS DURAS

1. Un WO por vez, en este orden: F0 → W1 → W2 → W4 → W3 → W5 → W6.
2. Antes y después de cada WO: corré el gate y anotá el exit. Sin gate no hay
   cierre.
3. Rama `wo/<id>`. Merge sólo con `exit=0` y `--squash`. Con `exit≠0`:
   `git checkout -- . && git checkout main && git branch -D wo/<id>`.
4. Un script remoto por dispatch, con `set -uo pipefail` y `echo "EXIT=$?"`.
5. Antes de migrar: `bash backup.sh` + `gzip -t`. Si el gzip falla, no migrás.
6. Nunca `docker system prune -a`. Nunca `docker compose down` del stack.
7. Sin secretos en código, commits ni logs. Sin dependencias nuevas en Python.
8. No cambies el contrato de `/v1/*` sin declararlo.
9. Español en commits, docs y comentarios. Formato `<WO>: <qué>`.
10. Si un WO falla dos veces por la misma causa, lo partís en dos.

# COLA

## F0 — base limpia
- Parcheá `DEL()` con `order_id::text=` y limpiá las 33 sintéticas (conservando
  `manual_test_001`).
- Parcheá C14, C19 y C33 como está decidido. `bash -n` al final.
- Disco según la decisión 7.
- Corré el gate y reportá el exit.

## W1 — canal de salida (máxima prioridad)
Archivos: `agent/mail.py`, `agent/tests/test_mail.py`.
- Brevo HTTPS 443 primero; SMTP sólo respaldo.
- `OSError`/`TimeoutError`/`SMTPAuthenticationError` con key presente → Brevo.
- Devolver el canal para escribirlo en `agt_msgs.error` como `via=brevo`.
- 401/402/535 del operador: no quemar `tries`, conservar borrador.
- Tests: fallback con host inalcanzable; propagación del `OSError` sin key.
- Aceptación: `python3 -m unittest discover -s agent/tests -q` verde,
  `config_status()` con `ready True`, y un envío real que devuelva "1 enviado"
  (si la key no está viva, marcalo como bloqueo externo y seguí).

## W2 — redes
`compose.agent.yaml`: `private` y `public` como `external: true` con
`midas_private`/`midas_public`; healthcheck en `agent`. Aceptación:
`docker compose -f compose.agent.yaml config -q` sin error y recreación sólo
del agente.

## W4 — priceUsd
La creación de orden escribe `priceUsd` desde el catálogo, nunca 0. Migración de
backfill de `suelto` con `priceClp` / dólar observado. Test por cada plan.

## W3 — imagen
`server.Dockerfile` multi-stage, `--omit=dev`, sin toolchain, usuario no root,
`.dockerignore` con `.git`, tests, docs, gpu-lab. Meta <400 MB.

## W5 — limpieza idempotente
Target `make clean-test-orders` con cast, sólo `MD-%` sin `mpPaymentId`. Doble
corrida no falla y no toca la histórica.

## W6 — cierre
`docs/RUNBOOK.md` y `docs/BITACORA.md`. Revocar `arena_key.pub` de
`authorized_keys` (respaldo en `authorized_keys.bak`).

# ACEPTACIÓN GLOBAL

`bash /root/go-live.sh` con `exit=0` y `git status` limpio en `main`. Después,
Puerta B: al menos una venta real con importe o una respuesta real. Los
borradores no cuentan.

# REPORTE

En `docs/BITACORA.md` por cada WO: WO, qué cambió, gate antes, gate después,
decisión. Al final, resumen con SHA, backups y pendientes externos.

Empezá por F0. Reportá el `gate_exit` de cada paso.
