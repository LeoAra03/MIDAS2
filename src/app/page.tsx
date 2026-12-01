'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

type Pillar = 'docs' | 'labs' | 'security';

interface CatalogItem {
  id: string;
  planKey: 'suelto' | 'lote' | 'express' | 'diagnostico' | 'agente';
  pillar: Pillar;
  badge: string;
  name: string;
  price: string;
  desc: string;
  cta: string;
}

const ITEMS: CatalogItem[] = [
  {
    id: 'suelto',
    planKey: 'suelto',
    pillar: 'docs',
    badge: '100% AUTÓNOMO · 20 ARCHIVOS',
    name: 'Pack Compresión PDF Suelto (20 documentos)',
    price: '$4.990 CLP',
    desc: 'Reduce el peso de carpetas tributarias, balances y contratos PDF sin perder nitidez. Entrega inmediata y borrado automático en 24h.',
    cta: 'Comprar pack',
  },
  {
    id: 'lote',
    planKey: 'lote',
    pillar: 'docs',
    badge: 'ALTO VOLUMEN · 100 ARCHIVOS',
    name: 'Pack Empresa / Estudio Contable (100 documentos)',
    price: '$9.990 CLP',
    desc: 'Procesamiento masivo de expedientes y documentos mensuales con enlaces firmados y eliminación automática a las 24 horas.',
    cta: 'Comprar lote',
  },
  {
    id: 'diagnostico',
    planKey: 'diagnostico',
    pillar: 'security',
    badge: 'MIDAS SECURITY · LEY 21.719',
    name: 'Diagnóstico Seguridad Web & Cumplimiento Ley 21.719',
    price: '$120.000 CLP',
    desc: 'Auditoría técnica de TLS, cabeceras HTTP, SPF/DMARC, exposición web y brechas críticas de protección de datos con informe ejecutivo.',
    cta: 'Iniciar diagnóstico',
  },
  {
    id: 'agente',
    planKey: 'agente',
    pillar: 'labs',
    badge: 'MIDAS LABS · AUTOMATIZACIÓN',
    name: 'Agente IA Operativo para Atención y Gestión Documental',
    price: '$350.000 CLP',
    desc: 'Implementación llave en mano de asistente automatizado para clasificación documental, agenda y flujos empresariales.',
    cta: 'Solicitar implementación',
  },
];

