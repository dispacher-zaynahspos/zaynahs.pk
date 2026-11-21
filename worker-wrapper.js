/**
 * worker-wrapper.js — Cloudflare Edge Cache Wrapper for OpenNext.
 *
 * Implements high-performance Edge HTML caching via Cloudflare Cache API (caches.default).
 * 
 * Key Features:
 * 1. Edge HTML Cache: Stores rendered HTML at Cloudflare edge data centers (~15-50ms TTFB).
 * 2. Ad Query Param Normalization: Strips fbclid, gclid, ttclid, utm_* from the cache key
 *    so paid ad traffic hits the exact same edge cache entry (no MISS storm).
 * 3. Buffered Body for Cache.put: Consumes response into arrayBuffer so workerd completes
 *    cache.put reliably instead of cancelling unread body streams.
 * 4. Vary Header Sanitization: Normalizes Next.js internal `vary: rsc...` to `vary: accept-encoding`
 *    for public HTML requests so Cloudflare edge cache matches standard browser visits.
 * 5. Dynamic Path Protection: /admin, /api, /cart, /checkout, /account, /wishlist, /order
 *    are strictly bypassed and handled dynamically.
 * 6. Auth & Admin Bypass: Requests with admin session cookies bypass edge cache.
 * 7. Re-exports OpenNext Durable Objects: DOQueueHandler, DOShardedTagCache, BucketCachePurge.
 */

import worker, {
  DOQueueHandler,
  DOShardedTagCache,
  BucketCachePurge,
} from './.open-next/worker.js';

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge };

// Dynamic paths that must never be cached at the edge
const DYNAMIC_PATH_PREFIXES = [
  '/api/',
  '/admin',
  '/cart',
  '/checkout',
  '/account',
  '/wishlist',
  '/order',
  '/login',
  '/signup',
  '/reset-password',
  '/_next/',
];

// Tracking query params to strip from edge cache key
const TRACKING_EXACT = new Set([
  'fbclid',
  'gclid',
  'ttclid',
  '_ga',
  '_gl',
  'wbraid',
  'gbraid',
  'fb_action_ids',
  'fb_action_types',
  'fb_source',
  'mc_eid',
  'ref',
  'source',
]);

function getNormalizedCacheUrl(urlString) {
  const url = new URL(urlString);
  const toDelete = [];
  for (const [key] of url.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (TRACKING_EXACT.has(lower) || lower.startsWith('utm_')) {
      toDelete.push(key);
    }
  }
  for (const key of toDelete) {
    url.searchParams.delete(key);
  }
  return url.toString();
}

function isCacheablePath(pathname) {
  for (const prefix of DYNAMIC_PATH_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(prefix)) {
      return false;
    }
  }
  return true;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;

    // Only cache GET and HEAD requests to public storefront pages
    const isStorefront = !url.hostname.startsWith('admin.');
    const isRsc = request.headers.get('rsc') === '1';
    const cacheEligible =
      isStorefront &&
      !isRsc &&
      (method === 'GET' || method === 'HEAD') &&
      isCacheablePath(url.pathname);

    // Bypass cache for admin/auth sessions
    const cookie = request.headers.get('cookie') || '';
    const hasAdminSession =
      cookie.includes('sb-') ||
      cookie.includes('admin_token') ||
      cookie.includes('supabase-auth-token');

    if (!cacheEligible || hasAdminSession) {
      return worker.fetch(request, env, ctx);
    }

    const cache = caches.default;
    const cacheUrl = getNormalizedCacheUrl(request.url);
    const cacheKey = new Request(cacheUrl, { method: 'GET' });

    // Check if client explicitly requests a hard bypass
    const clientBypass =
      request.headers.get('cache-control')?.includes('no-cache') ||
      request.headers.get('pragma')?.includes('no-cache');

    let cacheMatchDebug = 'none';

    if (!clientBypass) {
      try {
        const cachedResponse = await cache.match(cacheKey);
        if (cachedResponse) {
          const headers = new Headers(cachedResponse.headers);
          headers.set('cf-cache-status', 'HIT');
          headers.set('x-edge-cache', 'HIT');
          headers.set('x-edge-debug', 'match:hit');
          return new Response(method === 'HEAD' ? null : cachedResponse.body, {
            status: cachedResponse.status,
            statusText: cachedResponse.statusText,
            headers,
          });
        }
        cacheMatchDebug = 'miss';
      } catch (err) {
        cacheMatchDebug = `error:${err?.message || err}`;
        console.warn('[edge-cache] match error:', err);
      }
    } else {
      cacheMatchDebug = 'bypass';
    }

    // Cache MISS: run OpenNext worker
    const response = await worker.fetch(request, env, ctx);

    // Determine if response is cacheable HTML
    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html');

    let cachePutDebug = 'skipped';

    if (method === 'GET' && response.status === 200 && isHtml) {
      const hasSetCookie = response.headers.has('set-cookie');
      const cacheControl = response.headers.get('cache-control') || '';
      const isPrivate =
        cacheControl.includes('private') || cacheControl.includes('no-store');

      if (!hasSetCookie && !isPrivate) {
        cachePutDebug = 'async_buffering';
        // Asynchronously buffer and write to edge cache
        ctx.waitUntil(
          (async () => {
            try {
              const bodyBytes = await response.clone().arrayBuffer();
              const cacheHeaders = new Headers(response.headers);
              cacheHeaders.set(
                'cache-control',
                'public, max-age=600, s-maxage=2592000, stale-while-revalidate=86400'
              );
              cacheHeaders.set('vary', 'accept-encoding');
              cacheHeaders.set('cf-cache-status', 'HIT');
              cacheHeaders.set('x-edge-cache', 'HIT');

              const responseToCache = new Response(bodyBytes, {
                status: response.status,
                statusText: response.statusText,
                headers: cacheHeaders,
              });

              await cache.put(cacheKey, responseToCache);
            } catch (err) {
              console.warn('[edge-cache] put error:', err);
            }
          })()
        );
      } else {
        cachePutDebug = `setCookie:${hasSetCookie},private:${isPrivate}`;
      }
    }

    const resHeaders = new Headers(response.headers);
    resHeaders.set('cf-cache-status', 'MISS');
    resHeaders.set('x-edge-cache', 'MISS');
    resHeaders.set('x-edge-debug', `match:${cacheMatchDebug},put:${cachePutDebug}`);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: resHeaders,
    });
  },
};
