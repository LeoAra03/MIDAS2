const RAW_WA = process.env.NEXT_PUBLIC_WHATSAPP ?? '';
const WA_DIGITS = RAW_WA.replace(/\D/g, '');

export function whatsappHref(message = 'Hola MIDAS Technologies, quiero cotizar un servicio del catálogo.'): string | null {
  if (WA_DIGITS.length < 8 || WA_DIGITS.length > 15) return null;
  return `https://wa.me/${WA_DIGITS}?text=${encodeURIComponent(message)}`;
}

export function WhatsAppCta({ className = 'btn-outline', label = 'Hablar por WhatsApp', message }: { className?: string; label?: string; message?: string }) {
  const href = whatsappHref(message);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {label}
    </a>
  );
}
