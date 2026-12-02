import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { CartItem } from '@/lib/types';
import { convertRecoveryItemsToOrder } from '@/lib/services/orders/convertRecovery';

interface FailedAttemptRow {
  id: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  cart_items: CartItem[] | null;
  shipping_cost: number | null;
  shipping_method_name: string | null;
  shipping_address: {
    name?: string;
    phone?: string;
    email?: string;
    address1?: string;
    address2?: string;
    city?: string;
    postalCode?: string;
    paymentMethod?: string;
  } | null;
}

export async function DELETE(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const queryId = searchParams.get('id');
    const body = (await req.json().catch(() => ({}))) as { id?: string; clearAll?: boolean };
    const id = queryId || body.id;

    if (body.clearAll) {
      const { error } = await supabaseAdmin
        .from('failed_order_attempts')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000');
      if (error) throw error;
      return NextResponse.json({ success: true, clearedAll: true });
    }

    if (!id) {
      return NextResponse.json({ error: 'Missing attempt id' }, { status: 400 });
    }

    const { error } = await supabaseAdmin.from('failed_order_attempts').delete().eq('id', id);
    if (error) throw error;

    return NextResponse.json({ success: true, id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to remove failed checkout attempt';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string; id?: string };
    if (body.action !== 'convert' || !body.id) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('failed_order_attempts')
      .select('*')
      .eq('id', body.id)
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json({ error: 'Failed checkout attempt not found' }, { status: 404 });
    }

    const attempt = data as unknown as FailedAttemptRow;
    const addr = attempt.shipping_address || {};
    const { order, skippedItems } = await convertRecoveryItemsToOrder({
      customerName: attempt.customer_name || addr.name,
      customerPhone: attempt.customer_phone || addr.phone,
      customerEmail: attempt.customer_email || addr.email,
      items: Array.isArray(attempt.cart_items) ? attempt.cart_items : [],
      shippingCost: Number(attempt.shipping_cost ?? 0),
      shippingMethodName: attempt.shipping_method_name,
      address1: addr.address1,
      address2: addr.address2,
      city: addr.city,
      postalCode: addr.postalCode,
      paymentMethod: addr.paymentMethod,
      sourceLabel: 'Converted from Failed Checkout Attempt by Admin',
    });

    await supabaseAdmin
      .from('failed_order_attempts')
      .update({
        recovered_order_id: order.id,
        recovered_at: new Date().toISOString(),
      })
      .eq('id', attempt.id);

    return NextResponse.json({ success: true, order, skippedItems });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to convert attempt to order';
    const status = message.includes('out of stock') ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
