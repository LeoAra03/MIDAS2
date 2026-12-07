export type Pillar = 'docs' | 'security' | 'labs';
export type ProductKind = 'pdf_pack' | 'service';

export interface Product {
  key: string;
  pillar: Pillar;
  kind: ProductKind;
  badge: string;
  title: string;
  desc: string;
  usd: number;
  clp: number;
  maxFiles: number;
  slaHours: number;
  deliverables: string[];
  /** true cuando el checkout cobra el 100% del proyecto por adelantado (p. ej. p690). */
  totalUpfront: boolean;
}

/**
 * Catálogo único de MIDAS Technologies.
 * Los montos CLP son cerrados por orden; no dependen de conversión en el cliente.
 */
export const PRODUCTS: Record<string, Product> = {
  p05: {
    key: 'p05', pillar: 'docs', kind: 'pdf_pack', badge: 'MIDAS DOCS · 20 ARCHIVOS',
    title: 'Pack Compresión PDF (20 documentos)',
    desc: 'Hasta 20 PDFs de 50 MB c/u optimizados para portales, licitaciones y correo. Activación automática y borrado en 24 h.',
    usd: 5, clp: 4990, maxFiles: 20, slaHours: 0, totalUpfront: true,
    deliverables: ['20 compresiones con descarga inmediata', 'Tamaño máximo 50 MB por archivo', 'Borrado automático de originales y salidas a las 24 h'],
  },
  p29: {
    key: 'p29', pillar: 'security', kind: 'service', badge: 'EXPRESS · 24 H',
    title: 'Auditoría Express de un Flujo',
    desc: 'Revisión de un proceso puntual: cuello de botella, riesgo operativo y plan de corrección en una página.',
    usd: 29, clp: 27990, maxFiles: 0, slaHours: 24, totalUpfront: true,
    deliverables: ['Informe ejecutivo de 1 página', '3 riesgos priorizados por impacto', 'Plan de corrección accionable en 24 h'],
  },
  p49: {
    key: 'p49', pillar: 'labs', kind: 'service', badge: 'WEB · 72 H',
    title: 'Landing de una Sección',
    desc: 'Página de captación responsive con propuesta clara, formulario de contacto y analítica básica.',
    usd: 49, clp: 46990, maxFiles: 0, slaHours: 72, totalUpfront: true,
    deliverables: ['Diseño responsive de una sección comercial', 'Formulario conectado a tu correo', 'Entrega de código y publicación en 72 h'],
  },
  p79: {
    key: 'p79', pillar: 'labs', kind: 'service', badge: 'AUTOMATIZACIÓN · 1 FLUJO',
    title: 'Automatización Simple (n8n / Make)',
    desc: 'Un flujo operativo que conecta tus herramientas y elimina una tarea manual repetitiva.',
    usd: 79, clp: 75990, maxFiles: 0, slaHours: 72, totalUpfront: true,
    deliverables: ['1 flujo configurado y probado de punta a punta', 'Manejo de errores y alerta de fallo', 'Video corto de operación y respaldo exportable'],
  },
  p120: {
    key: 'p120', pillar: 'security', kind: 'service', badge: 'MIDAS SECURITY · 48 H',
    title: 'Diagnóstico Técnico y Cumplimiento (6 puntos)',
    desc: 'TLS, cabeceras HTTP, SPF/DKIM/DMARC, superficie expuesta, exposición de datos y plan priorizado.',
    usd: 120, clp: 115000, maxFiles: 0, slaHours: 48, totalUpfront: true,
    deliverables: ['Evaluación de 6 frentes con evidencia reproducible', 'Semáforo de severidad y quick wins', 'Hoja de ruta de remediación en 48 h'],
  },
  p190: {
    key: 'p190', pillar: 'labs', kind: 'service', badge: 'MIDAS LABS · ATENCIÓN',
    title: 'Agente de Atención WhatsApp / Telegram',
    desc: 'Asistente que responde preguntas frecuentes, clasifica consultas y deriva a humano con contexto.',
    usd: 190, clp: 182000, maxFiles: 0, slaHours: 120, totalUpfront: true,
    deliverables: ['Conexión a un canal (WhatsApp o Telegram)', 'Base de respuestas con tus preguntas frecuentes', 'Derivación a humano y registro de conversaciones'],
  },
  p350: {
    key: 'p350', pillar: 'labs', kind: 'service', badge: 'MIDAS LABS · LLAVE EN MANO',
    title: 'Implementación de Agente Completa',
    desc: 'Agente operativo con base documental, agenda y flujos internos integrados a tu operación.',
    usd: 350, clp: 335000, maxFiles: 0, slaHours: 168, totalUpfront: true,
    deliverables: ['Base documental indexada (RAG)', 'Integración con agenda o CRM y 2 flujos internos', 'Despliegue, monitoreo y capacitación de uso'],
  },
  p450: {
    key: 'p450', pillar: 'labs', kind: 'service', badge: 'DATOS · PIPELINE',
    title: 'Scraping y Pipeline de Datos',
    desc: 'Extracción programada de fuentes permitidas, normalización y entrega en base o CSV con monitoreo.',
    usd: 450, clp: 430000, maxFiles: 0, slaHours: 168, totalUpfront: true,
    deliverables: ['Conectores a las fuentes acordadas y permitidas', 'Limpieza, deduplicación y esquema validado', 'Ejecución programada con alertas y documentación'],
  },
  p690: {
    key: 'p690', pillar: 'labs', kind: 'service', badge: 'SISTEMA COMPLETO · PAGO ÚNICO TOTAL',
    title: 'Sistema Completo: web + pagos + agente',
    desc: 'Sitio comercial, checkout y agente de atención/prospección funcionando juntos, con despliegue y traspaso.',
    usd: 690, clp: 660000, maxFiles: 0, slaHours: 240, totalUpfront: true,
    deliverables: ['Web comercial responsive con checkout configurado', 'Agente conectado y panel básico de seguimiento', 'Despliegue en tu servidor, documentación y traspaso de claves'],
  },
};

