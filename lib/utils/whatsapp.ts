import { CartItem, Order, StoreSettings } from '@/lib/types';

export const formatPrice = (amount: number | undefined | null, symbol = 'Rs.'): string =>
  `${symbol} ${Math.round(amount ?? 0).toLocaleString('en-PK')}`;

interface GenericLineItem {
  quantity?: number;
  name?: string;
  title?: string;
  price?: number;
  unit_price?: number;
  total?: number;
  product?: { name?: string; title?: string } | null;
  selected_variant?: { size?: string | null; color?: string | null; custom_value?: string | null; material?: string | null } | null;
  selectedVariant?: { size?: string | null; color?: string | null; custom_value?: string | null; material?: string | null } | null;
  selected_modifiers?: Array<{ name?: string; title?: string }> | null;
}

export function formatVariantLabelList(
  variant?: { size?: string | null; color?: string | null; custom_value?: string | null; material?: string | null } | null
): string[] {
  if (!variant) return [];
  return [variant.color, variant.size, variant.material, variant.custom_value]
    .map((v) => (v || '').trim())
    .filter(Boolean);
}

export function formatContactItemLines(items: GenericLineItem[], symbol = 'Rs.'): string[] {
  return (items || []).map((item) => {
    const qty = Number(item.quantity ?? 1) || 1;
    const name = item.product?.name || item.product?.title || item.name || item.title || 'Item';
    const variant = item.selected_variant || item.selectedVariant;
    const variantParts = formatVariantLabelList(variant);
    const variantStr = variantParts.length ? ` (${variantParts.join(', ')})` : '';
    const modParts = (item.selected_modifiers || [])
      .map((m) => m.name || m.title)
      .filter(Boolean);
    const modifierStr = modParts.length ? ` + ${modParts.join(', ')}` : '';
    const unit = Number(item.unit_price ?? item.price ?? 0);
    const lineTotal = Number(item.total ?? unit * qty);
    const pricePart = lineTotal > 0 ? ` — ${formatPrice(lineTotal, symbol)}` : '';
    return `• ${qty}x ${name}${variantStr}${modifierStr}${pricePart}`;
  });
}

export function extractStructuredNotesFields(notes?: string | null): Record<string, string> {
  const map: Record<string, string> = {};
  if (!notes) return map;
  for (const raw of notes.split('\n')) {
    const idx = raw.indexOf(':');
    if (idx > 0) {
      const k = raw.substring(0, idx).trim().toLowerCase();
      const v = raw.substring(idx + 1).trim();
      if (v && !map[k]) map[k] = v;
    }
  }
  return map;
}

function buildSafeMailtoHref(email: string, subject: string, body: string): string {
  const safeEmail = encodeURIComponent(email.trim());
  const safeSubject = encodeURIComponent(subject);
  let safeBody = encodeURIComponent(body);
  // Prevent OS/Mail client URL overflow on huge 25+ item orders
  if (safeBody.length > 1650) {
    const trimmed = body.slice(0, 950) + '\n...\n(Full items list available on store order link)';
    safeBody = encodeURIComponent(trimmed);
  }
  return `mailto:${safeEmail}?subject=${safeSubject}&body=${safeBody}`;
}

export const generateWhatsAppMessage = (
  items: CartItem[],
  settings: StoreSettings
): string => {
  const lines = items.map((item) => {
    const variantParts = formatVariantLabelList(item.selected_variant);
    const variantStr = variantParts.length ? ` (${variantParts.join(', ')})` : '';
    const modifierStr = item.selected_modifiers.length
      ? ` + ${item.selected_modifiers.map((m) => m.name).join(', ')}`
      : '';

    const discountStr =
      item.discount_amount && item.discount_amount > 0
        ? ` (Discount: -${formatPrice(item.discount_amount, settings.currency_symbol)})`
        : '';

    return `• ${item.product.name}${variantStr}${modifierStr} x${item.quantity}${discountStr} = ${formatPrice(item.total, settings.currency_symbol)}`;
  });

  const total = items.reduce((sum, i) => sum + i.total, 0);

  return [
    `*${settings.store_name}*`,
    ``,
    settings.whatsapp_greeting,
    ``,
    ...lines,
    ``,
    `*Total: ${formatPrice(total, settings.currency_symbol)}*`,
    ``,
    settings.whatsapp_footer,
  ].join('\n');
};

