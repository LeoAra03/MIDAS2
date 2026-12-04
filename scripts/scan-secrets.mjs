#!/usr/bin/env node
/**
 * Escanea los archivos versionados en Git buscando credenciales reales.
 * Sale con código 1 e imprime archivo:línea (sin mostrar el valor) si detecta una.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const RULES = [
  { name: 'Brevo API/SMTP key', re: /\b(?:xkeysib|xsmtpsib)-[A-Za-z0-9-]{24,}/g },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/g },
  { name: 'GitHub fine-grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{30,}/g },
  { name: 'MercadoPago access token', re: /\bAPP_USR-\d{8,}-\d{4,}-[A-Za-z0-9-]{20,}/g },
  { name: 'Cloudflare API token', re: /\bcfat_[A-Za-z0-9_]{24,}/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Clave privada PEM/OpenSSH', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: 'DuckDNS token hardcodeado en URL', re: /duckdns\.org\/update\?[^\s"']*token=[0-9a-f]{8}-[0-9a-f-]{27,}/gi },
];

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .filter((f) => !f.startsWith('scripts/scan-secrets.mjs') && !f.startsWith('docs/') && !f.endsWith('.md'));

let findings = 0;
for (const file of files) {
  if (file === '.env.prod' || /^\.env(\..+)?$/.test(file)) {
    console.error(`[SECRETO] ${file}:1 -> archivo de entorno versionado`);
    findings += 1;
    continue;
  }
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\0')) continue;
  const lines = text.split('\n');
  lines.forEach((line, idx) => {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      if (rule.re.test(line)) {
        console.error(`[SECRETO] ${file}:${idx + 1} -> ${rule.name}`);
        findings += 1;
      }
    }
  });
}
if (findings > 0) {
  console.error(`\nBloqueado: ${findings} posible(s) secreto(s) en archivos versionados.`);
  process.exit(1);
}
console.log(`Escaneo de secretos OK (${files.length} archivos versionados revisados).`);
