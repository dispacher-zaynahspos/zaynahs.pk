'use client';

import React, { useMemo, useState } from 'react';
import { Search, Plus, X, ShoppingBag } from '@/components/common/Icons';

export interface PickerProduct {
  id: string;
  name: string;
  slug: string;
  price: number;
  compare_price?: number | null;
  images?: Array<{ url: string; is_primary?: boolean }>;
}

interface CampaignProductPickerProps {
  products: PickerProduct[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  currency?: string;
}

export function CampaignProductPicker({
  products,
  selectedIds,
  onChange,
  currency = 'Rs.',
}: CampaignProductPickerProps) {
  const [query, setQuery] = useState('');

  const selectedProducts = useMemo(() => {
    const map = new Map(products.map((p) => [p.id, p]));
    return selectedIds.map((id) => map.get(id)).filter((x): x is PickerProduct => Boolean(x));
  }, [products, selectedIds]);

  const filteredPool = useMemo(() => {
    const q = query.toLowerCase().trim();
    const unselected = products.filter((p) => !selectedIds.includes(p.id));
    if (!q) return unselected.slice(0, 12);
    return unselected
      .filter((p) => p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q))
      .slice(0, 18);
  }, [products, selectedIds, query]);

  const getThumb = (p: PickerProduct) => {
    const imgs = p.images || [];
    return imgs.find((i) => i.is_primary)?.url || imgs[0]?.url || '';
  };

  const toggleAdd = (id: string) => {
    if (selectedIds.includes(id)) return;
    if (selectedIds.length >= 12) return;
    onChange([...selectedIds, id]);
  };

  const removeId = (id: string) => {
    onChange(selectedIds.filter((x) => x !== id));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          Attach Real Store Products ({selectedIds.length}/12)
        </label>
        {selectedIds.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] font-bold text-rose-500 hover:underline cursor-pointer"
          >
            Clear All
          </button>
        )}
      </div>

      {selectedProducts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {selectedProducts.map((p) => {
            const thumb = getThumb(p);
            return (
              <div
                key={p.id}
                className="flex items-center gap-2.5 p-2 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/50 dark:bg-indigo-950/25 min-w-0"
              >
                {thumb ? (
                  <img
                    src={thumb}
                    alt={p.name}
                    className="w-10 h-10 rounded-lg object-cover shrink-0 border border-white dark:border-gray-800"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center shrink-0">
                    <ShoppingBag className="h-4 w-4 text-gray-400" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-gray-900 dark:text-white truncate">{p.name}</div>
                  <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                    {currency} {Math.round(p.price).toLocaleString('en-PK')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeId(p.id)}
                  className="p-1.5 rounded-lg text-gray-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                  title="Remove product"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="relative">
        <Search className="h-3.5 w-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search products to attach into offer email..."
          className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-[#0f0f1b]/50 text-xs font-medium text-gray-900 dark:text-white focus:outline-none focus:border-indigo-500"
        />
      </div>

      <div className="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
        {filteredPool.map((p) => {
          const thumb = getThumb(p);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => toggleAdd(p.id)}
              disabled={selectedIds.length >= 12}
              className="flex items-center gap-2 p-2 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-[#101020] hover:border-indigo-400 text-left transition-colors cursor-pointer disabled:opacity-40 min-w-0"
            >
              {thumb ? (
                <img src={thumb} alt={p.name} className="w-8 h-8 rounded-md object-cover shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded-md bg-gray-100 dark:bg-gray-800 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[11.5px] font-semibold text-gray-900 dark:text-white truncate">{p.name}</div>
                <div className="text-[10.5px] text-gray-500">
                  {currency} {Math.round(p.price).toLocaleString('en-PK')}
                </div>
              </div>
              <Plus className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
