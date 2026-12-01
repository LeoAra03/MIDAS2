import Link from 'next/link';
export default function Privacidad() {
  return (
    <main className="wrap" style={{ padding: '48px 20px', maxWidth: 780 }}>
      <Link href="/" style={{ color: '#facc15', fontSize: 13, fontWeight: 700 }}>← Volver a MIDAS</Link>
      <h1 style={{ marginTop: 16, fontSize: 28 }}>Política de Privacidad y Ley 21.719</h1>
      <p style={{ marginTop: 14, color: '#cbd5e1' }}>Conforme a la Ley N° 21.719, los documentos cargados se emplean exclusivamente para ejecutar la tarea solicitada y se eliminan automáticamente en un plazo máximo de 24 horas.</p>
    </main>
  );
}
