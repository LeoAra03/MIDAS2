'use client';
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

type Pillar = 'docs' | 'labs' | 'security';
interface Item { id: string; planKey: string; pillar: Pillar; badge: string; name: string; price: string; desc: string; cta: string; }

const ITEMS: Item[] = [
  { id: 'suelto', planKey: 'suelto', pillar: 'docs', badge: '100% AUTÓNOMO · 20 ARCHIVOS', name: 'Pack Compresión PDF Suelto (20 documentos)', price: '$4.990 CLP', desc: 'Reduce peso de carpetas tributarias, balances y contratos PDF sin perder nitidez. Borrado automático en 24h.', cta: 'Comprar pack' },
  { id: 'lote', planKey: 'lote', pillar: 'docs', badge: 'ALTO VOLUMEN · 100 ARCHIVOS', name: 'Pack Empresa / Estudio Contable (100 documentos)', price: '$9.990 CLP', desc: 'Procesamiento masivo de expedientes mensuales con enlaces firmados y eliminación automática a las 24 horas.', cta: 'Comprar lote' },
  { id: 'diagnostico', planKey: 'diagnostico', pillar: 'security', badge: 'MIDAS SECURITY · LEY 21.719', name: 'Diagnóstico Seguridad Web & Cumplimiento Ley 21.719', price: '$120.000 CLP', desc: 'Auditoría técnica de TLS, cabeceras HTTP, SPF/DMARC, exposición web y brechas críticas de datos personales.', cta: 'Iniciar diagnóstico' },
  { id: 'agente', planKey: 'agente', pillar: 'labs', badge: 'MIDAS LABS · AUTOMATIZACIÓN', name: 'Agente IA Operativo para Atención y Gestión', price: '$350.000 CLP', desc: 'Implementación llave en mano de asistente automatizado para clasificación documental, agenda y flujos empresariales.', cta: 'Solicitar implementación' },
];

