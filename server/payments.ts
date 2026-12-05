import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Order, PrismaClient } from '@prisma/client';
import { PRODUCTS, formatClp, formatUsd, quoteOrder, resolvePlan } from './catalog';
import { hashJobToken } from './auth';
import { notifyOrderEvent, opsEmail, supportEmail } from './notify';

const MP_API = 'https://api.mercadopago.com';
const EMAIL_RE = /^[^\s@]{1,80}@[^\s@]{1,120}\.[^\s@]{2,}$/;
// Acepta referencias históricas de 4 hex y las nuevas de 6 hex (24 bits aleatorios).
const REF_RE = /^MD-[A-Z0-9]{6,16}-[A-F0-9]{4,8}$/;

export function newOrderRef(now = Date.now()): string {
  return `MD-${now.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function isValidOrderRef(ref: string): boolean {
  return REF_RE.test(ref.trim().toUpperCase());
}
const ORDER_TTL_SECONDS = Number(process.env.ORDER_TTL_SECONDS ?? 86400);

export function siteBase(): string {
  return (process.env.PUBLIC_BASE_URL ?? process.env.SITE_URL ?? 'https://midas-tech.duckdns.org').replace(/\/+$/, '');
}

function signingSecret(): string {
  return process.env.DOWNLOAD_SIGNING_SECRET ?? 'local-only-filekit-download-secret-change-this';
}

/**
 * Token de acceso determinista por orden: permite recuperar la sesión tras recargar
 * sin exponer otras órdenes (depende de DOWNLOAD_SIGNING_SECRET y del UUID interno).
 */
export function orderAccessToken(order: Pick<Order, 'id' | 'publicRef'>): string {
  return crypto.createHmac('sha256', signingSecret()).update(`midas-order:${order.id}:${order.publicRef}`).digest('base64url');
}

export function unsubscribeSignature(email: string): string {
  return crypto.createHmac('sha256', signingSecret()).update(`midas-unsub:${email.trim().toLowerCase()}`).digest('base64url');
}

export function verifyUnsubscribe(email: string, sig: string): boolean {
  if (!EMAIL_RE.test(email) || !sig) return false;
  const expected = Buffer.from(unsubscribeSignature(email));
  const actual = Buffer.from(sig);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/**
 * Verifica la firma x-signature de MercadoPago según la documentación oficial:
 * manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};` con HMAC-SHA256.
 */
export function verifyMpSignature(params: {
  xSignature?: string;
  xRequestId?: string;
  dataId?: string;
  secret?: string;
  nowMs?: number;
}): boolean {
  const secret = params.secret ?? '';
  if (!secret) return false;
  const header = params.xSignature ?? '';
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.trim().split('=') as [string, string]));
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) return false;
  const ageMs = Math.abs((params.nowMs ?? Date.now()) - Number(ts) * 1000);
  if (!Number.isFinite(ageMs) || ageMs > 5 * 60_000) return false;
  const manifest = `id:${(params.dataId ?? '').toLowerCase()};request-id:${params.xRequestId ?? ''};ts:${ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1.toLowerCase()));
}

interface MpPayment {
  id?: number;
  status?: string;
  external_reference?: string;
  transaction_amount?: number;
  currency_id?: string;
  payer?: { email?: string };
}

async function markOrderPaid(
  prisma: PrismaClient,
  ref: string,
  details: { provider: string; paymentId?: string; email?: string; minClp?: number },
): Promise<'PAID' | 'AMOUNT_MISMATCH' | 'NOT_FOUND'> {
  const order = await prisma.order.findUnique({ where: { publicRef: ref } });
  if (!order) return 'NOT_FOUND';
  if (typeof details.minClp === 'number' && order.priceClp > details.minClp + 1) return 'AMOUNT_MISMATCH';
  if (order.status === 'PAID') return 'PAID';
  if (details.paymentId) {
    const dup = await prisma.order.findUnique({ where: { mpPaymentId: details.paymentId } });
    if (dup && dup.id !== order.id) return 'PAID';
  }

  const product = PRODUCTS[order.plan];
  const ttlSeconds = product?.kind === 'pdf_pack' ? ORDER_TTL_SECONDS : 30 * 86400;
  const tokenHash = hashJobToken(orderAccessToken(order));
  const updated = await prisma.order.updateMany({
    where: { id: order.id, status: { not: 'PAID' } },
    data: {
      status: 'PAID',
      paidAt: new Date(),
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      tokenHash,
      provider: details.provider,
      ...(details.paymentId ? { mpPaymentId: details.paymentId } : {}),
      ...(details.email && !order.customerEmail ? { customerEmail: details.email } : {}),
    },
  });
  if (updated.count > 0) {
    const fresh = await prisma.order.findUnique({ where: { id: order.id } });
    if (fresh) {
      void notifyOrderEvent(fresh, 'PAID').then((sent) => {
        if (sent) return prisma.order.update({ where: { id: order.id }, data: { opsNotifiedAt: new Date() } }).then(() => undefined);
        return undefined;
      }).catch(() => undefined);
    }
    if (order.leadId) {
      await prisma.$executeRaw`
        UPDATE agt_leads SET status = 'converted', score = GREATEST(score, 100), replied_at = COALESCE(replied_at, now())
        WHERE id = ${order.leadId} AND status <> 'unsub'
      `.catch(() => undefined);
    }
  }
  return 'PAID';
}

async function handleMpNotification(req: FastifyRequest, prisma: PrismaClient) {
  const query = req.query as Record<string, unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const dataObj = (body.data ?? {}) as Record<string, unknown>;
  const rawId = String(query['data.id'] ?? dataObj.id ?? query.id ?? '').trim();
  const topic = String(query.topic ?? query.type ?? body.type ?? 'payment');
  if (topic !== 'payment' || !/^\d+$/.test(rawId)) return { received: true };

  const mpSecret = process.env.MP_SIGNATURE_SECRET ?? '';
  if (mpSecret) {
    const ok = verifyMpSignature({
      xSignature: req.headers['x-signature'] as string | undefined,
      xRequestId: req.headers['x-request-id'] as string | undefined,
      dataId: rawId,
      secret: mpSecret,
    });
    if (!ok) return { received: false, error: 'INVALID_SIGNATURE' };
  }

  const token = process.env.MP_ACCESS_TOKEN ?? '';
  if (!token) return { received: false, error: 'MP_NOT_CONFIGURED' };
  const res = await fetch(`${MP_API}/v1/payments/${encodeURIComponent(rawId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return { received: false, error: 'MP_FETCH_FAILED' };
  const payment = (await res.json()) as MpPayment;
  const ref = String(payment.external_reference ?? '').trim();
  if (!REF_RE.test(ref)) return { received: true };
  if (payment.status !== 'approved') return { received: true, status: payment.status };
  if (payment.currency_id && payment.currency_id !== 'CLP') return { received: false, error: 'CURRENCY_MISMATCH' };
  const result = await markOrderPaid(prisma, ref, {
    provider: 'mp',
    paymentId: String(payment.id ?? rawId),
    email: payment.payer?.email,
    minClp: Math.round(Number(payment.transaction_amount ?? 0)),
  });
  return { received: true, result };
}

function paypalEnvForPlan(planKey: string): string {
  // Nunca reutilizar el enlace de otro plan: un enlace fijo cobra exactamente su monto.
  return (process.env[`PAYPAL_${planKey.toUpperCase()}`] ?? '').trim();
}

export function paymentCapabilities() {
  const perPlan: Record<string, { paypal: boolean; mp: boolean; usdt: boolean }> = {};
  const hasMp = Boolean(process.env.MP_ACCESS_TOKEN);
  const hasUsdt = Boolean(process.env.USDT_ADDRESS);
  for (const key of Object.keys(PRODUCTS)) {
    perPlan[key] = { paypal: Boolean(paypalEnvForPlan(key)), mp: hasMp, usdt: hasUsdt };
  }
  return { supportEmail: supportEmail(), opsConfigured: Boolean(opsEmail()), siteUrl: siteBase(), plans: perPlan };
}

export function registerPayments(app: FastifyInstance, prisma: PrismaClient) {
  app.get('/v1/products', async () => ({
    products: Object.values(PRODUCTS),
    payments: paymentCapabilities(),
  }));

  app.get<{ Querystring: { ref?: string } }>('/v1/orders/status', {
    config: { rateLimit: { max: 90, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const ref = String(req.query.ref ?? '').trim().toUpperCase();
    if (!REF_RE.test(ref)) return reply.code(400).send({ error: 'INVALID_REF' });
    const order = await prisma.order.findUnique({ where: { publicRef: ref } });
    if (!order) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' });

    const now = new Date();
    if (order.status === 'PENDING' && order.expiresAt <= now) {
      await prisma.order.updateMany({ where: { id: order.id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
      order.status = 'EXPIRED';
    } else if (order.status === 'PAID' && order.expiresAt <= now) {
      order.status = 'EXPIRED';
    }
    const product = PRODUCTS[order.plan];
    const usdCents = (order.priceUsd || product?.usd || 0) * 100;
    const base = {
      ref: order.publicRef,
      plan: order.plan,
      title: product?.title ?? order.plan,
      kind: product?.kind ?? 'service',
      deliverables: product?.deliverables ?? [],
      slaHours: product?.slaHours ?? 48,
      totalUpfront: product?.totalUpfront ?? true,
      usd: usdCents / 100,
      usdLabel: formatUsd(usdCents),
      clp: order.priceClp,
      clpLabel: formatClp(order.priceClp),
      provider: order.provider,
      coupon: order.coupon,
      paidAt: order.paidAt?.toISOString() ?? null,
      expiresAt: order.expiresAt.toISOString(),
      maxFiles: order.maxFiles,
      remaining: Math.max(0, order.maxFiles - order.usedFiles),
      hasBrief: Boolean(order.brief),
      supportEmail: supportEmail(),
    };
    if (order.status === 'PAID') {
      return { ...base, status: 'paid', token: orderAccessToken(order) };
    }
    if (order.status === 'REVIEW') {
      return { ...base, status: 'review' };
    }
    if (order.status === 'EXPIRED') {
      return { ...base, status: 'expired' };
    }
    return { ...base, status: 'pending' };
  });

  app.post<{
    Body: { plan?: string; product?: string; provider?: string; coupon?: string; email?: string; o?: number | string; leadId?: number | string; v?: string; variant?: string };
  }>('/v1/orders', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const body = req.body ?? {};
    // Acepta tanto `plan` como `product` (el frontend histórico enviaba `product`).
    const product = resolvePlan(body.plan ?? body.product);
    if (!product) return reply.code(400).send({ error: 'PLAN' });
    const prov = String(body.provider ?? 'paypal').trim().toLowerCase();
    if (!['paypal', 'mp', 'usdt'].includes(prov)) return reply.code(400).send({ error: 'PROVIDER' });

    const { quote, error } = quoteOrder(product, body.coupon);
    if (!quote) return reply.code(400).send({ error: error ?? 'COUPON_INVALID' });
    if (quote.coupon && prov === 'paypal') {
      return reply.code(400).send({ error: 'COUPON_PAYPAL_FIXED_LINK', message: 'PayPal usa enlace de monto fijo; aplicá el cupón con MercadoPago o USDT.' });
    }

    const email = String(body.email ?? '').trim().toLowerCase();
    if (email && !EMAIL_RE.test(email)) return reply.code(400).send({ error: 'EMAIL_INVALID' });
    const leadRaw = Number(body.leadId ?? body.o);
    const leadId = Number.isInteger(leadRaw) && leadRaw > 0 && leadRaw < 10_000_000 ? leadRaw : null;
    const variant = String(body.variant ?? body.v ?? '').trim().slice(0, 16) || null;

    if (prov === 'paypal' && !paypalEnvForPlan(product.key)) {
      return reply.code(503).send({ error: 'PAYPAL_NOT_CONFIGURED', message: 'Este plan no tiene enlace PayPal verificado. Elegí MercadoPago o USDT.' });
    }
    if (prov === 'mp' && !process.env.MP_ACCESS_TOKEN) {
      return reply.code(503).send({ error: 'MP_NOT_CONFIGURED' });
    }
    if (prov === 'usdt' && !(process.env.USDT_ADDRESS ?? '').trim()) {
      return reply.code(503).send({ error: 'USDT_NOT_CONFIGURED' });
    }

    const ref = newOrderRef();
    const base = siteBase();
    const order = await prisma.order.create({
      data: {
        publicRef: ref,
        plan: product.key,
        maxFiles: product.maxFiles,
        priceClp: quote.clp,
        priceUsd: Math.round(quote.usdCents / 100),
        provider: prov,
        coupon: quote.coupon,
        customerEmail: email || null,
        leadId,
        variant,
        // 7 días para completar el pago; al pagarse un pack PDF pasa a regir la ventana de 24 h.
        expiresAt: new Date(Date.now() + 7 * 864e5),
      },
    });

    const summary = { ref, plan: product.key, title: product.title, usd: quote.usdCents / 100, clp: quote.clp, usdLabel: formatUsd(quote.usdCents), clpLabel: formatClp(quote.clp) };
    if (prov === 'usdt') {
      const address = (process.env.USDT_ADDRESS ?? '').trim();
      return reply.code(201).send({ ...summary, provider: 'usdt', address, memo: ref, usdt: { address, memo: ref, usd: summary.usd } });
    }
    if (prov === 'paypal') {
      const url = paypalEnvForPlan(product.key);
      return reply.code(201).send({ ...summary, provider: 'paypal', url, init_point: url, manualConfirmation: true });
    }

    const mpRes = await fetch(`${MP_API}/checkout/preferences`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': order.id,
      },
      body: JSON.stringify({
        items: [{
          id: product.key,
          title: product.title,
          quantity: 1,
          currency_id: 'CLP',
          unit_price: quote.clp,
        }],
        ...(email ? { payer: { email } } : {}),
        external_reference: ref,
        statement_descriptor: 'MIDAS TECH',
        back_urls: {
          success: `${base}/?ref=${ref}&provider=mp`,
          failure: `${base}/?ref=${ref}&provider=mp&cancelled=1`,
          pending: `${base}/?ref=${ref}&provider=mp`,
        },
        auto_return: 'approved',
        notification_url: `${base}/v1/webhooks/mp`,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const pref = (await mpRes.json().catch(() => ({}))) as { id?: string; init_point?: string };
    if (!mpRes.ok || !pref.init_point) {
      req.log.warn({ status: mpRes.status, ref }, 'mercadopago preference failed');
      return reply.code(502).send({ error: 'MP', ref });
    }
    if (pref.id) await prisma.order.update({ where: { id: order.id }, data: { mpPreferenceId: pref.id } });
    return reply.code(201).send({ ...summary, provider: 'mp', url: pref.init_point, init_point: pref.init_point });
  });

  app.post<{
    Body: { ref?: string; email?: string; brief?: string; payerRef?: string; website?: string };
  }>('/v1/orders/intake', {
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const body = req.body ?? {};
    const ref = String(body.ref ?? '').trim().toUpperCase();
    if (!REF_RE.test(ref)) return reply.code(400).send({ error: 'INVALID_REF' });
    const order = await prisma.order.findUnique({ where: { publicRef: ref } });
    if (!order) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' });

    const email = String(body.email ?? '').trim().toLowerCase();
    if (email && !EMAIL_RE.test(email)) return reply.code(400).send({ error: 'EMAIL_INVALID' });
    const payerRef = String(body.payerRef ?? '').trim().slice(0, 120);
    const website = String(body.website ?? '').trim().slice(0, 200);
    const brief = String(body.brief ?? '').trim().slice(0, 3000);
    const fullBrief = [website ? `Sitio / dominio: ${website}` : '', brief].filter(Boolean).join('\n\n').slice(0, 3200);

    if (!email && !order.customerEmail && (payerRef || fullBrief)) {
      return reply.code(400).send({ error: 'EMAIL_REQUIRED', message: 'Dejanos tu correo para vincular el pedido y enviarte la entrega.' });
    }

    const becomesReview = Boolean(payerRef) && order.status === 'PENDING' && ['usdt', 'paypal'].includes(order.provider ?? '');
    const updated = await prisma.order.update({
      where: { id: order.id },
      data: {
        ...(email ? { customerEmail: email } : {}),
        ...(payerRef ? { payerRef } : {}),
        ...(fullBrief ? { brief: fullBrief } : {}),
        ...(becomesReview ? { status: 'REVIEW' } : {}),
      },
    });

    if (becomesReview) {
      void notifyOrderEvent(updated, 'REVIEW').catch(() => undefined);
      return { ok: true, status: 'review' };
    }
    if (fullBrief) {
      void notifyOrderEvent(updated, 'BRIEF').catch(() => undefined);
    }
    return { ok: true, status: updated.status.toLowerCase() };
  });

  const mpHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const result = await handleMpNotification(req, prisma);
      if (result.received === false && result.error === 'INVALID_SIGNATURE') return reply.code(401).send(result);
      return reply.code(200).send(result);
    } catch (err) {
      req.log.error({ err }, 'mp webhook failed');
      return reply.code(200).send({ received: false });
    }
  };
  // Ruta canónica y alias histórico configurado en el panel de MercadoPago.
  for (const path of ['/v1/webhooks/mp', '/api/webhooks/mercadopago']) {
    app.post(path, { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, mpHandler);
    app.get(path, async () => ({ ok: true }));
  }

  // Endpoint autenticado para que operaciones active un pago PayPal/USDT verificado.
  app.post<{
    Body: { ref?: string; paymentId?: string };
  }>('/v1/ops/orders/activate', async (req, reply) => {
    const opsToken = process.env.OPS_TOKEN ?? '';
    const supplied = req.headers['x-ops-token'];
    if (!opsToken || typeof supplied !== 'string' || supplied.length !== opsToken.length ||
        !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(opsToken))) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }
    const ref = String(req.body?.ref ?? '').trim().toUpperCase();
    if (!REF_RE.test(ref)) return reply.code(400).send({ error: 'INVALID_REF' });
    const result = await markOrderPaid(prisma, ref, {
      provider: 'manual',
      paymentId: req.body?.paymentId ? `manual-${String(req.body.paymentId).slice(0, 80)}` : undefined,
    });
    if (result === 'NOT_FOUND') return reply.code(404).send({ error: 'ORDER_NOT_FOUND' });
    return { ok: true, status: result };
  });
}
