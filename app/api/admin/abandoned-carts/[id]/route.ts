import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { CartItem, StatusLogItem } from '@/lib/types';
import {
  deleteAbandonedCart,
  getAbandonedCartById,
  markCartAsOrdered,
  updateAbandonedCartAdmin,
} from '@/lib/services/abandonedCarts';
import { convertRecoveryItemsToOrder } from '@/lib/services/orders/convertRecovery';

interface AbandonedCartDbRow {
  id: string;
  session_id: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  customer_city: string | null;
  customer_apartment: string | null;
  customer_postal_code: string | null;
  items: CartItem[] | null;
  status_logs?: StatusLogItem[] | null;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const _denied = await requireAdmin(req);
  if (_denied) return _denied;

  try {
    const { id } = await params;
    const cart = await getAbandonedCartById(id);
    if (!cart) {
      return NextResponse.json({ error: 'Abandoned cart not found' }, { status: 404 });
    }
    return NextResponse.json({ cart });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load abandoned cart';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const _denied = await requireAdmin(req);
  if (_denied) return _denied;

  try {
    const { id } = await params;
    const body = (await req.json()) as {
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
    };

    const cart = await updateAbandonedCartAdmin(id, body);
    return NextResponse.json({ success: true, cart });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update abandoned cart';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const _denied = await requireAdmin(req);
  if (_denied) return _denied;
  try {
    const { id } = await params;
    await deleteAbandonedCart(id);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete abandoned cart';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const _denied = await requireAdmin(req);
  if (_denied) return _denied;

  try {
    const { id } = await params;
    const { data, error } = await supabaseAdmin
      .from('abandoned_carts')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json({ error: 'Abandoned cart not found' }, { status: 404 });
    }

    const cart = data as unknown as AbandonedCartDbRow;
    if (!cart.customer_phone) {
      return NextResponse.json(
        { error: 'Customer phone number is required to convert this cart into an order.' },
        { status: 400 }
      );
    }

    const { order, skippedItems } = await convertRecoveryItemsToOrder({
      customerName: cart.customer_name,
      customerPhone: cart.customer_phone,
      customerEmail: cart.customer_email,
      items: Array.isArray(cart.items) ? cart.items : [],
      address1: cart.customer_address,
      address2: cart.customer_apartment,
      city: cart.customer_city,
      postalCode: cart.customer_postal_code,
      sourceLabel: 'Recovered from Abandoned Cart by Admin',
    });

    await markCartAsOrdered(cart.session_id, order.id);

    const existingLogs = Array.isArray(cart.status_logs) ? cart.status_logs : [];
    const convertedLog: StatusLogItem = {
      id: Math.random().toString(36).substring(7),
      type: 'status_change',
      message: `Converted to Order #${order.order_number}`,
      notes: skippedItems.length > 0 ? `Skipped out-of-stock: ${skippedItems.join(', ')}` : undefined,
      created_at: new Date().toISOString(),
    };
    const updatedCart = await updateAbandonedCartAdmin(id, {
      statusLogs: [...existingLogs, convertedLog],
    });

    return NextResponse.json({ success: true, order, skippedItems, cart: updatedCart });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to convert abandoned cart';
    const status = message.includes('out of stock') ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
