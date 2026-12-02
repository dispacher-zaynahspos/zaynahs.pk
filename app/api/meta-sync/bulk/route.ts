import { bulkSyncProductsToMeta, triggerMetaFeedUpload } from '@/lib/meta/syncProduct';
import { getSettings } from '@/lib/services/settings';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { isAdminUser } from '@/lib/auth/admin';
import { NextRequest, NextResponse } from 'next/server';
import type { Product } from '@/lib/types';

interface DbImageRow {
  id: string;
  product_id: string;
  url: string;
  alt?: string | null;
  sort_order?: number | null;
  is_primary?: boolean | null;
  created_at: string;
}

interface DbVariantRow {
  id: string;
  product_id: string;
  color?: string | null;
  size?: string | null;
  material?: string | null;
  custom_option?: string | null;
  custom_value?: string | null;
  price?: number | string | null;
  compare_price?: number | string | null;
  stock?: number | null;
  sku?: string | null;
  image_url?: string | null;
  active?: boolean | null;
  sort_order?: number | null;
}

interface DbCategoryRow {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  image_url?: string | null;
  sort_order?: number | null;
  active?: boolean | null;
  created_at: string;
  updated_at: string;
}

interface DbProductRow {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  price?: number | string | null;
  compare_price?: number | string | null;
  category_id?: string | null;
  categories?: DbCategoryRow | null;
  stock?: number | null;
  has_variants?: boolean | null;
  is_service?: boolean | null;
  is_featured?: boolean | null;
  active?: boolean | null;
  tags?: string[] | null;
  product_images?: DbImageRow[] | null;
  product_variants?: DbVariantRow[] | null;
  created_at: string;
  updated_at: string;
}

// Map database product row to Product interface
const mapProduct = (row: DbProductRow) => {
  const images = (row.product_images ?? []).map((img) => ({
    id: img.id,
    productId: img.product_id,
    url: img.url,
    alt: img.alt || undefined,
    sortOrder: img.sort_order || 0,
    isPrimary: img.is_primary ?? false,
    createdAt: img.created_at
  })).sort((a, b) => a.sortOrder - b.sortOrder);

  const variants = (row.product_variants ?? []).map((v) => ({
    id: v.id,
    productId: v.product_id,
    color: v.color || undefined,
    size: v.size || undefined,
    material: v.material || undefined,
    customOption: v.custom_option || undefined,
    customValue: v.custom_value || undefined,
    price: v.price ? parseFloat(v.price.toString()) : undefined,
    comparePrice: v.compare_price ? parseFloat(v.compare_price.toString()) : undefined,
    stock: v.stock || 0,
    sku: v.sku || undefined,
    imageUrl: v.image_url || undefined,
    active: v.active ?? true,
    sortOrder: v.sort_order || 0
  })).sort((a, b) => a.sortOrder - b.sortOrder);

  const category = row.categories ? {
    id: row.categories.id,
    name: row.categories.name,
    slug: row.categories.slug,
    description: row.categories.description || undefined,
    imageUrl: row.categories.image_url || undefined,
    sortOrder: row.categories.sort_order || 0,
    active: row.categories.active ?? true,
    createdAt: row.categories.created_at,
    updatedAt: row.categories.updated_at
  } : undefined;

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description || undefined,
    price: row.price ? parseFloat(row.price.toString()) : 0,
    comparePrice: row.compare_price ? parseFloat(row.compare_price.toString()) : undefined,
    categoryId: row.category_id || undefined,
    category,
    stock: row.stock || 0,
    has_variants: row.has_variants ?? false,
    hasVariants: row.has_variants ?? false,
    is_service: row.is_service ?? false,
    isService: row.is_service ?? false,
    is_featured: row.is_featured ?? false,
    isFeatured: row.is_featured ?? false,
    is_active: row.active ?? true,
    active: row.active ?? true,
    tags: row.tags ?? [],
    images,
    variants,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
};

export async function POST(req: NextRequest) {
  try {
    // 1. Verify Authorization (either authenticated admin user session or matching revalidate secret)
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    // SSOT: lib/auth/admin.ts — DB role first, env allow-list fallback.
    const isAuthorized = isAdminUser(user);

    const secret = req.headers.get('x-revalidate-secret');
    const hasValidSecret = secret && secret === process.env.REVALIDATE_SECRET;

    if (!isAuthorized && !hasValidSecret) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // RULE E4: Strict opt-in guard — never run queries, API calls, or DB error logs when Meta sync is disabled
    const settings = await getSettings();
    if (!settings.meta_sync_enabled || process.env.DISABLE_META_SYNC === 'true') {
      return NextResponse.json({
        success: true,
        totalSynced: 0,
        message: 'Meta Catalog Sync is disabled in store settings.',
      });
    }

    const body = await req.json().catch(() => ({}));
    const { mode = 'all', productIds: requestProductIds } = body;

    // Direct XML feed ingestion mode (immune to batch API rate limits)
    if (mode === 'feed') {
      const feedRes = await triggerMetaFeedUpload();
      if (feedRes.success) {
        return NextResponse.json({
          success: true,
          message: 'Meta catalog XML feed ingestion triggered successfully.',
          uploadId: feedRes.uploadId,
        });
      }
      return NextResponse.json({ success: false, error: feedRes.error }, { status: 400 });
    }

    let productIds: string[] | null = null;

    if (mode === 'selected' && Array.isArray(requestProductIds) && requestProductIds.length > 0) {
      productIds = requestProductIds;
    } else if (mode === 'failed') {
      // Query products table directly for failed or pending items (instantaneous, zero JOINs)
      const { data: failedOrPending } = await supabaseAdmin
        .from('products')
        .select('id')
        .is('deleted_at', null)
        .or('meta_sync_status.eq.error,meta_sync_status.is.null');

      if (!failedOrPending || failedOrPending.length === 0) {
        return NextResponse.json({ success: true, message: 'No failed or pending products found.', totalSynced: 0 });
      }
      productIds = failedOrPending.map(p => p.id);
    }

    let query = supabaseAdmin
      .from('products')
      .select('*, product_images(*), product_variants(*), categories!category_id(*)');

    if (productIds !== null) {
      query = query.in('id', productIds);
    }

    const { data: rows, error } = await query;

    if (error) throw error;
    if (!rows || rows.length === 0) {
      return NextResponse.json({ success: true, message: 'No products found to sync.', totalSynced: 0 });
    }

    const products = (rows as unknown as DbProductRow[]).map(mapProduct);

    console.log(`[MetaSync API] Bulk syncing ${products.length} products (mode: ${mode}).`);
    const result = await bulkSyncProductsToMeta(products as unknown as Product[], 'UPDATE');

    return NextResponse.json({
      success: result.success,
      totalSynced: result.totalSynced,
      errors: result.errors
    });
  } catch (err: unknown) {
    console.error('[MetaSync API] Bulk sync route error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal Server Error' }, { status: 500 });
  }
}
