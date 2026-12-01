import Link from 'next/link';
export default function P() {
  return (
    <main className="wrap" style={{ padding: '48px 20px', maxWidth: 760 }}>
      <Link href="/" style={{ color: '#f5d76e', fontSize: 13, fontWeight: 700 }}>← Volver a MIDAS</Link>
      <h1 style={{ marginTop: 16, fontSize: 26 }}>Política de Privacidad</h1>
      <p style={{ marginTop: 14, color: '#a9b6c4' }}>Los documentos cargados se emplean exclusivamente para ejecutar la tarea solicitada y se eliminan automáticamente en un plazo máximo de 24 horas. El tratamiento sigue criterios alineados con GDPR y CCPA: minimización de datos, cifrado en tránsito, almacenamiento privado y borrado programado.</p>
    </main>
  );
}
