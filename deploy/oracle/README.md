# Despliegue en Oracle Cloud Free

Este directorio contiene la configuración segura mínima para trasladar Liko a
una VM Oracle ARM64. No contiene credenciales ni crea recursos OCI
automáticamente: la selección de región, tenancy, red y capacidad Always Free
debe confirmarse en la cuenta antes de ejecutar el despliegue.

## Preparación

1. Provisiona una VM ARM64 con almacenamiento persistente.
2. Instala Docker Engine y Compose v2.
3. Copia `.env.example` a `.env`, completa los valores reales y ejecuta
   `chmod 600 .env`.
4. Configura TLS mediante Cloudflare Tunnel o un reverse proxy gestionado.
5. Mantén PostgreSQL, Redis y MinIO sin puertos públicos.
6. Instala los timers de `systemd` para salud y backups.

## Ejecución

El Compose de producción de este directorio es independiente del Compose local.
Construye las imágenes para `linux/arm64` y arranca sólo los servicios
necesarios:

```bash
docker compose --env-file .env -f compose.yaml build
docker compose --env-file .env -f compose.yaml up -d
```

El Compose no publica el API ni el frontend directamente: Caddy es el único
servicio con puertos 80/443. Caddy sirve el frontend y enruta `/api/*` y
`/health` al API interno. PostgreSQL, Redis y MinIO permanecen en una red
interna. MinIO corre en el mismo host y no expone su consola a Internet.

Para instalar y verificar el primer arranque:

```bash
chmod 700 install.sh health-loop.sh backup-loop.sh restore-check.sh agent-loop.sh
./install.sh
install -m 0644 Caddyfile /etc/caddy/Caddyfile
install -m 0644 systemd/liko-health.service /etc/systemd/system/
install -m 0644 systemd/liko-health.timer /etc/systemd/system/
install -m 0644 systemd/liko-backup.service /etc/systemd/system/
install -m 0644 systemd/liko-backup.timer /etc/systemd/system/
install -m 0644 systemd/liko-restore-check.service /etc/systemd/system/
install -m 0644 systemd/liko-restore-check.timer /etc/systemd/system/
install -m 0644 systemd/liko-agent.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now liko-health.timer liko-backup.timer liko-restore-check.timer liko-agent.service caddy
```

`agent-loop` ejecuta opcionalmente `/opt/liko/agent/run-once.sh`, con un
presupuesto duro por ejecución, y no contiene credenciales ni implementa un
modelo por sí mismo. Colibri, Ollama o el adaptador del GPU Lab deben
exponerse mediante ese contrato `run-once.sh`.

Los loops son deliberadamente pequeños: salud reinicia sólo API/worker si el
endpoint falla; backup genera una copia local comprimida cada seis horas y
conserva siete días; `restore-check.sh` restaura el último dump en una base
temporal y la elimina al terminar. Configura una sincronización cifrada de
`BACKUP_DIR` a un bucket externo y prueba un restore en una VM limpia antes de
considerar completa la recuperación ante desastre.

## Verificación

```bash
curl --fail https://liko.example.com/health
docker compose --env-file .env -f compose.yaml ps
```

Si GPU Lab no responde, la plataforma no debe bloquear trabajos locales. Usa
el cliente de [`gpu-lab`](../../gpu-lab) sólo para tareas opcionales y registra el estado
`gpu_unavailable` sin incluir la clave ni el prompt en logs.
