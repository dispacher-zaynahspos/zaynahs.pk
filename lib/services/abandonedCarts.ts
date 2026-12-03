'use server';

import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { StatusLogItem } from '@/lib/types';

/**
 * Server-only writes/reads use the service-role client.
 * RLS on abandoned_carts REVOKEs SELECT from anon (SELECT policy requires an
 * authenticated role), so an anon client can INSERT but cannot read the row
 * back via `.select().single()` — that mismatch was causing 500s on the public
 * POST /api/abandoned-cart route. Service role bypasses RLS for these
 * server-side operations. Never exposed to the client (this file is 'use server').
 */
const staticSupabase = supabaseAdmin;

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
  items: unknown[];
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

interface AbandonedCartRow {
  id: string;
  session_id: string;
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  customer_address?: string | null;
  customer_city?: string | null;
  customer_apartment?: string | null;
  customer_postal_code?: string | null;
  items?: unknown[] | null;
  subtotal?: string | number | null;
  currency?: string | null;
  checkout_url?: string | null;
  notes?: string | null;
  status_logs?: StatusLogItem[] | null;
  email_sent?: boolean | null;
  email_sent_at?: string | null;
  order_placed?: boolean | null;
  order_id?: string | null;
  recovered_at?: string | null;
  last_activity: string;
  created_at: string;
  updated_at: string;
}

