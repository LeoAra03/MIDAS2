'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { formatClp, formatUsd, type Product } from '../../server/catalog';
import { getAttribution, rememberOrder } from '../lib/attribution';
import type { CreatedOrder, PaymentCapabilities, PayProvider } from '../lib/api-types';
import { PaymentProofForm } from './PaymentProofForm';

const METHODS: Array<{ id: PayProvider; label: string; sub: string }> = [
  { id: 'mp', label: 'MercadoPago', sub: 'CLP · automático' },
  { id: 'paypal', label: 'PayPal', sub: 'USD · global' },
  { id: 'usdt', label: 'USDT', sub: 'USD · red TRC-20' },
];

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="field">
      <label>{label}</label>
      <div className="copy-box">
        <code>{value}</code>
        <button type="button" className="btn-outline btn-sm" onClick={copy}>{copied ? 'Copiado ✓' : 'Copiar'}</button>
      </div>
    </div>
  );
}

export function CheckoutModal({
  product,
  capabilities,
  onClose,
  onOpenOrder,
}: {
  product: Product;
  capabilities: PaymentCapabilities | null;
  onClose: () => void;
  onOpenOrder: (ref: string) => void;
}) {
  const [provider, setProvider] = useState<PayProvider>('mp');
  const [email, setEmail] = useState('');
  const [coupon, setCoupon] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [created, setCreated] = useState<CreatedOrder | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  function available(m: PayProvider): boolean {
    const cap = capabilities?.plans[product.key];
    return cap ? cap[m] : true;
  }

  async function startPayment(e?: FormEvent) {
    e?.preventDefault();
    setErr('');
    if (product.kind === 'service' && !email.trim()) {
      setErr('Ingresá tu correo: lo usamos para enviarte el alcance por escrito y la entrega.');
      return;
    }
    if (provider === 'paypal' && coupon.trim()) {
      setErr('PayPal usa enlaces de monto fijo y no admite cupón. Aplicá tu cupón con MercadoPago o USDT, o quitá el cupón.');
      return;
    }
    setBusy(true);
    try {
      const attr = getAttribution();
      const r = await fetch('/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: product.key,
          product: product.key,
          provider,
          email: email.trim() || undefined,
          coupon: coupon.trim() || undefined,
          ...attr,
        }),
      });
      const d = (await r.json().catch(() => ({}))) as CreatedOrder;
      if (!r.ok) {
        const messages: Record<string, string> = {
          COUPON_INVALID: 'El código de cupón no existe o venció.',
          COUPON_PAYPAL_FIXED_LINK: 'PayPal no admite cupón; elegí MercadoPago o USDT.',
          PAYPAL_NOT_CONFIGURED: 'PayPal no está habilitado para este monto todavía. Elegí MercadoPago o USDT.',
          USDT_NOT_CONFIGURED: 'USDT no está habilitado temporalmente. Elegí MercadoPago.',
          MP: 'MercadoPago no pudo crear la preferencia en este momento. Probá otro medio o reintentá.',
        };
        setErr(messages[d.error ?? ''] ?? d.message ?? 'No se pudo iniciar el pago. Revisá los datos e intentá de nuevo.');
        return;
      }
      rememberOrder(d.ref);
      if (provider === 'mp' && (d.url || d.init_point)) {
        window.location.assign(d.url ?? d.init_point!);
        return;
      }
      if (provider === 'paypal' && d.url) {
        window.open(d.url, '_blank', 'noopener,noreferrer');
      }
      setCreated(d);
    } catch {
      setErr('Error de conexión con el servidor de pagos. Intentá nuevamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="backdrop" onClick={onClose} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="badge">{product.badge}</span>
            <h3 id="checkout-title" style={{ marginTop: 10, fontSize: 20 }}>{product.title}</h3>
          </div>
          <button ref={closeRef} type="button" className="modal-close" onClick={onClose} aria-label="Cerrar checkout">✕</button>
        </div>

        <div className="kv-grid">
          <div className="kv"><dt>Precio USD</dt><dd>{formatUsd(product.usd * 100)}</dd></div>
          <div className="kv"><dt>Precio CLP (MercadoPago)</dt><dd>{formatClp(product.clp)}</dd></div>
          <div className="kv"><dt>{product.kind === 'pdf_pack' ? 'Activación' : 'Entrega comprometida'}</dt><dd>{product.kind === 'pdf_pack' ? 'Automática al pagar' : `Hasta ${product.slaHours} h desde el brief`}</dd></div>
        </div>

        {product.key === 'p690' ? (
          <div className="alert gold" role="note">
            <strong>Este checkout cobra el TOTAL del proyecto ($690 USD / $660.000 CLP).</strong><br />
            Es un <b>pago único por el 100% del valor publicado</b>: no es una seña, reserva ni suscripción. Incluye web + pagos + agente, despliegue y traspaso según alcance escrito. No hay cuotas ni cargos recurrentes de MIDAS.
          </div>
        ) : (
          <p className="hint" style={{ marginTop: 12 }}>
            Pago único por el total del servicio seleccionado. Sin suscripciones ni cargos recurrentes de MIDAS. Tu orden queda identificada con un código <span className="mono">MD-…</span>.
          </p>
        )}

        {!created ? (
          <form onSubmit={startPayment}>
            <div className="pay-methods" role="radiogroup" aria-label="Medio de pago">
              {METHODS.map((m) => {
                const ok = available(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={provider === m.id}
                    disabled={!ok}
                    className={`pay-method ${provider === m.id ? 'active' : ''}`}
                    onClick={() => { setProvider(m.id); setErr(''); }}
                  >
                    {m.label}
                    <small>{ok ? m.sub : 'no disponible'}</small>
                  </button>
                );
              })}
            </div>
            <p className="hint">
              {provider === 'mp' && 'Pagás en pesos chilenos al precio cerrado publicado. La orden se activa sola por webhook de MercadoPago y vuelves a tu espacio de trabajo.'}
              {provider === 'paypal' && 'Se abre el enlace oficial de PayPal por el monto exacto en USD. Al volver, informás el ID de transacción aquí mismo para activar tu orden.'}
              {provider === 'usdt' && 'Transferencia USDT únicamente por red TRON (TRC-20). Verificamos el hash en Tronscan y activamos tu orden bajo 12 h hábiles.'}
            </p>
            <div className="field">
              <label htmlFor="co-email">Correo de contacto {product.kind === 'service' ? '*' : '(recomendado)'}</label>
              <input id="co-email" type="email" required={product.kind === 'service'} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@empresa.com" autoComplete="email" />
            </div>
            <div className="field">
              <label htmlFor="co-coupon">Código de cupón (opcional)</label>
              <input id="co-coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="Ej.: MIDAS10" disabled={provider === 'paypal'} />
              {provider === 'paypal' && <p className="hint">Cupones disponibles pagando con MercadoPago o USDT.</p>}
            </div>
            {err && <div className="alert err" role="alert">{err}</div>}
            <button type="submit" className="btn-gold btn-block" disabled={busy} style={{ marginTop: 18 }}>
              {busy ? 'Generando orden segura…' : `Pagar ${provider === 'mp' ? formatClp(product.clp) : formatUsd(product.usd * 100)} con ${METHODS.find((m) => m.id === provider)?.label}`}
            </button>
          </form>
        ) : (
          <div style={{ marginTop: 18 }}>
            <div className="alert ok">
              Orden <b className="mono">{created.ref}</b> creada por <b>{created.usdLabel}</b> ({created.clpLabel}). Guardá este código: con él recuperas tu pedido desde “Mi pedido”.
            </div>
            {created.provider === 'usdt' && created.address && (
              <>
                <div className="alert gold">
                  Enviá <b>exactamente {created.usdLabel}</b> en <b>USDT por red TRON (TRC-20)</b>. Enviar otra red u otro token puede causar pérdida irreversible de fondos.
                </div>
                <CopyRow label="Dirección USDT (TRC-20)" value={created.address} />
                <CopyRow label="Referencia de la orden (incluir en tu aviso)" value={created.ref} />
              </>
            )}
            {created.provider === 'paypal' && created.url && (
              <div style={{ marginTop: 14 }}>
                <a href={created.url} target="_blank" rel="noopener noreferrer" className="btn-gold btn-block">
                  Abrir pago de {created.usdLabel} en PayPal ↗
                </a>
                <p className="hint">Si la pestaña de PayPal no se abrió, usá el botón. Cuando termines el pago, registrá el comprobante aquí abajo.</p>
              </div>
            )}
            <PaymentProofForm
              refCode={created.ref}
              provider={created.provider}
              defaultEmail={email}
              onSubmitted={() => onOpenOrder(created.ref)}
            />
            <button type="button" className="btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => onOpenOrder(created.ref)}>
              Ver estado de mi orden {created.ref}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
