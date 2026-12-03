'use client';

const ADMIN_COUNTS_EVENT = 'admin:counts-refresh';
const ADMIN_COUNTS_CHANNEL = 'admin_counts_sync';

/**
 * Notify AdminClientLayout (header badge, sidebar badges, mobile bottom bar,
 * command palette) across the active tab and any open admin tabs to refresh
 * live counts immediately after orders, carts, leads, or trash mutations.
 */
export function notifyAdminCountsChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(ADMIN_COUNTS_EVENT));
  } catch {}
  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(ADMIN_COUNTS_CHANNEL);
      ch.postMessage({ ts: Date.now() });
      ch.close();
    }
  } catch {}
}

/** Subscribe to instant admin count refresh notifications. Returns cleanup fn. */
export function subscribeAdminCountsRefresh(onRefresh: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleEvent = () => onRefresh();
  window.addEventListener(ADMIN_COUNTS_EVENT, handleEvent);

  let channel: BroadcastChannel | null = null;
  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(ADMIN_COUNTS_CHANNEL);
      channel.onmessage = () => onRefresh();
    }
  } catch {}

  return () => {
    window.removeEventListener(ADMIN_COUNTS_EVENT, handleEvent);
    try {
      channel?.close();
    } catch {}
  };
}
