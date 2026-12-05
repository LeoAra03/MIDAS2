'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { rememberOrder } from '../lib/attribution';
import type { OrderStatus } from '../lib/api-types';
import { PaymentProofForm } from './PaymentProofForm';

const MAX_MB = 50;

function bytesLabel(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function deadlineLabel(order: OrderStatus): string {
  if (order.kind === 'pdf_pack') {
    return `Bóveda activa hasta ${new Date(order.expiresAt).toLocaleString('es-CL', { hour12: false })}`;
  }
  if (!order.paidAt) return `${order.slaHours} h desde pago y brief`;
  const due = new Date(new Date(order.paidAt).getTime() + order.slaHours * 3600_000);
  return `Entrega comprometida: ${due.toLocaleString('es-CL', { hour12: false })}`;
}

function PdfCompressor({ order, onQuotaChange }: { order: OrderStatus; onQuotaChange: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'processing' | 'done' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const [pct, setPct] = useState(0);
  const [result, setResult] = useState<{ url: string; name: string; inputBytes: number; outputBytes: number; jobId: string; token: string } | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current) window.clearInterval(timer.current);
    if (result?.url) URL.revokeObjectURL(result.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFile(file: File) {
    if (!order.token) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      setPhase('error'); setMsg(`El archivo pesa ${bytesLabel(file.size)}; el máximo por PDF es ${MAX_MB} MB. Tu cupo no se descontó.`); return;
    }
    setPhase('uploading'); setMsg(`Subiendo “${file.name}” de forma cifrada…`); setPct(20); setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await fetch('/v1/jobs', { method: 'POST', headers: { 'x-order-token': order.token }, body: fd });
      const created = (await r.json().catch(() => ({}))) as { id?: string; token?: string; error?: string; remaining?: number };
      if (!r.ok || !created.id || !created.token) {
        const map: Record<string, string> = { QUOTA_EXHAUSTED: 'Ya utilizaste los 20 archivos de este pack.', PAYMENT_REQUIRED: 'La orden venció o no está activa.' };
        setPhase('error'); setMsg(map[created.error ?? ''] ?? 'No se pudo iniciar la compresión. Tu cupo no se descontó si el archivo era inválido.'); setPct(0);
        onQuotaChange();
        return;
      }
      const jobId = created.id;
      const jobToken = created.token;
      setPhase('processing'); setMsg('Optimizando en worker aislado (Ghostscript -dSAFER)…'); setPct(55);

      timer.current = window.setInterval(async () => {
        try {
          const pr = await fetch(`/v1/jobs/${encodeURIComponent(jobId)}`, { headers: { 'x-job-token': jobToken }, cache: 'no-store' });
          if (!pr.ok) return;
          const st = (await pr.json()) as { status: string; downloadUrl?: string; outputName?: string; inputBytes?: number };
          if (st.status === 'done' && st.downloadUrl) {
            if (timer.current) window.clearInterval(timer.current);
            setPct(85); setMsg('Descargando resultado verificado…');
            const fileRes = await fetch(st.downloadUrl);
            if (!fileRes.ok) throw new Error('DOWNLOAD');
            const blob = await fileRes.blob();
            const url = URL.createObjectURL(blob);
            setResult({ url, name: st.outputName ?? 'documento-comprimido.pdf', inputBytes: st.inputBytes ?? file.size, outputBytes: blob.size, jobId, token: jobToken });
            setPhase('done'); setPct(100); setMsg('');
            onQuotaChange();
          } else if (st.status === 'failed' || st.status === 'expired' || st.status === 'deleted') {
            if (timer.current) window.clearInterval(timer.current);
            setPhase('error'); setPct(0);
            setMsg('El PDF está dañado, cifrado con contraseña o no se pudo optimizar. Probá con otra copia del documento.');
          }
        } catch {
          if (timer.current) window.clearInterval(timer.current);
          setPhase('error'); setPct(0); setMsg('Se interrumpió la descarga. Recargá la página o intenta con otro archivo.');
        }
      }, 1500);
    } catch {
      setPhase('error'); setPct(0); setMsg('Error de red durante la subida. Verificá tu conexión e intentá de nuevo.');
    }
  }

  async function purgeNow() {
    if (!result) return;
    await fetch(`/v1/jobs/${result.jobId}`, { method: 'DELETE', headers: { 'x-job-token': result.token } }).catch(() => undefined);
    URL.revokeObjectURL(result.url);
    setResult(null); setPhase('idle'); setPct(0); setMsg('Archivos originales y comprimidos eliminados de inmediato.');
  }

  const savedPct = result && result.inputBytes > 0 ? Math.round((1 - result.outputBytes / result.inputBytes) * 100) : 0;

  return (
    <div style={{ marginTop: 20 }}>
      {order.remaining > 0 ? (
        <label className="dropzone">
          <strong style={{ fontSize: 15 }}>Seleccionar PDF a optimizar (máx. {MAX_MB} MB)</strong>
          <span className="hint">Te quedan {order.remaining} de {order.maxFiles} archivos · Archivos rechazados al subir (no PDF o &gt;50 MB) no consumen cupo · Borrado automático en 24 h</span>
          <input
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: 'none' }}
            disabled={phase === 'uploading' || phase === 'processing'}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = ''; }}
          />
        </label>
      ) : (
        <div className="alert gold">Utilizaste los {order.maxFiles} archivos de este pack. Si necesitas más, puedes comprar otro pack abajo.</div>
      )}
      {pct > 0 && <div className="bar" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>}
      {msg && <p className={phase === 'error' ? 'err-text' : 'muted'} style={{ marginTop: 12, fontSize: 14 }} role={phase === 'error' ? 'alert' : 'status'}>{msg}</p>}
      {result && (
        <div className="alert ok" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
          <div>
            <strong>PDF optimizado listo:</strong> {bytesLabel(result.inputBytes)} → <b>{bytesLabel(result.outputBytes)}</b>
            {savedPct > 0 ? ` (−${savedPct}% de peso)` : ' (estructura reescrita; el original ya era liviano)'}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a href={result.url} download={result.name} className="btn-gold btn-sm">Descargar PDF</a>
            <button type="button" className="btn-ghost btn-sm" onClick={purgeNow}>Purgar ahora</button>
          </div>
        </div>
      )}
    </div>
  );
}

