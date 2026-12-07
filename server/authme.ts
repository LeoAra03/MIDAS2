import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Order, PrismaClient } from '@prisma/client';
import { hashJobToken } from './auth';
import { effectiveOrderUsd, resolvePlan } from './catalog';
import { hashPassword, normalizeRef, verifyPassword } from './password';
import { orderAccessToken } from './payments';
import { deleteObject } from './storage';

const EMAIL_RE = /^[^\s@]{1,80}@[^\s@]{1,120}\.[^\s@]{2,}$/;
const REF_RE = /^MD-[A-Z0-9]{6,16}-[A-F0-9]{4,8}$/;
const ACTIVE = ['PAID', 'REVIEW'];

function payload(order: Order) {
  const product = resolvePlan(order.plan);
  return {
    ok: true,
    ref: order.publicRef,
    order: order.publicRef,
    email: order.authEmail ?? order.customerEmail ?? '',
    plan: order.plan,
    title: product?.title ?? order.plan,
    usd: effectiveOrderUsd(order.plan, order.priceUsd),
    status: order.status.toLowerCase(),
    expiresAt: order.expiresAt.toISOString(),
    ttl: Math.max(0, order.expiresAt.getTime() - Date.now()),
    remaining: Math.max(0, order.maxFiles - order.usedFiles),
    token: orderAccessToken(order),
  };
}

async function orderFromToken(prisma: PrismaClient, request: FastifyRequest): Promise<Order | null> {
  const raw = request.headers['x-order-token'];
  if (typeof raw !== 'string' || !raw) return null;
  const order = await prisma.order.findUnique({ where: { tokenHash: hashJobToken(raw) } });
  if (!order || !ACTIVE.includes(order.status)) return null;
  return order;
}

type ActivateBody = { ref?: string; order?: string; email?: string; password?: string };
type LoginBody = { email?: string; password?: string; code?: string };

export function registerAuthMe(app: FastifyInstance, prisma: PrismaClient): void {
  const activate = async (req: FastifyRequest<{ Body: ActivateBody }>, reply: FastifyReply) => {
    const body = req.body ?? {};
    const ref = normalizeRef(body.ref ?? body.order);
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (!REF_RE.test(ref)) return reply.code(400).send({ error: 'INVALID_REF' });
    if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'EMAIL_INVALID' });
    if (password.length < 8) return reply.code(400).send({ error: 'PASSWORD_SHORT', message: 'Mínimo 8 caracteres.' });

    const order = await prisma.order.findUnique({ where: { publicRef: ref } });
    if (!order) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' });
    if (!ACTIVE.includes(order.status)) {
      return reply.code(409).send({ error: 'ORDER_NOT_PAID', message: 'La orden todavía no está verificada.' });
    }
    if (order.authEmail && order.authEmail !== email) return reply.code(409).send({ error: 'EMAIL_TAKEN' });

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: {
        authEmail: email,
        passwordHash: hashPassword(password),
        customerEmail: order.customerEmail ?? email,
        activatedAt: order.activatedAt ?? new Date(),
      },
    });
    return reply.code(201).send(payload(updated));
  };

  const login = async (req: FastifyRequest<{ Body: LoginBody }>, reply: FastifyReply) => {
    const body = req.body ?? {};
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const code = String(body.code ?? '').trim();
    if (!EMAIL_RE.test(email) || password.length < 8) return reply.code(400).send({ error: 'CREDENTIALS_INVALID' });
    if (code && !/^\d{6}$/.test(code)) return reply.code(400).send({ error: 'CODE_INVALID' });

    const order = await prisma.order.findFirst({
      where: { authEmail: email, status: { in: ACTIVE } },
      orderBy: { createdAt: 'desc' },
    });
    if (!order || !verifyPassword(password, order.passwordHash)) {
      return reply.code(401).send({ error: 'CREDENTIALS_INVALID', message: 'Correo o contraseña incorrectos.' });
    }
    if (order.expiresAt <= new Date()) return reply.code(410).send({ error: 'VAULT_EXPIRED' });
    return payload(order);
  };

  const session = async (req: FastifyRequest, reply: FastifyReply) => {
    const order = await orderFromToken(prisma, req);
    if (!order) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    return payload(order);
  };

  const purge = async (req: FastifyRequest, reply: FastifyReply) => {
    const order = await orderFromToken(prisma, req);
    if (!order) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    const jobs = await prisma.job.findMany({
      where: { orderId: order.id, status: { not: 'DELETED' } },
      select: { id: true, inputKey: true, outputKey: true },
    });
    for (const job of jobs) {
      await prisma.job.updateMany({ where: { id: job.id }, data: { status: 'DELETED', outputKey: null } });
      await Promise.all([deleteObject(job.inputKey), deleteObject(job.outputKey)]);
    }
    await prisma.order.update({ where: { id: order.id }, data: { expiresAt: new Date() } });
    return { ok: true, purged: jobs.length };
  };

  for (const base of ['/v1/auth', '/api/auth']) {
    app.post(`${base}/activate`, { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, activate);
    app.post(`${base}/login`, { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, login);
    app.get(`${base}/session`, { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, session);
    app.post(`${base}/purge`, { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, purge);
  }
}
