'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PRODUCTS, formatClp, formatUsd, type Pillar, type Product } from '../../server/catalog';
import { Brand } from '../components/Brand';
import { CheckoutModal } from '../components/CheckoutModal';
import { OrderLookupModal } from '../components/OrderLookupModal';
import { OrderWorkspace } from '../components/OrderWorkspace';
import { SupportForm } from '../components/SupportForm';
import { SystemHealth } from '../components/SystemHealth';
import { WhatsAppCta } from '../components/WhatsAppCta';
import { useMotionFx } from '../components/useMotionFx';
import { captureAttribution } from '../lib/attribution';
import type { PaymentCapabilities } from '../lib/api-types';

const CATALOG = Object.values(PRODUCTS).sort((a, b) => b.usd - a.usd);

const Ico = ({ d }: { d: string }) => (
  <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const I_DOC = 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4';
const I_CHIP = 'M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2M7 7h10v10H7z';
const I_SHIELD = 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6zM9.4 12l1.9 1.9 3.4-3.7';

function minPrice(pillar: Pillar): Product {
  return CATALOG.filter((p) => p.pillar === pillar).reduce((min, p) => (p.usd < min.usd ? p : min));
}

function HomeApp() {
  const params = useSearchParams();
  const queryRef = params.get('ref')?.trim().toUpperCase() || '';
  const [activeRef, setActiveRef] = useState(queryRef);
  const [tab, setTab] = useState<'all' | Pillar>('all');
  const [selected, setSelected] = useState<Product | null>(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<PaymentCapabilities | null>(null);
  const cancelled = params.get('cancelled') === '1';

  useMotionFx([tab, activeRef]);

  useEffect(() => { setActiveRef(queryRef); }, [queryRef]);

  useEffect(() => {
    captureAttribution(window.location.search);
    fetch('/v1/products')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { payments?: PaymentCapabilities } | null) => { if (d?.payments) setCapabilities(d.payments); })
      .catch(() => undefined);

    const wantedPlan = params.get('plan');
    if (wantedPlan && PRODUCTS[wantedPlan]) {
      setSelected(PRODUCTS[wantedPlan]);
      const url = new URL(window.location.href);
      url.searchParams.delete('plan');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = useMemo(() => (tab === 'all' ? CATALOG : CATALOG.filter((x) => x.pillar === tab)), [tab]);

  const openOrder = useCallback((ref: string) => {
    setLookupOpen(false);
    setSelected(null);
    setActiveRef(ref);
    const url = new URL(window.location.href);
    url.searchParams.delete('cancelled');
    url.searchParams.delete('provider');
    url.searchParams.set('ref', ref);
    window.history.replaceState(null, '', url.pathname + '?' + url.searchParams.toString());
    window.setTimeout(() => document.getElementById('mi-orden')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }, []);

  const docsMin = minPrice('docs');
  const secMin = minPrice('security');
  const labsMin = minPrice('labs');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ProfessionalService',
    name: 'MIDAS Technologies',
    url: capabilities?.siteUrl ?? 'https://midas-tech.duckdns.org',
    logo: 'https://midas-tech.duckdns.org/brand/icon-192.png',
    description: 'Automatización operativa con IA, diagnóstico de seguridad y compresión documental con borrado automático en 24 horas.',
    areaServed: 'Worldwide',
    availableLanguage: ['es', 'en'],
    makesOffer: CATALOG.map((p) => ({
      '@type': 'Offer',
      name: p.title,
      description: p.desc,
      priceSpecification: [
        { '@type': 'PriceSpecification', price: p.usd, priceCurrency: 'USD' },
        { '@type': 'PriceSpecification', price: p.clp, priceCurrency: 'CLP' },
      ],
    })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <nav className="nav" aria-label="Navegación principal">
            <a href="#soluciones">Soluciones</a>
            <a href="#catalogo">Catálogo</a>
            <Link href="/playground/">Diagnóstico PDF gratis</Link>
            <a href="#proceso">Cómo trabajamos</a>
            <a href="#garantias">Garantías</a>
            <a href="#soporte">Soporte</a>
          </nav>
          <div className="top-actions">
            <button type="button" className="btn-ghost btn-sm hide-sm" onClick={() => setLookupOpen(true)}>Mi pedido</button>
            <button type="button" className="btn-gold btn-sm" onClick={() => setSelected(PRODUCTS.p120)}>Diagnóstico 48 h</button>
          </div>
        </div>
      </header>

      <main className="wrap" id="contenido">
        {activeRef && (
          <>
            {cancelled && <div className="alert gold" style={{ marginTop: 20 }}>El pago fue cancelado o quedó pendiente en la pasarela. No se realizó ningún cobro adicional; puedes reintentar abajo.</div>}
            <OrderWorkspace refCode={activeRef} onReorder={(key) => PRODUCTS[key] && setSelected(PRODUCTS[key])} />
          </>
        )}

        <section className="hero">
          <div>
            <span className="pill"><span className="dot" aria-hidden="true" />Borrado de PDFs en 24 h · Precios cerrados USD / CLP · ES / EN</span>
            <h1>Operación asistida por IA, <span className="gold">seguridad medible</span> y documentos que sí entran.</h1>
            <p className="lead">
              Comprimimos lotes de PDF sin perder legibilidad, auditamos la superficie técnica de tu empresa y desplegamos agentes que trabajan dentro de tus flujos. Sin instalar software y con alcance cerrado por escrito.
            </p>
            <div className="hero-actions">
              <a href="#catalogo" className="btn-gold">Ver catálogo y precios</a>
              <Link href="/playground/" className="btn-outline">Medir mi PDF gratis (sin subirlo)</Link>
              <WhatsAppCta className="btn-outline" />
              <button type="button" className="btn-ghost" onClick={() => setLookupOpen(true)}>Ya tengo una orden</button>
            </div>
            <div className="launch-trust" aria-label="Datos operativos principales">
              <span><strong>24 h</strong> borrado máximo</span>
              <span><strong>Sin registro</strong> para descargar</span>
              <span><strong>Cifrado</strong> en tránsito</span>
            </div>
            <ul className="hero-facts">
              <li>Procesamiento aislado con Ghostscript <span className="mono">-dSAFER</span></li>
              <li>Purga automática de originales y salidas a las 24 h</li>
              <li>Confirmación automática con MercadoPago</li>
              <li>Alcance escrito o devolución del 100% antes de iniciar</li>
            </ul>
          </div>
          <div className="showcase">
            <div className="emblem-stage">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/midas-emblem.webp" alt="Emblema MIDAS Technologies" width={250} height={250} fetchPriority="high" />
              <SystemHealth />
            </div>
          </div>
        </section>

        <section id="soluciones" className="section">
          <div className="section-head reveal">
            <span className="eyebrow">Tres líneas de servicio</span>
            <h2>Un mismo estándar: evidencia reproducible y cero residuos innecesarios.</h2>
            <p>Cada entrega define qué entra, qué no entra y cómo se verifica antes de empezar.</p>
          </div>
          <div className="grid-3">
            <article className="card reveal" id="docs" data-spot="">
              <div>
                <Ico d={I_DOC} />
                <span className="badge">MIDAS DOCS</span>
                <h3>Procesamiento documental</h3>
                <p>Compresión por lote para portales de licitación, tribunales, aseguradoras y envíos a clientes, con descarga inmediata.</p>
              </div>
              <div className="card-foot">
                <div className="price"><strong>Desde {formatUsd(docsMin.usd * 100)}</strong><span>20 documentos · activación automática</span></div>
                <button type="button" className="btn-outline btn-sm" onClick={() => setSelected(docsMin)}>Comprimir PDFs</button>
              </div>
            </article>
            <article className="card reveal" id="security" data-spot="">
              <div>
                <Ico d={I_SHIELD} />
                <span className="badge">MIDAS SECURITY</span>
                <h3>Seguridad y cumplimiento aplicado</h3>
                <p>Revisión de TLS, cabeceras HTTP, SPF/DKIM/DMARC, exposición pública y brechas frente a criterios GDPR/CCPA y controles SOC 2.</p>
              </div>
              <div className="card-foot">
                <div className="price"><strong>Desde {formatUsd(secMin.usd * 100)}</strong><span>Entrega 24–48 h con evidencia</span></div>
                <button type="button" className="btn-outline btn-sm" onClick={() => setSelected(PRODUCTS.p120)}>Auditar postura</button>
              </div>
            </article>
            <article className="card reveal" id="labs" data-spot="">
              <div>
                <Ico d={I_CHIP} />
                <span className="badge">MIDAS LABS</span>
                <h3>Agentes y automatización</h3>
                <p>Landing pages, flujos n8n/Make, pipelines de datos y agentes de atención en WhatsApp o Telegram con derivación a humano.</p>
              </div>
              <div className="card-foot">
                <div className="price"><strong>Desde {formatUsd(labsMin.usd * 100)}</strong><span>Alcance cerrado y traspaso</span></div>
                <button type="button" className="btn-outline btn-sm" onClick={() => { setTab('labs'); document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth' }); }}>Explorar Labs</button>
              </div>
            </article>
          </div>
        </section>

        <section className="section">
          <div className="callout reveal">
            <div>
              <span className="eyebrow">Herramienta gratuita · 100% en tu navegador</span>
              <h3>¿Tu PDF pasará el límite del portal? Mídelo en 5 segundos sin subirlo.</h3>
              <p>Abre cualquier PDF localmente y obtén peso exacto, páginas, metadatos expuestos (autor/software) y semáforo frente a límites de 5, 10, 20 y 25 MB. El archivo nunca sale de tu equipo.</p>
            </div>
            <Link href="/playground/" className="btn-gold">Abrir diagnóstico local →</Link>
          </div>
        </section>

        <section id="catalogo" className="section">
          <div className="section-head reveal">
            <span className="eyebrow">Catálogo · Contratación directa</span>
            <h2>Precio cerrado, entregables claros.</h2>
            <p>Pagos en CLP con confirmación automática vía MercadoPago, o en USD con PayPal y USDT (TRC-20). Sin suscripciones ni cargos ocultos.</p>
          </div>
          <div className="tabs" role="tablist" aria-label="Filtrar catálogo">
            {([{ id: 'all', l: 'Todos' }, { id: 'docs', l: 'MIDAS Docs' }, { id: 'security', l: 'MIDAS Security' }, { id: 'labs', l: 'MIDAS Labs' }] as const).map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>{t.l}</button>
            ))}
          </div>
          <div className="grid-2">
            {list.map((it) => (
              <article key={it.key} className="card reveal" data-spot="">
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span className="badge">{it.badge}</span>
                    {it.key === 'p690' && <span className="badge ok">Recomendado</span>}
                    {it.key === 'p690' && <span className="badge neutral">Cobra el total del proyecto</span>}
                  </div>
                  <h3>{it.title}</h3>
                  <p>{it.desc}</p>
                  <ul className="check-list">
                    {it.deliverables.map((d) => <li key={d}>{d}</li>)}
                  </ul>
                </div>
                <div className="card-foot">
                  <div className="price">
                    <strong>{formatUsd(it.usd * 100)}</strong>
                    <span>{formatClp(it.clp)} con MercadoPago · Pago único</span>
                  </div>
                  <button type="button" className="btn-gold btn-sm" onClick={() => setSelected(it)}>
                    {it.kind === 'pdf_pack' ? 'Comprar pack' : 'Contratar'} →
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section id="proceso" className="section">
          <div className="section-head reveal">
            <span className="eyebrow">Protocolo de ejecución</span>
            <h2>De la orden a la entrega en tres pasos.</h2>
            <p>Sin reuniones obligatorias para servicios de alcance cerrado.</p>
          </div>
          <div className="grid-3">
            <article className="card reveal" data-spot="">
              <div><span className="step-num">01</span><h3>Elegís y pagás</h3><p>Recibís un código único <span className="mono">MD-…</span>. Con MercadoPago la activación es automática; con PayPal o USDT verificamos el comprobante bajo 12 h hábiles.</p></div>
            </article>
            <article className="card reveal" data-spot="">
              <div><span className="step-num">02</span><h3>Alcance por escrito</h3><p>En servicios, completás un brief breve en tu espacio de orden. Confirmamos entradas, exclusiones y fecha. Si el alcance no es viable, devolvemos el 100%.</p></div>
            </article>
            <article className="card reveal" data-spot="">
              <div><span className="step-num">03</span><h3>Entrega verificable y purga</h3><p>PDFs listos para descargar al momento o informe/sistema con evidencia reproducible y 7 días de ajustes. Los documentos se borran a las 24 h.</p></div>
            </article>
          </div>
        </section>

        <section id="garantias" className="section">
          <div className="grid-2">
            <div className="section-head reveal" style={{ marginBottom: 0 }}>
              <span className="eyebrow">Garantías y límites claros</span>
              <h2>Lo que respalda tu pago, sin letra ambigua.</h2>
              <p>Publicamos también lo que no hacemos para que puedas evaluarnos con criterio técnico.</p>
            </div>
            <div className="card reveal" data-spot="">
              <ul className="check-list" style={{ marginTop: 0 }}>
                <li><b>Devolución del 100%</b> si antes de ejecutar determinamos que el alcance no se puede cumplir.</li>
                <li><b>Borrado en 24 h</b> de PDFs originales y comprimidos en MIDAS Docs; opción de purga inmediata tras descargar.</li>
                <li><b>Evidencia reproducible</b> en cada diagnóstico: comando, cabecera o prueba detrás de cada hallazgo.</li>
                <li><b>7 días de ajustes</b> sobre el alcance contratado en desarrollos y automatizaciones.</li>
                <li><b>Sin certificaciones infladas:</b> evaluamos brechas frente a controles GDPR/CCPA/SOC 2; no somos un organismo certificador.</li>
                <li><b>Costos de terceros</b> (hosting, API de WhatsApp, tokens LLM o dominios propios del cliente) no están incluidos salvo indicación escrita.</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="faq-title">
          <div className="section-head reveal">
            <span className="eyebrow">Preguntas frecuentes</span>
            <h2 id="faq-title">Antes de contratar</h2>
          </div>
          <div className="faq reveal">
            <details>
              <summary>¿El Sistema Completo de $690 USD cobra el total o es una seña?</summary>
              <p>Cobra el <b>total del proyecto en un único pago</b>: $690 USD (o $660.000 CLP por MercadoPago). No es seña ni suscripción. Incluye los entregables publicados y el alcance confirmado por escrito; no genera cargos mensuales de MIDAS.</p>
            </details>
            <details>
              <summary>¿Qué pasa con mis archivos después de comprimirlos?</summary>
              <p>Se guardan cifrados en tránsito dentro de un bucket S3 privado y se procesan en un worker sin privilegios. Un proceso automático los elimina a las 24 h (o cuando vence tu orden si fuera antes) y también puedes pulsar “Purgar ahora” tras descargar. No entrenamos modelos con tus documentos.</p>
            </details>
            <details>
              <summary>¿Cómo sé que mi pago quedó registrado?</summary>
              <p>Toda compra genera un código <span className="mono">MD-…</span>. En MercadoPago recibimos un webhook firmado que marca la orden como pagada automáticamente. En PayPal y USDT registras el ID/hash de transacción en tu espacio de orden y lo verificamos contra la pasarela o Tronscan antes de activar.</p>
            </details>
            <details>
              <summary>¿En qué idiomas y países atienden?</summary>
              <p>Operamos de forma remota en español e inglés para clientes de cualquier país. Los precios están cerrados en USD y CLP. Si necesitas un documento tributario específico de tu jurisdicción, consúltanos por soporte antes de pagar.</p>
            </details>
          </div>
        </section>

        <section id="soporte" className="section">
          <div className="section-head reveal">
            <span className="eyebrow">Soporte global</span>
            <h2>Hablemos de tu orden o de tu proceso.</h2>
            <p>Atención asíncrona en español e inglés. Respuesta bajo 12 horas hábiles.</p>
          </div>
          <div className="reveal">
            <SupportForm supportEmail={capabilities?.supportEmail} />
            <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <WhatsAppCta className="btn-outline btn-sm" label="Consultar por WhatsApp" />
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="wrap footer-inner">
          <div>
            <strong style={{ color: 'var(--text)' }}>MIDAS Technologies</strong>
            <div>© {new Date().getFullYear()} · Automatización, seguridad aplicada y procesamiento documental.</div>
          </div>
          <div className="stack" aria-label="Tecnologías utilizadas">
            <span>PostgreSQL</span><span>Redis</span><span>Fastify</span><span>Caddy</span><span>Ghostscript</span><span>Google Gemini</span><span>Mercado Pago</span>
          </div>
          <div className="footer-links">
            <Link href="/playground/">Diagnóstico PDF</Link>
            <Link href="/terminos/">Términos</Link>
            <Link href="/privacidad/">Privacidad</Link>
            <Link href="/legal/reembolso/">Reembolso</Link>
            <Link href="/status/">Estado</Link>
            <Link href="/changelog/">Changelog</Link>
            <Link href="/soporte/">Soporte</Link>
            <a href="/ops/" rel="nofollow">Operaciones</a>
          </div>
        </div>
      </footer>

      {selected && (
        <CheckoutModal product={selected} capabilities={capabilities} onClose={() => setSelected(null)} onOpenOrder={openOrder} />
      )}
      {lookupOpen && (
        <OrderLookupModal onClose={() => setLookupOpen(false)} onOpenOrder={openOrder} />
      )}
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', background: '#05070b' }} />}>
      <HomeApp />
    </Suspense>
  );
}