export const PLAN_ALIASES: Record<string, string> = {
  suelto: 'p05',
  lote: 'p29',
  express: 'p79',
  diagnostico: 'p120',
  agente: 'p350',
};

export function resolvePlan(raw: unknown): Product | null {
  const key = String(raw ?? '').trim().toLowerCase();
  const canonical = PLAN_ALIASES[key] ?? key;
  return PRODUCTS[canonical] ?? null;
}

export interface CouponRule { percent: number }

export function loadCoupons(): Record<string, number> {
  const raw = process.env.COUPONS_JSON ?? '';
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [code, value] of Object.entries(parsed)) {
      const pct = typeof value === 'number' ? value : Number((value as CouponRule | null)?.percent);
      if (Number.isFinite(pct) && pct > 0 && pct <= 90) out[code.trim().toUpperCase()] = Math.floor(pct);
    }
    return out;
  } catch {
    return {};
  }
}

export interface Quote {
  product: Product;
  coupon: string | null;
  discountPct: number;
  usdCents: number;
  clp: number;
}

export function quoteOrder(product: Product, couponInput?: string | null): { quote?: Quote; error?: string } {
  const code = (couponInput ?? '').trim().toUpperCase();
  if (!code) {
    return { quote: { product, coupon: null, discountPct: 0, usdCents: product.usd * 100, clp: product.clp } };
  }
  const pct = loadCoupons()[code];
  if (!pct) return { error: 'COUPON_INVALID' };
  const usdCents = Math.max(100, Math.round(product.usd * 100 * (100 - pct) / 100));
  const clp = Math.max(990, Math.round((product.clp * (100 - pct) / 100) / 10) * 10);
  return { quote: { product, coupon: code, discountPct: pct, usdCents, clp } };
}

/** Entero USD persistido en Order.priceUsd (la columna es Int; usdCents conserva el detalle de cupón). */
export function usdIntFromCents(usdCents: number): number {
  if (!Number.isFinite(usdCents) || usdCents <= 0) return 0;
  return Math.round(usdCents / 100);
}

/**
 * USD entero efectivo de una orden: prioriza el monto persistido (>0) y, para filas históricas en 0,
 * resuelve claves y alias (`suelto` → `p05`, `diagnostico` → `p120`, …) desde este mismo catálogo.
 */
export function effectiveOrderUsd(plan: unknown, priceUsd: number | null | undefined): number {
  if (typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) return Math.round(priceUsd);
  return resolvePlan(plan)?.usd ?? 0;
}

export function formatUsd(cents: number): string {
  const value = cents / 100;
  return Number.isInteger(value) ? `$${value} USD` : `$${value.toFixed(2)} USD`;
}

export function formatClp(amount: number): string {
  return `$${amount.toLocaleString('es-CL')} CLP`;
}
