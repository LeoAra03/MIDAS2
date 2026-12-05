'use client';

import Link from 'next/link';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Brand } from '../../components/Brand';
import { captureAttribution } from '../../lib/attribution';

interface Finding {
  title: string;
  level: 'ok' | 'warn' | 'bad';
  detail: string;
}

interface Report {
  name: string;
  bytes: number;
  pages: number;
  kbPerPage: number;
  findings: Finding[];
}

function mb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function analyzePdf(file: File): Promise<Report> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const { PDFDocument, EncryptedPDFError } = await import('pdf-lib');
  const findings: Finding[] = [];

  // 1. Peso frente a límites habituales de portales
  const sizeMb = file.size / (1024 * 1024);
  if (sizeMb > 25) findings.push({ title: '1. Peso y portales', level: 'bad', detail: `${mb(file.size)}: supera incluso el límite típico de 25 MB de correo y muchos portales públicos.` });
  else if (sizeMb > 10) findings.push({ title: '1. Peso y portales', level: 'warn', detail: `${mb(file.size)}: pasa el límite de 25 MB, pero rebota en portales de 10 MB (frecuente en licitaciones y aseguradoras).` });
  else findings.push({ title: '1. Peso y portales', level: 'ok', detail: `${mb(file.size)}: entra en los límites habituales de 10, 20 y 25 MB.` });

  // 5. Contenido activo (búsqueda de marcadores PDF en bytes)
  const latin = new TextDecoder('latin1').decode(buf);
  const active: string[] = [];
  if (/\/JavaScript|\/JS\b/.test(latin)) active.push('JavaScript embebido');
  if (/\/Launch\b/.test(latin)) active.push('acciones /Launch');
  if (/\/EmbeddedFile\b/.test(latin)) active.push('archivos adjuntos internos');
  const hasForm = /\/AcroForm\b/.test(latin);
  if (active.length) findings.push({ title: '5. Contenido activo / adjuntos', level: 'warn', detail: `Detectado: ${active.join(', ')}. Varios portales rechazan PDFs con scripts o adjuntos por seguridad.` });
  else findings.push({ title: '5. Contenido activo / adjuntos', level: 'ok', detail: hasForm ? 'Sin JavaScript ni adjuntos ejecutables. Contiene formulario rellenable (AcroForm); al comprimir conviene validar los campos.' : 'Sin JavaScript, acciones /Launch ni adjuntos embebidos detectados.' });

  let doc;
  try {
    doc = await PDFDocument.load(buf, { ignoreEncryption: false, updateMetadata: false });
  } catch (err) {
    if (err instanceof EncryptedPDFError || (err instanceof Error && /encrypt/i.test(err.message))) {
      findings.push({ title: '2–4. Lectura de estructura', level: 'bad', detail: 'El PDF exige contraseña de apertura. Un compresor sin privilegios no puede procesarlo hasta que exportes una copia sin contraseña.' });
      return { name: file.name, bytes: file.size, pages: 0, kbPerPage: 0, findings };
    }
    throw err;
  }

  const pages = doc.getPageCount();
  if (pages === 0) {
    findings.push({ title: '2. Estructura y páginas', level: 'bad', detail: 'El documento no contiene páginas válidas.' });
    return { name: file.name, bytes: file.size, pages: 0, kbPerPage: 0, findings };
  }

  const sizes = new Set(doc.getPages().map((p) => `${Math.round(p.getWidth())}x${Math.round(p.getHeight())}`));
  findings.push({
    title: '2. Estructura y páginas',
    level: sizes.size > 2 ? 'warn' : 'ok',
    detail: `${pages} página(s) legible(s) en ${sizes.size} formato(s) distinto(s).${sizes.size > 2 ? ' Mezclar tamaños puede descuadrar anexos en portales judiciales.' : ' Formato uniforme.'}`,
  });

  findings.push({ title: '3. Cifrado de apertura', level: 'ok', detail: 'Se abre sin contraseña; es apto para procesamiento automatizado.' });

  const meta: string[] = [];
  const author = doc.getAuthor();
  const creator = doc.getCreator();
  const producer = doc.getProducer();
  const title = doc.getTitle();
  if (author) meta.push(`Autor: “${author}”`);
  if (creator) meta.push(`Creador: “${creator}”`);
  if (producer) meta.push(`Productor: “${producer}”`);
  if (title) meta.push(`Título: “${title}”`);
  findings.push({
    title: '4. Metadatos de privacidad',
    level: author ? 'warn' : 'ok',
    detail: meta.length
      ? `${meta.join(' · ')}. Si “Autor” expone tu nombre de usuario o equipo interno, conviene limpiarlo antes de presentar.`
      : 'No expone autor ni metadatos descriptivos.',
  });

  const kbPerPage = Math.round(file.size / pages / 1024);
  if (kbPerPage >= 400 && sizeMb > 1) {
    findings.push({ title: '6. Densidad por página', level: 'warn', detail: `~${kbPerPage} KB/página: patrón típico de escaneo o imágenes sin optimizar. Alta probabilidad de reducir peso de forma importante.` });
  } else if (kbPerPage < 80) {
    findings.push({ title: '6. Densidad por página', level: 'ok', detail: `~${kbPerPage} KB/página: ya es liviano (predomina texto vectorial o imágenes comprimidas). La ganancia adicional puede ser menor.` });
  } else {
    findings.push({ title: '6. Densidad por página', level: 'ok', detail: `~${kbPerPage} KB/página: densidad moderada; la reducción depende de la resolución de las imágenes internas.` });
  }

  findings.sort((a, b) => Number(a.title[0]) - Number(b.title[0]));
  return { name: file.name, bytes: file.size, pages, kbPerPage, findings };
}

