import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { hashJobToken, tokenMatches } from './auth';

const MP = 'https://api.mercadopago.com';
const TOKEN = process.env.MP_ACCESS_TOKEN ?? '';
const SECRET = process.env.MP_SIGNATURE_SECRET ?? '';
const BASE = process.env.PUBLIC_BASE_URL ?? '';
export const PRODUCTS = {
  p05: { usd: 5, clp: 4990, maxFiles: 20, title: 'Pack Compresión PDF (20 documentos)' },
  p29: { usd: 29, clp: 27990, maxFiles: 1, title: 'Auditoría Express de Flujo (24 h)' },
  p49: { usd: 49, clp: 46990, maxFiles: 1, title: 'Landing de una Sección' },
  p79: { usd: 79, clp: 75990, maxFiles: 1, title: 'Automatización Simple (n8n/Make)' },
  p120: { usd: 120, clp: 115000, maxFiles: 1, title: 'Diagnóstico Técnico 48 h (6 puntos)' },
  p190: { usd: 190, clp: 182000, maxFiles: 1, title: 'Agente de Atención WhatsApp/Telegram' },
  p350: { usd: 350, clp: 335000, maxFiles: 1, title: 'Implementación de Agente Completa' },
  p450: { usd: 450, clp: 431000, maxFiles: 1, title: 'Scraping + Pipeline de Datos' },
  p690: { usd: 690, clp: 661000, maxFiles: 1, title: 'Sistema Completo (web + pagos + agente)' },
} as const;
export const PLANS = PRODUCTS;
export type ProductKey = keyof typeof PRODUCTS;
const ALIAS: Record<string, ProductKey> = { suelto:'p05', lote:'p29', express:'p79', diagnostico:'p120', agente:'p350' };
function orderToken(id: string, ref: string) {
  const sec = process.env.DOWNLOAD_SIGNING_SECRET!;
  return crypto.createHmac('sha256', sec).update(`order:${id}:${ref}`).digest('base64url');
}
function paypalFor(k: string) {
  return process.env[`PAYPAL_${k.toUpperCase()}`] || process.env.PAYPAL_DEFAULT || '';
}
export function registerPayments(app: FastifyInstance, prisma: PrismaClient) {
  app.post<{ Body: { product?: string; plan?: string; provider?: string; coupon?: string } }>(
    '/v1/orders',
    async (req, reply) => {
      const raw = req.body?.product ?? req.body?.plan ?? '';
      const key = (ALIAS[raw] ?? raw) as ProductKey;
      const prod = PRODUCTS[key];
      if (!prod) return reply.code(400).send({ error: 'PLAN' });
      const provider = req.body?.provider ?? 'paypal';
      const promo = !!process.env.TEST_PROMO_CODE && req.body?.coupon === process.env.TEST_PROMO_CODE;
      const o = await prisma.order.create({
        data: {
          publicRef: crypto.randomBytes(16).toString('hex'),
          plan: key,
          maxFiles: promo ? 2 : prod.maxFiles,
          priceClp: promo ? Number(process.env.TEST_PROMO_CLP || 100) : prod.clp,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      const code = o.publicRef.slice(0, 8).toUpperCase();
      const base = { orderId: o.id, publicRef: o.publicRef, code, provider, usd: prod.usd, title: prod.title };
      if (provider === 'paypal') {
        const url = paypalFor(key);
        if (!url) return reply.code(502).send({ error: 'PAYPAL_ERR' });
        return { ...base, url };
      }
      if (provider === 'usdt') {
        const address = process.env.USDT_ADDRESS || '';
        if (!address || address === 'CAMBIAR') return reply.code(502).send({ error: 'USDT_ERR' });
        return { ...base, url: '', address, memo: code };
      }
      const res = await fetch(`${MP}/checkout/preferences`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ id: key, title: prod.title, quantity: 1, currency_id: 'CLP', unit_price: o.priceClp }],
          external_reference: o.id,
          notification_url: `${BASE}/v1/webhooks/mp`,
          back_urls: { success: `${BASE}/?ref=${o.publicRef}`, pending: `${BASE}/?ref=${o.publicRef}`, failure: BASE },
          auto_return: 'approved',
        }),
      });
      const p = (await res.json()) as { id?: string; init_point?: string };
      if (!res.ok || !p.init_point) return reply.code(502).send({ error: 'MP_ERR' });
      await prisma.order.update({ where: { id: o.id }, data: { mpPreferenceId: p.id ?? null } });
      return { ...base, url: p.init_point };
    }
  );
  app.get<{ Querystring: { ref?: string } }>(
    '/v1/orders/status',
    async (req, reply) => {
      const ref = req.query.ref;
      if (!ref) return reply.code(400).send({ error: 'REF' });
      const o = await prisma.order.findUnique({
        where: { publicRef: ref },
      });
      if (!o) return reply.code(404).send({ error: '404' });
      if (o.status !== 'PAID') return { status: 'pending' };
      if (o.expiresAt <= new Date()) return { status: 'expired' };
      const token = orderToken(o.id, o.publicRef);
      if (!o.tokenHash || !tokenMatches(token, o.tokenHash)) {
        return reply.code(500).send({ error: 'TOKEN' });
      }
      return {
        status: 'paid',
        token,
        remaining: Math.max(0, o.maxFiles - o.usedFiles),
      };
    }
  );
  app.post('/v1/webhooks/mp', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, any>;
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const pid = b.data?.id ?? q['data.id'] ?? b.id ?? q.id;
    const topic = b.type ?? b.topic ?? q.topic;
    if (!pid || (topic && topic !== 'payment')) {
      return reply.code(200).send();
    }
    const sig = String(req.headers['x-signature'] ?? '');
    const pts = Object.fromEntries(
      sig.split(',').map((s) => s.trim().split('='))
    );
    const rid = req.headers['x-request-id'] ?? '';
    const msg = `id:${String(pid).toLowerCase()};request-id:${rid};ts:${pts.ts};`;
    const h = crypto.createHmac('sha256', SECRET)
      .update(msg).digest('hex');
    if (SECRET && (!pts.ts || !pts.v1 || h !== pts.v1)) {
      return reply.code(401).send();
    }
    const r = await fetch(
      `${MP}/v1/payments/${encodeURIComponent(String(pid))}`,
      { headers: { Authorization: `Bearer ${TOKEN}` } }
    );
    if (!r.ok) return reply.code(200).send();
    const pay = (await r.json()) as Record<string, any>;
    if (pay.status !== 'approved' || !pay.external_reference) {
      return reply.code(200).send();
    }
    const dup = await prisma.order.findUnique({
      where: { mpPaymentId: String(pay.id) },
    });
    if (dup) return reply.code(200).send();
    const o = await prisma.order.findUnique({
      where: { id: String(pay.external_reference) },
    });
    const amt = Number(pay.transaction_amount ?? 0);
    if (o && o.status !== 'PAID' && amt >= o.priceClp) {
      await prisma.order.update({
        where: { id: o.id },
        data: {
          status: 'PAID',
          paidAt: new Date(),
          mpPaymentId: String(pay.id),
          tokenHash: hashJobToken(orderToken(o.id, o.publicRef)),
        },
      });
    }
    return reply.code(200).send();
  });
}
