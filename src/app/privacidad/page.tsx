import Link from 'next/link';

export default function Privacidad() {
  return (
    <main className="wrap" style={{ padding: '48px 20px', maxWidth: 780 }}>
      <Link href="/" style={{ color: '#facc15', fontSize: 13, fontWeight: 700 }}>← Volver a MIDAS</Link>
      <h1 style={{ marginTop: 16, fontSize: 28 }}>Política de Privacidad y Ley 21.719</h1>
      <p style={{ marginTop: 14, color: '#cbd5e1' }}>
        Conforme a los principios de licitud, finalidad y minimización de datos de la Ley N° 21.719,
        los documentos subidos para procesamiento se utilizan exclusivamente para ejecutar la tarea
        solicitada y son eliminados automáticamente en un plazo máximo de 24 horas.
      </p>
      <p style={{ marginTop: 12, color: '#cbd5e1' }}>
        Los datos asociados a órdenes de pago se tratan únicamente para habilitar el servicio y
        respaldar la transacción correspondiente.
      </p>
    </main>
  );
}
