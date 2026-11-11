import http from 'node:http';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PUTER_PROXY_PORT) || 8787;
const UPSTREAM = 'https://api.puter.com/puterai/openai/v1/chat/completions';
const MODEL = process.env.MODEL_ID || 'claude-fable-5-2';
const ALIASES = new Set(['claude-fable-5-2', 'anthropic/claude-fable-5-2', 'anthropic:anthropic/claude-fable-5-2', 'claude-fable-5.2']);
const STRIPPED = ['temperature', 'top_p', 'top_k', 'thinking'];
const MAX_BODY_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_TOKENS = 8192;

function validToken(token) {
  return Boolean(token && token.split('.').length === 3 && token.split('.').every((part) => part.length > 0));
}

const configuredToken = process.env.PUTER_AUTH_TOKEN;
if (!validToken(configuredToken)) {
  console.error('PUTER_AUTH_TOKEN falta o no tiene formato JWT. Ejecuta: npm run token');
  process.exit(1);
}

function headers(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

function json(res, status, body) {
  headers(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('REQUEST_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function completions(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (error) {
    const message = error instanceof Error && error.message === 'REQUEST_TOO_LARGE'
      ? 'El cuerpo supera el límite de 20 MB.'
      : 'El cuerpo debe ser JSON válido.';
    json(res, 400, { error: { message, type: 'invalid_request_error' } });
    return;
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    json(res, 400, { error: { message: 'El cuerpo debe ser un objeto JSON.', type: 'invalid_request_error' } });
    return;
  }

  const normalized = { ...payload, model: MODEL };
  if (!ALIASES.has(payload.model)) console.warn(`[proxy] modelo "${payload.model}" no reconocido, se fuerza ${MODEL}`);
  for (const key of STRIPPED) delete normalized[key];
  if (normalized.max_tokens == null && normalized.max_completion_tokens != null) normalized.max_tokens = normalized.max_completion_tokens;
  delete normalized.max_completion_tokens;
  if (normalized.max_tokens == null) normalized.max_tokens = DEFAULT_MAX_TOKENS;

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${configuredToken}` },
      body: JSON.stringify(normalized),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : 'Error de red desconocido';
    json(res, 502, { error: { message: `Fallo de red hacia Puter: ${message}`, type: 'upstream_unreachable' } });
    return;
  }

  if (upstream.status === 401) {
    await upstream.body?.cancel();
    json(res, 401, { error: { message: 'Token rechazado por Puter.', type: 'auth_error' } });
    return;
  }

  headers(res);
  res.statusCode = upstream.status;
  const contentType = upstream.headers.get('content-type') || 'application/json';
  res.setHeader('Content-Type', contentType);
  if (contentType.includes('text/event-stream')) {
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
  }
  if (!upstream.body) {
    res.end();
    return;
  }
  for await (const chunk of upstream.body) res.write(chunk);
  res.end();
}

const server = http.createServer(async (req, res) => {
  headers(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
  if (req.method === 'GET' && url.pathname === '/health') {
    json(res, 200, { ok: true });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    json(res, 200, { object: 'list', data: [{ id: MODEL, object: 'model', created: 0, owned_by: 'puter' }] });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    await completions(req, res);
    return;
  }
  json(res, 404, { error: { message: `Ruta no encontrada: ${req.method} ${url.pathname}`, type: 'not_found' } });
});

server.listen(PORT, HOST, () => {
  console.log(`[proxy] escuchando en http://${HOST}:${PORT}/v1 → modelo ${MODEL}`);
});
