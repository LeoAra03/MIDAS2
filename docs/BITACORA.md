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
- Gate después: pendiente.
- Estado: en curso.
