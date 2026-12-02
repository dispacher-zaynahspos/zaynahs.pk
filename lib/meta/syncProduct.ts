import { mapProductToMeta, type MetaCatalogItem } from './mapProduct';
import { getSettings } from '@/lib/services/settings';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { Product } from '@/lib/types';

interface MetaBatchRequest {
  method: 'UPDATE' | 'DELETE';
  retailer_id: string;
  data?: MetaCatalogItem;
}

interface MetaSyncLogRow {
  product_id: string;
  status: 'synced' | 'error' | 'skipped';
  action: 'UPDATE' | 'DELETE';
  error?: string;
}

// ---------------------------------------------------------------------------
// In-memory cache — avoids 84k+ repeated DB fetches for near-static data
// ---------------------------------------------------------------------------
const CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes

let _categoryMapCache: Record<string, string> | null = null;
let _categoryMapCachedAt = 0;

async function getCategoryMap(): Promise<Record<string, string>> {
  if (_categoryMapCache && Date.now() - _categoryMapCachedAt < CACHE_TTL_MS) {
    return _categoryMapCache;
  }
  const { data: mappings } = await supabaseAdmin
    .from('meta_category_mapping')
    .select('store_category_id, meta_category');
  const map: Record<string, string> = {};
  if (mappings) mappings.forEach(m => { map[m.store_category_id] = m.meta_category; });
  _categoryMapCache = map;
  _categoryMapCachedAt = Date.now();
  return map;
}

// Keep settings cache short (60s) and explicit invalidation on admin save so toggling
// `meta_sync_enabled` off stops syncs immediately.
const SETTINGS_CACHE_TTL_MS = 60 * 1000;

let _settingsCache: Awaited<ReturnType<typeof getSettings>> | null = null;
let _settingsCachedAt = 0;

export function invalidateMetaSettingsCache(): void {
  _settingsCache = null;
  _settingsCachedAt = 0;
}

async function getCachedSettings() {
  if (_settingsCache && Date.now() - _settingsCachedAt < SETTINGS_CACHE_TTL_MS) {
    return _settingsCache;
  }
  _settingsCache = await getSettings();
  _settingsCachedAt = Date.now();
  return _settingsCache;
}

export function isMetaRateLimitError(errStr?: string | null): boolean {
  if (!errStr) return false;
  const lower = errStr.toLowerCase();
  return (
    lower.includes('too many calls') ||
    lower.includes('rate limit') ||
    lower.includes('wait a bit and try again') ||
    lower.includes('80014') ||
    lower.includes('2446079') ||
    lower.includes('is_transient') ||
    lower.includes('catalog_batch_catalog_level')
  );
}

/**
 * Writes sync result to meta_sync_log and persists real status directly to products table.
 * Transient rate limits are logged as skipped and NEVER overwrite products table with error.
 */
async function logSyncResult(
  productId: string,
  status: 'synced' | 'error' | 'skipped',
  action: 'UPDATE' | 'DELETE',
  error?: string
): Promise<void> {
  try {
    const isRateLimit = isMetaRateLimitError(error);
    const effectiveStatus = isRateLimit ? 'skipped' : status;
    const effectiveError = isRateLimit
      ? 'Meta catalog queue busy (rate limited). Auto-synced via scheduled XML feed.'
      : (error ?? null);

    await supabaseAdmin
      .from('meta_sync_log')
      .insert({
        product_id: productId,
        status: effectiveStatus,
        action,
        error: effectiveError,
      });

    if (effectiveStatus === 'synced') {
      await supabaseAdmin
        .from('products')
        .update({
          meta_sync_status: 'synced',
          meta_sync_error: null,
          meta_last_synced_at: new Date().toISOString(),
        })
        .eq('id', productId);
    } else if (effectiveStatus === 'error' && !isRateLimit) {
      // 🛡️ CRITICAL: Only write genuine validation/data failures, NEVER transient rate limits
      await supabaseAdmin
        .from('products')
        .update({
          meta_sync_status: 'error',
          meta_sync_error: effectiveError || 'Failed to sync with Meta',
        })
        .eq('id', productId);
    }
  } catch (logErr) {
    // Log failure is non-fatal — don't throw
    console.error('[MetaSync] Failed to write to meta_sync_log / products:', logErr);
  }
}

