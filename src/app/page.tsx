'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
const PLANS = [
  { id: 'suelto', n: 'Suelto', p: '4.990', d: '20 PDF · 24h' },
  { id: 'lote', n: 'Lote', p: '9.990', d: '100 PDF · 24h' },
  { id: 'express', n: 'Express', p: '14.990', d: '100 PDF · VIP' }
];
const W = { maxWidth: 680, margin: '0 auto', padding: 24 };
const C = { border: '1px solid #ccc', borderRadius: 8,
  padding: 14, marginBottom: 10, cursor: 'pointer' };
const B = { background: '#111', color: '#fff', padding: 14,
  borderRadius: 8, display: 'block', textAlign: 'center' as const };
function Flow() {
  const ref = useSearchParams().get('ref') ?? '';
  const [tk, setTk] = useState('');
  const [st, setSt] = useState('idle');
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!ref) return;
    setSt('wait'); setMsg('Confirmando pago...');
    const t = setInterval(async () => {
      const r = await fetch(`/v1/orders/status?ref=${ref}`);
      const d = await r.json();
      if (d.status === 'paid') {
        setTk(d.token); setSt('ok'); setMsg(''); clearInterval(t);
      }
    }, 3000);
    return () => clearInterval(t);
  }, [ref]);
  async function buy(plan: string) {
    setMsg('Abriendo MercadoPago...');
    const r = await fetch('/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan }),
    });
    const d = await r.json();
    if (d.initPoint) window.location.href = d.initPoint;
    else setMsg('Error al iniciar pago');
  }
  async function send(file: File) {
    setSt('work'); setMsg('Comprimiendo PDF...');
    const fd = new FormData(); fd.append('file', file);
    const r = await fetch('/v1/jobs', {
      method: 'POST', headers: { 'x-order-token': tk }, body: fd
    });
    const j = await r.json();
    if (!j.jobId) { setSt('ok'); setMsg(j.error ?? 'Error'); return; }
    const p = setInterval(async () => {
      const res = await fetch(`/v1/jobs/${j.jobId}`, {
        headers: { Authorization: `Bearer ${j.jobToken}` }
      });
      const s = await res.json();
      if (s.status === 'completed' && s.downloadUrl) {
        setUrl(s.downloadUrl); setSt('done'); setMsg('');
        clearInterval(p);
      }
      if (s.status === 'failed') {
        setSt('ok'); setMsg('Error al comprimir'); clearInterval(p);
      }
    }, 2000);
  }
  return (
    <main style={W}>
      <h1>MIDAS · Compresión PDF</h1>
      {msg && <p>{msg}</p>}
      {st === 'idle' && PLANS.map(x => (
        <div key={x.id} style={C} onClick={() => buy(x.id)}>
          <strong>{x.n} — CLP {x.p}</strong>
          <div>{x.d}</div>
        </div>
      ))}
      {st === 'ok' && <input type="file" accept=".pdf"
        onChange={e => e.target.files?.[0] && send(e.target.files[0])} />}
      {st === 'done' && <a href={url} style={B}>Descargar PDF</a>}
    </main>
  );
}
export default function Page() {
  return <Suspense fallback={null}><Flow /></Suspense>;
}
