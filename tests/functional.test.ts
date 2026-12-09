import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { unsubscribeSignature } from '../server/payments';

const api = process.env.TEST_API_URL ?? 'http://localhost:4000';
const OPS_TOKEN = process.env.OPS_TOKEN ?? 'ci-ops-token-0123456789abcdef';
const timeoutMs = 120_000;
const db = new PrismaClient();
let fixture: Buffer;
const createdJobs: Array<{ id: string; token: string }> = [];

interface PaidSession { ref: string; token: string }

async function makePdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const page = document.addPage([612, 792]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < 140; index += 1) {
    page.drawText(`MIDAS test line ${index} - repeatable content for real PDF compression.`, {
      x: 30 + (index % 2) * 5,
      y: 20 + (index % 55) * 13,
      size: 8,
      font,
      color: rgb(0.1, 0.2, 0.15),
    });
  }
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

/** Flujo real: POST /v1/orders (con `product`) → activación → GET /v1/orders/status → token. */
async function buyPaidPack(plan = 'p05'): Promise<PaidSession> {
  const orderRes = await fetch(`${api}/v1/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ product: plan, provider: 'usdt', email: 'buyer@example.test' }),
  });
  assert.equal(orderRes.status, 201);
  const created = await orderRes.json() as { ref: string; usd: number; address: string; memo: string };
  if (plan === 'p05') {
    assert.equal(created.usd, 2, 'regresión: `product: p05` usa el precio de lanzamiento $2');
    assert.equal(created.memo, created.ref);
    assert.ok(created.address.length > 10);
  }
  const act = await fetch(`${api}/v1/ops/orders/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-ops-token': OPS_TOKEN },
    body: JSON.stringify({ ref: created.ref, paymentId: `ci-${created.ref}` }),
  });
  assert.equal(act.status, 200);
  const st = await fetch(`${api}/v1/orders/status?ref=${created.ref}`);
  assert.equal(st.status, 200);
  const status = await st.json() as { status: string; token?: string; remaining: number };
  assert.equal(status.status, 'paid');
  assert.ok(status.token);
  return { ref: created.ref, token: status.token! };
}

async function submit(session: PaidSession, bytes: Buffer, name = 'document.pdf') {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), name);
  return fetch(`${api}/v1/jobs`, { method: 'POST', headers: { 'x-order-token': session.token }, body: form });
}

interface JobResult { status: string; errorCode?: string; downloadUrl?: string; durationMs?: number; processingMs?: number }

async function fetchJobState(id: string, token: string): Promise<JobResult> {
  const response = await fetch(`${api}/v1/jobs/${id}`, { headers: { 'x-job-token': token } });
  assert.equal(response.status, 200, `GET /v1/jobs/${id} devolvió HTTP ${response.status}`);
  return response.json() as Promise<JobResult>;
}

