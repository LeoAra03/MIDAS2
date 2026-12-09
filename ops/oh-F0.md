# Fase 0 - Arnes

## Objetivo

Dejar preparado el arnes operativo sin cambiar el stack:

1. AGENTS.md presente.
2. Script Telegram versionado.
3. Snapshot pre-MIDAS confirmado.
4. Gate disponible y ejecutado con salida real.

## Comandos de verificacion

```bash
test -f AGENTS.md
test -f /root/go-live.sh
bash -n /root/go-live.sh
bash /root/go-live.sh
```

El veredicto se toma solo de `gate_exit`. El workflow puede mostrar
`run_exit=0` aunque el gate falle.

## Telegram

Ejecutar en el VPS:

```bash
bash ops/telegram.sh
```

El script lee `/etc/midas-alerts.conf` y no imprime el token ni el chat.

## Corte

- Snapshot completado.
- Gate ejecutado con `gate_exit=0`.
- Telegram devolvio `telegram_status=SENT`.
