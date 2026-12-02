import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { syncProductToMeta } from '@/lib/meta/syncProduct';
import { getSettings } from '@/lib/services/settings';
import { getProductById } from '@/lib/services/products';

/**
 * POST endpoint to trigger a Meta Catalog DELETE sync for a soft-deleted product.
 * Called from the client deleteProduct flow as a safety net for webhook-based sync.
 */
export async function POST(req: NextRequest) {
  try {
    // Authenticate admin (session + admin-email allow-list — single source of truth)
    const denied = await requireAdmin(req);
    if (denied) return denied;

    // RULE E4: Strict opt-in guard — exit cleanly when Meta sync is disabled
    const settings = await getSettings();
    if (!settings.meta_sync_enabled || process.env.DISABLE_META_SYNC === 'true') {
      return NextResponse.json({ success: true, skipped: true, reason: 'Meta Catalog Sync is disabled' });
    }

    const supabase = await createClient();

    const body = await req.json().catch(() => ({}));
    const { productId } = body;

    if (!productId) {
      return NextResponse.json({ error: 'productId is required' }, { status: 400 });
    }

    // Fetch the product with all its variants (even if soft-deleted, we need its data for Meta sync)
    const { data: product } = await supabase
      .from('products')
      .select('*, product_variants(*)')
      .eq('id', productId)
      .single();

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    // Call syncProductToMeta with DELETE action
    const result = await syncProductToMeta(product, 'DELETE');

    if (!result.success) {
      console.error('[Meta Delete Sync] Failed:', result.error);
      return NextResponse.json({ success: false, error: result.error }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('[Meta Delete Sync] Internal error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal Server Error' },
      { status: 500 }
    );
  }
}
