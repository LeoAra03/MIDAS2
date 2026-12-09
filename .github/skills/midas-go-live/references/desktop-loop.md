# Lazo de operación por escritorio

Este lazo sirve para continuar trabajo de MIDAS entre VS Code, navegador,
GitHub, dashboards de Brevo/DuckDNS/Gmail y el VPS sin depender de memoria
entre turnos.

## Objetivo controlado

Una iteración sólo termina cuando alcanza una de estas condiciones:

1. Gate verde: `gate_exit=0`.
2. Puerta B: al menos una venta real con `priceUsd > 0` o una respuesta real.
3. Bloqueo externo que requiere intervención humana identificada.
4. Dos iteraciones consecutivas fallan por la misma causa.
5. Se consume el presupuesto de iteraciones o tiempo definido para el lote.

## Ciclo

```text
observar estado
  -> clasificar PASS / FAIL / BLOQUEO HUMANO
  -> ejecutar el siguiente WO o reintento permitido
  -> correr gate
  -> registrar gate antes/después
  -> actualizar BITACORA
  -> repetir o parar
```

## Prioridad

1. Estado de Git y working tree.
2. Gate y líneas FAIL.
3. Credenciales/configuración ausentes sin leer ni imprimir secretos.
4. Puerto DNS y dominio.
5. Brevo/Gmail/IMAP.
6. F0/W1 y siguientes WOs.
7. Puerta B y envío real.

## Acciones de UI permitidas

- Abrir pestañas y dashboards ya aprobados.
- Navegar páginas, leer estado, buscar proveedores y copiar rutas no secretas.
- Descargar artefactos y transferirlos a carpetas locales.
- Crear ramas, commits y work orders desde VS Code o terminal.
- Ejecutar GitHub Actions y leer sus logs.
- Mover datos locales dentro del workspace o renombrarlos.

## Reglas humanas obligatorias

Detener y pedir al usuario que actúe antes de:

- crear una API key o App Password;
- ingresar o guardar una contraseña;
- resolver CAPTCHA;
- cambiar permisos en la nube;
- crear una cuenta persistente o token;
- cambiar DNS o remitente desde una consola;
- enviar correo masivo o ejecutar un envío real;
- iniciar una compra, pago, suscripción o cambio financiero;
- borrar datos, aunque sean recuperables.

El agente puede preparar pantallas y mostrar exactamente dónde actuar, pero no
puede completar ni ocultar esas decisiones.

## Plan de loop seguro

- Máximo: 20 iteraciones por lote.
- Máximo: 30 minutos por iteración.
- Máximo: dos intentos por la misma causa.
- Después de dos fallos, volver a diagnóstico acotado o abrir un bloqueo.
- Persistir una bitácora por iteración:
  `iteración`, `estado`, `gate_exit`, `UI usada`, `acción`, `resultado`,
  `bloqueo externo`, `próxima acción`.
- Si el UI queda sin cambiar o el mismo control falla dos veces, pasar a
  navegador/CLI/GitHub y registrar el cambio de método.
- Nunca usar el loop para matar procesos por nombre, borrar directorios,
  abrir puertos de depuración, bajar umbrales o bajar el gate.

## Secuencia Brevo/DuckDNS/Gmail

El operador puede dejar un checklist, pero sólo el usuario puede aprobar o
completar credenciales. El orden es:

1. DuckDNS: comprobar que `midas-tech` resuelve a `138.68.17.10`.
2. Brevo: crear/verificar sender y confirmar clave con cuenta protegida.
3. Gmail: crear App Password y confirmar IMAP.
4. Guardar secretos en `.env.prod` fuera de Git.
5. Reiniciar sólo `agent`/`api`.
6. Ejecutar gate.
7. Hacer un envío real sólo tras aprobación explícita.

## Fin

El loop termina cuando el gate es verde y existe evidencia de gate limpio,
`main` limpio o la Puerta B real cumplida. Mientras exista progreso verificable,
continúa; ante bloqueo externo, espera acción humana y conserva el estado.
