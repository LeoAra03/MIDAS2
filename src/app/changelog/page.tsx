import type { Metadata } from 'next';
import { Brand } from '../../components/Brand';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Changelog',
  description: 'Cambios y lanzamientos publicados por MIDAS Technologies.',
  alternates: { canonical: '/changelog/' },
};

export default function ChangelogPage() {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <Link href="/" className="btn-outline btn-sm">← Volver al inicio</Link>
        </div>
      </header>
      <main className="wrap prose" id="contenido">
        <span className="eyebrow">9 de diciembre de 2026</span>
        <h1>Changelog</h1>
        <article className="card" style={{ marginTop: 18 }}>
          <span className="badge ok">Lanzamiento</span>
          <h2>Lanzamiento público de MIDAS Technologies</h2>
          <p>Publicamos compresión PDF con borrado a las 24 h, diagnóstico local sin subir archivos, checkout MercadoPago, soporte con SLA y panel público de estado.</p>
          <ul className="check-list">
            <li>Marca y metadatos públicos unificados.</li>
            <li>Legal mínimo: términos, privacidad y reembolsos.</li>
            <li>Estado operativo basado en `/health` y `/v1/status`.</li>
          </ul>
        </article>
      </main>
    </>
  );
}
