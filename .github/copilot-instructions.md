# Liko / FILEKIT — contexto y reglas de despliegue

Lee este archivo completo antes de tocar nada. Manda sobre tu criterio por defecto.

## Qué es esto

FILEKIT es un micro-SaaS de gestión de archivos: upload, organización, descarga firmada.
Liko es la capa de API/orquestación. Los agentes (Colibri) son workers, no parte del MVP.

Alcance del deploy actual: **FILEKIT únicamente**. Colibri y agentes entran después.

## Arquitectura objetivo

Un solo droplet DigitalOcean, Ubuntu 24.04, 2 vCPU / 4 GB, Docker Compose.

```
VM
├── caddy          (TLS automático, único servicio con puertos publicados)
├── api-liko       (interno, :8000)
├── worker-filekit (interno, sin puertos)
├── postgres       (interno, sin puertos)
├── redis          (interno, sin puertos)
├── minio          (interno, sin puertos)
├── backup-loop    (interno)
├── health-loop    (interno)
└── agent-loop     (interno)
```

Cada servicio con unit de systemd y `Restart=always`.

## GPU Lab: regla dura

- GPU Lab es **acelerador opcional**, nunca el loop permanente. ZeroGPU tiene cuota y límite de ~5 min.
- Timeout duro de 270 s en el cliente. Al expirar, fallback inmediato a modelo local o cloud.
- El loop principal vive en la VM. Si GPU Lab se cae, el sistema sigue funcionando.
- Nunca pongas GPU Lab en el camino crítico de un request sin fallback ya probado.

## Artefactos existentes — no los reescribas

- Plan de ejecución
- Instalador Oracle
- Compose de producción
- Cliente GPU Lab

Audítalos y mejóralos en su sitio. No crees versiones paralelas ni los reemplaces por algo "más limpio".

## Datos y secretos

- Postgres y MinIO **en el mismo host**. Sin Supabase, sin S3 externo, sin RDS.
- Secretos generados con `openssl rand -hex 32`, escritos solo en `.env` local.
- `.env` nunca se commitea. `.env.example` con todas las variables y valores vacíos, sí.
- Secretos de CI con `gh secret set` desde el `.env` local.
- Ningún token viaja por chat.

## Red y exposición

- Publicados: 22, 80, 443. Nada más.
- Postgres, Redis y MinIO **jamás** con `ports:` hacia el host, solo `expose:`.
- ufw activo, deny incoming por defecto.
- Caddy como único reverse proxy, TLS automático, HSTS.

## Límites de recursos

- `mem_limit` explícito en cada servicio. Postgres y MinIO son los que más pesan.
- Logs con `max-size: 10m` y `max-file: 3` en todos los servicios.
- Tamaño máximo de upload configurado y política de retención documentada.

## Definición de terminado

1. `docker compose ps` muestra todo `healthy`.
2. Health-checks responden 200 desde fuera vía HTTPS.
3. `ufw status` solo 22/80/443.
4. Postgres y MinIO no alcanzables desde fuera.
5. `backup-loop` generó al menos un dump y un restore de prueba se ejecutó sin error.
6. Commit y push hechos.
7. Reporte final con IP, URL y salidas de verificación.

## Checkpoints donde sí debes detenerte

A) `gh auth login --web` y `doctl auth init`. Imprime el comando, espera, sigue.
B) Algo que solo exista en un dashboard y no tenga CLI.

Todo lo demás lo resuelves solo. Si algo falla, reintenta una vez con otro enfoque y continúa.

## Prohibido

- Kubernetes, Swarm, Terraform, Ansible.
- Portainer o cualquier panel con login web.
- Imágenes con tag `latest`. Fija versión.
- Más de un droplet.
- Contenedores como root cuando exista alternativa.
- Servicios de terceros no listados (Supabase, Vercel, Railway, Neon, Sentry).
- Commitear `.env`, `.pem`, dumps o `secrets/`.
- Abrir puertos "para depurar" y dejarlos abiertos.

## Convenciones

- Commits pequeños y descriptivos, en español.
- Nombres de servicio en kebab-case.
- Variables de entorno en MAYÚSCULAS.
- Nada de `sudo` dentro de contenedores.

## Lo que no sabes

Si el flujo de upload o de descarga firmada está incompleto, dilo antes de desplegar en vez de publicar un esqueleto roto.
