import { NextRequest, NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth/requireAdmin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { STORE_SETTINGS_ID } from '@/lib/config/singleton-ids';
import { pktStartISO } from '@/lib/utils/dateFilters';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/admin/counts
 * Authoritative same-origin endpoint for Admin layout live badge counts,
 * current admin email, AI availability, and optional recent order IDs.
 * Avoids direct browser -> supabase.co requests (which hit QUIC/TLS resets on
 * mobile carrier networks) and enforces server-side admin verification.
 */
export async function GET(req: NextRequest) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const startISO = pktStartISO();
    const includeOrderIds = req.nextUrl.searchParams.get('includeOrderIds') === '1';

    const [
      ordersRes,
      pendingRes,
      leadsRes,
      cartsRes,
      pendingCartsRes,
      settingsRes,
      recentOrdersRes,
    ] = await Promise.all([
      supabaseAdmin
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', startISO)
        .is('deleted_at', null)
        .not('status', 'in', '("trash","deleted")'),
      supabaseAdmin
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', startISO)
        .is('deleted_at', null)
        .not('status', 'in', '("trash","deleted")')
        .in('status', ['pending', 'placed']),
      supabaseAdmin
        .from('whatsapp_subscribers')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', startISO)
        .is('deleted_at', null),
      supabaseAdmin
        .from('abandoned_carts')
        .select('id', { count: 'exact', head: true })
        .gte('last_activity', startISO),
      supabaseAdmin
        .from('abandoned_carts')
        .select('id', { count: 'exact', head: true })
        .gte('last_activity', startISO)
        .eq('email_sent', false)
        .eq('order_placed', false),
      supabaseAdmin
        .from('store_settings')
        .select('ai_enabled')
        .eq('id', STORE_SETTINGS_ID)
        .maybeSingle(),
      includeOrderIds
        ? supabaseAdmin
            .from('orders')
            .select('id')
            .order('created_at', { ascending: false })
            .limit(200)
        : Promise.resolve({ data: null }),
    ]);

    const ai_enabled = Boolean(settingsRes?.data?.ai_enabled);

    return NextResponse.json(
      {
        counts: {
          orders: ordersRes.count ?? 0,
          pending: pendingRes.count ?? 0,
          leads: leadsRes.count ?? 0,
          carts: cartsRes.count ?? 0,
          pendingCarts: pendingCartsRes.count ?? 0,
        },
        ai_enabled,
        adminEmail: adminUser.email || null,
        recentOrderIds: includeOrderIds
          ? ((recentOrdersRes?.data || []) as Array<{ id: string }>).map((r) => r.id)
          : undefined,
      },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  } catch (err: unknown) {
    console.error('[/api/admin/counts] Error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load counts' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  }
}
