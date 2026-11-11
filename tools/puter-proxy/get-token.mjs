import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { getAuthToken } = require('@heyputer/puter.js/src/init.cjs');
let token;
try {
  token = await Promise.race([
    getAuthToken(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('sin respuesta en 120 s')), 120_000)),
  ]);
} catch (error) {
  const message = error instanceof Error ? error.message : 'error desconocido';
  console.error(`Auth por navegador falló: ${message}`);
  console.error('Plan B: puter.com -> F12 -> consola -> puter.authToken, y pégalo en tools/puter-proxy/.env como PUTER_AUTH_TOKEN=...');
  process.exit(1);
}

if (!token || token.split('.').length !== 3 || token.split('.').some((part) => part.length === 0)) {
  console.error('No se obtuvo un JWT válido. Aborta.');
  process.exit(1);
}

const envPath = 'tools/puter-proxy/.env';
const line = `PUTER_AUTH_TOKEN=${token}`;
const current = existsSync(envPath) ? await readFile(envPath, 'utf8') : '';
const updated = /^PUTER_AUTH_TOKEN=.*$/m.test(current)
  ? current.replace(/^PUTER_AUTH_TOKEN=.*$/m, line)
  : `${current}${current && !current.endsWith('\n') ? '\n' : ''}${line}\n`;

await writeFile(envPath, updated, 'utf8');
console.log(`Token guardado en ${envPath} (${token.length} caracteres).`);
