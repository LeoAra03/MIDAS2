import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { hashJobToken, tokenMatches } from './auth';

const MP = 'https://api.mercadopago.com';
const TOKEN = process.env.MP_ACCESS_TOKEN!;
const SECRET = process.env.MP_SIGNATURE_SECRET ?? '';
const BASE = process.env.PUBLIC_BASE_URL!;
export const PLANS = {
  suelto: { maxFiles: 20, priceClp: 4990, title: '20 PDF' },
  lote: { maxFiles: 100, priceClp: 9990, title: '100 PDF' },
  express: { maxFiles: 100, priceClp: 14990, title: 'VIP' },
  diagnostico: { maxFiles: 1, priceClp: 120000, title: 'Diagnóstico Seguridad & Ley 21.719' },
  agente: { maxFiles: 1, priceClp: 350000, title: 'Agente IA Operativo (MIDAS Labs)' },
} as const;

function orderToken(id: string, ref: string) {
  const sec = process.env.DOWNLOAD_SIGNING_SECRET!;
  return crypto.createHmac('sha256', sec)
    .update(`order:${id}:${ref}`).digest('base64url');
}
export function registerPayments(
  app: FastifyInstance,
  prisma: PrismaClient
) {
  app.post<{ Body: { plan: keyof typeof PLANS; coupon?: string } }>(
    '/v1/orders',
    async (req, reply) => {
      const plan = PLANS[req.body?.plan];
      if (!plan) return reply.code(400).send({ error: 'PLAN' });
      const o = await prisma.order.create({
        data: {
          publicRef: crypto.randomBytes(16).toString('hex'),
          plan: req.body.plan,
          maxFiles: (process.env.TEST_PROMO_CODE && req.body?.coupon === process.env.TEST_PROMO_CODE) ? 2 : plan.maxFiles,
          priceClp: (process.env.TEST_PROMO_CODE && req.body?.coupon === process.env.TEST_PROMO_CODE) ? Number(process.env.TEST_PROMO_CLP || 100) : plan.priceClp,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      const res = await fetch(`${MP}/checkout/preferences`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          items: [{
            id: o.plan, title: plan.title, quantity: 1,
            currency_id: 'CLP', unit_price: o.priceClp,
          }],
          external_reference: o.id,
          notification_url: `${BASE}/v1/webhooks/mp`,
          back_urls: {
            success: `${BASE}/?ref=${o.publicRef}`,
            pending: `${BASE}/?ref=${o.publicRef}`,
            failure: BASE,
          },
          auto_return: 'approved',
        }),
      });
      const p = (await res.json()) as {
        id?: string;
        init_point?: string;
      };
      if (!res.ok || !p.init_point) {
        return reply.code(502).send({ error: 'MP_ERR' });
      }
      await prisma.order.update({
        where: { id: o.id },
        data: { mpPreferenceId: p.id ?? null },
      });
      return {
        orderId: o.id,
        publicRef: o.publicRef,
        initPoint: p.init_point,
      };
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
