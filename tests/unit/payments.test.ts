import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { PRODUCTS, quoteOrder, resolvePlan } from '../../server/catalog';
import { isValidOrderRef, newOrderRef, orderAccessToken, unsubscribeSignature, verifyMpSignature, verifyUnsubscribe } from '../../server/payments';

const OLD_ENV = { ...process.env };
afterEach(() => {
  process.env = { ...OLD_ENV };
});

test('catálogo: 9 planes con precios positivos y p690 marcado como cobro total', () => {
  assert.equal(Object.keys(PRODUCTS).length, 9);
  for (const p of Object.values(PRODUCTS)) {
    assert.ok(p.usd > 0 && p.clp > 0, p.key);
    assert.equal(p.deliverables.length >= 3, true, p.key);
  }
  assert.equal(PRODUCTS.p05.usd, 2);
  assert.equal(PRODUCTS.p29.usd, 19);
  assert.equal(PRODUCTS.p05.kind, 'pdf_pack');
  assert.equal(PRODUCTS.p690.usd, 690);
  assert.equal(PRODUCTS.p690.totalUpfront, true);
});

test('toda referencia generada por newOrderRef pasa isValidOrderRef y se aceptan las legadas de 4 hex', () => {
  for (let i = 0; i < 50; i += 1) {
    const ref = newOrderRef(1_796_500_000_000 + i);
    assert.equal(isValidOrderRef(ref), true, ref);
  }
  assert.equal(new Set(Array.from({ length: 200 }, () => newOrderRef())).size, 200);
  assert.equal(isValidOrderRef('MD-ABCD1234-A1B2'), true);
  assert.equal(isValidOrderRef('MD-ABCD1234-A1B2C3'), true);
  assert.equal(isValidOrderRef('MD-corta'), false);
});

test('resolvePlan acepta claves y alias históricos sin caer nunca en p120 por defecto', () => {
  assert.equal(resolvePlan('p05')?.usd, 2);
  assert.equal(resolvePlan('P690')?.usd, 690);
  assert.equal(resolvePlan('diagnostico')?.key, 'p120');
  assert.equal(resolvePlan(undefined), null);
  assert.equal(resolvePlan('no-existe'), null);
});

test('quoteOrder aplica cupones válidos y rechaza inexistentes', () => {
  process.env.COUPONS_JSON = JSON.stringify({ MIDAS10: 10 });
  const ok = quoteOrder(PRODUCTS.p690, 'midas10');
  assert.equal(ok.error, undefined);
  assert.equal(ok.quote?.discountPct, 10);
  assert.equal(ok.quote?.usdCents, 62100);
  assert.equal(ok.quote?.clp, 594000);

  const bad = quoteOrder(PRODUCTS.p05, 'FALSO');
  assert.equal(bad.error, 'COUPON_INVALID');
});

test('orderAccessToken es determinista por orden y distinto entre órdenes', () => {
  process.env.DOWNLOAD_SIGNING_SECRET = 'a'.repeat(48);
  const a1 = orderAccessToken({ id: '11111111-1111-4111-8111-111111111111', publicRef: 'MD-AAAA-0001' });
  const a2 = orderAccessToken({ id: '11111111-1111-4111-8111-111111111111', publicRef: 'MD-AAAA-0001' });
  const b = orderAccessToken({ id: '22222222-2222-4222-8222-222222222222', publicRef: 'MD-BBBB-0002' });
  assert.equal(a1, a2);
  assert.notEqual(a1, b);
  assert.equal(a1.length, 43);
});

test('firma de baja: válida con HMAC correcto, rechaza firma adulterada', () => {
  process.env.DOWNLOAD_SIGNING_SECRET = 'b'.repeat(48);
  const sig = unsubscribeSignature('Cliente@Ejemplo.cl');
  assert.equal(verifyUnsubscribe('cliente@ejemplo.cl', sig), true);
  assert.equal(verifyUnsubscribe('otro@ejemplo.cl', sig), false);
  assert.equal(verifyUnsubscribe('cliente@ejemplo.cl', sig.slice(0, -2) + 'xx'), false);
  assert.equal(verifyUnsubscribe('no-es-email', sig), false);
});

test('verifyMpSignature valida el manifest oficial de MercadoPago y rechaza manipulación', () => {
  const secret = 'test-mp-secret';
  const nowMs = 1_796_500_000_000;
  const ts = String(Math.floor(nowMs / 1000));
  const dataId = '123456789';
  const reqId = 'req-abc';
  const manifest = `id:${dataId};request-id:${reqId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const xSignature = `ts=${ts},v1=${v1}`;

  assert.equal(verifyMpSignature({ xSignature, xRequestId: reqId, dataId, secret, nowMs }), true);
  assert.equal(verifyMpSignature({ xSignature, xRequestId: reqId, dataId: '999999999', secret, nowMs }), false);
  assert.equal(verifyMpSignature({ xSignature, xRequestId: 'otro', dataId, secret, nowMs }), false);
  // Fuera de ventana de 5 minutos
  assert.equal(verifyMpSignature({ xSignature, xRequestId: reqId, dataId, secret, nowMs: nowMs + 10 * 60_000 }), false);
});

test('migraciones Prisma están trackeadas en Git y cubren todas las columnas de Order y Job', () => {
  const migDir = join(process.cwd(), 'prisma', 'migrations');
  const dirs = readdirSync(migDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.ok(dirs.length >= 3, 'deben existir init, orders y order_intake');
  const tracked = execFileSync('git', ['ls-files', 'prisma/migrations'], { encoding: 'utf8' }).trim().split('\n');
  const allSql = dirs.map((d) => {
    const rel = `prisma/migrations/${d}/migration.sql`;
    assert.ok(tracked.includes(rel), `migración NO trackeada en Git (¿.gitignore *.sql?): ${rel}`);
    return readFileSync(join(migDir, d, 'migration.sql'), 'utf8');
  }).join('\n');

  const schema = readFileSync(join(process.cwd(), 'prisma', 'schema.prisma'), 'utf8');
  for (const modelName of ['Order', 'Job']) {
    const block = schema.match(new RegExp(`model ${modelName} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
    assert.ok(block, `model ${modelName} no encontrado`);
    for (const line of block.split('\n')) {
      const field = line.trim().match(/^([A-Za-z][A-Za-z0-9]*)\s+(String|Int|Boolean|DateTime|JobStatus)(\?|\[\])?/);
      if (!field) continue;
      const map = line.match(/@map\("([^"]+)"\)/);
      const col = map ? map[1] : field[1];
      assert.ok(allSql.includes(`"${col}"`), `falta columna "${col}" de ${modelName}.${field[1]} en migraciones`);
    }
  }
});
