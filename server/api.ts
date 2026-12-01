import Fastify, { FastifyReply, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { deleteObject, ensureBucket, s3, storePdf, bucketName } from './storage';
import { registerPayments } from './payments';
import { hashJobToken, newJobToken, safePdfName, signDownload, tokenMatches, validDownloadSignature } from './auth';

const MAX_FILE_BYTES = Number(process.env.MAX_FILE_BYTES ?? 50 * 1024 * 1024);
const JOB_TTL_SECONDS = Number(process.env.JOB_TTL_SECONDS ?? 86400);
const configuredDownloadSecret = process.env.DOWNLOAD_SIGNING_SECRET;
if (process.env.NODE_ENV === 'production' && (!configuredDownloadSecret || configuredDownloadSecret.length < 32)) {
  throw new Error('DOWNLOAD_SIGNING_SECRET must be set to at least 32 characters in production');
}
const DOWNLOAD_SECRET = configuredDownloadSecret ?? 'local-only-filekit-download-secret-change-this';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const PUBLIC_API_URL = process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`;
const prisma = new PrismaClient();
const redis = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue('pdf-compression', { connection: redis });
const app = Fastify({ logger: true, bodyLimit: MAX_FILE_BYTES + 1024 * 1024, trustProxy: true });

await app.register(helmet, {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'", 'http://localhost:4000', 'http://127.0.0.1:4000'],
      fontSrc: ["'self'", 'data:'],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});
await app.register(cors, { origin: (process.env.FRONTEND_ORIGIN ?? 'http://localhost:8080').split(',') });
await app.register(rateLimit, { max: 5000, timeWindow: '1 minute' });
await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0, parts: 1 } });

app.setErrorHandler((error, request, reply) => {
  const errorCode =
    error instanceof Error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  const statusCode =
    error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : undefined;
  if (errorCode === 'FST_REQ_FILE_TOO_LARGE' || statusCode === 413) {
    return reply.code(413).send({ error: 'FILE_TOO_LARGE' });
  }
  request.log.error({ err: error, code: errorCode ?? 'INTERNAL_ERROR' }, 'request failed');
  const status = statusCode && statusCode >= 400 && statusCode < 500 ? statusCode : 500;
  return reply.code(status).send({ error: status === 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST' });
});

async function expireIfDue(job: Awaited<ReturnType<typeof prisma.job.findUnique>>) {
  if (!job || job.expiresAt > new Date() || !['QUEUED', 'RUNNING', 'DONE', 'FAILED'].includes(job.status)) {
    return job;
  }
  const now = new Date();
  const changed = await prisma.job.updateMany({
    where: { id: job.id, expiresAt: { lte: now }, status: { in: ['QUEUED', 'RUNNING', 'DONE', 'FAILED'] } },
    data: { status: 'EXPIRED', outputKey: null, errorCode: null },
  });
  if (changed.count) {
    await Promise.all([deleteObject(job.inputKey), deleteObject(job.outputKey)]);
    return { ...job, status: 'EXPIRED' as const, outputKey: null, errorCode: null };
  }
  return prisma.job.findUnique({ where: { id: job.id } });
}

async function authorizedJob(id: string, request: FastifyRequest, reply: FastifyReply) {
  const supplied = request.headers['x-job-token'];
  const job = await prisma.job.findUnique({ where: { id } });
  if (!job || typeof supplied !== 'string' || !tokenMatches(supplied, job.tokenHash)) {
    await reply.code(404).send({ error: 'JOB_NOT_FOUND' });
    return null;
  }
  const current = await expireIfDue(job);
  if (!current) {
    await reply.code(404).send({ error: 'JOB_NOT_FOUND' });
    return null;
  }
  return current;
}

function mediaTypeIsPdf(bytes: Buffer): boolean {
  return bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'));
}

app.get('/health', async (_request, reply) => {
  await prisma.$queryRaw`SELECT 1`;
  await redis.ping();
  await s3.send(new GetObjectCommand({ Bucket: bucketName, Key: '__healthcheck_missing__' })).catch((error: unknown) => {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 404 && status !== 403) throw error;
  });
  return reply.send({ status: 'ok' });
});

app.post('/v1/jobs', {
  config: { rateLimit: { max: 200, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const t = request.headers["x-order-token"];
  if (typeof t !== "string") return reply.code(402).send({ error: "PAYMENT_REQUIRED" });
  const paid = (await prisma.order.findMany({ where: { status: "PAID", expiresAt: { gt: new Date() } } })).find(o => o.tokenHash && tokenMatches(t, o.tokenHash));
  if (!paid) return reply.code(402).send({ error: "PAYMENT_REQUIRED" });
  if (paid.usedFiles >= paid.maxFiles) return reply.code(402).send({ error: "QUOTA_EXHAUSTED" });
  await prisma.order.update({ where: { id: paid.id }, data: { usedFiles: { increment: 1 } } });
  const upload = await request.file();
  if (!upload) return reply.code(400).send({ error: 'FILE_REQUIRED' });
  const bytes = await upload.toBuffer();
  if (bytes.length > MAX_FILE_BYTES) return reply.code(413).send({ error: 'FILE_TOO_LARGE' });
  if (bytes.length === 0) return reply.code(400).send({ error: 'EMPTY_FILE' });
  if (!mediaTypeIsPdf(bytes)) return reply.code(415).send({ error: 'INVALID_PDF' });

  const id = crypto.randomUUID();
  const token = newJobToken();
  const inputKey = `input/${id}.pdf`;
  const outputName = safePdfName(upload.filename);
  const expiresAt = new Date(Date.now() + JOB_TTL_SECONDS * 1000);
  await storePdf(inputKey, bytes);
  try {
    const job = await prisma.job.create({
      data: { id, tokenHash: hashJobToken(token), inputKey, outputName, inputBytes: bytes.length, expiresAt },
    });
    await queue.add('compress-pdf', { jobId: id }, {
      jobId: id,
      attempts: 3,
      backoff: { type: 'exponential', delay: 500 },
      removeOnComplete: true,
      removeOnFail: true,
    });
    return reply.code(202).send({ id: job.id, token, status: job.status.toLowerCase(), expiresAt: job.expiresAt.toISOString() });
  } catch (error) {
    await deleteObject(inputKey);
    await prisma.job.deleteMany({ where: { id } });
    throw error;
  }
});

app.get<{ Params: { id: string } }>('/v1/jobs/:id', {
  config: { rateLimit: { max: 20_000, timeWindow: '1 minute' } },
}, async (request, reply) => {
  const job = await authorizedJob(request.params.id, request, reply);
  if (!job) return;
  let downloadUrl: string | undefined;
  if (job.status === 'DONE' && job.outputKey) {
    const expires = Math.floor(Date.now() / 1000) + 60;
    const signature = signDownload(job.id, expires, DOWNLOAD_SECRET);
    downloadUrl = `/v1/jobs/${job.id}/download?expires=${expires}&sig=${signature}`;
  }
  return reply.send({
    id: job.id,
    status: job.status.toLowerCase(),
    errorCode: job.errorCode ?? undefined,
    inputBytes: job.inputBytes,
    outputName: job.outputName,
    expiresAt: job.expiresAt.toISOString(),
    durationMs: job.status === 'DONE' ? Math.max(0, Date.now() - job.createdAt.getTime()) : undefined,
    processingMs: job.processingMs ?? undefined,
    downloadUrl: downloadUrl ? `${PUBLIC_API_URL}${downloadUrl}` : undefined,
  });
});

app.get<{ Params: { id: string }; Querystring: { expires: string; sig: string } }>('/v1/jobs/:id/download', async (request, reply) => {
  const expires = Number(request.query.expires);
  if (!validDownloadSignature(request.params.id, expires, request.query.sig ?? '', DOWNLOAD_SECRET)) {
    return reply.code(403).send({ error: 'DOWNLOAD_LINK_EXPIRED' });
  }
  const job = await prisma.job.findUnique({ where: { id: request.params.id } });
  const current = await expireIfDue(job);
  if (!current || current.status !== 'DONE' || !current.outputKey) return reply.code(404).send({ error: 'JOB_NOT_READY' });
  const object = await s3.send(new GetObjectCommand({ Bucket: bucketName, Key: current.outputKey }));
  reply.header('content-type', 'application/pdf');
  reply.header('content-disposition', `attachment; filename="${current.outputName.replace(/"/g, '')}"`);
  reply.header('cache-control', 'private, no-store');
  return reply.send(object.Body as NodeJS.ReadableStream);
});

