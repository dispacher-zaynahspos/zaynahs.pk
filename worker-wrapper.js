/**
 * worker-wrapper.js — Diagnostic Edge Cache Wrapper
 */

import worker, {
  DOQueueHandler,
  DOShardedTagCache,
  BucketCachePurge,
} from './.open-next/worker.js';

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge };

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

    const isStorefront = !url.hostname.startsWith('admin.');
    const isRsc = request.headers.get('rsc') === '1';
    const cacheEligible =
      isStorefront &&
      !isRsc &&
      (method === 'GET' || method === 'HEAD') &&
      isCacheablePath(url.pathname);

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

    // 1. Try to match from cache
    let matchStatus = 'miss';
    try {
      const cached = await cache.match(cacheUrl);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('cf-cache-status', 'HIT');
        headers.set('x-edge-cache', 'HIT');
        headers.set('x-edge-debug', 'matched');
        return new Response(method === 'HEAD' ? null : cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers,
        });
      }
    } catch (e) {
      matchStatus = `err:${e.message}`;
    }

    // 2. Run OpenNext worker
    const response = await worker.fetch(request, env, ctx);

    // 3. Put into cache synchronously (or log exact error)
    let putStatus = 'skipped';
    let immediateMatch = 'n/a';

    const contentType = response.headers.get('content-type') || '';
    if (method === 'GET' && response.status === 200 && contentType.includes('text/html')) {
      try {
        const bodyBytes = await response.clone().arrayBuffer();
        
        // Build response headers specifically conforming to Cloudflare Cache API
        const cacheHeaders = new Headers();
        // Copy safe headers
        for (const [k, v] of response.headers.entries()) {
          const lk = k.toLowerCase();
          if (lk !== 'set-cookie' && lk !== 'vary' && lk !== 'cache-control') {
            cacheHeaders.set(k, v);
          }
        }
        // Set standard cache control that Cloudflare caches.default requires
        cacheHeaders.set('cache-control', 'public, max-age=600, s-maxage=86400');
        cacheHeaders.set('content-type', contentType);

        const toStore = new Response(bodyBytes, {
          status: 200,
          headers: cacheHeaders,
        });

        await cache.put(cacheUrl, toStore);
        putStatus = 'stored_sync';

        // Immediately verify if cache.match sees it!
        const verify = await cache.match(cacheUrl);
        immediateMatch = verify ? 'verified_hit' : 'immediate_miss';
      } catch (err) {
        putStatus = `err:${err.message || String(err)}`;
      }
    }

    const resHeaders = new Headers(response.headers);
    resHeaders.set('cf-cache-status', 'MISS');
    resHeaders.set('x-edge-cache', 'MISS');
    resHeaders.set('x-edge-match', matchStatus);
    resHeaders.set('x-edge-put', putStatus);
    resHeaders.set('x-edge-verify', immediateMatch);
    resHeaders.set('x-edge-url', cacheUrl);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: resHeaders,
    });
  },
};