function BriefForm({ order }: { order: OrderStatus }) {
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(order.hasBrief ? 'Ya recibimos un brief inicial para esta orden. Puedes enviar una actualización si falta contexto.' : '');
  const [err, setErr] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await fetch('/v1/orders/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: order.ref, email: email.trim(), website: website.trim() || undefined, brief: brief.trim() }),
      });
      const d = (await r.json().catch(() => ({}))) as { message?: string };
      if (!r.ok) { setErr(d.message ?? 'No se pudo guardar el brief. Revisá tu correo y el detalle (mínimo 20 caracteres).'); return; }
      setMsg('Brief recibido y notificado al equipo técnico. Te contactaremos por correo para confirmar el alcance por escrito.');
      setBrief('');
    } catch {
      setErr('Error de conexión al enviar el brief.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ marginTop: 20 }}>
      <h4 style={{ fontSize: 16 }}>Brief de inicio del servicio</h4>
      <p className="hint">El reloj de entrega corre desde la confirmación del pago y la recepción de la información mínima. No envíes contraseñas ni claves por este formulario.</p>
      <div className="field">
        <label htmlFor="bf-email">Correo donde recibirás el alcance y la entrega *</label>
        <input id="bf-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@empresa.com" />
      </div>
      <div className="field">
        <label htmlFor="bf-web">Dominio o sitio a revisar/integrar</label>
        <input id="bf-web" type="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://tuempresa.com" />
      </div>
      <div className="field">
        <label htmlFor="bf-text">Objetivo, proceso actual y resultado esperado *</label>
        <textarea id="bf-text" required minLength={20} rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Describe qué proceso quieres auditar o automatizar, qué herramientas usas hoy y cualquier restricción relevante." />
      </div>
      {err && <div className="alert err" role="alert">{err}</div>}
      {msg && <div className="alert ok" role="status">{msg}</div>}
      <button type="submit" className="btn-gold" disabled={busy} style={{ marginTop: 14 }}>{busy ? 'Enviando…' : 'Enviar brief al equipo'}</button>
    </form>
  );
}

