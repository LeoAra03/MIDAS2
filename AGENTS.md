# AGENTS - MIDAS

## Alcance

Este repositorio contiene la aplicacion MIDAS. Produccion vive en
`138.68.17.10`, bajo `/opt/app`, con Docker Compose, PostgreSQL, Redis y Caddy.

## Fuente de verdad

- `server/` contiene la API Node/TypeScript.
- `src/` contiene el frontend Next.js.
- `agent/` contiene el agente Python de correo y Gemini.
- `ops/` contiene scripts operativos versionados.
- `/root/go-live.sh` es el symlink al gate versionado y `/root/go-live.sh`
  es el unico arbitro de salida.

## Reglas

- Una fase a la vez. No avanzar si el gate no devuelve exit=0.
- Antes y despues de una migracion correr el gate y registrar la salida real.
- No imprimir secretos ni commitearlos.
- No modificar `.env.prod` fuera de las claves autorizadas.
- No usar `docker system prune -a` ni `docker compose down` del stack completo.
- No usar `docker compose down` para reinicios parciales.
- No agregar dependencias Python sin aprobacion.
- No reconstruir sin snapshot previo.
- Si un bloqueo falla dos veces por la misma causa, dividir el paso y parar.

## Trabajo remoto

Usar el puente de GitHub Actions definido en
`.github/skills/midas-go-live/references/bridge.md`. No confiar en "todo listo"
sin exit real del gate.

## Reporte obligatorio

Registrar en `docs/BITACORA.md`:
- commit o cambio aplicado;
- comando ejecutado;
- salida real relevante;
- exit code;
- decision y siguiente paso.
