import { HeadBucketCommand } from '@aws-sdk/client-s3';
import type { PrismaClient } from '@prisma/client';
import type IORedis from 'ioredis';
import { bucketName, s3 } from './storage';

const GEMINI_CACHE_MS = Number(process.env.HEALTH_GEMINI_CACHE_MS ?? 60_000);
let geminiCache: { at: number; result: CheckResult } | null = null;

export interface CheckResult {
  ok: boolean;
  configured?: boolean;
  ms?: number;
  detail?: string;
}

async function timed(fn: () => Promise<void>): Promise<CheckResult> {
  const start = Date.now();
  try {
    await fn();
    return { ok: true, ms: Date.now() - start };
  } catch (error) {
    return { ok: false, ms: Date.now() - start, detail: error instanceof Error ? error.name : 'ERROR' };
  }
}

export function resetHealthCache(): void {
  geminiCache = null;
}

export async function checkGemini(): Promise<CheckResult> {
  const key = (process.env.GEMINI_API_KEY ?? process.env.GEMINI_KEY ?? '').trim();
  if (!key) return { ok: false, configured: false, detail: 'GEMINI_API_KEY no configurada' };
  if (geminiCache && Date.now() - geminiCache.at < GEMINI_CACHE_MS) return geminiCache.result;

  const model = (process.env.GEMINI_MODEL ?? 'gemini-3.8-flash').trim();
  const start = Date.now();
  let result: CheckResult;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(4000),
    });
    result = res.ok
      ? { ok: true, configured: true, ms: Date.now() - start, detail: model }
      : { ok: false, configured: true, ms: Date.now() - start, detail: `HTTP_${res.status}:${model}` };
  } catch (error) {
    result = { ok: false, configured: true, ms: Date.now() - start, detail: error instanceof Error ? error.name : 'TIMEOUT' };
  }
  geminiCache = { at: Date.now(), result };
  return result;
}

export async function buildHealth(prisma: PrismaClient, redis: IORedis) {
  const [db, redisCheck, storage, gemini] = await Promise.all([
    timed(async () => { await prisma.$queryRaw`SELECT 1`; }),
    timed(async () => { await redis.ping(); }),
    timed(async () => { await s3.send(new HeadBucketCommand({ Bucket: bucketName })); }),
    checkGemini(),
  ]);
  const coreOk = db.ok && redisCheck.ok && storage.ok;
  const strictLlm = process.env.HEALTH_STRICT_LLM === '1';
  const healthy = coreOk && (!strictLlm || gemini.ok);
  const degraded: string[] = [];
  if (!gemini.ok) degraded.push('gemini');
  return {
    healthy,
    body: {
      status: healthy ? (degraded.length ? 'degraded' : 'ok') : 'down',
      time: new Date().toISOString(),
      degraded,
      checks: { postgres: db, redis: redisCheck, s3: storage, gemini },
    },
  };
}
