# Criterios de preparación enterprise

Este documento define la barra mínima para operar FILEKIT con prácticas de una
empresa madura. No declara una capacidad cumplida: cada control debe tener una
prueba reproducible o un registro operativo.

## Puertas de salida

### Producto y datos

- El flujo PDF → cola → compresión → descarga → borrado funciona de extremo a
  extremo en una instalación limpia.
- No se aceptan archivos que no sean PDF, se respetan los límites de tamaño y
  cada trabajo queda aislado por token hash.
- Los enlaces de descarga expiran, no revelan la existencia de trabajos ajenos
  y no exponen claves internas.
- La política de retención y el tamaño máximo están documentados y probados.

### Disponibilidad y recuperación

- SLO inicial: 99,5 % mensual para `/health`, excluyendo mantenimiento
  anunciado.
- RPO máximo: 6 horas. RTO objetivo: 45 minutos.
- Existe una copia PostgreSQL cifrada cada 6 horas, retención mínima de siete
  diarios y cuatro semanales.
- Se ejecuta `restore-check.sh` en una base temporal al menos una vez al mes y
  se conserva el resultado verificable; además se prueba un restore en un
  entorno limpio antes de aceptar tráfico real.
- La pérdida de GPU Lab, Redis o un worker no bloquea la recuperación del API ni
  corrompe trabajos.

### Seguridad

- Solo Caddy publica 80/443; PostgreSQL, Redis y MinIO permanecen en la red
  interna.
- Secretos solo existen en archivos con permisos 0600 o en el entorno de
  ejecución; nunca en Git, imágenes, logs, prompts o respuestas.
- Cada servicio usa la menor capacidad posible, filesystem de solo lectura,
  límites de memoria/CPU/PIDs y `no-new-privileges`.
- Las acciones destructivas, cobros, retiros y despliegues requieren una
  política explícita y trazabilidad; un agente no puede convertir una
  instrucción ambigua en una transferencia irreversible.

### Operación

- Cada servicio tiene health-check, reinicio controlado y logs estructurados
  con rotación.
- Se miden latencia, errores, trabajos en cola, capacidad de disco, backups
  vencidos y reinicios.
- Los cambios pasan por typecheck, build, pruebas funcionales y validación de
  configuración antes de desplegar.
- Existe rollback documentado para aplicación, migración y configuración.

### Autonomía comercial

- El agente puede investigar señales públicas, calificar leads, preparar
  propuestas, responder soporte, entregar trabajos y actualizar métricas.
- Las acciones tienen límites de presupuesto, frecuencia, dominio y alcance;
  cada ejecución es idempotente y queda registrada.
- Cobros pueden automatizarse mediante un proveedor separado, pero los retiros
  bancarios, cambios de titularidad y movimientos irreversibles quedan bajo
  control del titular.
- El objetivo de 16.500 USD netos mensuales y la referencia de 200.000 USD
  anuales se miden contra cobros conciliados, no contra proyecciones.

## Estado auditado el 2026-11-11

Cumplido parcialmente: flujo PDF local, límites, cola, borrado, build y pruebas
funcionales. Pendiente: frontend/Caddy en el compose Oracle, restore probado y
automatizado, backup externo cifrado, observabilidad operativa, facturación,
conciliación comercial y loops autónomos con permisos acotados.
