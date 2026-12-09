import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '../../../components/Brand';

export const metadata: Metadata = {
  title: 'Política de Reembolso',
  description: 'Condiciones de devolución y ajustes de MIDAS Technologies.',
  alternates: { canonical: '/legal/reembolso/' },
};

export default function ReembolsoPage() {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <Link href="/" className="btn-outline btn-sm">← Volver al inicio</Link>
        </div>
      </header>
      <main className="wrap prose" id="contenido">
        <span className="eyebrow">Última actualización: 9 de diciembre de 2026</span>
        <h1>Política de Reembolso</h1>
        <h2>1. Viabilidad antes de iniciar</h2>
        <p>Si antes de ejecutar el servicio determinamos que el alcance contratado no es técnicamente viable, devolvemos el 100% del monto pagado.</p>
        <h2>2. Ajustes incluidos</h2>
        <p>Los desarrollos, diagnósticos y automatizaciones incluyen ajustes razonables dentro del alcance contratado durante 7 días corridos desde la entrega.</p>
        <h2>3. Pack documental</h2>
        <p>El pack no se reembolsa una vez consumido el cupo. Si MIDAS falla al procesar un archivo válido por una causa técnica propia, reponemos el crédito correspondiente o reembolsamos la parte no utilizada.</p>
        <h2>4. Solicitud</h2>
        <p>Indicá el código MD- de tu orden y la causa de la solicitud desde <Link href="/soporte/">Soporte</Link>. Revisamos cada caso en menos de 12 horas hábiles.</p>
      </main>
    </>
  );
}
