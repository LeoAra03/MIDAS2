import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '../../components/Brand';

export const metadata: Metadata = {
  title: 'Política de Privacidad',
  description: 'Tratamiento de datos, retención de 24 horas en documentos, encargados de tratamiento y derechos de supresión en MIDAS Technologies.',
  alternates: { canonical: '/privacidad/' },
};

export default function PrivacidadPage() {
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
        <h1>Política de Privacidad</h1>
        <p>Esta política describe qué datos trata MIDAS Technologies (“MIDAS”), con qué finalidad, durante cuánto tiempo y cómo ejercer tus derechos. Aplicamos criterios de minimización alineados con el Reglamento General de Protección de Datos (GDPR) y la normativa de privacidad de California (CCPA/CPRA) y la Ley chilena N° 19.628.</p>

        <h2>1. Documentos procesados en MIDAS Docs y Diagnóstico local</h2>
        <ul>
          <li><strong>Diagnóstico local (/playground):</strong> el análisis se ejecuta íntegramente en tu navegador con JavaScript. El PDF no se transmite a nuestros servidores.</li>
          <li><strong>Compresión de PDFs (p05):</strong> los archivos se almacenan en un bucket S3 privado con claves internas aleatorias independientes del nombre original y se procesan en un contenedor sin privilegios.</li>
          <li><strong>Retención máxima de 24 horas:</strong> un proceso automático elimina el PDF original y el PDF comprimido al cumplirse 24 horas desde su creación (o antes si vence la orden o pulsas “Purgar ahora”). Tras el borrado solo permanece un registro técnico mínimo sin contenido del documento.</li>
          <li>No utilizamos documentos de clientes para entrenar modelos de inteligencia artificial.</li>
        </ul>

        <h2>2. Datos de pedidos y pagos</h2>
        <p>Al crear o gestionar una orden podemos tratar: referencia de orden (<span className="mono">MD-…</span>), plan contratado, monto en USD/CLP, medio de pago, correo de contacto, dominio y brief que decidas enviarnos, y referencia/hash de transacción para conciliar pagos.</p>
        <ul>
          <li><strong>No almacenamos</strong> números de tarjeta ni credenciales de pasarelas: el cobro se procesa en MercadoPago o PayPal, o directamente en la red TRON.</li>
          <li>Conservamos el registro contable y de soporte de órdenes durante el plazo exigido por obligaciones fiscales y de defensa contractual, con acceso restringido.</li>
        </ul>

        <h2>3. Prospección comercial B2B y derecho de supresión</h2>
        <p>Contactamos direcciones corporativas publicadas en sitios web de empresas sobre la base del interés legítimo en ofrecer servicios B2B pertinentes al rubro, con mensajes breves y sin perfiles sensibles.</p>
        <ul>
          <li>Todos nuestros correos incluyen enlace de baja de un clic (RFC 8058) firmado criptográficamente y la instrucción de responder “BAJA”.</li>
          <li>La baja registra el correo en una lista permanente de supresión (<span className="mono">agt_suppressions</span>) para no volver a contactarlo aunque reaparezca en fuentes públicas.</li>
          <li>Los leads sin correo válido (“muertos”) se eliminan automáticamente a los 90 días.</li>
        </ul>

        <h2>4. Encargados de tratamiento y transferencias</h2>
        <ul>
          <li><strong>Infraestructura y base de datos:</strong> servidor virtual administrado por MIDAS con PostgreSQL, Redis y Caddy.</li>
          <li><strong>Almacenamiento de objetos:</strong> servicio S3-compatible privado (p. ej. Cloudflare R2 en producción; emulador local en pruebas).</li>
          <li><strong>Correo transaccional y alertas:</strong> Brevo (Sendinblue SAS, UE).</li>
          <li><strong>Redacción asistida de textos comerciales:</strong> Google Gemini API. Se envía nombre de empresa, rubro y ciudad para redactar el texto; nunca documentos de clientes.</li>
          <li><strong>Pagos:</strong> MercadoPago, PayPal y red pública TRON (las transacciones on-chain son públicas e inmutables por naturaleza de la red).</li>
        </ul>

        <h2>5. Tus derechos</h2>
        <p>Puedes solicitar acceso, rectificación, oposición, portabilidad o eliminación de tus datos de contacto escribiendo desde el formulario de <Link href="/#soporte" style={{ color: 'var(--gold-b)' }}>Soporte</Link> o usando el enlace de baja de cualquier correo recibido. Respondemos dentro de los plazos legales aplicables. No vendemos datos personales ni tomamos decisiones automatizadas con efectos jurídicos sobre personas.</p>
      </main>
    </>
  );
}
