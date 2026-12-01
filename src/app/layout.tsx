import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
  title: 'MIDAS Technologies · Operación, Automatización y Seguridad Global',
  description: 'Procesamiento documental autónomo, agentes IA operativos y diagnóstico de ciberseguridad y cumplimiento.',
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="es"><body>{children}</body></html>;
}
