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

/** Elige un modelo Gemini de texto vigente: estable primero, luego preview; más reciente primero. */
export function selectFlashModel(names: string[]): string | null {
  const usable = names
    .map((n) => n.replace(/^models\//, ''))
    .filter((n) => /^gemini-\d/.test(n) && !/(embedding|imagen|image|tts|audio|vision-only|robotics|computer-use)/i.test(n));
  if (!usable.length) return null;
  const rank = (name: string): [number, number, number, string] => {
    const m = /^gemini-(\d+)(?:\.(\d+))?/.exec(name);
    const major = m ? Number(m[1]) : 0;
    const minor = m?.[2] ? Number(m[2]) : 0;
    const previewPenalty = /preview|exp/i.test(name) ? 1 : 0;
    return [previewPenalty, -major, -minor, name.includes('flash') ? `0:${name}` : `1:${name}`];
  };
  return usable.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < 4; i += 1) {
      if (ra[i] < rb[i]) return -1;
      if (ra[i] > rb[i]) return 1;
    }
    return 0;
  })[0];
}

export async function checkGemini(): Promise<CheckResult> {
  const key = (process.env.GEMINI_API_KEY ?? process.env.GEMINI_KEY ?? '').trim();
  if (!key) return { ok: false, configured: false, detail: 'GEMINI_API_KEY no configurada' };
  if (geminiCache && Date.now() - geminiCache.at < GEMINI_CACHE_MS) return geminiCache.result;

  const configured = (process.env.GEMINI_MODEL ?? '').trim().replace(/^models\//, '');
  const start = Date.now();
  let result: CheckResult;
  try {
    // Lista modelos disponibles para la clave: no depende de un ID fijo que Google pueda retirar.
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      result = { ok: false, configured: true, ms: Date.now() - start, detail: `HTTP_${res.status}` };
    } else {
      const data = (await res.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
      const available = new Set(
        (data.models ?? [])
          .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
          .map((m) => String(m.name ?? '').replace(/^models\//, '')),
      );
      const picked = configured && available.has(configured) ? configured : selectFlashModel([...available]);
      result = picked
        ? { ok: true, configured: true, ms: Date.now() - start, detail: configured && configured !== picked ? `${picked} (fallback de ${configured})` : picked }
        : { ok: false, configured: true, ms: Date.now() - start, detail: 'SIN_MODELO_GENERATECONTENT' };
    }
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