/**
 * Queries Meta Graph API for all items currently registered under this product group or standalone retailer ID.
 * This ensures that when variants are changed, regenerated, or deleted, old ghost variants in Meta are cleaned up.
 */
async function getExistingMetaItemsForProduct(
  productId: string,
  catalogId: string,
  accessToken: string,
  apiVersion: string
): Promise<{ retailer_id: string }[]> {
  try {
    const url = `https://graph.facebook.com/${apiVersion}/${catalogId}/products?limit=100&fields=id,retailer_id&filter=${encodeURIComponent(
      JSON.stringify({ retailer_product_group_id: { eq: productId } })
    )}&access_token=${accessToken}`;

    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return [];
    const json = await res.json();
    const items: { retailer_id: string }[] = json?.data || [];

    // Also check for legacy standalone item with retailer_id === productId
    const singleUrl = `https://graph.facebook.com/${apiVersion}/${catalogId}/products?limit=10&fields=id,retailer_id&filter=${encodeURIComponent(
      JSON.stringify({ retailer_id: { eq: productId } })
    )}&access_token=${accessToken}`;

    const singleRes = await fetch(singleUrl, { cache: 'no-store' });
    if (singleRes.ok) {
      const singleJson = await singleRes.json();
      if (singleJson?.data) {
        singleJson.data.forEach((s: { retailer_id: string }) => {
          if (!items.some(i => i.retailer_id === s.retailer_id)) {
            items.push(s);
          }
        });
      }
    }

    return items;
  } catch (err) {
    console.warn(`[MetaSync] Warning: Failed to query existing items for product ${productId}:`, err);
    return [];
  }
}

/**
 * Syncs a single product (including its variants) to Meta Catalog.
 * Results are written to meta_sync_log — NOT to products table.
 *
 * @param skipGhostCleanup - Skip the 2 extra GET requests to Meta for ghost cleanup.
 *   Set to true for webhook-triggered per-product syncs to avoid rate limiting.
 *   Only set to false for explicit manual/bulk syncs where full cleanup is needed.
 */