function mapCart(row: AbandonedCartRow): AbandonedCart {
  return {
    id: row.id,
    sessionId: row.session_id,
    customerName: row.customer_name ?? undefined,
    customerEmail: row.customer_email ?? undefined,
    customerPhone: row.customer_phone ?? undefined,
    customerAddress: row.customer_address ?? undefined,
    customerCity: row.customer_city ?? undefined,
    customerApartment: row.customer_apartment ?? undefined,
    customerPostalCode: row.customer_postal_code ?? undefined,
    items: row.items ?? [],
    subtotal: parseFloat(String(row.subtotal ?? '0')),
    currency: row.currency ?? 'PKR',
    checkoutUrl: row.checkout_url ?? undefined,
    notes: row.notes ?? undefined,
    statusLogs: Array.isArray(row.status_logs) ? row.status_logs : [],
    emailSent: row.email_sent ?? false,
    emailSentAt: row.email_sent_at ?? undefined,
    orderPlaced: row.order_placed ?? false,
    orderId: row.order_id ?? undefined,
    recoveredAt: row.recovered_at ?? undefined,
    lastActivity: row.last_activity,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Upsert an abandoned cart (called from API route) */
export async function upsertAbandonedCart(data: {
  sessionId: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerCity?: string;
  customerApartment?: string;
  customerPostalCode?: string;
  items: unknown[];
  subtotal: number;
  currency?: string;
  checkoutUrl?: string;
}): Promise<AbandonedCart> {
  const payload = {
    session_id: data.sessionId,
    customer_name: data.customerName || null,
    customer_email: data.customerEmail || null,
    customer_phone: data.customerPhone || null,
    customer_address: data.customerAddress || null,
    customer_city: data.customerCity || null,
    customer_apartment: data.customerApartment || null,
    customer_postal_code: data.customerPostalCode || null,
    items: data.items,
    subtotal: data.subtotal,
    currency: data.currency ?? 'PKR',
    checkout_url: data.checkoutUrl || `${process.env.NEXT_PUBLIC_SITE_URL}/cart?step=checkout`,
    last_activity: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { data: existingList } = await staticSupabase
    .from('abandoned_carts')
    .select('id, order_placed')
    .eq('session_id', data.sessionId)
    .order('created_at', { ascending: false })
    .limit(1);

  const existing = existingList?.[0];

  if (existing) {
    // Don't overwrite if order was already placed
    if (existing.order_placed) {
      return getAbandonedCartBySession(data.sessionId) as Promise<AbandonedCart>;
    }
    const { data: updated, error } = await staticSupabase
      .from('abandoned_carts')
      .update(payload)
      .eq('id', existing.id)
      .select('*')
      .single();
    if (error) throw error;
    return mapCart(updated);
  }

  const { data: created, error } = await staticSupabase
    .from('abandoned_carts')
    .insert(payload)
    .select('*')
    .single();
  if (error) throw error;
  return mapCart(created);
}

/** Mark cart as order placed */
export async function markCartAsOrdered(sessionId: string, orderId: string): Promise<void> {
  await staticSupabase
    .from('abandoned_carts')
    .update({ order_placed: true, order_id: orderId, recovered_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('session_id', sessionId)
    .eq('order_placed', false);
}

/** Get all abandoned carts for admin (excludes unrecovered anonymous browsing carts with zero contact info) */
export async function getAllAbandonedCarts(): Promise<AbandonedCart[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('abandoned_carts')
    .select('*')
    .order('last_activity', { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? [])
    .map(mapCart)
    .filter(
      (c) =>
        c.orderPlaced ||
        Boolean(c.customerName?.trim() || c.customerPhone?.trim() || c.customerEmail?.trim())
    );
}

/** Get single cart by ID */
export async function getAbandonedCartById(id: string): Promise<AbandonedCart | null> {
  const { data, error } = await staticSupabase
    .from('abandoned_carts')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  return data ? mapCart(data as AbandonedCartRow) : null;
}

/** Update abandoned cart details, items, notes, status, or timeline logs (admin) */
export async function updateAbandonedCartAdmin(
  id: string,
  updates: {
    customerName?: string | null;
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerAddress?: string | null;
    customerCity?: string | null;
    customerApartment?: string | null;
    customerPostalCode?: string | null;
    items?: unknown[];
    subtotal?: number;
    notes?: string | null;
    statusLogs?: StatusLogItem[];
    orderPlaced?: boolean;
    orderId?: string | null;
    recoveredAt?: string | null;
  }
): Promise<AbandonedCart> {
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (updates.customerName !== undefined) payload.customer_name = updates.customerName || null;
  if (updates.customerPhone !== undefined) payload.customer_phone = updates.customerPhone || null;
  if (updates.customerEmail !== undefined) payload.customer_email = updates.customerEmail || null;
  if (updates.customerAddress !== undefined) payload.customer_address = updates.customerAddress || null;
  if (updates.customerCity !== undefined) payload.customer_city = updates.customerCity || null;
  if (updates.customerApartment !== undefined) payload.customer_apartment = updates.customerApartment || null;
  if (updates.customerPostalCode !== undefined) payload.customer_postal_code = updates.customerPostalCode || null;
  if (updates.items !== undefined) payload.items = updates.items;
  if (updates.subtotal !== undefined) payload.subtotal = updates.subtotal;
  if (updates.notes !== undefined) payload.notes = updates.notes || null;
  if (updates.statusLogs !== undefined) payload.status_logs = updates.statusLogs;
  if (updates.orderPlaced !== undefined) payload.order_placed = updates.orderPlaced;
  if (updates.orderId !== undefined) payload.order_id = updates.orderId;
  if (updates.recoveredAt !== undefined) payload.recovered_at = updates.recoveredAt;

  const { data, error } = await staticSupabase
    .from('abandoned_carts')
    .update(payload)
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw error;
  return mapCart(data as AbandonedCartRow);
}

/** Get single cart by session */
export async function getAbandonedCartBySession(sessionId: string): Promise<AbandonedCart | null> {
  const { data: dataList, error } = await staticSupabase
    .from('abandoned_carts')
    .select('*')
    .eq('session_id', sessionId)
    .order('created_at', { ascending: false })
    .limit(1);
    
  if (error) throw error;
  const data = dataList?.[0];
  return data ? mapCart(data) : null;
}

/** Get carts eligible for abandonment email (> 5 mins, not emailed, not ordered, has email) */
export async function getPendingAbandonmentEmails(): Promise<AbandonedCart[]> {
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data, error } = await staticSupabase
    .from('abandoned_carts')
    .select('*')
    .eq('email_sent', false)
    .eq('order_placed', false)
    .not('customer_email', 'is', null)
    .lt('last_activity', fiveMinutesAgo)
    .order('last_activity', { ascending: true })
    .limit(50);
  if (error) throw error;
  return (data ?? []).map(mapCart);
}

/** Mark email as sent */
export async function markAbandonmentEmailSent(cartId: string): Promise<void> {
  await staticSupabase
    .from('abandoned_carts')
    .update({ email_sent: true, email_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', cartId);
}

/** Delete a cart (admin) */
export async function deleteAbandonedCart(id: string): Promise<void> {
  const { error } = await staticSupabase.from('abandoned_carts').delete().eq('id', id);
  if (error) throw error;
}

/** Delete multiple abandoned carts by ID */
export async function deleteMultipleAbandonedCarts(ids: string[]): Promise<void> {
  if (!ids || ids.length === 0) return;
  const { error } = await staticSupabase.from('abandoned_carts').delete().in('id', ids);
  if (error) throw error;
}

/** Clear all carts or only anonymous carts */
export async function clearAbandonedCarts(options?: { anonymousOnly?: boolean }): Promise<{ count: number }> {
  let query = staticSupabase.from('abandoned_carts').delete();
  if (options?.anonymousOnly) {
    query = query.is('customer_name', null).is('customer_phone', null);
  } else {
    // Delete all
    query = query.neq('id', '00000000-0000-0000-0000-000000000000');
  }
  const { error, count } = await query;
  if (error) throw error;
  return { count: count ?? 0 };
}

/** Purge abandoned carts older than N days (retention auto-clean) */
export async function purgeOldAbandonedCarts(days = 30): Promise<{ count: number }> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { error, count } = await staticSupabase
    .from('abandoned_carts')
    .delete()
    .lt('last_activity', cutoff)
    .eq('order_placed', false);
  if (error) throw error;
  return { count: count ?? 0 };
}

/** Stats for dashboard */
export async function getAbandonedCartStats(): Promise<{
  total: number;
  recovered: number;
  emailsSent: number;
  totalValue: number;
  recoveredValue: number;
}> {
  const supabase = await createClient();
  const { data } = await supabase.from('abandoned_carts').select('subtotal, order_placed, email_sent');
  if (!data) return { total: 0, recovered: 0, emailsSent: 0, totalValue: 0, recoveredValue: 0 };
  return {
    total: data.length,
    recovered: data.filter(c => c.order_placed).length,
    emailsSent: data.filter(c => c.email_sent).length,
    totalValue: data.reduce((s, c) => s + parseFloat(c.subtotal ?? '0'), 0),
    recoveredValue: data.filter(c => c.order_placed).reduce((s, c) => s + parseFloat(c.subtotal ?? '0'), 0),
  };
}
