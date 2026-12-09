# Bitacora operativa MIDAS

Formato por entrada:

```text
YYYY-MM-DD HH:mm TZ | fase/paso | commit | accion
comando=<comando sin secretos>
exit=<codigo>
evidencia=<salida real resumida>
decision=<continuar/bloquear>
```

No registrar valores de secretos, cookies, tokens, contraseñas o App Password.

## 2026-12-09 - Fase R - consola DigitalOcean

```text
accion=verificacion read-only via Thorium Droplet Web Console
comando=hostname; test -f /root/go-live.sh; df -h /; docker ps
exit=0
evidencia=hostname=MIDAS; gate=PRESENT; /dev/vda1 usado=0.7G de 7.0G
evidencia=8 contenedores activos, incluyendo midas-agent-1, midas-api-1,
evidencia=midas-worker-1, midas-caddy-1 y midas-postgres-1
decision=continuar Fase R; registrar DO_TOKEN en doctl sin exponerlo; MercadoPago se retoma en Fase 2
```

## 2026-12-09 - Fase R/Fase 0 - DigitalOcean

```text
accion=verificacion doctl y snapshot pre-MIDAS
comando=doctl compute droplet get 625036357; doctl compute droplet-action snapshot 625036357
exit=0
evidencia=droplet 625036357 MIDAS activo 138.68.17.10
evidencia=snapshot action 3606594065 completed
decision=Fase R resuelta en acceso; iniciar Fase 0 sin tocar el stack
```

## 2026-12-09 - Fase 0 - gate remoto

```text
run=48222318756
commit=0138c5c
comando=bash /root/go-live.sh
exit=4
evidencia=gate_present=YES
evidencia=FAIL C19 BREVO_API_KEY vacia en .env.prod
evidencia=FAIL C22 salud 85, fallos 2
evidencia=FAIL C25 disco 81%
evidencia=FAIL C38 sin envios exitosos en 30h
evidencia=pass=57 fail=4 n/a=4
evidencia=telegram_status=SENT
decision=bloquear Fase 1; Brevo no cierra el gate
```
