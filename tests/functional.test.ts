import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const api = process.env.TEST_API_URL ?? 'http://localhost:4000';
const timeoutMs = 120_000;
let fixture: Buffer;
const createdJobs: Array<{ id: string; token: string }> = [];

async function makePdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const page = document.addPage([612, 792]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < 140; index += 1) {
    page.drawText(`FILEKIT test line ${index} - repeatable content for real PDF compression.`, {
      x: 30 + (index % 2) * 5,
      y: 20 + (index % 55) * 13,
      size: 8,
      font,
      color: rgb(0.1, 0.2, 0.15),
    });
  }
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

async function submit(bytes: Buffer, name = 'document.pdf') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  return fetch(`${api}/v1/jobs`, { method: 'POST', body: form });
}

async function waitForJob(id: string, token: string, deadline = Date.now() + timeoutMs) {
  while (Date.now() < deadline) {
    const response = await fetch(`${api}/v1/jobs/${id}`, { headers: { 'x-job-token': token } });
    assert.equal(response.status, 200);
    const data = await response.json() as { status: string; errorCode?: string; downloadUrl?: string; durationMs?: number };
    if (data.status === 'done' || data.status === 'failed' || data.status === 'expired' || data.status === 'deleted') return data;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Job ${id} exceeded ${timeoutMs}ms`);
}

async function createJob(bytes = fixture) {
  const response = await submit(bytes);
  assert.equal(response.status, 202);
  const job = await response.json() as { id: string; token: string; status: string };
  createdJobs.push(job);
  return job;
}

function apiDownloadUrl(url: string): string {
  const download = new URL(url);
  return new URL(`${download.pathname}${download.search}`, api).toString();
}

after(async () => {
  const deletions = await Promise.all(createdJobs.map(({ id, token }) =>
    fetch(`${api}/v1/jobs/${id}`, { method: 'DELETE', headers: { 'x-job-token': token } }),
  ));
  assert.ok(deletions.every((response) => response.status === 204), 'all integration jobs should be deleted');
});

test('la puerta medible completa 100 PDFs reales y cada job tarda menos de 15 s', async () => {
  fixture = await makePdf();
  assert.ok(fixture.byteLength > 1000, 'fixture debe contener un PDF de prueba real');
  assert.equal(fixture.subarray(0, 5).toString(), '%PDF-');

  const start = Date.now();
  const jobs = await Promise.all(Array.from({ length: 100 }, () => createJob()));
  const results = await Promise.all(jobs.map((job) => waitForJob(job.id, job.token, start + timeoutMs)));
  assert.equal(results.length, 100);
  assert.ok(results.every((result) => result.status === 'done'), 'los 100 trabajos deben terminar sin fallos');
  assert.ok(results.every((result) => typeof result.durationMs === 'number' && result.durationMs < 15_000), 'cada trabajo debe quedar bajo 15 s');

  const download = await fetch(apiDownloadUrl(results[0].downloadUrl!));
  assert.equal(download.status, 200);
  const compressed = Buffer.from(await download.arrayBuffer());
  assert.equal(compressed.subarray(0, 5).toString(), '%PDF-');
  assert.ok(compressed.byteLength < fixture.byteLength, `resultado (${compressed.byteLength}) debe pesar menos que entrada (${fixture.byteLength})`);
  assert.match(download.headers.get('content-disposition') ?? '', /document-compressed\.pdf/);
});

test('rechaza contenido que no es PDF y no revela jobs ante un token incorrecto', async () => {
  const invalidType = await submit(Buffer.from('not a PDF'), 'fake.pdf');
  assert.equal(invalidType.status, 415);
  assert.deepEqual(await invalidType.json(), { error: 'INVALID_PDF' });

  const job = await createJob();
  const forged = await fetch(`${api}/v1/jobs/${job.id}`, { headers: { 'x-job-token': 'wrong-token' } });
  assert.equal(forged.status, 404);
  assert.deepEqual(await forged.json(), { error: 'JOB_NOT_FOUND' });
  assert.equal((await waitForJob(job.id, job.token)).status, 'done');
});

test('falla de forma estable al procesar un PDF con cabecera falsa', async () => {
  const fakePdf = Buffer.from('%PDF-1.7\nthis is not a valid PDF body\n%%EOF');
  const job = await createJob(fakePdf);
  const status = await waitForJob(job.id, job.token);
  assert.equal(status.status, 'failed');
  assert.equal(status.errorCode, 'PDF_PROCESSING_FAILED');
});

test('limita el tamaño antes de aceptar un archivo mayor de 50 MB', async () => {
  const oversized = Buffer.alloc(50 * 1024 * 1024 + 1);
  Buffer.from('%PDF-1.7').copy(oversized);
  const response = await submit(oversized, 'large.pdf');
  if (response.status === 202) {
    createdJobs.push(await response.json() as { id: string; token: string; status: string });
  }
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'FILE_TOO_LARGE' });
});

test('elimina inmediatamente con DELETE y expira objetos según expiresAt', async () => {
  const deletedJob = await createJob();
  assert.equal((await waitForJob(deletedJob.id, deletedJob.token)).status, 'done');
  const deletion = await fetch(`${api}/v1/jobs/${deletedJob.id}`, { method: 'DELETE', headers: { 'x-job-token': deletedJob.token } });
  assert.equal(deletion.status, 204);
  const deletedStatus = await fetch(`${api}/v1/jobs/${deletedJob.id}`, { headers: { 'x-job-token': deletedJob.token } });
  assert.equal((await deletedStatus.json() as { status: string }).status, 'deleted');

  const expiring = await createJob();
  const completed = await waitForJob(expiring.id, expiring.token);
  assert.equal(completed.status, 'done');
  const prisma = await import('@prisma/client');
  const database = new prisma.PrismaClient();
  try {
    await database.job.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() + 2000) } });
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const expired = await waitForJob(expiring.id, expiring.token, Date.now() + 15_000);
    assert.equal(expired.status, 'expired');
    const download = await fetch(apiDownloadUrl(completed.downloadUrl!));
    assert.equal(download.status, 404);
  } finally {
    await database.$disconnect();
  }
});
