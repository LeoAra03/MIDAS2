'use client';

import { ChangeEvent, DragEvent, useCallback, useRef, useState } from 'react';

type Job = { id: string; token: string; status: string; errorCode?: string; downloadUrl?: string };
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const acceptFile = useCallback((picked?: File) => {
    setError('');
    if (!picked) return;
    if (job) {
      setError('Borra el trabajo actual antes de elegir otro archivo.');
      return;
    }
    setFile(null);
    if (!picked.name.toLowerCase().endsWith('.pdf')) {
      setError('Elige un archivo PDF. El servidor también comprueba su contenido.');
      return;
    }
    if (picked.size > 50 * 1024 * 1024) {
      setError('El archivo supera el límite de 50 MB.');
      return;
    }
    setFile(picked);
  }, [job]);

  function onChoose(event: ChangeEvent<HTMLInputElement>) {
    acceptFile(event.target.files?.[0]);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    acceptFile(event.dataTransfer.files?.[0]);
  }

  async function compress() {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      const response = await fetch(`${apiUrl}/v1/jobs`, { method: 'POST', body: form });
      const created = await response.json();
      if (!response.ok) throw new Error(created.error ?? 'UPLOAD_FAILED');
      const current: Job = { id: created.id, token: created.token, status: created.status };
      setJob(current);
      for (let attempt = 0; attempt < 180; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        const statusResponse = await fetch(`${apiUrl}/v1/jobs/${current.id}`, {
          headers: { 'x-job-token': current.token },
          cache: 'no-store',
        });
        const status = await statusResponse.json();
        if (!statusResponse.ok) throw new Error(status.error ?? 'STATUS_FAILED');
        if (status.status === 'done') {
          setJob({ ...current, status: status.status, downloadUrl: status.downloadUrl });
          return;
        }
        if (status.status === 'failed' || status.status === 'expired' || status.status === 'deleted') {
          throw new Error(status.errorCode ?? status.status.toUpperCase());
        }
        setJob({ ...current, status: status.status });
      }
      throw new Error('TIMEOUT');
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'UNKNOWN_ERROR';
      const messages: Record<string, string> = {
        FILE_TOO_LARGE: 'El archivo supera el límite de 50 MB.',
        INVALID_PDF: 'El contenido no es un PDF válido.',
        PDF_PROCESSING_FAILED: 'No se pudo procesar este PDF. Prueba con otro archivo.',
        TIMEOUT: 'El trabajo tardó demasiado. Inténtalo otra vez.',
      };
      setError(messages[code] ?? 'No se pudo completar el trabajo. Comprueba que los servicios locales estén iniciados.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteJob() {
    if (!job) {
      setFile(null);
      return;
    }
    try {
      const response = await fetch(`${apiUrl}/v1/jobs/${job.id}`, {
        method: 'DELETE',
        headers: { 'x-job-token': job.token },
      });
      if (!response.ok) throw new Error('DELETE_FAILED');
      setJob(null);
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
    } catch {
      setError('No se pudo confirmar el borrado. Inténtalo de nuevo.');
    }
  }

  const isDone = job?.status === 'done' && job.downloadUrl;

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="wordmark" href="/" aria-label="FILEKIT inicio"><span className="mark">F</span>filekit</a>
        <div className="topbar-actions"><a className="back-link" href="/playground">Laboratorio IA</a><span className="privacy-pill"><span className="status-dot" /> Archivos privados · borrado automático</span></div>
      </header>

      <section className="hero" aria-labelledby="page-title">
        <div className="eyebrow"><span className="eyebrow-line" /> HERRAMIENTA PDF <span className="eyebrow-line" /></div>
        <h1 id="page-title">PDF más ligero.<br /><span>Ideas sin límites.</span></h1>
        <p className="intro">Reduce el peso de tu documento en unos instantes. Sin cuenta y con borrado automático.</p>

        <div
          className={`upload-card${dragging ? ' is-dragging' : ''}`}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <input ref={inputRef} className="visually-hidden" type="file" accept="application/pdf,.pdf" onChange={onChoose} aria-label="Elegir archivo PDF" />
          <div className="upload-symbol" aria-hidden="true"><span>PDF</span><i>↑</i></div>
          <h2>{file ? file.name : 'Suelta tu PDF aquí'}</h2>
          <p>{file ? `${(file.size / (1024 * 1024)).toFixed(2)} MB · listo para procesar` : 'o elige un archivo desde tu dispositivo'}</p>
          <button className="button button-secondary" onClick={() => inputRef.current?.click()} disabled={busy || job !== null}>
            {file ? 'Elegir otro archivo' : 'Seleccionar PDF'}
          </button>
          <div className="file-limit">PDF · máximo 50 MB</div>
        </div>

        {file && !job && <button className="button button-primary action-button" onClick={compress} disabled={busy}>
          {busy ? <><span className="spinner" /> Preparando trabajo…</> : <>Comprimir PDF <span aria-hidden="true">↗</span></>}
        </button>}

        {job && <div className="job-card" role="status" aria-live="polite">
          <div className="job-heading"><span className={`job-icon ${isDone ? 'is-ready' : ''}`}>{isDone ? '✓' : <span className="spinner dark" />}</span>
            <div><strong>{isDone ? 'Tu PDF ya está listo' : 'Procesando en una cola aislada'}</strong><span>{isDone ? 'Descarga el archivo comprimido.' : 'Puedes dejar esta pestaña abierta.'}</span></div>
          </div>
          <div className="job-actions">
            {isDone && <a className="button button-primary" href={job.downloadUrl}>Descargar PDF <span aria-hidden="true">↓</span></a>}
            <button className="button button-quiet" onClick={deleteJob}>{isDone ? 'Borrar archivo' : 'Cancelar y borrar'}</button>
          </div>
        </div>}

        {error && <p className="error-message" role="alert">{error}</p>}
        <p className="security-note"><span aria-hidden="true">✳</span> El documento solo es accesible con tu enlace y se elimina en 2 horas. También puedes borrarlo ahora.</p>
      </section>

      <section className="details" aria-label="Detalles de FILEKIT">
        <article className="detail-item"><span className="detail-number">01</span><div><h3>Solo lo necesario</h3><p>Un PDF entra, un PDF comprimido sale. Sin pasos ocultos.</p></div></article>
        <article className="detail-item"><span className="detail-number">02</span><div><h3>Trabajo en segundo plano</h3><p>Una cola independiente procesa el archivo sin bloquear la página.</p></div></article>
        <article className="detail-item"><span className="detail-number">03</span><div><h3>Tiempo limitado</h3><p>Tu archivo desaparece automáticamente al vencer su plazo.</p></div></article>
      </section>
      <footer className="footer"><span>FILEKIT <span className="footer-separator">/</span> PDF más ligero, a tu manera.</span><span>Un archivo. Un resultado.</span></footer>
    </main>
  );
}
