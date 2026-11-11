const UPSTREAM = 'https://api.puter.com/puterai/openai/v1/chat/completions';
const MODEL = process.env.MODEL_ID || 'claude-fable-5-2';
const token = process.env.PUTER_AUTH_TOKEN;

if (!token || token.split('.').length !== 3 || token.split('.').some((part) => part.length === 0)) {
  console.error('PUTER_AUTH_TOKEN falta o no tiene formato JWT. Ejecuta: npm run token');
  process.exit(1);
}

const response = await fetch(UPSTREAM, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({
    model: MODEL,
    messages: [{ role: 'user', content: 'Responde solo: ok' }],
    max_tokens: 16,
  }),
});

if (response.ok) {
  console.log(`POST chat/completions -> ${response.status}`);
  process.exitCode = 0;
} else {
  const body = await response.text();
  console.error(`POST chat/completions -> ${response.status}`);
  if (response.status === 401) {
    console.error('Token rechazado o caducado. Ejecuta: npm run token');
  } else if (response.status === 400) {
    console.error(`Puter rechazó el payload: ${body.slice(0, 500)}`);
    try {
      const catalogResponse = await fetch('https://api.puter.com/puterai/chat/models');
      if (!catalogResponse.ok) throw new Error(`catálogo -> ${catalogResponse.status}`);
      const catalog = await catalogResponse.json();
      const ids = (catalog.models || []).filter((id) => String(id).toLowerCase().includes('fable'));
      console.error('Candidatos (usa la parte final, sin prefijo de proveedor):');
      for (const id of ids) console.error(`  ${String(id).split('/').pop()}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error desconocido';
      console.error(`No se pudo leer el catálogo: ${message}`);
    }
  } else {
    console.error(`Respuesta de Puter: ${body.slice(0, 500)}`);
  }
  process.exitCode = 1;
}
