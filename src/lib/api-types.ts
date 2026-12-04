import type { ProductKind } from '../../server/catalog';

export type PayProvider = 'mp' | 'paypal' | 'usdt';

export interface PaymentCapabilities {
  supportEmail: string;
  siteUrl: string;
  plans: Record<string, { paypal: boolean; mp: boolean; usdt: boolean }>;
}

export interface OrderStatus {
  ref: string;
  plan: string;
  title: string;
  kind: ProductKind;
  status: 'pending' | 'review' | 'paid' | 'expired';
  deliverables: string[];
  slaHours: number;
  totalUpfront: boolean;
  usd: number;
  usdLabel: string;
  clp: number;
  clpLabel: string;
  provider: PayProvider | 'manual' | null;
  coupon: string | null;
  paidAt: string | null;
  expiresAt: string;
  maxFiles: number;
  remaining: number;
  hasBrief: boolean;
  supportEmail: string;
  token?: string;
}

export interface CreatedOrder {
  ref: string;
  plan: string;
  title: string;
  provider: PayProvider;
  usd: number;
  clp: number;
  usdLabel: string;
  clpLabel: string;
  url?: string;
  init_point?: string;
  address?: string;
  memo?: string;
  error?: string;
  message?: string;
}
