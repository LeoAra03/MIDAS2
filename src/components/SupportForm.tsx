'use client';

import { FormEvent, useState } from 'react';

export function SupportForm({ supportEmail }: { supportEmail?: string }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [refCode, setRefCode] = useState('');
  const [message, setMessage] = useState('');
  const [hp, setHp] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [queued, setQueued] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await fetch('/v1/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), ref: refCode.trim() || undefined, message: message.trim(), _hp: hp }),
      });
      const d = (await r.json().catch(() => ({}))) as { message?: string; queued?: boolean };
      if (!r.ok) {
        setErr(r.status === 503
          ? 'El canal de soporte está en mantenimiento. Intenta nuevamente en unos minutos.'
          : d.message ?? 'Revisá tu correo y el mensaje (mínimo 10 caracteres).');
        return;
      }
      setQueued(Boolean(d.queued));
      setDone(true);
    } catch {
      setErr('Error de conexión. Intenta nuevamente en unos segundos.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="alert ok" role="status">
        <strong>{queued ? 'Consulta registrada.' : 'Consulta enviada.'}</strong>{' '}
        {queued
          ? <>Tu mensaje quedó guardado en nuestro panel de operaciones (el aviso interno por correo está en mantenimiento). Te responderemos a <b>{email}</b>.</>
          : <>Te responderemos a <b>{email}</b> dentro de 12 horas hábiles. Gracias por escribir a MIDAS Technologies.</>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card" data-spot="">
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field" style={{ marginTop: 0 }}>
          <label htmlFor="sp-name">Nombre o empresa</label>
          <input id="sp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre" autoComplete="name" />
        </div>
        <div className="field" style={{ marginTop: 0 }}>
          <label htmlFor="sp-email">Tu correo *</label>
          <input id="sp-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@empresa.com" autoComplete="email" />
        </div>
      </div>
      <div className="field">
        <label htmlFor="sp-ref">Código de orden (si ya compraste)</label>
        <input id="sp-ref" className="mono" value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase())} placeholder="MD-XXXXXXXX-XXXXXX (opcional)" />
      </div>
      <div className="field">
        <label htmlFor="sp-msg">¿En qué te ayudamos? *</label>
        <textarea id="sp-msg" required minLength={10} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Consulta sobre alcance, pagos o estado de entrega. No envíes contraseñas." />
      </div>
      <div className="hp-field" aria-hidden="true">
        <label htmlFor="sp-company2">Empresa</label>
        <input id="sp-company2" tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
      </div>
      {err && <div className="alert err" role="alert">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 14 }}>
        <span className="hint">{supportEmail ? `También por correo: ${supportEmail}` : 'Respuesta en español o inglés, bajo 12 h hábiles.'}</span>
        <button type="submit" className="btn-gold" disabled={busy}>{busy ? 'Enviando…' : 'Enviar consulta'}</button>
      </div>
    </form>
  );
}