async function waitForJob(id: string, token: string, deadline = Date.now() + timeoutMs): Promise<JobResult> {
  while (Date.now() < deadline) {
    const data = await fetchJobState(id, token);
    if (['done', 'failed', 'expired', 'deleted'].includes(data.status)) return data;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Job ${id} exceeded ${timeoutMs}ms`);
}

/**
 * Sondeo round-robin acotado (máx. 8 consultas cada 400 ms ≈ 20 req/s = 1.200 req/min).
 * Evita la tormenta de 100 polls en paralelo que superaba el rate limit de GET /v1/jobs/:id.
 */
async function waitForBatch(jobs: Array<{ id: string; token: string }>, deadline: number): Promise<JobResult[]> {
  const results = new Map<string, JobResult>();
  let cursor = 0;
  while (results.size < jobs.length) {
    if (Date.now() >= deadline) throw new Error(`Batch incompleto: ${results.size}/${jobs.length} antes del deadline`);
    const pending = jobs.filter((j) => !results.has(j.id));
    const slice = Array.from({ length: Math.min(8, pending.length) }, (_, idx) => pending[(cursor + idx) % pending.length]);
    cursor = (cursor + slice.length) % pending.length;
    const states = await Promise.all(slice.map((j) => fetchJobState(j.id, j.token)));
    states.forEach((st, idx) => {
      if (['done', 'failed', 'expired', 'deleted'].includes(st.status)) results.set(slice[idx].id, st);
    });
    if (results.size < jobs.length) await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return jobs.map((j) => results.get(j.id)!);
}

async function createJob(session: PaidSession, bytes = fixture) {
  const response = await submit(session, bytes);
  assert.equal(response.status, 202);
  const job = await response.json() as { id: string; token: string; status: string };
  createdJobs.push(job);
  return job;
}

function apiDownloadUrl(url: string): string {
  const download = new URL(url);
  return new URL(`${download.pathname}${download.search}`, api).toString();
}

before(async () => {
  fixture = await makePdf();
  assert.equal(fixture.subarray(0, 5).toString(), '%PDF-');
  // Prisma usa protocolo extendido (prepared statements): un comando DDL por llamada.
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS agt_leads(
      id serial primary key, name text, domain text unique, email text, email_hash text unique,
      status text default 'queued', score int default 0, unsub bool default false, created_at timestamptz default now()
    )
  `);
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS agt_msgs(
      id serial primary key, lead_id int references agt_leads(id) on delete cascade,
      subject text, body text, status text default 'draft', clicked_at timestamptz, opened_at timestamptz,
      created_at timestamptz default now()
    )
  `);
});

after(async () => {
  const deletions = await Promise.all(createdJobs.map(({ id, token }) =>
    fetch(`${api}/v1/jobs/${id}`, { method: 'DELETE', headers: { 'x-job-token': token } }).catch(() => null),
  ));
  const badDeletes = deletions.map((r, idx) => ({ r, id: createdJobs[idx]?.id })).filter(({ r }) => r !== null && r.status !== 204 && r.status !== 404);
  assert.equal(badDeletes.length, 0, `DELETE inesperado: ${JSON.stringify(badDeletes.map((b) => ({ id: b.id, status: b.r?.status })))}`);
  await db.$disconnect();
});

test('GET /health informa postgres, redis, s3 y gemini', async () => {
  const res = await fetch(`${api}/health`);
  assert.equal(res.status, 200);
  const body = await res.json() as { status: string; degraded: string[]; checks: Record<string, { ok: boolean; configured?: boolean }> };
  assert.equal(body.checks.postgres.ok, true);
  assert.equal(body.checks.redis.ok, true);
  assert.equal(body.checks.s3.ok, true);
  assert.equal(body.checks.gemini.configured, false);
  assert.ok(body.degraded.includes('gemini'));
});

test('sin pago devuelve 402 y activación ops exige token válido', async () => {
  const noPay = await fetch(`${api}/v1/jobs`, { method: 'POST' });
  assert.equal(noPay.status, 402);
  const forbidden = await fetch(`${api}/v1/ops/orders/activate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ops-token': 'wrong' }, body: JSON.stringify({ ref: 'MD-AAAAAA-0000' }),
  });
  assert.equal(forbidden.status, 401);
});

test('100 PDFs reales en 5 packs de 20: cada job < 15 s y el archivo 21 agota el cupo', async () => {
  const packs = await Promise.all(Array.from({ length: 5 }, () => buyPaidPack('p05')));
  const start = Date.now();
  const allJobs: Array<{ id: string; token: string }> = [];
  for (let round = 0; round < 20; round += 1) {
    const batch = await Promise.all(packs.map((p) => createJob(p)));
    allJobs.push(...batch);
  }
  assert.equal(allJobs.length, 100);
  const results = await waitForBatch(allJobs, start + timeoutMs);
  const failed = results.filter((r) => r.status !== 'done');
  assert.equal(failed.length, 0, `los 100 trabajos deben terminar en done; fallidos: ${JSON.stringify(failed.slice(0, 3))}`);
  // El SLO de <15 s mide el procesamiento real de Ghostscript, no la espera en cola de un lote de 100.
  const slowest = Math.max(...results.map((r) => r.processingMs ?? Number.POSITIVE_INFINITY));
  assert.ok(results.every((r) => typeof r.processingMs === 'number' && r.processingMs < 15_000), `cada PDF debe procesarse en <15 s (máx ${slowest} ms)`);
  assert.ok(Date.now() - start < 90_000, 'el lote completo de 100 PDFs debe terminar en menos de 90 s');

  const exhausted = await submit(packs[0], fixture);
  assert.equal(exhausted.status, 402);
  assert.deepEqual(await exhausted.json(), { error: 'QUOTA_EXHAUSTED' });

  const st = await (await fetch(`${api}/v1/orders/status?ref=${packs[0].ref}`)).json() as { remaining: number };
  assert.equal(st.remaining, 0);

  const download = await fetch(apiDownloadUrl(results[0].downloadUrl!));
  assert.equal(download.status, 200);
  const compressed = Buffer.from(await download.arrayBuffer());
  assert.equal(compressed.subarray(0, 5).toString(), '%PDF-');
  assert.ok(compressed.byteLength < fixture.byteLength, `resultado (${compressed.byteLength}) debe pesar menos que entrada (${fixture.byteLength})`);
  assert.match(download.headers.get('content-disposition') ?? '', /document-compressed\.pdf/);
});

