import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { verifyUnsubscribe } from './unsubscribe';
import { opsEmail, sendDiagnosticCopy, sendOpsAlert, type DiagnosticSummary } from './notify';

const EMAIL_RE = /^[^\s@]{1,80}@[^\s@]{1,120}\.[^\s@]{2,}$/;
const LEVELS = new Set(['ok', 'warn', 'bad']);

export interface DiagnosticLeadInput {
  email: string;
  emailHash: string;
  name: string | null;
  marketingOptIn: boolean;
  originLeadId: number | null;
  variant: string | null;
  summary: DiagnosticSummary;
}

/** Valida y recorta a lista blanca: jamás persiste nombre de archivo ni contenido del PDF. */
export function parseDiagnosticLead(body: Record<string, unknown> | null | undefined):
  | { ok: true; value: DiagnosticLeadInput }
  | { ok: false; error: string } {
  const b = body ?? {};
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'EMAIL_INVALID' };
  if (b.consent !== true) return { ok: false, error: 'CONSENT_REQUIRED' };
  const rawSummary = (b.summary && typeof b.summary === 'object' ? b.summary : {}) as Record<string, unknown>;
  const bytes = Number(rawSummary.bytes);
  const pages = Number(rawSummary.pages);
  if (!Number.isInteger(bytes) || bytes <= 0 || bytes > 160 * 1024 * 1024) return { ok: false, error: 'SUMMARY_INVALID' };
  if (!Number.isInteger(pages) || pages < 0 || pages > 50_000) return { ok: false, error: 'SUMMARY_INVALID' };
  const levels = Array.isArray(rawSummary.levels)
    ? rawSummary.levels.map(String).filter((l): l is 'ok' | 'warn' | 'bad' => LEVELS.has(l)).slice(0, 6)
    : [];
  if (levels.length === 0) return { ok: false, error: 'SUMMARY_INVALID' };
  const origin = Number(b.o);
  const variantRaw = String(b.v ?? '').trim().toUpperCase();
  return {
    ok: true,
    value: {
      email,
      emailHash: crypto.createHash('sha256').update(email).digest('hex'),
      name: String(b.name ?? '').trim().slice(0, 100) || null,
      marketingOptIn: b.marketingOptIn === true,
      originLeadId: Number.isInteger(origin) && origin > 0 && origin < 10_000_000 ? origin : null,
      variant: /^[A-Z0-9_]{1,12}$/.test(variantRaw) ? variantRaw : null,
      summary: { bytes, pages, levels, needsCompression: rawSummary.needsCompression === true },
    },
  };
}

function unsubPage(ok: boolean, email: string): string {
  const title = ok ? 'Baja confirmada' : 'Enlace de baja inválido';
  const detail = ok
    ? `La dirección ${email.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')} quedó excluida de futuros envíos comerciales de MIDAS Technologies.`
    : 'El enlace está incompleto o venció. Respondé BAJA al correo recibido y lo procesamos manualmente.';
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · MIDAS</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#05070b;color:#f4f6f8;font:16px/1.6 system-ui,sans-serif">
<main style="max-width:480px;padding:32px;border:1px solid rgba(212,175,55,.35);border-radius:16px;background:#0b1017">
<h1 style="font-size:22px;margin:0 0 12px;color:#f5d76e">${title}</h1><p style="margin:0;color:#b9c4d1">${detail}</p>
<p style="margin-top:20px"><a href="/" style="color:#f5d76e">← Volver a MIDAS Technologies</a></p></main></body></html>`;
}

async function suppressEmail(prisma: PrismaClient, emailRaw: string): Promise<void> {
  const email = emailRaw.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return;
  const hash = crypto.createHash('sha256').update(email).digest('hex');
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS agt_suppressions (
      email_hash text PRIMARY KEY,
      email text NOT NULL,
      reason text NOT NULL DEFAULT 'unsubscribe',
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `;
  await prisma.$executeRaw`
    INSERT INTO agt_suppressions(email_hash, email, reason)
    VALUES (${hash}, ${email}, 'unsubscribe')
    ON CONFLICT (email_hash) DO NOTHING
  `;
  await prisma.$executeRaw`
    UPDATE agt_leads SET unsub = true, status = 'unsub'
    WHERE lower(email) = ${email} OR email_hash = ${hash}
  `;
  await prisma.$executeRaw`
    UPDATE agt_msgs SET status = 'cancelled'
    WHERE status IN ('draft', 'queued')
      AND lead_id IN (SELECT id FROM agt_leads WHERE lower(email) = ${email} OR email_hash = ${hash})
  `;
}

