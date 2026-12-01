'use client';
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

type Pillar = 'docs' | 'labs' | 'security';
interface Item { id:string; planKey:string; pillar:Pillar; badge:string; name:string; price:string; desc:string; cta:string }

const ITEMS: Item[] = [
  { id:'p05', planKey:'p05', pillar:'docs', badge:'ENTRADA · 20 ARCHIVOS', name:'Pack Compresión PDF (20 documentos)', price:'$5 USD', desc:'Reduce el peso de expedientes, balances y contratos sin perder nitidez. Borrado automático en 24 h.', cta:'Comprar pack' },
  { id:'p29', planKey:'p29', pillar:'security', badge:'EXPRESS · 24 H', name:'Auditoría Express de un Flujo', price:'$29 USD', desc:'Revisión de un proceso puntual: cuello de botella, riesgo y plan de corrección en una página.', cta:'Auditar flujo' },
  { id:'p49', planKey:'p49', pillar:'docs', badge:'WEB · 72 H', name:'Landing de una Sección', price:'$49 USD', desc:'Página de captación rápida, responsive, con formulario y analítica básica.', cta:'Contratar landing' },
  { id:'p79', planKey:'p79', pillar:'labs', badge:'AUTOMATIZACIÓN · 1 FLUJO', name:'Automatización Simple (n8n / Make)', price:'$79 USD', desc:'Un flujo que conecta tus herramientas y elimina trabajo manual repetitivo.', cta:'Automatizar' },
  { id:'p120', planKey:'p120', pillar:'security', badge:'MIDAS SECURITY · 48 H', name:'Diagnóstico Técnico y Cumplimiento (6 puntos)', price:'$120 USD', desc:'TLS, cabeceras, SPF/DMARC, superficie expuesta, brechas de datos y plan priorizado.', cta:'Iniciar diagnóstico' },
  { id:'p190', planKey:'p190', pillar:'labs', badge:'MIDAS LABS · ATENCIÓN', name:'Agente de Atención WhatsApp / Telegram', price:'$190 USD', desc:'Asistente que responde, clasifica consultas y deriva a humano con contexto.', cta:'Implementar agente' },
  { id:'p350', planKey:'p350', pillar:'labs', badge:'MIDAS LABS · LLAVE EN MANO', name:'Implementación de Agente Completa', price:'$350 USD', desc:'Agente operativo con base documental, agenda y flujos internos integrados.', cta:'Solicitar implementación' },
  { id:'p450', planKey:'p450', pillar:'labs', badge:'DATOS · PIPELINE', name:'Scraping y Pipeline de Datos', price:'$450 USD', desc:'Extracción programada, normalización y entrega en base o CSV con monitoreo.', cta:'Construir pipeline' },
  { id:'p690', planKey:'p690', pillar:'labs', badge:'SISTEMA COMPLETO', name:'Sistema Completo: web + pagos + agente', price:'$690 USD', desc:'Sitio, checkout y agente funcionando juntos, con despliegue y traspaso.', cta:'Contratar sistema' },
];

