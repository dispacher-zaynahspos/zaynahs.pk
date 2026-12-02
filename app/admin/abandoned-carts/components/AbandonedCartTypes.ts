import { StatusLogItem } from '@/lib/types';

export interface AbandonedCartItem {
  id?: string;
  product_id?: string;
  product?: {
    id?: string;
    name?: string;
    price?: number;
    images?: Array<{ url?: string }>;
  };
  productName?: string;
  name?: string;
  quantity?: number;
  price?: number;
  unit_price?: number;
  total?: number;
  selected_variant?: { color?: string; size?: string; material?: string; custom_value?: string; sku?: string; image_url?: string } | null;
  selectedVariant?: { color?: string; size?: string; material?: string; custom_value?: string; sku?: string; image_url?: string } | null;
  [key: string]: unknown;
}

export interface AbandonedCart {
  id: string;
  sessionId: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerCity?: string;
  customerApartment?: string;
  customerPostalCode?: string;
  items: AbandonedCartItem[];
  subtotal: number;
  currency: string;
  checkoutUrl?: string;
  notes?: string;
  statusLogs?: StatusLogItem[];
  emailSent: boolean;
  emailSentAt?: string;
  orderPlaced: boolean;
  orderId?: string;
  recoveredAt?: string;
  lastActivity: string;
  createdAt: string;
  updatedAt: string;
}
