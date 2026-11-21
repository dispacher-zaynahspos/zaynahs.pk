import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache';
import { withRegionalCache } from '@opennextjs/cloudflare/overrides/incremental-cache/regional-cache';
import doQueue from '@opennextjs/cloudflare/overrides/queue/do-queue';
import doShardedTagCache from '@opennextjs/cloudflare/overrides/tag-cache/do-sharded-tag-cache';

/**
 * OpenNext Cloudflare configuration.
 *
 * - Incremental cache: R2 wrapped with RegionalCache (Cache API = per-DC in-memory)
 *   → First hit: R2 fetch (~100ms). Subsequent hits: Cache API (~5ms). No Supabase DB on cached pages.
 *   → mode "long-lived": TTL = page revalidate value (up to 30 days for product pages).
 *   → bypassTagCacheOnCacheHit: true = skip DO tag check on regional cache hits (faster).
 * - Revalidation queue: Durable Object (NEXT_CACHE_DO_QUEUE)
 * - Tag cache: Durable Object shards (NEXT_TAG_CACHE_DO_QUEUE)
 *
 * No KV, no D1. Bucket/worker names live in the generated Wrangler config,
 * never here — this file is brand-neutral.
 */
export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(r2IncrementalCache, {
    mode: 'long-lived',
    bypassTagCacheOnCacheHit: true,
  }),
  queue: doQueue,
  tagCache: doShardedTagCache({ baseShardSize: 12 }),
});
