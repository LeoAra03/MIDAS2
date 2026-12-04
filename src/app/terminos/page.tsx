import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '../../components/Brand';

export const metadata: Metadata = {
  title: 'Términos y Condiciones',
  description: 'Condiciones de contratación, alcance, pagos únicos, devoluciones y niveles de entrega de MIDAS Technologies.',
  alternates: { canonical: '/terminos/' },
};

export default function TerminosPage() {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <Link href="/" className="btn-outline btn-sm">← Volver al inicio</Link>
        </div>
      </header>
      <main className="wrap prose" id="contenido">
        <span className="eyebrow">Última actualización: 4 de diciembre de 2026</span>
        <h1>Términos y Condiciones de Servicio</h1>
        <p>Estos términos regulan la contratación de servicios de procesamiento documental, diagnóstico técnico, desarrollo web y automatización ofrecidos por MIDAS Technologies (“MIDAS”) a través de este sitio.</p>

        <h2>1. Naturaleza del cobro</h2>
        <ul>
          <li>Todos los servicios del catálogo se contratan mediante <strong>pago único por el total del precio publicado</strong> en USD o CLP. No son suscripciones ni generan cargos recurrentes de MIDAS.</li>
          <li>En particular, el plan <strong>Sistema Completo: web + pagos + agente (p690)</strong> cobra el <strong>100% del proyecto ($690 USD / $660.000 CLP) al confirmar el checkout</strong>; no es una reserva ni una seña.</li>
          <li>Servicios o licencias de terceros (dominio propio del cliente, hosting tras el período acordado, API oficial de WhatsApp, consumo de APIs de IA u otros) no están incluidos salvo que se indique expresamente por escrito.</li>
        </ul>

        <h2>2. Activación, alcance y plazos</h2>
        <ul>
          <li><strong>MIDAS Docs (p05):</strong> se activa automáticamente al confirmarse el pago (inmediato por webhook en MercadoPago; tras verificación del comprobante en PayPal/USDT, bajo 12 h hábiles) y otorga cupo para 20 PDFs de hasta 50 MB cada uno dentro de la ventana de 24 h.</li>
          <li><strong>Servicios profesionales:</strong> el plazo de entrega publicado (24 h a 240 h según plan) corre en horas corridas desde que el pago está confirmado <em>y</em> recibimos el brief completo y los accesos o antecedentes necesarios. Los tiempos de espera de terceros (propagación DNS, verificación de Meta/WhatsApp, aprobación de pasarelas) no son atribuibles a MIDAS.</li>
          <li>Antes de ejecutar un servicio confirmamos por escrito qué entra y qué queda excluido. Cambios de alcance posteriores se cotizan por separado.</li>
        </ul>

        <h2>3. Devoluciones y ajustes</h2>
        <ul>
          <li><strong>Devolución total (100%)</strong> si, tras revisar el brief y antes de iniciar la ejecución, determinamos que el alcance no es técnicamente viable.</li>
          <li><strong>Desarrollos, diagnósticos y automatizaciones:</strong> incluyen 7 días corridos de ajustes razonables dentro del alcance contratado desde la entrega. Consumido el trabajo y entregado el informe o sistema conforme al alcance, no procede devolución por cambio de opinión.</li>
          <li><strong>Pack documental:</strong> no es reembolsable una vez consumido el cupo de compresión. Si un archivo válido falla por causa técnica de nuestra plataforma, reponemos el crédito o reembolsamos la proporción no utilizada.</li>
        </ul>

        <h2>4. Uso aceptable</h2>
        <p>El cliente declara tener derechos sobre los documentos y datos que entrega y se compromete a no subir material ilícito, malware ni contenido que infrinja derechos de terceros. Los servicios de scraping y auditoría se limitan a objetivos autorizados por el cliente y fuentes cuya extracción sea lícita. No ejecutamos pruebas intrusivas sobre terceros sin autorización expresa.</p>

        <h2>5. Alcance de los diagnósticos de seguridad</h2>
        <p>Nuestros informes evalúan la postura técnica observable y brechas frente a controles de referencia (GDPR, CCPA, SOC 2, ISO 27001) a la fecha de emisión. No constituyen certificación oficial, auditoría legal ni garantía absoluta de ausencia de incidentes futuros.</p>

        <h2>6. Contacto y soporte</h2>
        <p>Para cualquier gestión sobre una orden, incluye tu referencia <span className="mono">MD-…</span> en el <Link href="/#soporte" style={{ color: 'var(--gold-b)' }}>formulario de Soporte</Link>. Respondemos en español o inglés dentro de 12 horas hábiles.</p>
      </main>
    </>
  );
}
