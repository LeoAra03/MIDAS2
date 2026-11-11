# Proxy local de Puter

Proxy local OpenAI-compatible para clientes de VS Code como Continue, Cline y Roo Code. Es una herramienta de desarrollo independiente; no forma parte del despliegue FILEKIT.

## Uso

Desde la raíz del repositorio, con Node 20.6 o superior:

```powershell
npm install
npm run token
npm run doctor
npm run puter-proxy
```

`npm run token` abre el navegador para autenticarte en Puter y guarda el JWT en `tools/puter-proxy/.env`. El archivo está ignorado por Git y no debes compartirlo. La autenticación expira tras 120 segundos si el callback no llega.

Si `doctor` devuelve `401`, ejecuta `npm run token` otra vez porque el token fue rechazado o caducó. Si devuelve `400`, revisa el modelo y los candidatos que imprime. Con `200`, el proxy está listo.

El proxy escucha solo en `127.0.0.1:8787`. Configura el cliente con:

- **Provider:** OpenAI Compatible
- **Base URL:** `http://127.0.0.1:8787/v1`
- **API Key:** `local`
- **Model ID:** `claude-fable-5-2`

Endpoints de verificación:

```powershell
curl.exe http://127.0.0.1:8787/health
curl.exe http://127.0.0.1:8787/v1/models
curl.exe -X POST http://127.0.0.1:8787/v1/chat/completions `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer local" `
  --data '{"model":"claude-fable-5-2","messages":[{"role":"user","content":"Di hola en una frase."}],"stream":false}'
```

No guardes el token en el repositorio ni lo envíes por chat. El proxy normaliza alias del modelo, elimina parámetros no compatibles y pasa el stream SSE del upstream sin reserializarlo.
