import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '../../components/Brand';
import { SupportForm } from '../../components/SupportForm';

export const metadata: Metadata = {
  title: 'Soporte',
  description: 'Contactá al equipo MIDAS Technologies. Respuesta en menos de 12 horas hábiles.',
  alternates: { canonical: '/soporte/' },
};

export default function SoportePage() {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <Link href="/" className="btn-outline btn-sm">← Volver al inicio</Link>
        </div>
      </header>
      <main className="wrap prose" id="contenido">
        <span className="eyebrow">Equipo MIDAS Technologies</span>
        <h1>Soporte</h1>
        <p>Respondemos consultas sobre órdenes, pagos y entregas en menos de <strong>12 horas hábiles</strong>, de lunes a viernes.</p>
        <SupportForm />
      </main>
    </>
  );
}
