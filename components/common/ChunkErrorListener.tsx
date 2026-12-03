'use client';

import { useEffect } from 'react';

const RELOAD_TS_KEY = 'chunk_listener_last_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;

export default function ChunkErrorListener() {
  useEffect(() => {
    const triggerSafeReload = (reasonLabel: string) => {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_TS_KEY) || '0');
        const now = Date.now();
        if (now - last < RELOAD_COOLDOWN_MS) {
          console.warn('[ChunkErrorListener] Cooldown active, skipping reload:', reasonLabel);
          return;
        }
        sessionStorage.setItem(RELOAD_TS_KEY, String(now));
      } catch {
        // ignore sessionStorage blocks
      }
      console.warn('[ChunkErrorListener] Reloading after deploy chunk/CSS mismatch:', reasonLabel);
      window.location.reload();
    };

    const handleChunkError = (message?: string) => {
      if (!message) return;
      const lower = message.toLowerCase();
      const isChunkError =
        lower.includes('chunkloaderror') ||
        lower.includes('loading chunk') ||
        lower.includes('failed to load chunk') ||
        lower.includes('failed to fetch dynamically imported module') ||
        lower.includes('loading css chunk');

      if (!isChunkError) return;
      triggerSafeReload(message);
    };

    const onError = (event: ErrorEvent | Event) => {
      const target = 'target' in event ? event.target : null;
      // Resource load errors (<script>, <link>) never bubble; capture listener catches them here.
      if (target instanceof HTMLScriptElement) {
        const src = target.src || '';
        if (src.includes('/_next/static/')) {
          triggerSafeReload(`Script asset 404/MIME error: ${src}`);
          return;
        }
      }
      if (target instanceof HTMLLinkElement && target.rel === 'stylesheet') {
        const href = target.href || '';
        if (href.includes('/_next/static/')) {
          triggerSafeReload(`Stylesheet asset 404/MIME error: ${href}`);
          return;
        }
      }

      if ('message' in event) {
        const errorEvent = event as ErrorEvent;
        const errObj = errorEvent.error as { name?: string; message?: string } | undefined;
        if (errObj?.name === 'ChunkLoadError' || errorEvent.message?.includes('ChunkLoadError')) {
          handleChunkError(errorEvent.message || errObj?.message);
        }
      }
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const name = reason?.name;
      const message = reason?.message || reason?.toString?.();
      if (name === 'ChunkLoadError' || message?.includes('ChunkLoadError') || message?.includes('Failed to fetch dynamically imported module')) {
        handleChunkError(message);
      }
    };

    // Use capture=true so non-bubbling <script> and <link> asset errors are caught
    window.addEventListener('error', onError, true);
    window.addEventListener('unhandledrejection', onUnhandledRejection);

    // Unregister legacy/stale service workers to prevent stale cache & WebView bugs
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          registration.unregister();
        }
      }).catch(() => {});
    }

    return () => {
      window.removeEventListener('error', onError, true);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  return null;
}
