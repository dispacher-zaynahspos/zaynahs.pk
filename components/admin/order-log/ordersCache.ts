import { Order } from '@/lib/types';

// ─── In-Memory Orders Cache (5-Minute TTL) ───────────────────────────────────
// Caches orders by filter/tab/page so re-selecting date ranges or tabs loads in 0ms
// without spamming Supabase. Cleared on mutation (create/update/delete/realtime).

const ORDERS_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

export interface OrdersCacheEntry {
  orders: Order[];
  count: number;
  ts: number;
}

const ordersCache = new Map<string, OrdersCacheEntry>();

export function buildOrdersCacheKey(
  filter: string,
  startDate: string | undefined,
  endDate: string | undefined,
  page: number,
  rpp: number,
  tab: string,
  stFilter: string
): string {
  return `${filter}|${startDate ?? ''}|${endDate ?? ''}|${page}|${rpp}|${tab}|${stFilter}`;
}

export function getCachedOrders(key: string): OrdersCacheEntry | null {
  const entry = ordersCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > ORDERS_CACHE_TTL) {
    ordersCache.delete(key);
    return null;
  }
  return entry;
}

export function setCachedOrders(key: string, orders: Order[], count: number): void {
  ordersCache.set(key, { orders, count, ts: Date.now() });
}

export function invalidateOrdersCache(): void {
  ordersCache.clear();
}