app.delete<{ Params: { id: string } }>('/v1/jobs/:id', async (request, reply) => {
  const job = await authorizedJob(request.params.id, request, reply);
  if (!job) return;
  await prisma.job.update({ where: { id: job.id }, data: { status: 'DELETED', outputKey: null, errorCode: null } });
  await Promise.all([deleteObject(job.inputKey), deleteObject(job.outputKey)]);
  const queued = await queue.getJob(job.id);
  if (queued && await queued.getState() === 'waiting') await queued.remove();
  return reply.code(204).send();
});

async function expireJobs(): Promise<void> {
  const expired = await prisma.job.findMany({
    where: { expiresAt: { lte: new Date() }, status: { in: ['QUEUED', 'RUNNING', 'DONE', 'FAILED'] } },
    select: { id: true, inputKey: true, outputKey: true },
    take: 100,
  });
  for (const job of expired) {
    const changed = await prisma.job.updateMany({
      where: { id: job.id, expiresAt: { lte: new Date() }, status: { in: ['QUEUED', 'RUNNING', 'DONE', 'FAILED'] } },
      data: { status: 'EXPIRED', outputKey: null, errorCode: null },
    });
    if (changed.count) await Promise.all([deleteObject(job.inputKey), deleteObject(job.outputKey)]);
  }
}

registerPayments(app, prisma);
await ensureBucket();
await app.listen({ port: Number(process.env.PORT ?? 4000), host: '0.0.0.0' });
const cleanupInterval = setInterval(() => {
  void expireJobs().catch((error: unknown) => app.log.error({ err: error }, 'expiry cleanup failed'));
}, Number(process.env.CLEANUP_INTERVAL_MS ?? 60_000));
void expireJobs().catch((error: unknown) => app.log.error({ err: error }, 'initial expiry cleanup failed'));

async function shutdown() {
  clearInterval(cleanupInterval);
  await app.close();
  await queue.close();
  await redis.quit();
  await prisma.$disconnect();
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
