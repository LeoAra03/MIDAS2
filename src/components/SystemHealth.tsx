'use client';

import { useEffect, useState } from 'react';

interface Check { ok: boolean; configured?: boolean; ms?: number; detail?: string }
interface HealthPayload {
  status: 'ok' | 'degraded' | 'down';
  checks: { postgres: Check; redis: Check; s3: Check; gemini: Check };
}

export function SystemHealth() {
  const [data, setData] = useState<HealthPayload | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch('/health', { cache: 'no-store' })
        .then((r) => r.json() as Promise<HealthPayload>)
        .then((d) => { if (alive && d?.checks) { setData(d); setFailed(false); } })
        .catch(() => { if (alive) setFailed(true); });
    };
    load();
    const t = window.setInterval(load, 60_000);
    return () => { alive = false; window.clearInterval(t); };
  }, []);

  const renderItem = (label: string, c?: Check, optional = false) => {
    const ok = c?.ok;
    const text = !data
      ? failed ? 'sin datos' : 'midiendo…'
      : ok
        ? `${c?.ms ?? 0} ms`
        : optional && c?.configured === false ? 'no config.' : 'error';
    const cls = !data ? 'muted' : ok ? 'ok-text' : optional ? 'warn-text' : 'err-text';
    return (
      <div className="health-item">
        <span className="muted">{label}</span>
        <b className={cls}>{text}</b>
      </div>
    );
  };

  return (
    <div className="health-panel" aria-live="polite">
      <div className="health-head">
        <span>Telemetría real · /health</span>
        <span className={data?.status === 'ok' ? 'ok-text' : data?.status === 'degraded' ? 'warn-text' : 'muted'}>
          {data ? (data.status === 'ok' ? 'Todos los servicios OK' : data.status === 'degraded' ? 'Núcleo operativo · IA degradada' : 'Incidente') : 'Conectando'}
        </span>
      </div>
      <div className="health-grid">
        {renderItem('PostgreSQL', data?.checks.postgres)}
        {renderItem('Redis / Cola', data?.checks.redis)}
        {renderItem('Bóveda S3', data?.checks.s3)}
        {renderItem('Google Gemini', data?.checks.gemini, true)}
      </div>
    </div>
  );
}