function Logo() {
  return (
    <svg width="34" height="34" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <polygon points="18,2 33,10.5 33,25.5 18,34 3,25.5 3,10.5" stroke="#D4AF37" strokeWidth="1.8" fill="#0C1424" />
      <path d="M9.5 23.5V12.5L18 19.5L26.5 12.5V23.5" stroke="#FACC15" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function App() {
  const params = useSearchParams();
  const ref = params.get('ref')?.trim() || '';
  const [tab, setTab] = useState<'all' | Pillar>('all');
  const [status, setStatus] = useState<'none' | 'loading' | 'paid' | 'pending' | 'expired'>('none');
  const [token, setToken] = useState('');
  const [rem, setRem] = useState<number | null>(null);
  const [jState, setJState] = useState<'idle' | 'uploading' | 'processing' | 'done' | 'error'>('idle');
  const [jMsg, setJMsg] = useState('');
  const [pct, setPct] = useState(0);
  const [dl, setDl] = useState('');
  const [modal, setModal] = useState<Item | null>(null);
  const [coupon, setCoupon] = useState('');
  const [buying, setBuying] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!ref) { setStatus('none'); return; }
    let ok = true; setStatus('loading');
    fetch(`/v1/orders/status?ref=${encodeURIComponent(ref)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => {
        if (!ok) return;
        if (d.status === 'paid' && d.token) { setStatus('paid'); setToken(d.token); if (typeof d.remaining === 'number') setRem(d.remaining); }
        else setStatus(d.status === 'expired' ? 'expired' : 'pending');
      })
      .catch(() => { if (ok) setStatus('pending'); });
    return () => { ok = false; };
  }, [ref]);

  const list = useMemo(() => (tab === 'all' ? ITEMS : ITEMS.filter((x) => x.pillar === tab)), [tab]);

  async function handleFile(file: File) {
    if (!token) return;
    setJState('uploading'); setJMsg(`Subiendo "${file.name}"...`); setPct(25); setDl('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch('/v1/jobs', { method: 'POST', headers: { 'x-order-token': token }, body: fd });
      if (!r.ok) { setJState('error'); setJMsg('No se pudo procesar (máx. 20 MB o sin cupo).'); setPct(0); return; }
      const c = await r.json();
      const id = c.jobId || c.id; const jt = c.jobToken || c.token;
      setJState('processing'); setJMsg('Optimizando documento...'); setPct(60);
      const t = window.setInterval(async () => {
        const pr = await fetch(`/v1/jobs/${encodeURIComponent(id)}`, { headers: jt ? { Authorization: `Bearer ${jt}` } : undefined });
        if (!pr.ok) return;
        const st = await pr.json();
        if (st.status === 'completed' && st.downloadUrl) {
          window.clearInterval(t); setDl(st.downloadUrl); setJState('done'); setJMsg('Listo.'); setPct(100);
          setRem((p) => (typeof p === 'number' && p > 0 ? p - 1 : p));
        } else if (st.status === 'failed') { window.clearInterval(t); setJState('error'); setJMsg('Error al procesar.'); setPct(0); }
      }, 2000);
    } catch { setJState('error'); setJMsg('Error de red.'); setPct(0); }
  }

  async function checkout(e: React.FormEvent) {
    e.preventDefault(); if (!modal) return;
    setBuying(true); setErr('');
    try {
      const r = await fetch('/v1/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: modal.planKey, coupon: coupon.trim() || undefined }) });
      const d = await r.json().catch(() => ({}));
      const u = d.init_point || d.initPoint;
      if (r.ok && u) { window.location.href = u; return; }
      setErr('No se pudo iniciar el pago en MercadoPago.');
    } catch { setErr('Error de conexión.'); } finally { setBuying(false); }
  }
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Link href="/" className="brand"><Logo /><span><span className="brand-title">MIDAS</span><span className="brand-sub">TECHNOLOGIES</span></span></Link>
          <nav className="nav"><a href="#pilares">MIDAS Docs</a><a href="#pilares">MIDAS Labs</a><a href="#pilares">MIDAS Security</a><a href="#catalogo">Catálogo</a></nav>
          <button type="button" className="btn-outline" onClick={() => { setModal(ITEMS[2]); setErr(''); }}>Iniciar Diagnóstico</button>
        </div>
      </header>
      <main className="wrap">
        {ref && (
          <section className="workspace">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div><span className="badge">ORDEN VERIFICADA</span><h2 style={{ marginTop: 8, fontSize: 20 }}>Espacio de Procesamiento Activo</h2></div>
              <div style={{ textAlign: 'right', fontSize: 13, color: '#94a3b8' }}>
                {typeof rem === 'number' && <strong style={{ display: 'block', color: '#facc15', fontSize: 15 }}>Cupo disponible: {rem} archivos</strong>}
                <span>Ref: {ref.slice(0, 12)}...</span>
              </div>
            </div>
            {status === 'loading' && <p style={{ marginTop: 14 }}>Verificando orden...</p>}
            {status === 'pending' && <p style={{ marginTop: 14, color: '#facc15' }}>Pago pendiente de confirmación. Recarga en unos segundos si ya pagaste.</p>}
            {status === 'expired' && <p style={{ marginTop: 14, color: '#f87171' }}>Orden expirada (24h).</p>}
            {status === 'paid' && (
              <>
                <label className="dropzone">
                  <strong style={{ fontSize: 15 }}>Haz clic para seleccionar tu PDF (máx. 20 MB)</strong>
                  <span style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>Procesamiento aislado · Borrado automático en 24 horas</span>
                  <input type="file" accept=".pdf,application/pdf" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && void handleFile(e.target.files[0])} />
                </label>
                {pct > 0 && <div className="bar"><div style={{ width: `${pct}%` }} /></div>}
                {jMsg && <p style={{ marginTop: 12, fontSize: 14 }}>{jMsg}</p>}
                {jState === 'done' && dl && <div style={{ marginTop: 14 }}><a href={dl} className="btn-gold">Descargar PDF Optimizado</a></div>}
              </>
            )}
          </section>
        )}
        <section className="hero">
          <span className="eyebrow">Infraestructura · Automatización · Cumplimiento</span>
          <h1>TRANSFORMA LA OPERACIÓN Y EL CUMPLIMIENTO DE TU EMPRESA</h1>
          <p className="lead">Procesamiento documental de alta velocidad, agentes operativos con IA y diagnósticos técnicos de seguridad y privacidad para empresas que exigen precisión.</p>
          <div className="hero-actions">
            <button type="button" className="btn-gold" onClick={() => { setModal(ITEMS[2]); setErr(''); }}>Obtén un Diagnóstico Express</button>
            <a href="#catalogo" className="btn-outline">Ver Catálogo Completo</a>
          </div>
          <div className="trust-grid">
            <div className="trust-box"><strong>Borrado Automático en 24h</strong><span>Todos los documentos procesados se eliminan automáticamente tras su entrega.</span></div>
            <div className="trust-box"><strong>Arquitectura Alineada con Estándares Globales</strong><span>Controles técnicos alineados con Ley 21.719, GDPR y mejores prácticas OWASP.</span></div>
          </div>
        </section>
        <section id="pilares" className="section">
          <div className="section-head"><h2>Soluciones por División</h2><p>Un mismo riel tecnológico de alta disponibilidad, pago seguro y entrega trazable.</p></div>
          <div className="grid-3">
            <div className="card"><div><span className="badge">MIDAS DOCS &amp; MEDIA</span><h3>Procesamiento Documental</h3><p>Compresión masiva de PDFs para portales tributarios y licitaciones sin pérdida de legibilidad.</p></div><div className="card-foot"><span className="price">Desde $4.990 CLP</span><a href="#catalogo" className="btn-outline">Ver packs</a></div></div>
            <div className="card"><div><span className="badge">MIDAS LABS</span><h3>Agentes y Flujos con IA</h3><p>Automatización de recepción documental, atención estructurada e integración de procesos repetitivos.</p></div><div className="card-foot"><span className="price">Desde $350.000 CLP</span><a href="#catalogo" className="btn-outline">Explorar</a></div></div>
            <div className="card"><div><span className="badge">MIDAS SECURITY</span><h3>Seguridad y Ley 21.719</h3><p>Diagnóstico técnico de postura web y brechas operativas frente a la normativa de datos personales.</p></div><div className="card-foot"><span className="price">Desde $120.000 CLP</span><a href="#catalogo" className="btn-outline">Auditar</a></div></div>
          </div>
        </section>
        <section id="catalogo" className="section">
          <div className="section-head"><h2>Catálogo y Contratación Directa</h2><p>Pago automatizado vía MercadoPago con activación inmediata.</p></div>
          <div className="tabs">
            {[{ id: 'all', l: 'Todos' }, { id: 'docs', l: 'MIDAS Docs' }, { id: 'security', l: 'MIDAS Security' }, { id: 'labs', l: 'MIDAS Labs' }].map((t) => (
              <button key={t.id} type="button" className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id as 'all' | Pillar)}>{t.l}</button>
            ))}
          </div>
          <div className="grid-2">
            {list.map((it) => (
              <div key={it.id} className="card">
                <div><span className="badge">{it.badge}</span><h3>{it.name}</h3><p>{it.desc}</p></div>
                <div className="card-foot"><span className="price">{it.price}</span><button type="button" className="btn-gold" onClick={() => { setModal(it); setErr(''); }}>{it.cta}</button></div>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="footer"><div className="wrap footer-inner"><span>© {new Date().getFullYear()} MIDAS Technologies.</span><div className="footer-links"><Link href="/terminos">Términos</Link><Link href="/privacidad">Privacidad y Ley 21.719</Link></div></div></footer>
      {modal && (
        <div className="backdrop" onClick={() => setModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <span className="badge">{modal.price}</span><h3 style={{ marginTop: 10, fontSize: 18 }}>{modal.name}</h3>
            <p style={{ marginTop: 8, fontSize: 13, color: '#94a3b8' }}>Serás redirigido a MercadoPago Checkout Pro para completar el pago de forma segura.</p>
            <form onSubmit={checkout}>
              <div className="field"><label>Código de cupón (opcional)</label><input type="text" value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="Opcional" /></div>
              {err && <p style={{ marginTop: 12, fontSize: 13, color: '#f87171' }}>{err}</p>}
              <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn-outline" onClick={() => setModal(null)}>Cancelar</button>
                <button type="submit" className="btn-gold" disabled={buying}>{buying ? 'Conectando...' : 'Pagar con MercadoPago'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<div style={{ minHeight: '100vh', background: '#060b14' }} />}><App /></Suspense>;
}
