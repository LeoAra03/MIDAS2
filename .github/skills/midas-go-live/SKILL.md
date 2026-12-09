---
name: midas-go-live
description: "Lleva MIDAS a GO (cobrando y enviando) en producción. Contiene el contrato del gate, el puente de GitHub Actions, el canal de correo, el corte de dominio y la cola de work orders con criterio de aceptación. Usar cuando haya que desplegar, arreglar el gate o desbloquear ingresos."
---

# Qué es esto

MIDAS comprime PDF y cobra (MP / PayPal / USDT), y prospecta por correo con un
agente Python. Producción es un droplet Ubuntu 24.04 con docker compose,
Postgres, Redis, Caddy y seis contenedores.

El sistema cobra y entrega. Lo que falta es correo saliente y dominio. Sin eso
no hay ingresos, sólo infraestructura.

# Árbitro único

`/root/go-live.sh` (symlink a `ops/go-live.sh`, versionado). Devuelve PASS/FAIL
por chequeo y un exit igual a la cantidad de FAIL. `exit=0` es GO.

- Un FAIL es un bloqueo, no una opinión.
- N/A no bloquea pero se anota en `docs/BITACORA.md`.
- Las órdenes sintéticas `MD-%` se crean y se borran en el mismo run.

Correr siempre así, para no enmascarar el exit:

```bash
set +e; set -o pipefail
OUT=$(bash /root/go-live.sh 2>&1); RC=$?
printf '%s\n' "$OUT" | grep -E '^FAIL|^pass=|^NO-GO|^GO' || true
echo "gate_exit=$RC"
```

# Orden de trabajo

`references/wo-queue.md`. F0 primero siempre. W1 desbloquea el dinero.

# Referencias

| Archivo | Cuándo |
|---|---|
| `references/bridge.md` | Todo dispatch al VPS |
| `references/gate.md` | Antes de correr o parchear el gate |
| `references/mail.md` | Cualquier WO de correo |
| `references/domain.md` | Corte a `midas-tech.duckdns.org` |
| `references/invariants.md` | Antes de tocar esquema, precios o `/v1/*` |
| `references/wo-queue.md` | Elección del siguiente WO |
| `references/desktop-loop.md` | Operación repetida con UI local o navegador |

# Definición de terminado

Global: `gate_exit=0` y `git status` limpio en `main`.
Comercial (Puerta B): al menos una venta real (`status='PAID'` con
`mpPaymentId` no nulo y `priceUsd > 0`) o una respuesta real
(`agt_leads.status in ('replied','converted')`). Los borradores no cuentan.
