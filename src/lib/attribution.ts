export interface Attribution {
  o?: number;
  v?: string;
}

const ATTR_KEY = 'midas_attr';
const RECENT_KEY = 'midas_recent_orders';

export function captureAttribution(search: string): Attribution {
  if (typeof window === 'undefined') return {};
  try {
    const qs = new URLSearchParams(search);
    const oRaw = Number(qs.get('o'));
    const vRaw = (qs.get('v') ?? '').trim().slice(0, 16);
    let attr: Attribution = {};
    const saved = window.sessionStorage.getItem(ATTR_KEY);
    if (saved) attr = JSON.parse(saved) as Attribution;
    if (Number.isInteger(oRaw) && oRaw > 0 && oRaw < 10_000_000) {
      attr = { o: oRaw, ...(vRaw ? { v: vRaw } : {}) };
      window.sessionStorage.setItem(ATTR_KEY, JSON.stringify(attr));
      const pingKey = `midas_ping_${oRaw}`;
      if (!window.sessionStorage.getItem(pingKey)) {
        window.sessionStorage.setItem(pingKey, '1');
        void fetch('/v1/track/visit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ o: oRaw, ...(vRaw ? { v: vRaw } : {}) }),
          keepalive: true,
        }).catch(() => undefined);
      }
    }
    return attr;
  } catch {
    return {};
  }
}

export function getAttribution(): Attribution {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(window.sessionStorage.getItem(ATTR_KEY) ?? '{}') as Attribution;
  } catch {
    return {};
  }
}

export function rememberOrder(ref: string): void {
  if (typeof window === 'undefined' || !ref) return;
  try {
    const list = getRecentOrders().filter((r) => r !== ref);
    list.unshift(ref);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {
    // almacenamiento no disponible (modo privado estricto)
  }
}

export function getRecentOrders(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const list = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}
