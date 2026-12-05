import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCTS } from '../../server/catalog';
import { parseDiagnosticLead } from '../../server/outreach';
import { supportEmail } from '../../server/notify';

test('parseDiagnosticLead exige consentimiento y email válido', () => {
  const base = { email: 'Persona@Empresa.cl', summary: { bytes: 12_000_000, pages: 10, levels: ['bad', 'ok'] } };
  assert.deepEqual(parseDiagnosticLead(base), { ok: false, error: 'CONSENT_REQUIRED' });
  assert.deepEqual(parseDiagnosticLead({ ...base, email: 'no-es-email', consent: true }), { ok: false, error: 'EMAIL_INVALID' });
});

test('parseDiagnosticLead sanea a lista blanca: jamás guarda nombre de archivo ni campos extra', () => {
  const parsed = parseDiagnosticLead({
    email: 'Persona@Empresa.cl',
    name: '  Estudio Jurídico  ',
    consent: true,
    marketingOptIn: false,
    o: '42',
    v: 'b',
    fileName: 'contrato-reservado.pdf',
    summary: { bytes: 12_000_000, pages: 10, levels: ['bad', 'ok', 'hack', 'warn'], needsCompression: true, secret: 'x' },
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.email, 'persona@empresa.cl');
  assert.equal(parsed.value.emailHash.length, 64);
  assert.equal(parsed.value.name, 'Estudio Jurídico');
  assert.equal(parsed.value.originLeadId, 42);
  assert.equal(parsed.value.variant, 'B');
  assert.deepEqual(parsed.value.summary, {
    bytes: 12_000_000,
    pages: 10,
    levels: ['bad', 'ok', 'warn'],
    needsCompression: true,
  });
  assert.equal(JSON.stringify(parsed.value).includes('contrato-reservado'), false);
});

test('parseDiagnosticLead rechaza métricas fuera de rango', () => {
  const base = { email: 'a@b.cl', consent: true };
  assert.equal(parseDiagnosticLead({ ...base, summary: { bytes: 0, pages: 1, levels: ['ok'] } }).ok, false);
  assert.equal(parseDiagnosticLead({ ...base, summary: { bytes: 1000, pages: -1, levels: ['ok'] } }).ok, false);
  assert.equal(parseDiagnosticLead({ ...base, summary: { bytes: 1000, pages: 1, levels: [] } }).ok, false);
});

test('plantilla .env.prod.example declara exactamente los 9 PAYPAL_<PLAN> de server/catalog.ts', async () => {
  const { readFileSync } = await import('node:fs');
  const example = readFileSync(new URL('../../deploy/vps/.env.prod.example', import.meta.url), 'utf8');
  const paypalKeys = [...example.matchAll(/^PAYPAL_([A-Z0-9]+)=/gm)].map((m) => m[1].toLowerCase()).sort();
  assert.deepEqual(paypalKeys, Object.keys(PRODUCTS).sort());
});

test('supportEmail nunca publica SENDER_EMAIL privado si SUPPORT_EMAIL está vacío', () => {
  const prevSender = process.env.SENDER_EMAIL;
  const prevSupport = process.env.SUPPORT_EMAIL;
  try {
    process.env.SENDER_EMAIL = 'buzon-privado@example.com';
    delete process.env.SUPPORT_EMAIL;
    assert.equal(supportEmail(), '');
    process.env.SUPPORT_EMAIL = 'soporte@midas.example';
    assert.equal(supportEmail(), 'soporte@midas.example');
  } finally {
    if (prevSender === undefined) delete process.env.SENDER_EMAIL;
    else process.env.SENDER_EMAIL = prevSender;
    if (prevSupport === undefined) delete process.env.SUPPORT_EMAIL;
    else process.env.SUPPORT_EMAIL = prevSupport;
  }
});
