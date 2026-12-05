import type { Order } from '@prisma/client';
import { PRODUCTS, formatClp, formatUsd } from './catalog';

const BREVO_API = 'https://api.brevo.com/v3/smtp/email';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function opsEmail(): string {
  return (process.env.ALERT_EMAIL ?? process.env.OPS_EMAIL ?? '').trim();
}

export function supportEmail(): string {
  return (process.env.SUPPORT_EMAIL ?? process.env.SENDER_EMAIL ?? '').trim();
}

export async function sendOpsAlert(subject: string, text: string, html?: string): Promise<boolean> {
  const apiKey = (process.env.BREVO_API_KEY ?? '').trim();
  const to = opsEmail();
  const from = (process.env.SENDER_EMAIL ?? '').trim();
  if (!apiKey || !to || !from) return false;
  try {
    const res = await fetch(BREVO_API, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: process.env.SENDER_NAME ?? 'MIDAS Ops', email: from },
        to: [{ email: to }],
        subject: subject.slice(0, 140),
        textContent: text.slice(0, 8000),
        ...(html ? { htmlContent: html.slice(0, 16000) } : {}),
      }),
      signal: AbortSignal.timeout(6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notifyOrderEvent(
  order: Order,
  event: 'PAID' | 'REVIEW' | 'BRIEF',
): Promise<boolean> {
  const product = PRODUCTS[order.plan];
  const title = product?.title ?? order.plan;
  const usd = formatUsd((order.priceUsd || (product?.usd ?? 0)) * 100);
  const clp = formatClp(order.priceClp);
  const base = (process.env.PUBLIC_BASE_URL ?? 'https://midas-tech.duckdns.org').replace(/\/+$/, '');
  const lines = [
    `Orden: ${order.publicRef}`,
    `Servicio: ${title} (${order.plan})`,
    `Monto: ${usd} / ${clp}`,
    `Proveedor: ${order.provider ?? '-'}`,
    `Estado: ${order.status}`,
    `Email cliente: ${order.customerEmail ?? '-'}`,
    `Comprobante / txid: ${order.payerRef ?? '-'}`,
    ...(order.leadId ? [`Lead origen: #${order.leadId}${order.variant ? ` (variante ${order.variant})` : ''}`] : []),
    ...(order.brief ? ['', 'Brief del cliente:', order.brief] : []),
    '',
    `Ver pedido: ${base}/?ref=${order.publicRef}`,
  ];
  const prefixes = { PAID: 'PAGO CONFIRMADO', REVIEW: 'COMPROBANTE A VERIFICAR', BRIEF: 'BRIEF RECIBIDO' } as const;
  const subject = `[MIDAS] ${prefixes[event]} · ${order.publicRef} · ${title}`;
  const html = `<pre style="font:14px/1.5 ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(lines.join('\n'))}</pre>`;
  return sendOpsAlert(subject, lines.join('\n'), html);
}