test('un archivo inválido devuelve 415 y NO descuenta cupo; token de job incorrecto da 404', async () => {
  const pack = await buyPaidPack('p05');
  const invalidType = await submit(pack, Buffer.from('not a PDF'), 'fake.pdf');
  assert.equal(invalidType.status, 415);
  assert.deepEqual(await invalidType.json(), { error: 'INVALID_PDF' });

  const st = await (await fetch(`${api}/v1/orders/status?ref=${pack.ref}`)).json() as { remaining: number };
  assert.equal(st.remaining, 20, 'un PDF inválido no debe consumir cupo');

  const job = await createJob(pack);
  const forged = await fetch(`${api}/v1/jobs/${job.id}`, { headers: { 'x-job-token': 'wrong-token' } });
  assert.equal(forged.status, 404);
  // También acepta Authorization: Bearer <jobToken>
  const viaBearer = await fetch(`${api}/v1/jobs/${job.id}`, { headers: { Authorization: `Bearer ${job.token}` } });
  assert.equal(viaBearer.status, 200);
  assert.equal((await waitForJob(job.id, job.token)).status, 'done');
});

test('falla de forma estable al procesar un PDF con cabecera falsa', async () => {
  const pack = await buyPaidPack('p05');
  const fakePdf = Buffer.from('%PDF-1.7\nthis is not a valid PDF body\n%%EOF');
  const job = await createJob(pack, fakePdf);
  const status = await waitForJob(job.id, job.token);
  assert.equal(status.status, 'failed');
  assert.equal(status.errorCode, 'PDF_PROCESSING_FAILED');
});

test('limita el tamaño antes de aceptar un archivo mayor de 50 MB sin gastar cupo', async () => {
  const pack = await buyPaidPack('p05');
  const oversized = Buffer.alloc(50 * 1024 * 1024 + 1);
  Buffer.from('%PDF-1.7').copy(oversized);
  const response = await submit(pack, oversized, 'large.pdf');
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'FILE_TOO_LARGE' });
  const multiChunk = Buffer.alloc(50 * 1024 * 1024 + 65537);
  Buffer.from('%PDF-1.7').copy(multiChunk);
  const response2 = await submit(pack, multiChunk, 'large-chunks.pdf');
  assert.equal(response2.status, 413, 'un exceso de varios chunks también debe dar 413 y nunca 202 truncado');
  assert.deepEqual(await response2.json(), { error: 'FILE_TOO_LARGE' });
  const st = await (await fetch(`${api}/v1/orders/status?ref=${pack.ref}`)).json() as { remaining: number };
  assert.equal(st.remaining, 20);
});

