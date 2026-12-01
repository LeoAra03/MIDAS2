import Link from 'next/link';

export default function Terminos() {
  return (
    <main className="wrap" style={{ padding: '48px 20px', maxWidth: 780 }}>
      <Link href="/" style={{ color: '#facc15', fontSize: 13, fontWeight: 700 }}>← Volver a MIDAS</Link>
      <h1 style={{ marginTop: 16, fontSize: 28 }}>Términos y Condiciones de Servicio</h1>
      <p style={{ marginTop: 14, color: '#cbd5e1' }}>
        MIDAS Technologies provee servicios automatizados de procesamiento documental, diagnósticos
        técnicos y soluciones de automatización operativa. Los archivos procesados en la plataforma
        se almacenan de forma temporal y se eliminan automáticamente dentro de 24 horas.
      </p>
      <p style={{ marginTop: 12, color: '#cbd5e1' }}>
        El cliente declara contar con autorización legítima sobre los documentos o dominios que
        someta a procesamiento o evaluación técnica.
      </p>
    </main>
  );
}
