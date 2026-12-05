import Link from 'next/link';
import { Brand } from '../components/Brand';

export default function NotFound() {
  return (
    <main className="wrap" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '40px 24px' }}>
      <div className="card" style={{ maxWidth: 520, textAlign: 'center', alignItems: 'center' }}>
        <Brand />
        <div>
          <span className="badge" style={{ marginTop: 18 }}>Error 404</span>
          <h1 style={{ fontSize: 26, marginTop: 12 }}>Esta página no existe o fue movida</h1>
          <p>Si buscabas una orden pagada, vuelve al inicio y abre “Mi pedido” con tu código <span className="mono">MD-…</span>.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Link href="/" className="btn-gold">Ir al catálogo</Link>
          <Link href="/playground/" className="btn-outline">Diagnóstico PDF gratis</Link>
        </div>
      </div>
    </main>
  );
}