function EmailReportCard({ report, o, v }: { report: Report; o: string | null; v: string | null }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [optIn, setOptIn] = useState(false);
  const [hp, setHp] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | { emailed: boolean }>(null);
  const [err, setErr] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await fetch('/v1/diagnostic-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          name: name.trim() || undefined,
          consent,
          marketingOptIn: optIn,
          o: o ?? undefined,
          v: v ?? undefined,
          _hp: hp,
          summary: {
            bytes: report.bytes,
            pages: report.pages,
            levels: report.findings.map((f) => f.level),
            needsCompression: report.findings.some((f) => (f.title.startsWith('1.') || f.title.startsWith('6.')) && f.level !== 'ok'),
          },
        }),
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        setErr(d.error === 'CONSENT_REQUIRED' ? 'Debes autorizar el envío de esta copia a tu correo.' : 'Revisa el correo ingresado e inténtalo de nuevo.');
        return;
      }
      const d = (await r.json()) as { emailed?: boolean };
      setDone({ emailed: Boolean(d.emailed) });
    } catch {
      setErr('Error de conexión. Tu PDF sigue sin salir de tu navegador; reintenta en unos segundos.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="alert ok" role="status" style={{ marginTop: 18 }}>
        <strong>Resumen registrado.</strong>{' '}
        {done.emailed
          ? `Enviamos la copia de las métricas a ${email} (sin adjuntar tu documento).`
          : 'Tu solicitud quedó guardada; el envío por correo está temporalmente en cola. Puedes guardar esta página o seguir directo al checkout.'}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card" data-spot="" style={{ marginTop: 18 }}>
      <span className="eyebrow">Respaldo por correo (opcional)</span>
      <h3 style={{ marginTop: 6 }}>Recibe este diagnóstico en tu correo</h3>
      <p className="hint" style={{ marginTop: 4 }}>
        Enviamos sólo peso, páginas y nivel de cada hallazgo. <b>Nunca</b> se sube el PDF ni su nombre de archivo.
      </p>
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field" style={{ marginTop: 0 }}>
          <label htmlFor="dg-name">Nombre o empresa (opcional)</label>
          <input id="dg-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" placeholder="Tu equipo" />
        </div>
        <div className="field" style={{ marginTop: 0 }}>
          <label htmlFor="dg-email">Correo de trabajo *</label>
          <input id="dg-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="nombre@empresa.com" />
        </div>
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, fontSize: 13 }}>
        <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 3 }} />
        <span>Acepto recibir por correo esta copia del diagnóstico conforme a la <Link href="/privacidad/" style={{ color: 'var(--gold)' }}>política de privacidad</Link>.</span>
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 8, fontSize: 13 }}>
        <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} style={{ marginTop: 3 }} />
        <span>Quiero que MIDAS me contacte para cotizar optimización de documentos o automatización (opcional, con baja en un clic).</span>
      </label>
      <div className="hp-field" aria-hidden="true">
        <label htmlFor="dg-hp">Empresa</label>
        <input id="dg-hp" tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
      </div>
      {err && <div className="alert err" role="alert">{err}</div>}
      <div style={{ marginTop: 12 }}>
        <button type="submit" className="btn-outline btn-sm" disabled={busy || !consent}>{busy ? 'Enviando…' : 'Enviar resumen a mi correo'}</button>
      </div>
    </form>
  );
}

