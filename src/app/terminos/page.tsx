import Link from 'next/link';
export default function P() {
  return (
    <main className="wrap" style={{ padding: '48px 20px', maxWidth: 760 }}>
      <Link href="/" style={{ color: '#f5d76e', fontSize: 13, fontWeight: 700 }}>← Volver a MIDAS</Link>
      <h1 style={{ marginTop: 16, fontSize: 26 }}>Términos y Condiciones</h1>
      <p style={{ marginTop: 14, color: '#a9b6c4' }}>MIDAS Technologies presta servicios automatizados de procesamiento documental, diagnóstico técnico y automatización operativa. Los archivos procesados se eliminan automáticamente dentro de 24 horas. Los packs documentales son de uso único y no reembolsables una vez consumido el cupo.</p>
    </main>
  );
}
