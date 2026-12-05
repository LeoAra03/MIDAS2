'use client';

import { FormEvent, useState } from 'react';
import type { PayProvider } from '../lib/api-types';

export function PaymentProofForm({
  refCode,
  provider,
  defaultEmail = '',
  onSubmitted,
}: {
  refCode: string;
  provider: PayProvider | 'manual' | null;
  defaultEmail?: string;
  onSubmitted?: () => void;
}) {
  const isUsdt = provider === 'usdt';
  const [email, setEmail] = useState(defaultEmail);
  const [payerRef, setPayerRef] = useState('');
  const [website, setWebsite] = useState('');
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr('');
    const tx = payerRef.trim();
    if (isUsdt && !/^[0-9a-fA-F]{64}$/.test(tx)) {
      setErr('El hash de transacción TRC-20 (txid) tiene 64 caracteres hexadecimales. Copialo desde tu billetera o Tronscan.');
      return;
    }
    if (!isUsdt && tx.length < 6) {
      setErr('Ingresá el ID de transacción o referencia de PayPal (mínimo 6 caracteres).');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/v1/orders/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: refCode, email: email.trim(), payerRef: tx, website: website.trim() || undefined, brief: brief.trim() || undefined }),
      });
      const d = (await r.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!r.ok) { setErr(d.message ?? 'No pudimos registrar el comprobante. Revisá tu correo e intentá de nuevo.'); return; }
      setDone(true);
      onSubmitted?.();
    } catch {
      setErr('Error de conexión. Intentá nuevamente en unos segundos.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="alert ok" role="status">
        <strong>Comprobante recibido para {refCode}.</strong> Nuestro equipo verifica el pago contra la red/pasarela y activa tu orden en menos de 12 horas hábiles. Te escribiremos a <b>{email}</b>.
      </div>
    );
  }

  return (
    <form onSubmit={submit} style={{ marginTop: 16 }} noValidate={false}>
      <div className="field">
        <label htmlFor={`pf-email-${refCode}`}>Tu correo para vincular el pago y recibir la entrega *</label>
        <input id={`pf-email-${refCode}`} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@empresa.com" autoComplete="email" />
      </div>
      <div className="field">
        <label htmlFor={`pf-tx-${refCode}`}>{isUsdt ? 'Hash de transacción (txid) en red TRON TRC-20 *' : 'ID de transacción de PayPal *'}</label>
        <input id={`pf-tx-${refCode}`} required value={payerRef} onChange={(e) => setPayerRef(e.target.value)} placeholder={isUsdt ? '64 caracteres hexadecimales' : 'Ej.: 8XY12345AB678901C'} className="mono" />
        {isUsdt && <p className="hint">Lo verificamos directamente en Tronscan: destinatario, monto exacto y token USDT (TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t).</p>}
      </div>
      <div className="field">
        <label htmlFor={`pf-web-${refCode}`}>Sitio web o dominio relacionado (opcional)</label>
        <input id={`pf-web-${refCode}`} type="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://tuempresa.com" />
      </div>
      <div className="field">
        <label htmlFor={`pf-brief-${refCode}`}>Contexto o alcance inicial (opcional)</label>
        <textarea id={`pf-brief-${refCode}`} rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Contanos brevemente qué necesitas resolver." />
      </div>
      {err && <div className="alert err" role="alert">{err}</div>}
      <button type="submit" className="btn-gold btn-block" disabled={busy} style={{ marginTop: 16 }}>
        {busy ? 'Registrando comprobante…' : 'Informar pago para activación'}
      </button>
    </form>
  );
}
