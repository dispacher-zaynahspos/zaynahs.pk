import { NextRequest, NextResponse } from 'next/server';
import { upsertAbandonedCart } from '@/lib/services/abandonedCarts';
import { checkRateLimit, getClientIp, tooManyRequests } from '@/lib/security/abuseProtection';
import { hasMeaningfulContact, syncContactToLeadsAndCustomer } from '@/lib/services/leads/syncContactLead';

/**
 * POST /api/abandoned-cart
 * Called from the client when cart data + checkout contact info changes.
 * Skips pure anonymous browsing carts without any name/phone/email, and
 * auto-syncs entered contacts into Customers & Leads tables.
 */
export async function POST(req: NextRequest) {
  try {
    // Abuse shield: 40 upserts / minute / IP (normal cart typing stays well under).
    const rl = checkRateLimit(`cart:${await getClientIp()}`, { max: 40, windowMs: 60_000 });
    if (!rl.allowed) return tooManyRequests(rl.retryAfter);

    const body = await req.json();
    const {
      sessionId,
      customerName,
      customerEmail,
      customerPhone,
      customerAddress,
      customerCity,
      customerApartment,
      customerPostalCode,
      items,
      subtotal,
      currency,
    } = body;

    if (!sessionId || !items || !Array.isArray(items)) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // Only track if cart has items AND visitor entered name / phone / email
    if (
      items.length === 0 ||
      !hasMeaningfulContact({ name: customerName, phone: customerPhone, email: customerEmail })
    ) {
      return NextResponse.json({ skipped: true, reason: 'no_contact_info' });
    }

    const cart = await upsertAbandonedCart({
      sessionId,
      customerName,
      customerEmail,
      customerPhone,
      customerAddress,
      customerCity,
      customerApartment,
      customerPostalCode,
      items,
      subtotal: subtotal ?? 0,
      currency: currency ?? 'PKR',
    });

    await syncContactToLeadsAndCustomer({
      name: customerName,
      phone: customerPhone,
      email: customerEmail,
      source: 'checkout',
    });

    return NextResponse.json({ success: true, cartId: cart.id });
  } catch (err: unknown) {
    console.error('[abandoned-cart] POST failed:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