export function OrderWorkspace({ refCode, onReorder }: { refCode: string; onReorder: (planKey: string) => void }) {
  const [order, setOrder] = useState<OrderStatus | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/v1/orders/status?ref=${encodeURIComponent(refCode)}`, { cache: 'no-store' });
      if (!r.ok) { setErr(r.status === 404 ? 'No encontramos una orden con ese código. Revisa que empiece con MD- y esté completo.' : 'No pudimos consultar la orden en este momento.'); return; }
      const d = (await r.json()) as OrderStatus;
      setOrder(d); setErr('');
      rememberOrder(d.ref);
    } catch {
      setErr('Error de red al consultar el estado de la orden.');
    }
  }, [refCode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!order || (order.status !== 'pending' && order.status !== 'review')) return;
    const t = window.setInterval(() => void load(), order.status === 'pending' ? 8000 : 15000);
    return () => window.clearInterval(t);
  }, [order, load]);

  const statusBadge = (s: OrderStatus['status']) => {
    if (s === 'paid') return <span className="badge ok">Pago confirmado · Activa</span>;
    if (s === 'review') return <span className="badge">Comprobante en verificación</span>;
    if (s === 'expired') return <span className="badge neutral">Orden vencida</span>;
    return <span className="badge neutral">Pago pendiente</span>;
  };

  return (
    <section className="workspace" id="mi-orden" aria-live="polite">
      <div className="workspace-head">
        <div>
          {order ? statusBadge(order.status) : <span className="badge neutral">Consultando orden…</span>}
          <h2 style={{ marginTop: 10, fontSize: 22 }}>{order?.title ?? 'Espacio de tu pedido'}</h2>
        </div>
        <div style={{ textAlign: 'right', fontSize: 13 }} className="muted">
          <span>Referencia</span>
          <strong className="mono" style={{ display: 'block', color: 'var(--gold-b)', fontSize: 14 }}>{refCode}</strong>
        </div>
      </div>

      {err && <div className="alert err" role="alert">{err}</div>}

      {order && (
        <>
          <dl className="kv-grid">
            <div className="kv"><dt>Monto de la orden</dt><dd>{order.usdLabel} · {order.clpLabel}</dd></div>
            <div className="kv"><dt>Medio elegido</dt><dd style={{ textTransform: 'uppercase' }}>{order.provider ?? '—'}</dd></div>
            <div className="kv"><dt>{order.kind === 'pdf_pack' ? 'Cupo / vigencia' : 'Compromiso de entrega'}</dt><dd style={{ fontSize: 13 }}>{order.kind === 'pdf_pack' && order.status === 'paid' ? `${order.remaining}/${order.maxFiles} · ` : ''}{deadlineLabel(order)}</dd></div>
          </dl>

          {order.status === 'paid' && order.token && order.kind === 'pdf_pack' && (
            <PdfCompressor order={order} onQuotaChange={() => void load()} />
          )}

          {order.status === 'paid' && order.kind === 'service' && (
            <>
              <ul className="check-list" style={{ marginTop: 18 }}>
                {order.deliverables.map((d) => <li key={d}>{d}</li>)}
              </ul>
              {order.plan === 'p690' && (
                <div className="alert gold">
                  Tu orden corresponde al <b>pago total único del Sistema Completo ($690 USD)</b>. No habrá cobros adicionales de MIDAS dentro del alcance acordado por escrito.
                </div>
              )}
              <BriefForm order={order} />
            </>
          )}

          {order.status === 'review' && (
            <div className="alert ok">
              <strong>Recibimos tu comprobante.</strong> Estamos verificando el pago en {order.provider === 'usdt' ? 'Tronscan' : 'PayPal'}. En cuanto se confirme, esta página pasará a <b>Pago confirmado</b> automáticamente y te avisaremos por correo. Plazo máximo: 12 horas hábiles.
            </div>
          )}

          {order.status === 'pending' && (
            <div style={{ marginTop: 18 }}>
              <div className="alert gold">
                Esta orden aún figura como <b>pago pendiente</b>. {order.provider === 'mp'
                  ? 'Si completaste el pago en MercadoPago, se actualizará sola en unos segundos al llegar la notificación.'
                  : 'Si ya pagaste, registrá tu comprobante aquí para que activemos tu orden.'}
              </div>
              {order.provider === 'mp' ? (
                <button type="button" className="btn-gold" style={{ marginTop: 14 }} onClick={() => onReorder(order.plan)}>Reintentar pago con MercadoPago u otro medio</button>
              ) : (
                <PaymentProofForm refCode={order.ref} provider={order.provider} onSubmitted={() => void load()} />
              )}
            </div>
          )}

          {order.status === 'expired' && (
            <div className="alert err">
              Esta orden venció y sus archivos fueron purgados. Para continuar, genera una nueva orden con el mismo servicio.
              <div style={{ marginTop: 12 }}><button type="button" className="btn-gold btn-sm" onClick={() => onReorder(order.plan)}>Contratar nuevamente</button></div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
