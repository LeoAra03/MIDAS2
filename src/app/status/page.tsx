'use client';

import Link from 'next/link';
import { Brand } from '../../components/Brand';
import { useEffect, useState } from 'react';

interface StatusData {
  status: 'ok' | 'degraded' | 'down';
  uptimeSeconds: number;
  processed24h: number;
  p95Ms: number | null;
  lastPurgedAt: string | null;
}

export default function StatusPage() {
  const [data, setData] = useState<StatusData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/v1/status', { cache: 'no-store' });
        if (!r.ok) throw new Error('STATUS_ERROR');
        setData(await r.json());
        setFailed(false);
      } catch {
        if (alive) setFailed(true);
      }
    };
    void load();
    const timer = window.setInterval(load, 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  const state = data?.status === 'ok' ? 'Operativo' : data?.status === 'degraded' ? 'Degradado' : failed ? 'Rojo' : 'Cargando';
  const uptimeHours = data ? Math.floor(data.uptimeSeconds / 3600) : null;

  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <Link href="/" className="btn-outline btn-sm">← Volver al inicio</Link>
        </div>
      </header>
      <main className="wrap prose" id="contenido">
        <span className="eyebrow">Estado público</span>
        <h1>{state}</h1>
        <p>Estado calculado desde `/v1/status` y `/health` sin datos simulados.</p>
        <div className="grid-2" style={{ marginTop: 18 }}>
          <article className="card">
            <span className="badge">Uptime del proceso</span>
            <h2>{uptimeHours === null ? 'Midiendo…' : `${uptimeHours} h`}</h2>
          </article>
          <article className="card">
            <span className="badge">Jobs procesados 24 h</span>
            <h2>{data ? data.processed24h : 'Midiendo…'}</h2>
          </article>
          <article className="card">
            <span className="badge">p95 de entrega</span>
            <h2>{data?.p95Ms === null ? 'Sin datos' : data?.p95Ms ? `${Math.round(data.p95Ms / 1000)} s` : 'Midiendo…'}</h2>
          </article>
          <article className="card">
            <span className="badge">Última purga</span>
            <h2>{data?.lastPurgedAt ? new Date(data.lastPurgedAt).toLocaleString('es-CL') : 'Sin registro reciente'}</h2>
          </article>
        </div>
      </main>
    </>
  );
}
