import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'MIDAS Technologies · Operación, Automatización y Cumplimiento',
  description:
    'Procesamiento documental autónomo, agentes operativos con IA y diagnósticos de seguridad y cumplimiento Ley 21.719.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
