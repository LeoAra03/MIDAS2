import type { Metadata, Viewport } from 'next';
import './globals.css';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://midas-tech.duckdns.org';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'MIDAS Technologies · Automatización con IA, Seguridad y Procesamiento Documental',
    template: '%s · MIDAS Technologies',
  },
  description:
    'Compresión documental con borrado en 24 h, diagnósticos técnicos de seguridad y agentes de IA operativos. Precios cerrados en USD y CLP, alcance por escrito y entrega verificable.',
  keywords: ['automatización con IA', 'compresión PDF', 'ciberseguridad', 'SPF DMARC', 'agentes WhatsApp Telegram', 'n8n', 'MIDAS Technologies'],
  applicationName: 'MIDAS Technologies',
  alternates: { canonical: '/' },
  icons: {
    icon: [
      { url: '/brand/midas.svg', type: 'image/svg+xml' },
      { url: '/brand/favicon.png', sizes: '64x64', type: 'image/png' },
      { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/brand/icon-192.png',
  },
  manifest: '/manifest.webmanifest',
  openGraph: {
    type: 'website',
    locale: 'es_CL',
    url: SITE_URL,
    siteName: 'MIDAS Technologies',
    title: 'MIDAS Technologies · Automatización, Seguridad y Documentos',
    description: 'Procesamiento documental con borrado en 24 h, diagnóstico técnico en 48 h y agentes de IA operativos. Contratación directa con precio cerrado.',
    images: [{ url: '/brand/og-midas.jpg', width: 1200, height: 630, alt: 'MIDAS Technologies · Comprimí PDF sin perder calidad' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'MIDAS Technologies',
    description: 'Automatización con IA, seguridad aplicada y procesamiento documental con borrado en 24 h.',
    images: ['/brand/og-midas.jpg'],
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#05070b',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <a className="skip-link" href="#contenido">Saltar al contenido</a>
        {children}
      </body>
    </html>
  );
}