export const cleanWhatsAppPhone = (phone: string | null | undefined): string => {
  if (!phone) return '';

  let clean = phone.replace(/\D/g, '');
  if (clean.startsWith('00')) clean = clean.slice(2);

  if (clean.startsWith('0') && clean.length === 11) {
    clean = '92' + clean.slice(1);
  } else if (clean.startsWith('3') && clean.length === 10) {
    clean = '92' + clean;
  } else if (clean.startsWith('922') && clean.length === 11) {
    clean = '9232' + clean.slice(3);
  } else if (clean.startsWith('920') && clean.length === 13) {
    clean = '92' + clean.slice(3);
  }

  return clean;
};

export const buildWhatsAppURL = (phone: string, message: string): string => {
  const cleanPhone = cleanWhatsAppPhone(phone);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
};

export interface AbandonedCartWhatsAppInput {
  sessionId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerAddress?: string | null;
  customerCity?: string | null;
  checkoutUrl?: string | null;
  subtotal: number;
  items: Array<GenericLineItem>;
}

export const formatAbandonedCartRecoveryMessage = (
  cart: AbandonedCartWhatsAppInput,
  settings?: Pick<StoreSettings, 'store_name' | 'currency_symbol' | 'whatsapp_footer' | 'store_url'> | null
): { storeName: string; subject: string; message: string } => {
  const storeName = settings?.store_name || process.env.NEXT_PUBLIC_BRAND_NAME || 'our store';
  const symbol = settings?.currency_symbol || 'Rs.';
  const customerName = cart.customerName?.trim() || 'Customer';
  const itemLines = formatContactItemLines(cart.items || [], symbol);

  const siteBase = (settings?.store_url || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  const recoveryUrl = cart.checkoutUrl?.trim() || (siteBase ? `${siteBase}/cart?step=checkout` : '');
  const addressStr = [cart.customerAddress?.trim(), cart.customerCity?.trim()].filter(Boolean).join(', ');

  const lines = [
    `Hello ${customerName}!`,
    `We saved the items in your cart at ${storeName}:`,
    '',
    ...(itemLines.length > 0 ? itemLines : ['• Saved cart items']),
    '',
    `Total Estimated Value: ${formatPrice(cart.subtotal, symbol)}`,
    ...(addressStr ? [`Delivery Area: ${addressStr}`] : []),
    ...(recoveryUrl ? [`Complete your order: ${recoveryUrl}`] : []),
    '',
    settings?.whatsapp_footer?.trim() || 'Reply here or click the link above and we will dispatch your order right away!',
  ];

  const shortRef = cart.sessionId ? ` (#${cart.sessionId.replace('cs_', '').slice(0, 8)})` : '';
  return {
    storeName,
    subject: `Your saved cart at ${storeName}${shortRef}`,
    message: lines.join('\n'),
  };
};

export const buildAbandonedCartWhatsAppURL = (
  cart: AbandonedCartWhatsAppInput,
  settings?: Pick<StoreSettings, 'store_name' | 'currency_symbol' | 'whatsapp_footer' | 'store_url'> | null
): string => {
  const { message } = formatAbandonedCartRecoveryMessage(cart, settings);
  return buildWhatsAppURL(cart.customerPhone || '', message);
};

export const buildAbandonedCartEmailURL = (
  cart: AbandonedCartWhatsAppInput,
  settings?: Pick<StoreSettings, 'store_name' | 'currency_symbol' | 'whatsapp_footer' | 'store_url'> | null,
  emailOverride?: string | null
): string => {
  const email = (emailOverride ?? cart.customerEmail ?? '').trim();
  if (!email.includes('@')) return '';
  const { subject, message } = formatAbandonedCartRecoveryMessage(cart, settings);
  return buildSafeMailtoHref(email, subject, message);
};

export function formatOrderContactMessage(
  order: Order,
  settings?: Pick<StoreSettings, 'store_name' | 'currency_symbol' | 'whatsapp_footer' | 'store_url'> | null
): { storeName: string; subject: string; message: string } {
  const storeName = settings?.store_name || process.env.NEXT_PUBLIC_BRAND_NAME || 'our store';
  const symbol = settings?.currency_symbol || 'Rs.';
  const customerName = order.customer_name?.trim() || 'Customer';
  const fields = extractStructuredNotesFields(order.notes);
  const statusLabel = (order.status || 'placed').replace(/_/g, ' ').toUpperCase();
  const paymentMethod = fields['payment method'] || (order.payment_status === 'paid' ? 'Paid' : 'Cash on Delivery');

  const itemLines = formatContactItemLines((order.items || []) as GenericLineItem[], symbol);
  const addressParts = [fields['address'], fields['apt/suite'], fields['city'], fields['postal']].filter(Boolean);

  const siteBase = (settings?.store_url || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  const orderTrackUrl =
    order.tracking_url?.trim() ||
    (order.access_token && siteBase ? `${siteBase}/order/${order.access_token}` : '');

  const summaryLines = [
    `Subtotal: ${formatPrice(order.subtotal, symbol)}`,
    ...(Number(order.shipping_amount || 0) > 0
      ? [`Shipping (${order.shipping_method_name || 'Delivery'}): ${formatPrice(order.shipping_amount, symbol)}`]
      : []),
    ...(Number(order.discount_amount || 0) > 0
      ? [`Discount${order.discount_code ? ` (${order.discount_code})` : ''}: -${formatPrice(order.discount_amount, symbol)}`]
      : []),
    `Total: ${formatPrice(order.total, symbol)}`,
  ];

  const lines = [
    `Hello ${customerName},`,
    `Here are the details for your ${storeName} Order #${order.order_number} (Status: ${statusLabel}):`,
    '',
    ...(itemLines.length > 0 ? itemLines : ['• Order items']),
    '',
    ...summaryLines,
    `Payment: ${paymentMethod}`,
    ...(addressParts.length > 0 ? [`Shipping Address: ${addressParts.join(', ')}`] : []),
    ...(order.tracking_number
      ? [`Courier${order.courier_name ? ` (${order.courier_name})` : ''} Tracking #: ${order.tracking_number}`]
      : []),
    ...(orderTrackUrl ? [`Track Order: ${orderTrackUrl}`] : []),
    '',
    settings?.whatsapp_footer?.trim() || `Thank you for shopping with ${storeName}!`,
  ];

  return {
    storeName,
    subject: `Order #${order.order_number} Update — ${storeName}`,
    message: lines.join('\n'),
  };
}

export const buildOrderWhatsAppURL = (
  order: Order,
  settings?: Pick<StoreSettings, 'store_name' | 'currency_symbol' | 'whatsapp_footer' | 'store_url'> | null
): string => {
  if (!order.customer_phone) return '';
  const { message } = formatOrderContactMessage(order, settings);
  return buildWhatsAppURL(order.customer_phone, message);
};

export const buildOrderEmailURL = (
  order: Order,
  settings?: Pick<StoreSettings, 'store_name' | 'currency_symbol' | 'whatsapp_footer' | 'store_url'> | null,
  emailOverride?: string | null
): string => {
  const fields = extractStructuredNotesFields(order.notes);
  const email = (emailOverride ?? order.customer_email ?? fields['contact'] ?? '').trim();
  if (!email.includes('@')) return '';
  const { subject, message } = formatOrderContactMessage(order, settings);
  return buildSafeMailtoHref(email, subject, message);
};