function PlaygroundInner() {
  const params = useSearchParams();
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const o = params.get('o');
  const v = params.get('v');
  const suffix = o ? `?plan=p05&o=${encodeURIComponent(o)}${v ? `&v=${encodeURIComponent(v)}` : ''}` : '?plan=p05';
  const suffixSec = o ? `?plan=p120&o=${encodeURIComponent(o)}${v ? `&v=${encodeURIComponent(v)}` : ''}` : '?plan=p120';

  useEffect(() => { captureAttribution(window.location.search); }, []);

  async function onFile(file: File) {
    setError(''); setReport(null);
    if (file.size > 150 * 1024 * 1024) { setError('Para el análisis local en navegador el máximo es 150 MB.'); return; }
    if (file.size < 5 || !new TextDecoder().decode(new Uint8Array(await file.slice(0, 1024).arrayBuffer())).includes('%PDF-')) {
      setError('El archivo no tiene cabecera PDF válida.'); return;
    }
    setBusy(true);
    try {
      setReport(await analyzePdf(file));
    } catch {
      setError('No pudimos leer la estructura del PDF: puede estar corrupto o truncado.');
    } finally {
      setBusy(false);
    }
  }

  const needsCompression = report?.findings.some((f) => (f.title.startsWith('1.') || f.title.startsWith('6.')) && f.level !== 'ok');

  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <Link href="/" className="btn-outline btn-sm">← Volver al catálogo</Link>
        </div>
      </header>
      <main className="wrap prose" id="contenido" style={{ maxWidth: 920 }}>
        <span className="pill"><span className="dot" aria-hidden="true" />100% local en tu navegador · El archivo no se sube</span>
        <h1>Diagnóstico PDF de 6 puntos</h1>
        <p>
          Analiza peso frente a límites de portales, estructura de páginas, cifrado, metadatos de privacidad, contenido activo y densidad por página.
          Todo se calcula con <span className="mono">pdf-lib</span> dentro de esta pestaña: puedes desconectarte de Internet antes de elegir el archivo y funciona igual.
        </p>

        <label className="dropzone" style={{ marginTop: 24 }}>
          <strong style={{ fontSize: 16 }}>{busy ? 'Analizando estructura del PDF…' : 'Elegir un PDF para analizar (hasta 150 MB)'}</strong>
          <span className="hint">Ningún byte de tu documento sale de tu dispositivo.</span>
          <input type="file" accept=".pdf,application/pdf" disabled={busy} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} />
        </label>

        {error && <div className="alert err" role="alert">{error}</div>}

        {report && (
          <section style={{ marginTop: 24 }} aria-live="polite">
            <div className="workspace" style={{ marginTop: 0 }}>
              <div className="workspace-head">
                <div>
                  <span className="badge">Informe local</span>
                  <h2 style={{ marginTop: 8, fontSize: 20, wordBreak: 'break-all' }}>{report.name}</h2>
                </div>
                <div className="price"><strong>{mb(report.bytes)}</strong><span>{report.pages > 0 ? `${report.pages} págs. · ~${report.kbPerPage} KB/pág.` : 'sin páginas legibles'}</span></div>
              </div>
              <div style={{ display: 'grid', gap: 10, marginTop: 18 }}>
                {report.findings.map((f) => (
                  <div key={f.title} className={`alert ${f.level === 'bad' ? 'err' : f.level === 'warn' ? 'gold' : 'ok'}`} style={{ marginTop: 0 }}>
                    <strong>{f.title}</strong>
                    <div style={{ marginTop: 4 }}>{f.detail}</div>
                  </div>
                ))}
              </div>
            </div>

            <EmailReportCard report={report} o={o} v={v} />

            <div className="callout" style={{ marginTop: 22 }}>
              <div>
                <span className="eyebrow">Siguiente paso</span>
                <h3>{needsCompression ? 'Optimiza hasta 20 PDFs por $5 USD con activación inmediata.' : '¿Necesitas revisar seguridad y cumplimiento de tu sitio o flujo?'}</h3>
                <p>{needsCompression
                  ? 'Sube tus archivos a un worker aislado con Ghostscript -dSAFER, descarga el resultado con el ahorro medido en bytes y purga inmediata o automática a las 24 h.'
                  : 'El diagnóstico técnico de 6 puntos revisa TLS, cabeceras, SPF/DKIM/DMARC, superficie expuesta y brechas de datos con evidencia reproducible en 48 h.'}</p>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <Link href={`/${suffix}`} className="btn-gold">Comprimir 20 PDFs · $5 USD</Link>
                <Link href={`/${suffixSec}`} className="btn-outline">Diagnóstico técnico · $120 USD</Link>
              </div>
            </div>
          </section>
        )}
      </main>
    </>
  );
}

export default function PlaygroundPage() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', background: '#05070b' }} />}>
      <PlaygroundInner />
    </Suspense>
  );
}
