import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Worker, Job as QueueJob } from 'bullmq';
import IORedis from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { deleteObject, ensureBucket, getPdf, storePdf } from './storage';

const execFileAsync = promisify(execFile);
const prisma = new PrismaClient();
const redis = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
const workerConcurrency = Number(process.env.WORKER_CONCURRENCY ?? 4);
const queueRateMax = Number(process.env.QUEUE_RATE_MAX ?? 20);
const queueRateDuration = Number(process.env.QUEUE_RATE_DURATION_MS ?? 1000);

async function compress(job: QueueJob<{ jobId: string }>): Promise<void> {
  const record = await prisma.job.findUnique({ where: { id: job.data.jobId } });
  if (!record || (record.status !== 'QUEUED' && record.status !== 'RUNNING')) return;
  const claimed = await prisma.job.updateMany({ where: { id: record.id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'RUNNING' } });
  if (!claimed.count) return;

  const started = Date.now();
  const directory = await mkdtemp(join(tmpdir(), 'filekit-'));
  const inputPath = join(directory, 'input.pdf');
  const outputPath = join(directory, 'output.pdf');
  try {
    const stored = await getPdf(record.inputKey);
    if (!stored.Body) throw new Error('INPUT_MISSING');
    const bytes = Buffer.from(await stored.Body.transformToByteArray());
    if (bytes.subarray(0, 1024).indexOf(Buffer.from('%PDF-')) < 0) throw new Error('INVALID_PDF');
    const source = await PDFDocument.load(bytes);
    if (source.getPageCount() === 0) throw new Error('INVALID_PDF');
    await writeFile(inputPath, bytes, { mode: 0o600 });
    await execFileAsync('gs', [
      '-dSAFER','-dBufferSpace=2000000','-dMaxBitmap=100000000','-dBufferSpace=2000000','-dMaxBitmap=100000000', '-dBATCH', '-dNOPAUSE', '-dQUIET', '-sDEVICE=pdfwrite',
      '-dCompatibilityLevel=1.5', '-dPDFSETTINGS=/screen', `-sOutputFile=${outputPath}`, inputPath,
    ], { timeout: Number(process.env.JOB_TIMEOUT_MS ?? 120_000), maxBuffer: 1024 * 1024, killSignal: 'SIGKILL' });
    const output = await readFile(outputPath);
    if (output.length < 6 || output.subarray(0, 1024).indexOf(Buffer.from('%PDF-')) < 0) throw new Error('INVALID_OUTPUT');
    if (output.length > Number(process.env.MAX_FILE_BYTES ?? 50 * 1024 * 1024)) throw new Error('OUTPUT_TOO_LARGE');
    const outputKey = `output/${record.id}.pdf`;
    await storePdf(outputKey, output);
    const completed = await prisma.job.updateMany({
      where: { id: record.id, status: 'RUNNING' },
      data: { status: 'DONE', outputKey, processingMs: Date.now() - started, errorCode: null },
    });
    if (!completed.count) await deleteObject(outputKey);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await ensureBucket();
const worker = new Worker('pdf-compression', compress, {
  connection: redis,
  concurrency: workerConcurrency,
  limiter: { max: queueRateMax, duration: queueRateDuration },
});
worker.on('failed', async (queueJob, error) => {
  if (!queueJob || queueJob.attemptsMade < (queueJob.opts.attempts ?? 1)) return;
  await prisma.job.updateMany({
    where: { id: queueJob.data.jobId, status: { in: ['QUEUED', 'RUNNING'] } },
    data: { status: 'FAILED', errorCode: 'PDF_PROCESSING_FAILED', processingMs: undefined },
  });
  console.error(JSON.stringify({ event: 'job_failed', jobId: queueJob.data.jobId, code: 'PDF_PROCESSING_FAILED', detail: error.message }));
});
worker.on('error', (error) => console.error(JSON.stringify({ event: 'worker_error', message: error.message })));
console.log(JSON.stringify({ event: 'worker_ready', concurrency: workerConcurrency, queueRateMax, queueRateDuration }));

async function shutdown() {
  await worker.close();
  await redis.quit();
  await prisma.$disconnect();
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