export function registerOutreach(app: FastifyInstance, prisma: PrismaClient) {
  const unsubHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const src = { ...(req.query as Record<string, unknown>), ...((req.body ?? {}) as Record<string, unknown>) };
    const email = String(src.e ?? src.email ?? '').trim().toLowerCase();
    const sig = String(src.s ?? src.sig ?? '');
    if (!verifyUnsubscribe(email, sig)) {
      return reply.code(400).type('text/html; charset=utf-8').send(unsubPage(false, ''));
    }
    await suppressEmail(prisma, email);
    return reply.type('text/html; charset=utf-8').send(unsubPage(true, email));
  };
  app.get('/v1/unsubscribe', unsubHandler);
  // List-Unsubscribe-Post (RFC 8058) envía POST con body List-Unsubscribe=One-Click.
  app.post('/v1/unsubscribe', unsubHandler);

  app.post<{
    Body: { o?: number | string; m?: number | string; v?: string };
  }>('/v1/track/visit', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const leadId = Number(req.body?.o);
    const msgId = Number(req.body?.m);
    if (!Number.isInteger(leadId) || leadId <= 0 || leadId >= 10_000_000) return reply.code(204).send();
    try {
      if (Number.isInteger(msgId) && msgId > 0) {
        await prisma.$executeRaw`
          UPDATE agt_msgs SET clicked_at = COALESCE(clicked_at, now()), opened_at = COALESCE(opened_at, now())
          WHERE id = ${msgId} AND lead_id = ${leadId}
        `;
      } else {
        await prisma.$executeRaw`
          UPDATE agt_msgs SET clicked_at = COALESCE(clicked_at, now())
          WHERE id = (SELECT id FROM agt_msgs WHERE lead_id = ${leadId} ORDER BY id DESC LIMIT 1)
        `;
      }
    } catch {
      // Telemetría best-effort: nunca debe romper la navegación del visitante.
    }
    return reply.code(204).send();
  });

  app.post<{
    Body: { name?: string; email?: string; message?: string; ref?: string; _hp?: string };
  }>('/v1/support', {
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const body = req.body ?? {};
    // Honeypot: bots que rellenan campos ocultos reciben 202 sin generar correo.
    if (body._hp) return reply.code(202).send({ ok: true });
    const email = String(body.email ?? '').trim().toLowerCase();
    const message = String(body.message ?? '').trim().slice(0, 2500);
    const name = String(body.name ?? '').trim().slice(0, 100);
    const ref = String(body.ref ?? '').trim().slice(0, 40);
    if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'EMAIL_INVALID' });
    if (message.length < 10) return reply.code(400).send({ error: 'MESSAGE_SHORT', message: 'Contanos en al menos 10 caracteres qué necesitas.' });
    if (!opsEmail()) return reply.code(503).send({ error: 'SUPPORT_NOT_CONFIGURED' });
    const lines = [
      `Nombre: ${name || '-'}`,
      `Responder a: ${email}`,
      ...(ref ? [`Orden relacionada: ${ref}`] : []),
      '',
      message,
    ];
    const sent = await sendOpsAlert(`[MIDAS Soporte] ${ref || email}`, lines.join('\n'));
    if (!sent) {
      // Nunca perder la consulta de un cliente por caída/rotación de Brevo: queda visible en /ops.
      const emailHash = crypto.createHash('sha256').update(email).digest('hex');
      const summary = JSON.stringify({ source: 'support', ref: ref || null, name: name || null, message: message.slice(0, 600) }).slice(0, 2000);
      await prisma.inboundLead.upsert({
        where: { emailHash },
        create: { email, emailHash, name: name || null, source: 'support', summary, marketingOptIn: false },
        update: { summary },
      });
      return reply.code(202).send({ ok: true, queued: true });
    }
    return reply.code(202).send({ ok: true, queued: false });
  });

  // Captura entrante del diagnóstico PDF local: requiere consentimiento y jamás entra a secuencia fría automática.
  app.post<{
    Body: Record<string, unknown> & { _hp?: string };
  }>('/v1/diagnostic-lead', {
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const body = req.body ?? {};
    if (body._hp) return reply.code(202).send({ ok: true, emailed: false });
    const parsed = parseDiagnosticLead(body);
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
    const v = parsed.value;
    await prisma.inboundLead.upsert({
      where: { emailHash: v.emailHash },
      create: {
        email: v.email,
        emailHash: v.emailHash,
        name: v.name,
        source: 'playground',
        summary: JSON.stringify(v.summary),
        marketingOptIn: v.marketingOptIn,
        originLeadId: v.originLeadId,
        variant: v.variant,
      },
      update: {
        name: v.name ?? undefined,
        summary: JSON.stringify(v.summary),
        marketingOptIn: v.marketingOptIn ? true : undefined,
        originLeadId: v.originLeadId ?? undefined,
        variant: v.variant ?? undefined,
      },
    });
    const emailed = await sendDiagnosticCopy(v.email, v.summary);
    if (v.marketingOptIn || v.summary.needsCompression) {
      void sendOpsAlert(
        `[MIDAS Lead] Diagnóstico PDF${v.marketingOptIn ? ' · opt-in comercial' : ''}`,
        [
          `Contacto: ${v.name ?? '-'} <${v.email}>`,
          `Opt-in comercial: ${v.marketingOptIn ? 'sí' : 'no (sólo pidió copia del informe)'}`,
          `Origen: ${v.originLeadId ? `#${v.originLeadId}` : 'directo'}${v.variant ? ` · variante ${v.variant}` : ''}`,
          `Resumen: ${(v.summary.bytes / 1048576).toFixed(2)} MB · ${v.summary.pages} págs · necesita compresión=${v.summary.needsCompression}`,
          `Copia por correo entregada: ${emailed ? 'sí' : 'no (revisar Brevo/SENDER_EMAIL)'}`,
        ].join('\n'),
      ).catch(() => undefined);
    }
    return reply.code(202).send({ ok: true, emailed });
  });

  // Eventos transaccionales de Brevo (rebote duro, spam, baja) para proteger reputación del remitente.
  app.post<{ Body: Array<{ event?: string; email?: string }> | { event?: string; email?: string } }>(
    '/v1/webhooks/brevo',
    async (req, reply) => {
      const expected = process.env.BREVO_WEBHOOK_TOKEN ?? '';
      if (expected) {
        const q = (req.query as Record<string, unknown>)?.token;
        if (q !== expected) return reply.code(401).send({ error: 'UNAUTHORIZED' });
      }
      const events = Array.isArray(req.body) ? req.body : [req.body];
      for (const ev of events) {
        if (!ev?.email) continue;
        if (['unsubscribe', 'hard_bounce', 'spam', 'blocked', 'invalid_email'].includes(String(ev.event))) {
          await suppressEmail(prisma, ev.email).catch(() => undefined);
        } else if (String(ev.event) === 'soft_bounce') {
          await prisma.$executeRaw`UPDATE agt_leads SET score = GREATEST(0, score - 20) WHERE lower(email) = ${ev.email.trim().toLowerCase()}`.catch(() => undefined);
        }
      }
      return { ok: true };
    },
  );
}