const Ico = ({ d }: { d: string }) => (
  <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const I_DOC = 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5';
const I_CHIP = 'M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2M7 7h10v10H7z';
const I_SHIELD = 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6zM9.4 12l1.9 1.9 3.4-3.7';
function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <polygon points="18,2 33,10.5 33,25.5 18,34 3,25.5 3,10.5" stroke="#D4AF37" strokeWidth="1.7" fill="#0B1017" />
      <path d="M9.5 23.5V12.5L18 19.5L26.5 12.5V23.5" stroke="#F5D76E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function App() {
  const params = useSearchParams();
  const ref = params.get('ref')?.trim() || '';
  const [tab, setTab] = useState<'all' | Pillar>('all');
  const [status, setStatus] = useState<'none'|'loading'|'paid'|'pending'|'expired'>('none');
  const [token, setToken] = useState('');
  const [rem, setRem] = useState<number|null>(null);
  const [jState, setJState] = useState<'idle'|'uploading'|'processing'|'done'|'error'>('idle');
  const [jMsg, setJMsg] = useState('');
  const [pct, setPct] = useState(0);
  const [usdt, setUsdt] = useState<{address:string;memo:string;usd:number}|null>(null);
  const [dl, setDl] = useState('');
  const [modal, setModal] = useState<Item|null>(null);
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

  async function pay(provider: string) {
    if (!modal) return;
    setBuying(true); setErr(''); setUsdt(null);
    try {
      const r = await fetch('/v1/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product: modal.planKey, provider, coupon: coupon.trim() || undefined }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(provider === 'usdt' ? 'USDT no habilitado todavía.' : 'No se pudo iniciar el pago.'); return; }
      if (provider === 'usdt') { setUsdt({ address: d.address, memo: d.memo, usd: d.usd }); return; }
      const u = d.url || d.init_point || d.initPoint;
      if (u) { window.location.href = u; return; }
      setErr('No se pudo iniciar el pago.');
    } catch { setErr('Error de conexión.'); } finally { setBuying(false); }
  }
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Link href="/" className="brand"><Logo /><span className="brand-title">MIDAS</span></Link>
          <nav className="nav"><a href="#docs">MIDAS Docs</a><a href="#labs">MIDAS Labs</a><a href="#security">MIDAS Security</a><a href="#catalogo">Catálogo</a><a href="#soporte">Soporte Global</a></nav>
          <button type="button" className="btn-outline" onClick={() => { setModal(ITEMS[4]); setErr(''); }}>Iniciar Diagnóstico</button>
        </div>
      </header>
      <main className="wrap">
        {ref && (
          <section className="workspace">
            <div style={{ display:'flex', justifyContent:'space-between', flexWrap:'wrap', gap:12 }}>
              <div><span className="badge">ORDEN VERIFICADA</span><h2 style={{ marginTop:8, fontSize:19 }}>Espacio de Procesamiento Activo</h2></div>
              <div style={{ textAlign:'right', fontSize:13, color:'#8b98a8' }}>
                {typeof rem === 'number' && <strong style={{ display:'block', color:'#f5d76e', fontSize:15 }}>Cupo disponible: {rem} archivos</strong>}
                <span>Ref: {ref.slice(0,12)}...</span>
              </div>
            </div>
            {status === 'loading' && <p style={{ marginTop:14 }}>Verificando orden...</p>}
            {status === 'pending' && <p style={{ marginTop:14, color:'#f5d76e' }}>Pago pendiente de confirmación. Recarga en unos segundos si ya pagaste.</p>}
            {status === 'expired' && <p style={{ marginTop:14, color:'#f87171' }}>Orden expirada (24 h).</p>}
            {status === 'paid' && (
              <>
                <label className="dropzone">
                  <strong style={{ fontSize:15 }}>Haz clic para seleccionar tu PDF (máx. 20 MB)</strong>
                  <span style={{ fontSize:12, color:'#8b98a8', marginTop:6 }}>Procesamiento aislado · Borrado automático en 24 horas</span>
                  <input type="file" accept=".pdf,application/pdf" style={{ display:'none' }} onChange={(e) => e.target.files?.[0] && void handleFile(e.target.files[0])} />
                </label>
                {pct > 0 && <div className="bar"><div style={{ width:`${pct}%` }} /></div>}
                {jMsg && <p style={{ marginTop:12, fontSize:14 }}>{jMsg}</p>}
                {jState === 'done' && dl && <div style={{ marginTop:14 }}><a href={dl} className="btn-gold">Descargar PDF Optimizado</a></div>}
              </>
            )}
          </section>
        )}
        <section className="hero">
          <div>
            <span className="pill">PRIVACIDAD GLOBAL · BORRADO AUTOMÁTICO EN 24 H · GDPR / CCPA / SOC 2</span>
            <h1>TRANSFORMA LA OPERACIÓN Y LA SEGURIDAD DE TU EMPRESA</h1>
            <p className="lead">Automatización con IA, procesamiento masivo de archivos y ciberseguridad avanzada a nivel global. Sin instalación, 100% seguro y confidencial.</p>
            <div className="hero-actions">
              <button type="button" className="btn-gold" onClick={() => { setModal(ITEMS[4]); setErr(''); }}>Obtener Diagnóstico Express</button>
              <a href="#catalogo" className="btn-outline">Ver Catálogo</a>
            </div>
          </div>
          <div className="orb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.5l8 3.4v7c0 4.9-3.3 8.8-8 10.1-4.7-1.3-8-5.2-8-10.1v-7z"/><path d="M9.3 12.2l2 2 3.5-3.9"/></svg></div>
        </section>
        <section className="section">
          <div className="grid-3">
            <div className="card" id="docs"><div><Ico d={I_DOC} /><span className="badge">MIDAS DOCS &amp; MEDIA · TIER 1-2</span><h3>Procesamiento de Archivos Masivo</h3><p>Conversión, compresión y optimización de documentos para portales y licitaciones.</p></div><div className="card-foot"><span className="price">Desde $5 USD</span><a href="#catalogo" className="btn-outline">Ver packs</a></div></div>
            <div className="card" id="labs"><div><Ico d={I_CHIP} /><span className="badge">MIDAS LABS · TIER 3</span><h3>Agentes y Procesos con IA</h3><p>Automatización de recepción, atención estructurada y flujos internos repetitivos.</p></div><div className="card-foot"><span className="price">Desde $350 USD</span><a href="#catalogo" className="btn-outline">Explorar</a></div></div>
            <div className="card" id="security"><div><Ico d={I_SHIELD} /><span className="badge">MIDAS SECURITY · TIER 4-5</span><h3>Ciberseguridad y Cumplimiento</h3><p>Postura técnica, superficie expuesta y brechas frente a GDPR, CCPA y SOC 2.</p></div><div className="card-foot"><span className="price">Desde $120 USD</span><a href="#catalogo" className="btn-outline">Auditar</a></div></div>
          </div>
        </section>
        <section id="catalogo" className="section">
          <div className="section-head"><h2>Catálogo y Contratación Directa</h2><p>Checkout automatizado con activación inmediata. El cobro se procesa en la moneda de la cuenta, equivalente al tipo de cambio del día.</p></div>
          <div className="tabs">
            {[{id:'all',l:'Todos'},{id:'docs',l:'MIDAS Docs'},{id:'security',l:'MIDAS Security'},{id:'labs',l:'MIDAS Labs'}].map((t) => (
              <button key={t.id} type="button" className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id as 'all'|Pillar)}>{t.l}</button>
            ))}
          </div>
          <div className="grid-2">
            {list.map((it) => (
              <div key={it.id} className="card"><div><span className="badge">{it.badge}</span><h3>{it.name}</h3><p>{it.desc}</p></div><div className="card-foot"><span className="price">{it.price}</span><button type="button" className="btn-gold" onClick={() => { setModal(it); setErr(''); }}>{it.cta}</button></div></div>
            ))}
          </div>
        </section>
        <section id="proceso" className="section">
          <div className="section-head"><h2>Cómo se contrata</h2><p>Sin reuniones obligatorias. Alcance cerrado, entregables escritos y pago antes de iniciar.</p></div>
          <div style={{ display:'grid', gap:12, gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))' }}>
            <div className="card"><div><span className="badge">PASO 1</span><h3>Elegís y pagás</h3><p>Seleccionás el servicio, pagás con PayPal o USDT y recibís un código de pedido.</p></div></div>
            <div className="card"><div><span className="badge">PASO 2</span><h3>Alcance por escrito</h3><p>Confirmamos por correo qué entra y qué no. Si el alcance no cierra, devolución del 100%.</p></div></div>
            <div className="card"><div><span className="badge">PASO 3</span><h3>Entrega verificable</h3><p>Informe o sistema entregado con evidencia reproducible y 7 días de ajustes.</p></div></div>
          </div>
        </section>
        <section id="confianza" className="section">
          <div className="section-head"><h2>Garantías</h2><p>Lo que respalda el pago.</p></div>
          <ul style={{ lineHeight:1.9, fontSize:14, color:'#b9c4d1', paddingLeft:18 }}>
            <li>Devolución total si el alcance no se puede cumplir.</li>
            <li>Borrado de archivos a las 24 h, sin copias de respaldo.</li>
            <li>Informe con hallazgos y evidencia reproducible.</li>
            <li>Precio en USD, sin recargo por país.</li>
          </ul>
        </section>
        <section id="soporte" className="section">
          <div className="section-head"><h2>Soporte Global</h2><p>Atención asíncrona en español e inglés, 7 días. Respuesta bajo 12 horas hábiles.</p></div>
          <a className="btn-outline" href="mailto:hola@midas-leoara.duckdns.org">hola@midas-leoara.duckdns.org</a>
        </section>
      </main>
      <footer className="footer"><div className="wrap footer-inner"><div className="logos"><span>mercado pago</span><span>Cloudflare</span><span>GitHub</span><span>Docker</span><span>OpenAI</span></div><span>© {new Date().getFullYear()} MIDAS Technologies. Infraestructura y Seguridad Global.</span><div className="footer-links"><Link href="/terminos">Términos</Link><Link href="/privacidad">Privacidad</Link></div></div></footer>
      {modal && (
        <div className="backdrop" onClick={() => setModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <span className="badge">{modal.price}</span><h3 style={{ marginTop:10, fontSize:17 }}>{modal.name}</h3>
            <p style={{ marginTop:8, fontSize:13, color:'#8b98a8' }}>Elegí el medio de pago. El pedido queda reservado 24 h con un código de referencia.</p>
            <form onSubmit={(e) => { e.preventDefault(); pay('paypal'); }}>
              <div className="field"><label>Código de cupón (opcional)</label><input type="text" value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="Opcional" /></div>
              {err && <p style={{ marginTop:12, fontSize:13, color:'#f87171' }}>{err}</p>}
              {usdt ? (
                <div style={{ marginTop:14, padding:12, border:'1px solid #2a3442', borderRadius:8, fontSize:13 }}>
                  <p>Envía <b>{usdt.usd} USDT</b> por red TRC-20 a:</p>
                  <code style={{ display:'block', wordBreak:'break-all', margin:'8px 0', color:'#F5D76E' }}>{usdt.address}</code>
                  <p>Memo obligatorio: <b>{usdt.memo}</b></p>
                  <p style={{ color:'#8b98a8', marginTop:6 }}>Avisá a hola@midas-leoara.duckdns.org con el memo. Entrega bajo 12 h.</p>
                </div>
              ) : (
                <div style={{ marginTop:18, display:'grid', gap:8 }}>
                  <button type="submit" className="btn-gold" disabled={buying}>{buying ? 'Conectando...' : 'Pagar ' + modal.price + ' con PayPal'}</button>
                  <button type="button" className="btn-outline" disabled={buying} onClick={() => pay('usdt')}>Pagar con USDT (TRC-20)</button>
                  <button type="button" className="btn-outline" disabled={buying} onClick={() => pay('mp')}>Pagar en CLP (MercadoPago)</button>
                </div>
              )}
              <div style={{ marginTop:12, textAlign:'right' }}>
                <button type="button" className="btn-outline" onClick={() => setModal(null)}>Cerrar</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<div style={{ minHeight:'100vh', background:'#05070b' }} />}><App /></Suspense>;
}
