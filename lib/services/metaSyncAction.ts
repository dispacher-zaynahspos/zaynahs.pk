'use server';

import { syncProductToMeta } from '@/lib/meta/syncProduct';
import { getProductById } from './products';

/**
 * Server action to manually trigger Meta Catalog synchronization for a single product.
 */
export async function triggerMetaSync(productId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const product = await getProductById(productId);
    if (!product) {
      return { success: false, error: 'Product not found' };
    }
    
    const action = (product.deleted_at || !product.is_active) ? 'DELETE' : 'UPDATE';
    const result = await syncProductToMeta(product, action);
    if (!result.success) {
      return { success: false, error: (typeof result.error === 'string' ? result.error : undefined) || 'Failed to synchronize with Meta' };
    }
    
    return { success: true };
  } catch (error: unknown) {
    console.error('[metaSyncAction] triggerMetaSync failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error occurred during manual sync.' };
  }
}