test('servicios (p690) registran brief y comprobante, sin exponer compresor PDF', async () => {
  const res = await fetch(`${api}/v1/orders`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ product: 'p690', provider: 'usdt' }),
  });
  assert.equal(res.status, 201);
  const { ref, usd } = await res.json() as { ref: string; usd: number };
  assert.equal(usd, 690);
  const intake = await fetch(`${api}/v1/orders/intake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref, email: 'cto@empresa.test', website: 'https://empresa.test', payerRef: 'a'.repeat(64), brief: 'Necesitamos web + checkout + agente para clínica.' }),
  });
  assert.equal(intake.status, 200);
  assert.deepEqual(await intake.json(), { ok: true, status: 'review' });
  const st = await (await fetch(`${api}/v1/orders/status?ref=${ref}`)).json() as { status: string; kind: string; totalUpfront: boolean; hasBrief: boolean };
  assert.equal(st.status, 'review');
  assert.equal(st.kind, 'service');
  assert.equal(st.totalUpfront, true);
  assert.equal(st.hasBrief, true);
});

test('baja firmada suprime el correo y cancela borradores pendientes', async () => {
  const email = 'baja-ci@example.test';
  await db.$executeRaw`INSERT INTO agt_leads(name, domain, email, status) VALUES ('Test Baja', ${email}, ${email}, 'queued') ON CONFLICT (domain) DO NOTHING`;
  const lead = await db.$queryRaw<Array<{ id: number }>>`SELECT id FROM agt_leads WHERE domain = ${email}`;
  await db.$executeRaw`INSERT INTO agt_msgs(lead_id, subject, body, status) VALUES (${lead[0].id}, 'Hola', 'Cuerpo', 'draft')`;

  const bad = await fetch(`${api}/v1/unsubscribe?e=${encodeURIComponent(email)}&s=firma-invalida`);
  assert.equal(bad.status, 400);

  const sig = unsubscribeSignature(email);
  const ok = await fetch(`${api}/v1/unsubscribe?e=${encodeURIComponent(email)}&s=${encodeURIComponent(sig)}`);
  assert.equal(ok.status, 200);
  const rows = await db.$queryRaw<Array<{ status: string; unsub: boolean }>>`SELECT status, unsub FROM agt_leads WHERE id = ${lead[0].id}`;
  assert.equal(rows[0].unsub, true);
  assert.equal(rows[0].status, 'unsub');
  const msgs = await db.$queryRaw<Array<{ status: string }>>`SELECT status FROM agt_msgs WHERE lead_id = ${lead[0].id}`;
  assert.equal(msgs[0].status, 'cancelled');
});

test('POST /v1/diagnostic-lead persiste inbound con consentimiento y rechaza sin consentimiento', async () => {
  const email = `inbound-${Date.now()}@example.com`;
  const noConsent = await fetch(`${api}/v1/diagnostic-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, summary: { bytes: 15_000_000, pages: 12, levels: ['bad', 'ok'] } }),
  });
  assert.equal(noConsent.status, 400);

  const ok = await fetch(`${api}/v1/diagnostic-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      name: 'Prueba Inbound',
      consent: true,
      marketingOptIn: false,
      summary: { bytes: 15_000_000, pages: 12, levels: ['bad', 'ok', 'warn'], needsCompression: true },
    }),
  });
  assert.equal(ok.status, 202);
  const body = await ok.json() as { ok: boolean; emailed: boolean };
  assert.equal(body.ok, true);
  const row = await db.inboundLead.findFirst({ where: { email: email.toLowerCase() } });
  assert.ok(row);
  assert.equal(row.marketingOptIn, false);
  assert.equal(JSON.parse(row.summary).pages, 12);
  const cold = await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*)::bigint AS n FROM agt_leads WHERE lower(email) = ${email.toLowerCase()}`;
  assert.equal(Number(cold[0].n), 0, 'un lead inbound sin opt-in nunca entra a agt_leads de secuencia fría');
});

test('elimina inmediatamente con DELETE y expira objetos según expiresAt', async () => {
  const pack = await buyPaidPack('p05');
  const deletedJob = await createJob(pack);
  assert.equal((await waitForJob(deletedJob.id, deletedJob.token)).status, 'done');
  const deletion = await fetch(`${api}/v1/jobs/${deletedJob.id}`, { method: 'DELETE', headers: { 'x-job-token': deletedJob.token } });
  assert.equal(deletion.status, 204);
  const deletedStatus = await fetch(`${api}/v1/jobs/${deletedJob.id}`, { headers: { 'x-job-token': deletedJob.token } });
  assert.equal((await deletedStatus.json() as { status: string }).status, 'deleted');

  const expiring = await createJob(pack);
  const completed = await waitForJob(expiring.id, expiring.token);
  assert.equal(completed.status, 'done');
  await db.job.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() + 1500) } });
  await new Promise((resolve) => setTimeout(resolve, 1700));
  const expired = await waitForJob(expiring.id, expiring.token, Date.now() + 15_000);
  assert.equal(expired.status, 'expired');
  const download = await fetch(apiDownloadUrl(completed.downloadUrl!));
  assert.equal(download.status, 404);
});
