'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { getRecentOrders } from '../lib/attribution';

export function OrderLookupModal({ onClose, onOpenOrder }: { onClose: () => void; onOpenOrder: (ref: string) => void }) {
  const [refInput, setRefInput] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRecent(getRecentOrders());
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const clean = refInput.trim().toUpperCase();
    if (!/^MD-[A-Z0-9]{6,16}-[A-F0-9]{4,8}$/.test(clean)) {
      setErr('Ingresá el código completo con formato MD-XXXXXXXX-XXXXXXXX (lo recibiste al crear la orden).');
      return;
    }
    onOpenOrder(clean);
  }

  return (
    <div className="backdrop" onClick={onClose} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="lookup-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="badge neutral">Seguimiento sin contraseña</span>
            <h3 id="lookup-title" style={{ marginTop: 10, fontSize: 20 }}>Consultar mi pedido</h3>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <p className="hint" style={{ marginTop: 10 }}>
          No pedimos contraseñas: tu código de orden <span className="mono">MD-…</span> es tu llave de acceso a descargas, estado de pago y brief.
        </p>
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="lookup-ref">Código de orden</label>
            <input ref={inputRef} id="lookup-ref" className="mono" value={refInput} onChange={(e) => { setRefInput(e.target.value.toUpperCase()); setErr(''); }} placeholder="MD-XXXXXXXX-XXXXXX" required />
          </div>
          {err && <div className="alert err" role="alert">{err}</div>}
          <button type="submit" className="btn-gold btn-block" style={{ marginTop: 16 }}>Ver estado y entregas</button>
        </form>
        {recent.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <p className="hint" style={{ marginBottom: 8 }}>Órdenes recientes en este navegador:</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {recent.map((r) => (
                <button key={r} type="button" className="btn-outline btn-sm mono" onClick={() => onOpenOrder(r)}>{r}</button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
