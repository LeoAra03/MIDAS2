import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';

const MP = 'https://api.mercadopago.com';
const TOKEN = process.env.MP_ACCESS_TOKEN ?? '';
const SECRET = process.env.MP_SIGNATURE_SECRET ?? '';
const BASE = process.env.PUBLIC_BASE_URL ?? '';
const ALIAS: Record<string,string> = { suelto:'p05', lote:'p29', express:'p79', diagnostico:'p120', agente:'p350' };
const PP_DEF = process.env.PAYPAL_DEFAULT ?? '';
const USDT = process.env.USDT_ADDRESS ?? '';

export function orderToken(id: string, ref: string) {
  return crypto.createHmac('sha256', SECRET || 'midas').update(`${id}:${ref}`).digest('hex');
}
export const PRODUCTS: Record<string, { usd: number; clp: number; maxFiles: number; title: string }> = {
  p05: { usd: 5, clp: 4990, maxFiles: 20, title: 'Pack Compresión PDF (20 documentos)' },
  p29: { usd: 29, clp: 27990, maxFiles: 1, title: 'Auditoría Express de Flujo (24 h)' },
  p49: { usd: 49, clp: 46990, maxFiles: 1, title: 'Landing de una Sección' },
  p79: { usd: 79, clp: 75990, maxFiles: 1, title: 'Automatización Simple (n8n/Make)' },
  p120: { usd: 120, clp: 115000, maxFiles: 1, title: 'Diagnóstico Técnico 48 h (6 puntos)' },
  p190: { usd: 190, clp: 182000, maxFiles: 1, title: 'Agente de Atención WhatsApp/Telegram' },
  p350: { usd: 350, clp: 335000, maxFiles: 1, title: 'Implementación de Agente Completa' },
  p450: { usd: 450, clp: 430000, maxFiles: 1, title: 'Scraping y Pipeline de Datos' },
  p690: { usd: 690, clp: 660000, maxFiles: 1, title: 'Sistema Completo: web + pagos + agente' },
};
export function registerPayments(app: FastifyInstance, prisma: PrismaClient) {
  app.post<{ Body: { plan?: string; provider?: string } }>('/v1/orders', async (req, reply) => {
    let k = String(req.body?.plan ?? 'p120').toLowerCase();
    k = ALIAS[k] ?? k;
    const prov = String(req.body?.provider ?? 'paypal').toLowerCase();
    const prod = PRODUCTS[k];
    if (!prod) return reply.code(400).send({ error: 'PLAN' });
    const ref = `MD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    await prisma.order.create({ data: { publicRef: ref, plan: k, maxFiles: prod.maxFiles, priceClp: prod.clp, expiresAt: new Date(Date.now() + 7 * 864e5) } });
    if (prov === 'usdt') return { ref, provider: 'usdt', usdt: { address: USDT, memo: ref, usd: prod.usd } };
    if (prov === 'paypal') return { ref, provider: 'paypal', init_point: process.env[`PAYPAL_${k.toUpperCase()}`] || PP_DEF, usd: prod.usd };
    const r = await fetch(`${MP}/checkout/preferences`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ title: prod.title, quantity: 1, currency_id: 'CLP', unit_price: prod.clp }], external_reference: ref, back_urls: { success: `${BASE}/?ref=${ref}`, failure: `${BASE}/?ref=${ref}`, pending: `${BASE}/?ref=${ref}` }, auto_return: 'approved', notification_url: `${BASE}/v1/webhooks/mp` }) });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok || !d.init_point) return reply.code(502).send({ error: 'MP' });
    return { ref, provider: 'mp', init_point: d.init_point };
  });
}
