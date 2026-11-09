import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'FILEKIT — PDF más ligero, sin complicaciones',
  description: 'Comprime un PDF de forma privada. Tu archivo se procesa en una cola aislada y se borra automáticamente.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