function MidasMark() {
  return (
    <svg width="34" height="34" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <polygon points="18,2 33,10.5 33,25.5 18,34 3,25.5 3,10.5" stroke="#D4AF37" strokeWidth="1.8" fill="#0C1424" />
      <path d="M9.5 23.5V12.5L18 19.5L26.5 12.5V23.5" stroke="#FACC15" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MidasApp() {
  const params = useSearchParams();
  const ref = params.get('ref')?.trim() || '';

  const [tab, setTab] = useState<'all' | Pillar>('all');
  const [orderStatus, setOrderStatus] = useState<'none' | 'loading' | 'paid' | 'pending' | 'expired'>('none');
  const [orderToken, setOrderToken] = useState<string>('');
  const [remaining, setRemaining] = useState<number | null>(null);

  const [jobState, setJobState] = useState<'idle' | 'uploading' | 'processing' | 'done' | 'error'>('idle');
  const [jobMsg, setJobMsg] = useState<string>('');
  const [pct, setPct] = useState<number>(0);
  const [downloadUrl, setDownloadUrl] = useState<string>('');

  const [modalItem, setModalItem] = useState<CatalogItem | null>(null);
  const [coupon, setCoupon] = useState<string>('');
  const [buying, setBuying] = useState<boolean>(false);
  const [buyError, setBuyError] = useState<string>('');

  useEffect(() => {
    if (!ref) {
      setOrderStatus('none');
      return;
    }
    let alive = true;
    setOrderStatus('loading');
    fetch(`/v1/orders/status?ref=${encodeURIComponent(ref)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => {
        if (!alive) return;
        if (d.status === 'paid' && d.token) {
          setOrderStatus('paid');
          setOrderToken(d.token);
          if (typeof d.remaining === 'number') setRemaining(d.remaining);
        } else if (d.status === 'expired') {
          setOrderStatus('expired');
        } else {
          setOrderStatus('pending');
        }
      })
      .catch(() => {
        if (alive) setOrderStatus('pending');
      });
    return () => { alive = false; };
  }, [ref]);

  const list = useMemo(
    () => (tab === 'all' ? ITEMS : ITEMS.filter((x) => x.pillar === tab)),
    [tab]
  );

  async function handleFile(file: File) {
    if (!orderToken) return;
    setJobState('uploading');
    setJobMsg(`Subiendo "${file.name}" de forma cifrada...`);
    setPct(25);
    setDownloadUrl('');

    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/v1/jobs', {
        method: 'POST',
        headers: { 'x-order-token': orderToken },
        body: fd,
      });
      if (!res.ok) {
        setJobState('error');
        setJobMsg('No se pudo procesar el archivo. Verifica tu cupo disponible o el tamaño (máx. 20 MB).');
        setPct(0);
        return;
      }
      const created = await res.json();
      const jobId = created.jobId || created.id;
      const jobToken = created.jobToken || created.token;

      if (created.status === 'completed' && created.downloadUrl) {
        setDownloadUrl(created.downloadUrl);
        setJobState('done');
        setJobMsg('Archivo optimizado listo.');
        setPct(100);
        return;
      }

      setJobState('processing');
      setJobMsg('Optimizando documento en cola segura...');
      setPct(60);

      const timer = window.setInterval(async () => {
        try {
          const pr = await fetch(`/v1/jobs/${encodeURIComponent(jobId)}`, {
            headers: jobToken ? { Authorization: `Bearer ${jobToken}` } : undefined,
          });
          if (!pr.ok) return;
          const st = await pr.json();
          if (st.status === 'completed' && st.downloadUrl) {
            window.clearInterval(timer);
            setDownloadUrl(st.downloadUrl);
            setJobState('done');
            setJobMsg('Procesamiento completado.');
            setPct(100);
            setRemaining((prev) => (typeof prev === 'number' && prev > 0 ? prev - 1 : prev));
          } else if (st.status === 'failed') {
            window.clearInterval(timer);
            setJobState('error');
            setJobMsg('Error al procesar el documento.');
            setPct(0);
          }
        } catch {
          window.clearInterval(timer);
          setJobState('error');
          setJobMsg('Error de conexión al verificar el estado.');
          setPct(0);
        }
      }, 2000);
    } catch {
      setJobState('error');
      setJobMsg('Error de red al subir el archivo.');
      setPct(0);
    }
  }

  async function startCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!modalItem) return;
    setBuying(true);
    setBuyError('');
    try {
      const res = await fetch('/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: modalItem.planKey,
          coupon: coupon.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const url = data.init_point || data.initPoint || data.checkoutUrl;
      if (res.ok && url) {
        window.location.href = url;
        return;
      }
      setBuyError('No se pudo iniciar el pago en MercadoPago. Intenta nuevamente en unos segundos.');
    } catch {
      setBuyError('Error de red al conectar con la pasarela de pago.');
    } finally {
      setBuying(false);
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Link href="/" className="brand">
            <MidasMark />
            <span>
              <span className="brand-title">MIDAS</span>
              <span className="brand-sub">TECHNOLOGIES</span>
            </span>
          </Link>

          <nav className="nav">
            <a href="#pilares">MIDAS Docs</a>
            <a href="#pilares">MIDAS Labs</a>
            <a href="#pilares">MIDAS Security</a>
            <a href="#catalogo">Catálogo y Precios</a>
          </nav>

          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              setModalItem(ITEMS[2]);
              setBuyError('');
            }}
          >
            Iniciar Diagnóstico
          </button>
        </div>
      </header>

      <main className="wrap">
        {ref && (
          <section className="workspace">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <span className="badge">ORDEN VERIFICADA</span>
                <h2 style={{ marginTop: 8, fontSize: 20 }}>Espacio de Procesamiento Activo</h2>
              </div>
              <div style={{ textAlign: 'right', fontSize: 13, color: '#94a3b8' }}>
                {typeof remaining === 'number' && (
                  <strong style={{ display: 'block', color: '#facc15', fontSize: 15 }}>
                    Cupo disponible: {remaining} archivos
                  </strong>
                )}
                <span>Ref: {ref.slice(0, 12)}...</span>
              </div>
            </div>

            {orderStatus === 'loading' && <p style={{ marginTop: 14 }}>Verificando estado de tu orden...</p>}
            {orderStatus === 'pending' && (
              <p style={{ marginTop: 14, color: '#facc15' }}>
                Pago pendiente de confirmación. Si ya pagaste en MercadoPago, recarga esta página en unos segundos.
              </p>
            )}
            {orderStatus === 'expired' && (
              <p style={{ marginTop: 14, color: '#f87171' }}>
                Esta orden expiró (24h). Selecciona un nuevo plan en el catálogo inferior.
              </p>
            )}

            {orderStatus === 'paid' && (
              <>
                <label className="dropzone">
                  <strong style={{ fontSize: 15 }}>Haz clic aquí para seleccionar tu PDF (máx. 20 MB)</strong>
                  <span style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>
                    Procesamiento aislado en nube · Borrado automático garantizado en 24 horas
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => e.target.files?.[0] && void handleFile(e.target.files[0])}
                  />
                </label>

                {pct > 0 && (
                  <div className="bar">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                )}

                {jobMsg && <p style={{ marginTop: 12, fontSize: 14 }}>{jobMsg}</p>}

                {jobState === 'done' && downloadUrl && (
                  <div style={{ marginTop: 14 }}>
                    <a href={downloadUrl} className="btn-gold">
                      Descargar PDF Optimizado
                    </a>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        <section className="hero">
          <span className="eyebrow">Infraestructura · Automatización · Cumplimiento</span>
          <h1>TRANSFORMA LA OPERACIÓN Y EL CUMPLIMIENTO DE TU EMPRESA</h1>
          <p className="lead">
            Procesamiento documental de alta velocidad, agentes operativos con IA y diagnósticos
            técnicos de seguridad y privacidad para empresas que exigen resultados medibles.
          </p>

          <div className="hero-actions">
            <button
              type="button"
              className="btn-gold"
              onClick={() => {
                setModalItem(ITEMS[2]);
                setBuyError('');
              }}
            >
              Obtén un Diagnóstico Express
            </button>
            <a href="#catalogo" className="btn-outline">
              Ver Catálogo Completo
            </a>
          </div>

          <div className="trust-grid">
            <div className="trust-box">
              <strong>Privacidad y Borrado Automático en 24h</strong>
              <span>Todos los documentos procesados se eliminan automáticamente tras su entrega.</span>
            </div>
            <div className="trust-box">
              <strong>Arquitectura Alineada con Estándares Globales</strong>
              <span>Controles técnicos alineados con Ley 21.719, GDPR y mejores prácticas OWASP.</span>
            </div>
          </div>
        </section>

        <section id="pilares" className="section">
          <div className="section-head">
            <h2>Soluciones por División</h2>
            <p>Un mismo riel tecnológico de alta disponibilidad, pago seguro y entrega trazable.</p>
          </div>

          <div className="grid-3">
            <div className="card">
              <div>
                <span className="badge">MIDAS DOCS &amp; MEDIA</span>
                <h3>Procesamiento Documental</h3>
                <p>
                  Compresión y optimización masiva de PDFs para portales tributarios, licitaciones y
                  archivos corporativos sin pérdida de legibilidad.
                </p>
              </div>
              <div className="card-foot">
                <span className="price">Desde $4.990 CLP</span>
                <a href="#catalogo" className="btn-outline">Ver packs</a>
              </div>
            </div>

            <div className="card">
              <div>
                <span className="badge">MIDAS LABS</span>
                <h3>Agentes y Flujos con IA</h3>
                <p>
                  Automatización de recepción documental, atención estructurada e integración de
                  procesos repetitivos en tu operación diaria.
                </p>
              </div>
              <div className="card-foot">
                <span className="price">Desde $350.000 CLP</span>
                <a href="#catalogo" className="btn-outline">Explorar</a>
              </div>
            </div>

            <div className="card">
              <div>
                <span className="badge">MIDAS SECURITY</span>
                <h3>Seguridad y Ley 21.719</h3>
                <p>
                  Diagnóstico técnico de postura web, endurecimiento de infraestructura y brechas
                  operativas frente a la normativa de datos personales.
                </p>
              </div>
              <div className="card-foot">
                <span className="price">Desde $120.000 CLP</span>
                <a href="#catalogo" className="btn-outline">Auditar</a>
              </div>
            </div>
          </div>
        </section>

        <section id="catalogo" className="section">
          <div className="section-head">
            <h2>Catálogo y Contratación Directa</h2>
            <p>Pago automatizado vía MercadoPago con activación inmediata.</p>
          </div>

          <div className="tabs">
            {[
              { id: 'all', label: 'Todos los servicios' },
              { id: 'docs', label: 'MIDAS Docs' },
              { id: 'security', label: 'MIDAS Security' },
              { id: 'labs', label: 'MIDAS Labs' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                className={`tab ${tab === t.id ? 'active' : ''}`}
                onClick={() => setTab(t.id as 'all' | Pillar)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="grid-2">
            {list.map((item) => (
              <div key={item.id} className="card">
                <div>
                  <span className="badge">{item.badge}</span>
                  <h3>{item.name}</h3>
                  <p>{item.desc}</p>
                </div>
                <div className="card-foot">
                  <span className="price">{item.price}</span>
                  <button
                    type="button"
                    className="btn-gold"
                    onClick={() => {
                      setModalItem(item);
                      setBuyError('');
                    }}
                  >
                    {item.cta}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="wrap footer-inner">
          <span>© {new Date().getFullYear()} MIDAS Technologies · Infraestructura y Automatización.</span>
          <div className="footer-links">
            <Link href="/terminos">Términos y Condiciones</Link>
            <Link href="/privacidad">Privacidad y Ley 21.719</Link>
          </div>
        </div>
      </footer>

      {modalItem && (
        <div className="backdrop" onClick={() => setModalItem(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <span className="badge">{modalItem.price}</span>
            <h3 style={{ marginTop: 10, fontSize: 18 }}>{modalItem.name}</h3>
            <p style={{ marginTop: 8, fontSize: 13, color: '#94a3b8' }}>
              Serás redirigido a Checkout Pro de MercadoPago. Al completar el pago volverás
              automáticamente a tu espacio de trabajo habilitado.
            </p>

            <form onSubmit={startCheckout}>
              <div className="field">
                <label>Código de cupón (opcional)</label>
                <input
                  type="text"
                  value={coupon}
                  onChange={(e) => setCoupon(e.target.value)}
                  placeholder="Ingresa tu código si tienes uno"
                />
              </div>

              {buyError && (
                <p style={{ marginTop: 12, fontSize: 13, color: '#f87171' }}>{buyError}</p>
              )}

              <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn-outline" onClick={() => setModalItem(null)}>
                  Cancelar
                </button>
                <button type="submit" className="btn-gold" disabled={buying}>
                  {buying ? 'Conectando...' : 'Pagar con MercadoPago'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', background: '#060b14' }} />}>
      <MidasApp />
    </Suspense>
  );
}
