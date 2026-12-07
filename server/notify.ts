import type { Order } from '@prisma/client';
import { effectiveOrderUsd, formatClp, formatUsd, resolvePlan } from './catalog';
import { unsubscribeSignature } from './unsubscribe';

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

/** Dirección pública de soporte. Nunca expone SENDER_EMAIL si éste es un buzón privado. */
export function supportEmail(): string {
  return (process.env.SUPPORT_EMAIL ?? '').trim();
}

export function replyToEmail(): string {
  return (process.env.REPLY_TO ?? process.env.SUPPORT_EMAIL ?? '').trim();
}

function siteBase(): string {
  return (process.env.PUBLIC_BASE_URL ?? 'https://midas-tech.duckdns.org').replace(/\/+$/, '');
}

async function sendBrevo(payload: Record<string, unknown>): Promise<boolean> {
  const apiKey = (process.env.BREVO_API_KEY ?? '').trim();
  const from = (process.env.SENDER_EMAIL ?? '').trim();
  if (!apiKey || !from) return false;
  const replyTo = replyToEmail();
  try {
    const res = await fetch(BREVO_API, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: process.env.SENDER_NAME ?? 'MIDAS Technologies', email: from },
        ...(replyTo ? { replyTo: { email: replyTo } } : {}),
        ...payload,
      }),
      signal: AbortSignal.timeout(6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendOpsAlert(subject: string, text: string, html?: string): Promise<boolean> {
  const to = opsEmail();
  if (!to) return false;
  return sendBrevo({
    to: [{ email: to }],
    subject: subject.slice(0, 140),
    textContent: text.slice(0, 8000),
    ...(html ? { htmlContent: html.slice(0, 16000) } : {}),
  });
}

export interface DiagnosticSummary {
  bytes: number;
  pages: number;
  levels: Array<'ok' | 'warn' | 'bad'>;
  needsCompression: boolean;
}

export async function sendDiagnosticCopy(email: string, summary: DiagnosticSummary): Promise<boolean> {
  const mb = (summary.bytes / (1024 * 1024)).toFixed(2);
  const warns = summary.levels.filter((l) => l === 'warn').length;
  const bads = summary.levels.filter((l) => l === 'bad').length;
  const base = siteBase();
  const sig = unsubscribeSignature(email);
  const unsub = `${base}/v1/unsubscribe?e=${encodeURIComponent(email)}&s=${encodeURIComponent(sig)}`;
  const next = summary.needsCompression
    ? 'Tu archivo supera un límite habitual de portal o tiene alta densidad por página. El Pack de 20 PDFs ($5 USD / $4.990 CLP) lo optimiza con descarga inmediata y borrado automático a las 24 h.'
    : 'Tu PDF entra en los límites habituales de peso. Si necesitas revisar TLS, cabeceras, SPF/DKIM/DMARC y superficie expuesta de tu sitio, el Diagnóstico Técnico de 6 puntos ($120 USD) entrega evidencia en 48 h.';
  const text = [
    'MIDAS Technologies — Copia de tu diagnóstico PDF local (6 puntos)',
    '',
    `Peso medido: ${mb} MB (${summary.bytes} bytes)`,
    `Páginas legibles: ${summary.pages}`,
    `Hallazgos: ${bads} críticos · ${warns} advertencias · ${summary.levels.length} puntos evaluados`,
    '',
    next,
    `Catálogo y checkout: ${base}/`,
    `Repetir análisis local (sin subir archivos): ${base}/playground/`,
    '',
    'Privacidad: el documento se analizó en tu navegador; MIDAS no recibió el archivo ni su nombre, sólo las métricas de este resumen.',
    'MIDAS Technologies · Operación remota en español e inglés · Sin certificaciones propias ni ahorro garantizado.',
    `Baja de comunicaciones: ${unsub}`,
  ].join('\n');
  return sendBrevo({
    to: [{ email }],
    subject: 'Tu diagnóstico PDF de 6 puntos · MIDAS Technologies',
    textContent: text,
    headers: {
      'List-Unsubscribe': `<${unsub}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    tags: ['midas-diagnostic'],
  });
}

export async function notifyOrderEvent(
  order: Order,
  event: 'PAID' | 'REVIEW' | 'BRIEF',
): Promise<boolean> {
  const product = resolvePlan(order.plan);
  const title = product?.title ?? order.plan;
  const usd = formatUsd(effectiveOrderUsd(order.plan, order.priceUsd) * 100);
  const clp = formatClp(order.priceClp);
  const base = siteBase();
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
