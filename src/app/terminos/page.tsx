import Link from 'next/link';
export default function Terminos() {
  return (
    <main className="wrap" style={{ padding: '48px 20px', maxWidth: 780 }}>
      <Link href="/" style={{ color: '#facc15', fontSize: 13, fontWeight: 700 }}>← Volver a MIDAS</Link>
      <h1 style={{ marginTop: 16, fontSize: 28 }}>Términos y Condiciones</h1>
      <p style={{ marginTop: 14, color: '#cbd5e1' }}>MIDAS Technologies provee servicios automatizados de procesamiento documental, diagnósticos técnicos y automatización operativa. Los archivos procesados se eliminan automáticamente dentro de 24 horas.</p>
    </main>
  );
}
