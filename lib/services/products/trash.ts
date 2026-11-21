'use server';
import { Product } from '@/lib/types';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { revalidateProduct, revalidateTagSafe, revalidateAfterResponse } from '@/lib/revalidate';
import { staticSupabase, mapProduct } from './mappers';
import type { DBProductRow } from './mappers/types';
import { getProductById } from './queries';
import { syncProductIdToMeta, bulkSyncProductIdsToMeta } from '@/lib/meta/syncProduct';

export const deleteProduct = async (id: string): Promise<void> => {
  try {
    const supabase = staticSupabase;

    const { data: prodData } = await supabase
      .from('products')
      .select('slug')
      .eq('id', id)
      .single();

    const { error } = await supabase
      .from('products')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id);

    if (error) throw error;

    if (prodData?.slug) {
      const slug = prodData.slug;
      revalidateTagSafe('products');
      await revalidateAfterResponse(async () => {
        await revalidateProduct(slug);
      });
    } else {
      revalidateTagSafe('products');
    }

    // Real-time Meta Catalog DELETE sync in background
    syncProductIdToMeta(id, 'DELETE').catch((metaErr: unknown) => {
      const msg = metaErr instanceof Error ? metaErr.message : String(metaErr);
      console.warn('[products] Meta DELETE sync failed for product:', id, msg);
    });
  } catch (error) {
    console.error('[products] deleteProduct failed:', error);
    throw error;
  }
};

export const bulkDeleteProducts = async (ids: string[]): Promise<void> => {
  if (!ids || ids.length === 0) return;
  try {
    const supabase = staticSupabase;
    const { error } = await supabase
      .from('products')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', ids);

    if (error) throw error;

    revalidateTagSafe('products');
    revalidateTagSafe('categories');
    revalidateTagSafe('homepage');

    // Real-time Meta Catalog DELETE sync in background
    revalidateAfterResponse(async () => {
      try {
        await bulkSyncProductIdsToMeta(ids, 'DELETE');
      } catch (metaErr) {
        console.warn('[products] bulkDeleteProducts Meta DELETE sync failed:', metaErr);
      }
    }).catch(() => {});
  } catch (error) {
    console.error('[products] bulkDeleteProducts failed:', error);
    throw error;
  }
};

export const getDeletedProducts = async (): Promise<Product[]> => {
  try {
    const supabase = supabaseAdmin;
    const { data, error } = await supabase
      .from('products')
      .select('*, product_images(*), product_variants(*), product_modifiers(*), categories!category_id(*), product_categories(*, categories(*)), badges(*), size_guides(*)')
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false });

    if (error) throw error;
    // Supabase infers a non-DBProductRow union for this multi-relation select
    // (badges/size_guides embeds); mapProduct correctly maps the runtime rows.
    return ((data ?? []) as unknown as DBProductRow[]).map(mapProduct);
  } catch (error) {
    console.error('[products] getDeletedProducts failed:', error);
    return [];
  }
};

export const restoreProduct = async (id: string): Promise<void> => {
  try {
    const supabase = staticSupabase;

    const { data: prodData } = await supabase
      .from('products')
      .select('slug')
      .eq('id', id)
      .single();

    const { error } = await supabase
      .from('products')
      .update({ deleted_at: null })
      .eq('id', id);

    if (error) throw error;

    if (prodData?.slug) {
      const slug = prodData.slug;
      await revalidateAfterResponse(async () => {
        await revalidateProduct(slug);
      });
    }
    revalidateTagSafe('products');

    // Real-time Meta Catalog UPDATE sync upon restore
    syncProductIdToMeta(id, 'UPDATE').catch((metaErr: unknown) => {
      console.warn('[products] restoreProduct Meta UPDATE sync failed:', metaErr);
    });
  } catch (error) {
    console.error('[products] restoreProduct failed:', error);
    throw error;
  }
};

export const hardDeleteProduct = async (id: string): Promise<void> => {
  try {
    const supabase = staticSupabase;
    const { data: prodData } = await supabase
      .from('products')
      .select('slug')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase
      .from('products')
      .delete()
      .eq('id', id);

    if (error) throw error;

    if (prodData?.slug) {
      await revalidateProduct(prodData.slug, 'DELETED');
    } else {
      revalidateTagSafe('products');
    }

    // Real-time Meta Catalog DELETE sync upon permanent deletion
    syncProductIdToMeta(id, 'DELETE').catch((metaErr: unknown) => {
      console.warn('[products] hardDeleteProduct Meta DELETE sync failed:', metaErr);
    });
  } catch (error) {
    console.error('[products] hardDeleteProduct failed:', error);
    throw error;
  }
};