export async function syncProductToMeta(
  product: Product,
  action: 'UPDATE' | 'DELETE' = 'UPDATE',
  skipGhostCleanup = true
): Promise<{ success: boolean; isRateLimited?: boolean; error?: unknown }> {
  try {
    if (process.env.DISABLE_META_SYNC === 'true') {
      console.log('[MetaSync] Meta sync is temporarily disabled via env variable.');
      return { success: true };
    }

    // 1. Check store settings BEFORE checking credentials so disabled stores
    // never log spurious missing-token errors or update products rows.
    const settings = await getCachedSettings();
    if (!settings.meta_sync_enabled) {
      console.log('[MetaSync] Meta sync is disabled via store settings.');
      return { success: true, error: 'Meta Catalog Sync is disabled' };
    }

    const catalogId = process.env.META_CATALOG_ID;
    const accessToken = process.env.META_ACCESS_TOKEN;
    const apiVersion = process.env.META_GRAPH_API_VERSION || 'v21.0';

    if (!catalogId || !accessToken) {
      const errMsg = 'Meta Catalog ID or Access Token is missing in environment variables.';
      console.warn(`[MetaSync] ${errMsg}`);
      await logSyncResult(product.id, 'error', action, errMsg);
      return { success: false, error: errMsg };
    }

    // 2. Fetch category mapping configuration (cached 60 min)
    const categoryMap = await getCategoryMap();

    // 3. Reconcile existing Meta items to guarantee zero ghost variants or stale images survive.
    // Ghost cleanup makes 2 extra GET requests to Meta — skip for webhook/routine syncs to avoid rate limiting.
    const existingMetaItems = skipGhostCleanup
      ? []
      : await getExistingMetaItemsForProduct(product.id, catalogId, accessToken, apiVersion);

    let requests: MetaBatchRequest[] = [];
    const allVariants = product.variants ?? [];

    if (action === 'DELETE' || product.deleted_at || !product.is_active) {
      // Complete cleanup: delete parent item, ALL variants (active and inactive), AND any ghost items found in Meta
      const toDeleteRetailerIds = new Set<string>();
      toDeleteRetailerIds.add(product.id);
      allVariants.forEach(v => toDeleteRetailerIds.add(v.id));

      // If product.variants is empty, query DB for any existing variant rows to guarantee zero orphaned variants
      if (allVariants.length === 0) {
        try {
          const { data: dbVariants } = await supabaseAdmin
            .from('product_variants')
            .select('id')
            .eq('product_id', product.id);
          if (dbVariants) {
            dbVariants.forEach(v => toDeleteRetailerIds.add(v.id));
          }
        } catch {}
      }

      existingMetaItems.forEach(item => toDeleteRetailerIds.add(item.retailer_id));

      requests = Array.from(toDeleteRetailerIds).map(id => ({
        method: 'DELETE',
        retailer_id: id,
        data: { id } as MetaCatalogItem,
      }));
    } else {
      const mappedItems = mapProductToMeta(product, settings, categoryMap);
      const isVariantProduct = mappedItems.some(item => item.item_group_id === product.id);
      const currentValidIds = new Set(mappedItems.map(item => item.id));

      // CRITICAL ORPHAN & GHOST CLEANUP:
      // Any item currently in Meta for this product that is NOT in current mapped items is deleted.
      // This permanently prevents old images (e.g. Purple tracksuit) from surviving when an article is replaced/edited.
      const cleanupRequests: MetaBatchRequest[] = [];

      existingMetaItems.forEach(item => {
        if (!currentValidIds.has(item.retailer_id)) {
          cleanupRequests.push({
            method: 'DELETE',
            retailer_id: item.retailer_id,
            data: { id: item.retailer_id } as MetaCatalogItem,
          });
        }
      });

      // If product has variants, always ensure the standalone parent item is deleted from Meta
      if (isVariantProduct && !cleanupRequests.some(r => r.retailer_id === product.id)) {
        cleanupRequests.push({
          method: 'DELETE',
          retailer_id: product.id,
          data: { id: product.id } as MetaCatalogItem,
        });
      }

      requests = [
        ...cleanupRequests,
        ...mappedItems.map(item => ({
          method: 'UPDATE' as const,
          retailer_id: item.id,
          data: item,
        })),
      ];
    }

    if (requests.length === 0) {
      await logSyncResult(product.id, 'skipped', action);
      return { success: true };
    }

    // 4. Send API request to Meta Graph API with retry & backoff for rate limits
    // item_type must be at the TOP LEVEL of the batch body — not inside individual item data
    const url = `https://graph.facebook.com/${apiVersion}/${catalogId}/items_batch`;
    let result: { error?: { message?: string; code?: number; error_subcode?: number; is_transient?: boolean } } | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(`${url}?access_token=${accessToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_type: 'PRODUCT_ITEM', requests })
      });

      result = await response.json();

      if (
        result?.error &&
        (response.status === 429 ||
          result.error.code === 32 ||
          result.error.code === 613 ||
          result.error.code === 80014 ||
          result.error.is_transient ||
          isMetaRateLimitError(result.error.message))
      ) {
        const backoff = 3000 * Math.pow(2, attempt);
        console.warn(`[MetaSync] Rate limited on product ${product.id}, attempt ${attempt + 1}. Waiting ${backoff}ms...`);
        await new Promise(resolve => setTimeout(resolve, backoff));
        continue;
      }

      break;
    }

    if (result?.error) {
      const errDetail = result.error.message || JSON.stringify(result.error);
      console.error('[MetaSync] Graph API error:', errDetail);

      if (isMetaRateLimitError(errDetail)) {
        await logSyncResult(product.id, 'skipped', action, errDetail);
        return {
          success: false,
          isRateLimited: true,
          error: 'Meta catalog queue is busy right now. Product will sync automatically via the hourly catalog feed.'
        };
      }

      await logSyncResult(product.id, 'error', action, errDetail);
      return { success: false, error: errDetail };
    }

    // ✅ Success — write to meta_sync_log and update products table
    await logSyncResult(product.id, 'synced', action);
    console.log(`[MetaSync] Product ${product.id} synced successfully.`);
    return { success: true };

  } catch (error: unknown) {
    console.error(`[MetaSync] Failed to sync product ${product.id}:`, error);
    const errMsg = error instanceof Error ? error.message : 'Unknown error occurred during sync.';
    await logSyncResult(product.id, 'error', action, errMsg);
    return { success: false, error };
  }
}

/**
 * Performs bulk synchronization of multiple products to Meta in chunks of 50.
 * Results are written to meta_sync_log — NOT to products table.
 */
export async function bulkSyncProductsToMeta(
  products: Product[],
  action: 'UPDATE' | 'DELETE' = 'UPDATE'
): Promise<{ success: boolean; totalSynced: number; errors: string[] }> {
  if (process.env.DISABLE_META_SYNC === 'true') {
    console.log('[MetaSync] Bulk sync is temporarily disabled via env variable.');
    return { success: true, totalSynced: 0, errors: [] };
  }

  try {
    // 1. Check store settings BEFORE checking credentials so disabled stores
    // exit cleanly without failing when Meta env vars are unset.
    const settings = await getCachedSettings();
    if (!settings.meta_sync_enabled) {
      console.log('[MetaSync] Bulk sync is disabled via store settings.');
      return { success: true, totalSynced: 0, errors: [] };
    }

    const catalogId = process.env.META_CATALOG_ID;
    const accessToken = process.env.META_ACCESS_TOKEN;
    const apiVersion = process.env.META_GRAPH_API_VERSION || 'v21.0';

    if (!catalogId || !accessToken) {
      const errMsg = 'Meta Catalog ID or Access Token is missing in environment variables.';
      return { success: false, totalSynced: 0, errors: [errMsg] };
    }

    // 2. Fetch category mappings (cached 60 min)
    const categoryMap = await getCategoryMap();

    // 3. Build all requests + track which productId maps to what
    const allRequests: MetaBatchRequest[] = [];
    const productIdForChunk: string[] = [];
    const errorProductIds = new Set<string>();
    const validationErrors: Record<string, string> = {};

    for (const product of products) {
      try {
        let requests: MetaBatchRequest[] = [];
        const allVariants = product.variants ?? [];

        if (action === 'DELETE' || product.deleted_at || !product.is_active) {
          const deleteIds = new Set<string>();
          deleteIds.add(product.id);
          allVariants.forEach(v => deleteIds.add(v.id));

          requests = Array.from(deleteIds).map(id => ({
            method: 'DELETE' as const,
            retailer_id: id,
            data: { id } as MetaCatalogItem,
          }));
        } else {
          const mappedItems = mapProductToMeta(product, settings, categoryMap);
          const isVariantProduct = mappedItems.some(item => item.item_group_id === product.id);

          const cleanupRequests: MetaBatchRequest[] = isVariantProduct
            ? [{ method: 'DELETE', retailer_id: product.id, data: { id: product.id } as MetaCatalogItem }]
            : [];

          requests = [
            ...cleanupRequests,
            ...mappedItems.map(item => ({
              method: 'UPDATE' as const,
              retailer_id: item.id,
              data: item,
            })),
          ];
        }
        requests.forEach(() => productIdForChunk.push(product.id));
        allRequests.push(...requests);
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Validation failed';
        console.error(`[MetaSync] Skipped product ${product.id} during mapping:`, errMsg);
        errorProductIds.add(product.id);
        validationErrors[product.id] = errMsg;
      }
    }

    if (allRequests.length === 0 && errorProductIds.size === 0) {
      return { success: true, totalSynced: 0, errors: [] };
    }

    // 4. Batch submit in chunks of 1000 with delay + exponential backoff to avoid Meta rate limits
    // Meta's batch catalog API enforces strict per-catalog call rate limits (calls/hour).
    // Meta allows up to 5000 requests per single batch! Packing 1000 items per batch minimizes API calls.
    const chunkSize = 1000;
    const INTER_BATCH_DELAY_MS = 5000; // 5 seconds between batches
    const MAX_RETRIES = 3;
    const errors: string[] = [];
    let totalSynced = 0;
    const successProductIds = new Set<string>();

    const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

    for (let i = 0; i < allRequests.length; i += chunkSize) {
      const chunk = allRequests.slice(i, i + chunkSize);
      const chunkProductIds = productIdForChunk.slice(i, i + chunkSize);

      // Inter-batch delay (skip for the very first chunk)
      if (i > 0) {
        await sleep(INTER_BATCH_DELAY_MS);
      }

      const url = `https://graph.facebook.com/${apiVersion}/${catalogId}/items_batch`;

      let result: { error?: { message?: string; code?: number; error_subcode?: number; is_transient?: boolean } } | null = null;
      let lastErrMsg = '';

      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const response = await fetch(`${url}?access_token=${accessToken}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // item_type must be at the TOP LEVEL of the batch body
          body: JSON.stringify({ item_type: 'PRODUCT_ITEM', requests: chunk })
        });

        result = await response.json();

        // Rate-limit: exponential backoff (5s, 10s, 20s)
        if (
          result?.error &&
          (response.status === 429 ||
            result.error.code === 32 ||
            result.error.code === 613 ||
            result.error.code === 80014 ||
            result.error.is_transient ||
            isMetaRateLimitError(result.error.message))
        ) {
          const backoff = 5000 * Math.pow(2, attempt);
          console.warn(`[MetaSync] Rate limited on chunk ${i / chunkSize + 1}, attempt ${attempt + 1}. Waiting ${backoff}ms...`);
          await sleep(backoff);
          continue;
        }

        break; // success or non-retriable error
      }

      if (result?.error) {
        lastErrMsg = result.error.message || JSON.stringify(result.error);
        if (isMetaRateLimitError(lastErrMsg)) {
          console.warn(`[MetaSync] Chunk ${i / chunkSize + 1} paused due to Meta rate limit. Remaining items will sync via hourly XML feed.`);
          errors.push('Meta catalog queue is busy. Products will sync automatically via the hourly catalog feed.');
        } else {
          errors.push(lastErrMsg);
          chunkProductIds.forEach(id => errorProductIds.add(id));
          console.error(`[MetaSync] Chunk ${i / chunkSize + 1} failed after retries: ${lastErrMsg}`);
        }
      } else {
        totalSynced += chunk.length;
        chunkProductIds.forEach(id => successProductIds.add(id));
        console.log(`[MetaSync] Chunk ${i / chunkSize + 1}/${Math.ceil(allRequests.length / chunkSize)} synced (${chunk.length} items).`);
      }
    }

    // 5. ✅ Write results to meta_sync_log AND update products table directly
    const logRows: MetaSyncLogRow[] = [];
    successProductIds.forEach(id => {
      // Don't double-log as error
      if (!errorProductIds.has(id)) {
        logRows.push({ product_id: id, status: 'synced', action });
      }
    });
    errorProductIds.forEach(id => {
      const errMsg = validationErrors[id] || errors[0] || 'Unknown error';
      if (!isMetaRateLimitError(errMsg)) {
        logRows.push({ product_id: id, status: 'error', action, error: errMsg });
      }
    });

    if (logRows.length > 0) {
      await supabaseAdmin.from('meta_sync_log').insert(logRows);
    }

    // Persist real status to products table
    const successList = Array.from(successProductIds).filter(id => !errorProductIds.has(id));
    if (successList.length > 0) {
      await supabaseAdmin
        .from('products')
        .update({
          meta_sync_status: 'synced',
          meta_sync_error: null,
          meta_last_synced_at: new Date().toISOString(),
        })
        .in('id', successList);
    }

    if (errorProductIds.size > 0) {
      for (const id of errorProductIds) {
        const errMsg = validationErrors[id] || errors[0] || 'Unknown error';
        // 🛡️ CRITICAL: Never write rate-limit transient errors as permanent product failures
        if (isMetaRateLimitError(errMsg)) continue;
        await supabaseAdmin
          .from('products')
          .update({
            meta_sync_status: 'error',
            meta_sync_error: errMsg,
          })
          .eq('id', id);
      }
    }

    return { success: errors.length === 0, totalSynced, errors };
  } catch (error: unknown) {
    console.error('[MetaSync] Bulk sync failed:', error);
    return { success: false, totalSynced: 0, errors: [error instanceof Error ? error.message : 'Unknown error'] };
  }
}

/**
 * Convenience helper to sync a product by ID to Meta Catalog in the background.
 * Loads the full product with all variants and images, and executes real-time Meta sync.
 * Never throws — failures are logged to meta_sync_log and products table.
 */
export async function syncProductIdToMeta(
  productId: string,
  action: 'UPDATE' | 'DELETE' = 'UPDATE',
  skipGhostCleanup = true
): Promise<void> {
  try {
    if (process.env.DISABLE_META_SYNC === 'true') return;
    const settings = await getCachedSettings();
    if (!settings.meta_sync_enabled) return;

    const { getProductById } = await import('@/lib/services/products/queries');
    const product = await getProductById(productId);
    if (!product) {
      if (action === 'DELETE') {
        // Product already permanently deleted from DB -> delete by ID directly
        await syncProductToMeta({ id: productId } as Product, 'DELETE', skipGhostCleanup);
      }
      return;
    }
    await syncProductToMeta(product, action, skipGhostCleanup);
  } catch (err) {
    console.warn(`[MetaSync] Background sync for product ${productId} failed:`, err);
  }
}

/**
 * Convenience helper to bulk sync multiple product IDs to Meta Catalog in the background.
 * Loads all products and variants, and executes chunked batch synchronization.
 * Never throws — failures are logged to meta_sync_log and products table.
 */
export async function bulkSyncProductIdsToMeta(
  productIds: string[],
  action: 'UPDATE' | 'DELETE' = 'UPDATE'
): Promise<void> {
  if (!productIds || productIds.length === 0) return;
  try {
    if (process.env.DISABLE_META_SYNC === 'true') return;
    const settings = await getCachedSettings();
    if (!settings.meta_sync_enabled) return;

    const { supabaseAdmin } = await import('@/lib/supabase/admin');
    const { mapProduct } = await import('@/lib/services/products/mappers/dbToProductMapper');

    const { data: rows } = await supabaseAdmin
      .from('products')
      .select('*, product_images(*), product_variants(*), categories!category_id(*)')
      .in('id', productIds);

    if (rows && rows.length > 0) {
      const products = rows.map(mapProduct);
      await bulkSyncProductsToMeta(products, action);
    } else if (action === 'DELETE') {
      // Products were permanently deleted -> construct dummy products to delete from Meta
      const dummies = productIds.map(id => ({ id } as Product));
      await bulkSyncProductsToMeta(dummies, 'DELETE');
    }
  } catch (err) {
    console.warn(`[MetaSync] Background bulk sync failed for ${productIds.length} products:`, err);
  }
}

/**
 * Triggers Meta Commerce Manager to fetch and ingest the primary catalog XML data feed immediately.
 * Bypasses items_batch API rate limits completely and synchronizes the entire catalog (1,400+ items).
 */
export async function triggerMetaFeedUpload(): Promise<{ success: boolean; uploadId?: string; error?: string }> {
  try {
    if (process.env.DISABLE_META_SYNC === 'true') {
      return { success: false, error: 'Meta sync is temporarily disabled via env variable.' };
    }

    const settings = await getCachedSettings();
    if (!settings.meta_sync_enabled) {
      return { success: false, error: 'Meta Catalog Sync is disabled in store settings.' };
    }

    const catalogId = process.env.META_CATALOG_ID;
    const accessToken = process.env.META_ACCESS_TOKEN;
    const apiVersion = process.env.META_GRAPH_API_VERSION || 'v21.0';

    if (!catalogId || !accessToken) {
      return { success: false, error: 'Meta Catalog ID or Access Token is missing.' };
    }

    const feedsRes = await fetch(
      `https://graph.facebook.com/${apiVersion}/${catalogId}/product_feeds?access_token=${accessToken}`,
      { cache: 'no-store' }
    );
    const feedsJson = await feedsRes.json();
    const feed = feedsJson?.data?.[0];

    if (!feed?.id) {
      return { success: false, error: 'No product feed found on Meta Catalog.' };
    }

    const siteUrl = settings?.store_url?.replace(/\/+$/, '') || 'https://www.totvogue.pk';
    const feedUrl = `${siteUrl}/api/meta/catalog.xml`;

    const uploadRes = await fetch(
      `https://graph.facebook.com/${apiVersion}/${feed.id}/uploads?url=${encodeURIComponent(feedUrl)}&access_token=${accessToken}`,
      { method: 'POST' }
    );
    const uploadJson = await uploadRes.json();

    if (uploadJson?.id) {
      console.log(`[MetaSync] Feed upload triggered successfully: ${uploadJson.id}`);
      return { success: true, uploadId: uploadJson.id };
    }

    return { success: false, error: uploadJson?.error?.message || 'Failed to trigger feed upload.' };
  } catch (err: unknown) {
    console.error('[MetaSync] triggerMetaFeedUpload error:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}
