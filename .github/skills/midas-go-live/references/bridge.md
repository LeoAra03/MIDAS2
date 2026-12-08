# Puente

Arena y Copilot no tienen SSH entrante al VPS. Se opera con `remote.yml`:
un script se empuja en `ops/remote-cmd.sh`, el workflow lo ejecuta en el VPS con
`sshpass` y `secrets.VPS_PASS`, y publica el log en la rama `out` como
`<run_id>.log`.

## Secuencia

```bash
scripts/remote.sh <rama-de-trabajo> /tmp/paso.sh
```

El script hace: copia a `ops/remote-cmd.sh`, commit, push, `workflow run`,
espera, y devuelve el log. Nunca imprime secretos.

## Contrato de cada script remoto

```bash
set -uo pipefail
cd /opt/app
# ... trabajo ...
echo "EXIT=$?"
```

- Un solo propósito por script. Nada de "y también".
- Sin `tail` sobre un comando cuyo exit importe, salvo con `pipefail`.
- Rutas absolutas.
- Si el script crea órdenes sintéticas, las borra al final.

## Límites del puente

- El log puede truncarse por tamaño: si un paso imprime mucho, filtra con
  `grep`/`awk` en el propio script.
- `run_exit=0` significa que el workflow terminó, **no** que el trabajo salió
  bien. El veredicto es el `gate_exit` de después.
- Si `secrets.VPS_PASS` falta, el workflow falla antes del VPS. No es un bug de
  código.
