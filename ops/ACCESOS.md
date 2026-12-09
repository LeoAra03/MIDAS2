# Fase R - Accesos

## Estado al iniciar

- Workspace local: `C:\Users\javie\MIDAS2`
- Thorium: instalado en
  `C:\Users\javie\AppData\Local\Thorium\Application\thorium.exe`
- Configuracion Playwright: `.vscode/mcp.json`
- Perfil persistente previsto: `.pw-thorium`
- GitHub CLI: autenticado
- Copilot CLI: instalado y autenticado
- OpenHands Agent Canvas: instalado localmente y backend activo
- OpenHands GitHub Copilot ACP: perfil creado y probado
- DigitalOcean: sesion iniciada en Thorium y consola web abierta
- GitHub, Brevo y DuckDNS: sesiones verificadas por el usuario
- doctl: instalado y autenticado con el contexto default
- Droplet verificado: `625036357` / `MIDAS` / `138.68.17.10` / activo
- Snapshot pre-MIDAS: accion `3606594065`, estado `completed`
- Gate remoto run `48222318756`: `gate_exit=4`
- Telegram remoto: `telegram_status=SENT`

## Bloqueos reales detectados

- El SSH directo de Windows devuelve `Permission denied (publickey,password,keyboard-interactive)`.
- No se encontro una clave privada Ed25519/RSA en `C:\Users\javie\.ssh`.
- `doctl` no estaba disponible en PATH; ya se instalo en `%LOCALAPPDATA%\Programs\doctl`.
- La consola web confirmo `hostname=MIDAS`, `/root/go-live.sh` presente y contenedores activos.

## Pendiente de usuario

1. Restaurar una clave privada de SSH o ejecutar el acceso publico del VPS.
2. Guardar el secreto `DO_TOKEN` solo en el entorno autorizado cuando se necesite en el VPS.
3. MercadoPago queda fuera de esta fase y se retoma cuando llegue Fase 2.
