'use client';

import Link from 'next/link';
import Script from 'next/script';
import { FormEvent, useState } from 'react';

const MODEL = 'anthropic/claude-fable-5-2';
const REQUEST_TIMEOUT_MS = 270_000;

const DEFAULT_SYSTEM_PROMPT = `Eres un asistente de programación para MIDAS2.
Responde en español, explica las decisiones brevemente y entrega código listo para revisar.
No inventes archivos, APIs ni resultados de pruebas. Si falta contexto, dilo claramente.`;

type PuterStreamPart = { text?: string };

declare global {
  interface Window {
    puter?: {
      ai: {
        chat: (
          prompt: string,
          options: { model: string; stream: true; system_prompt?: string },
        ) => Promise<AsyncIterable<PuterStreamPart>>;
      };
    };
  }
}

export default function PlaygroundPage() {
  const [prompt, setPrompt] = useState('');
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt.trim() || busy) return;

    setBusy(true);
    setAnswer('');
    setError('');

    try {
      if (!window.puter?.ai) {
        throw new Error('PUTER_NOT_READY');
      }

      const request = window.puter.ai.chat(prompt.trim(), {
        model: MODEL,
        stream: true,
        system_prompt: systemPrompt.trim() || undefined,
      });
      const timeout = new Promise<never>((_, reject) => {
        window.setTimeout(() => reject(new Error('TIMEOUT')), REQUEST_TIMEOUT_MS);
      });
      const response = await Promise.race([request, timeout]);
      let output = '';

      for await (const part of response) {
        output += part.text ?? '';
        setAnswer(output);
      }
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'UNKNOWN_ERROR';
      const messages: Record<string, string> = {
        PUTER_NOT_READY: 'Puter.js todavía no está listo. Recarga la página e inténtalo de nuevo.',
        TIMEOUT: 'La solicitud superó el límite de 270 segundos.',
      };
      setError(messages[code] ?? 'No se pudo completar la solicitud. Comprueba tu sesión de Puter.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Script src="https://js.puter.com/v2/" strategy="afterInteractive" />
      <main className="playground-shell">
        <header className="playground-header">
          <Link className="wordmark" href="/" aria-label="MIDAS inicio"><span className="mark">M</span>MIDAS</Link>
          <Link className="back-link" href="/">Volver a MIDAS</Link>
        </header>

        <section className="playground-hero">
          <p className="eyebrow">EXPERIMENTO · PUTER.JS</p>
          <h1>Laboratorio de prompts</h1>
          <p>Prueba Claude Fable 5.2 desde el navegador. Puter puede pedirte iniciar sesión y el consumo se carga a tu cuenta.</p>
        </section>

        <form className="prompt-grid" onSubmit={ask}>
          <label className="prompt-panel">
            <span>Prompt de sistema</span>
            <textarea value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} rows={8} />
          </label>
          <label className="prompt-panel">
            <span>Tu solicitud</span>
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Describe qué quieres que resuelva el pseudo modelo…"
              rows={8}
              required
            />
            <button className="button button-primary" type="submit" disabled={busy || !prompt.trim()}>
              {busy ? <><span className="spinner" /> Generando…</> : 'Ejecutar prompt ↗'}
            </button>
          </label>
        </form>

        <section className="response-panel" aria-live="polite">
          <div className="response-heading">
            <span>Respuesta</span>
            <code>{MODEL}</code>
          </div>
          {answer ? <pre>{answer}</pre> : <p className="response-empty">{busy ? 'Esperando tokens…' : 'La respuesta aparecerá aquí.'}</p>}
        </section>

        {error && <p className="error-message" role="alert">{error}</p>}
        <p className="playground-note">No pegues claves, contraseñas, datos personales ni código privado en este experimento.</p>
      </main>
    </>
  );
}
