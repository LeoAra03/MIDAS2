# Plan de ejecución: Liko en Oracle Cloud Free

## Objetivo

Dejar Liko preparado para ejecutarse en una VM ARM de Oracle Cloud Free,
usando el GPU Lab únicamente como acelerador opcional para tareas de
planificación y revisión. El servicio principal debe seguir funcionando aunque
ZeroGPU esté en cola, agotado o temporalmente fuera de servicio.

La barra de calidad y las pruebas de salida están definidas en
[`docs/enterprise-readiness.md`](docs/enterprise-readiness.md). El proyecto no
se considera terminado mientras sus puertas de disponibilidad, recuperación,
seguridad, operación y autonomía comercial sigan pendientes.

## Arquitectura objetivo

```text
Internet
  -> Cloudflare Tunnel / HTTPS
  -> API + frontend de Liko (Docker)
  -> PostgreSQL + Redis + almacenamiento S3 compatible
  -> worker aislado
  -> GPU Lab (Gradio, opcional, una tarea acotada)
```

La VM no depende de una GPU local. El GPU Lab ejecuta Qwen3-8B en Hugging Face
ZeroGPU y se trata como un servicio externo no confiable:

- una llamada por tarea, sin reintentos automáticos de generación;
- timeout total local de 270 segundos, menor que la cuota de cinco minutos;
- prompt máximo de 8.000 caracteres;
- salida limitada y validada antes de persistirla;
- ningún secreto, archivo privado o dato de cliente en el prompt;
- si falla, la tarea queda marcada como `gpu_unavailable` y Liko continúa con
  el flujo local.

## Fases

### Fase 0 — Preflight local

- [ ] Rotar cualquier clave que haya sido pegada en una conversación o captura.
- [ ] Crear los secretos únicamente en el entorno de ejecución.
- [ ] Confirmar que el repositorio de Liko y sus submódulos tienen una fuente
  remota y una revisión reproducible.
- [ ] Ejecutar `npm run typecheck` y `npm run build` en la raíz del repositorio.
- [ ] Probar una llamada breve al GPU Lab con `python -m gpu_lab_client`.

**Aceptación:** no hay credenciales en archivos versionados y las pruebas
locales pasan.

### Fase 1 — Oracle Cloud Free

- [ ] Crear una VM Ampere ARM64 en la región disponible con capacidad Always
  Free.
- [ ] Abrir únicamente HTTPS; administrar por Tailscale o bastión, nunca por
  SSH público permanente.
- [ ] Instalar Docker Engine y Compose v2.
- [ ] Configurar almacenamiento persistente para PostgreSQL, Redis y objetos.
- [ ] Cargar variables desde un archivo con permisos `0600`.
- [ ] Arrancar API y worker con reinicio automático.
- [ ] Publicar `/health` detrás de HTTPS y configurar un heartbeat externo.

**Aceptación:** una instalación limpia levanta con un solo comando y `/health`
responde `200` después de reiniciar la VM.

### Fase 2 — Datos, backups y recuperación

- [ ] Backup cifrado de PostgreSQL cada seis horas a un bucket S3 compatible
  externo.
- [ ] Retención mínima de siete diarios y cuatro semanales.
- [ ] Backup de configuración sin secretos.
- [ ] Ensayar restauración en una VM limpia antes de aceptar tráfico real.
- [ ] Documentar RPO de seis horas y RTO objetivo de 45 minutos.

**Aceptación:** restauración verificada con una ejecución reproducible y un
registro de la fecha de la última copia.

### Fase 3 — GPU Lab y Colibri

- [ ] Usar `gpu_lab_client.py` como adaptador único del endpoint Gradio.
- [ ] Colibri debe invocar el adaptador mediante una tarea acotada, no llamar
  directamente a Hugging Face.
- [ ] Persistir estado de tarea: `queued`, `running`, `completed`,
  `gpu_unavailable` o `failed`.
- [ ] Aplicar presupuesto de tiempo y tamaño antes de enviar la tarea.
- [ ] No reintentar automáticamente una generación que pudo haber consumido
  cuota ZeroGPU.

**Aceptación:** el flujo local termina aunque el GPU Lab tarde, falle o
devuelva una respuesta vacía.

### Fase 4 — Operación

- [ ] Logs estructurados sin tokens ni prompts completos.
- [ ] Métricas de latencia, errores y uso de GPU Lab.
- [ ] Alertas por `/health`, espacio en disco, backups vencidos y reinicios.
- [ ] Prueba mensual de restauración.
- [ ] Espejo portable en otro proveedor antes de depender de Oracle.

## Variables de entorno

Las variables requeridas están descritas en
[`deploy/oracle/.env.example`](deploy/oracle/.env.example). La clave del GPU
Lab debe existir sólo como `GPU_LAB_API_KEY` en el host de ejecución o en el
gestor de secretos.

## Criterio de salida

Liko se considera listo para Oracle cuando las cuatro fases tienen sus
aceptaciones cumplidas, el despliegue no requiere edición manual de imágenes y
una restauración completa ha sido probada. Oracle Free y ZeroGPU son recursos
gratuitos sujetos a disponibilidad y cuota; el sistema debe degradar con
gracia y no presentarlos como garantía de disponibilidad.
