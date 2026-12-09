# Fase R - Accesos

## Objetivo

Dejar verificados los canales locales sin tocar produccion:

1. Thorium con perfil persistente.
2. Acceso SSH o puente GitHub operativo.
3. `doctl` operativo cuando el usuario entregue el token.
4. Bitacora con salidas reales y sin secretos.

## Paso R1 - Thorium

```powershell
Test-Path "C:\Users\javie\AppData\Local\Thorium\Application\thorium.exe"
Test-Path "C:\Users\javie\MIDAS2\.vscode\mcp.json"
```

Evidencia esperada: ambos comandos devuelven `True`.

## Paso R2 - Clave SSH

No imprimir ni leer el contenido de claves privadas.

```powershell
Get-ChildItem "$env:USERPROFILE\.ssh" -Force
ssh -o BatchMode=yes -o ConnectTimeout=10 root@138.68.17.10 'hostname'
```

Corte: la segunda salida contiene el hostname del droplet. Si devuelve
`Permission denied`, detener y pedir al usuario restaurar o copiar la clave.

## Paso R3 - doctl

El token se ingresa solo por la gestion de secretos del usuario y no se escribe
en ningun archivo versionado ni en la bitacora.

```powershell
doctl auth init -t "$env:DO_TOKEN"
doctl compute droplet list
```

Corte: el droplet `138.68.17.10` aparece en la salida.

## Paso R4 - Paneles web

Abrir Thorium con perfil persistente y autenticar manualmente:

- DigitalOcean
- Brevo
- MercadoPago
- DuckDNS
- GitHub

Detener en un 2FA y pedir la intervencion del usuario. Nunca pedir ni registrar
contraseñas, totp, cookies o tokens en texto.

## Corte

Completar `ops/ACCESOS.md` con los canales disponibles y los pendientes.
No continuar a Fase 0 hasta tener SSH verificado o el puente GitHub operativo.
