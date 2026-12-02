'use client';

/**
 * Order Notification Chime SSOT (RULE SSOT1)
 *
 * Reliable, deduplicated order ring system:
 * 1. Validates payload is a genuine, freshly-created, non-test, non-trashed order.
 * 2. Deduplicates across hooks (`useOrderNotification` + `useOrderLogState`) and
 *    multiple open Admin tabs via memory Set + `localStorage`.
 * 3. Plays `/mp3/ChingChang.mp3` with volume 1.0 (synthesized Web Audio fallback).
 */

import type { SupabaseClient } from '@supabase/supabase-js';

let unlockedAudioCtx: AudioContext | null = null;
let listenerAttached = false;
const chimedOrderIds = new Set<string>();
const LS_KEY = 'admin_chimed_order_ids_v1';
const MAX_CHIME_AGE_MS = 2 * 60 * 1000; // Ignore events older than 2 minutes (reconnect/replay guard)

export interface OrderRealtimeCandidate {
  id?: string | null;
  order_number?: string | null;
  customer_name?: string | null;
  status?: string | null;
  deleted_at?: string | null;
  created_at?: string | null;
}

export function ensureAudioUnlocked() {
  if (typeof window === 'undefined' || listenerAttached) return;
  listenerAttached = true;

  const unlock = () => {
    try {
      const ACtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (ACtor && (!unlockedAudioCtx || unlockedAudioCtx.state === 'suspended')) {
        unlockedAudioCtx = unlockedAudioCtx || new ACtor();
        if (unlockedAudioCtx.state === 'suspended') {
          unlockedAudioCtx.resume().catch(() => {});
        }
      }
    } catch {}
    document.removeEventListener('click', unlock);
    document.removeEventListener('touchstart', unlock);
    document.removeEventListener('keydown', unlock);
  };

  document.addEventListener('click', unlock, { once: true, passive: true });
  document.addEventListener('touchstart', unlock, { once: true, passive: true });
  document.addEventListener('keydown', unlock, { once: true, passive: true });
}

function playSynthesizedChime() {
  try {
    const ACtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!ACtor) return;
    const ctx = unlockedAudioCtx || new ACtor();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const t = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, t); // D5

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(880, t + 0.12); // A5

    gain.gain.setValueAtTime(0.4, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(t);
    osc1.stop(t + 0.12);
    osc2.start(t + 0.12);
    osc2.stop(t + 0.7);
  } catch (err) {
    console.warn('[orderChime] Web Audio synthesis failed:', err);
  }
}

export function isRealNewOrderPayload(row: OrderRealtimeCandidate | null | undefined): boolean {
  if (!row || !row.id) return false;
  const orderNumber = String(row.order_number || '').trim();
  if (!orderNumber) return false;

  // Exclude trashed/deleted orders
  const status = String(row.status || '').toLowerCase().trim();
  if (row.deleted_at || status === 'trash' || status === 'deleted') return false;

  // Exclude synthetic verification/test orders (e.g. TOTV-TEST-0283, "Network Test")
  const upperOrderNumber = orderNumber.toUpperCase();
  if (upperOrderNumber.includes('-TEST-') || upperOrderNumber.startsWith('TEST-')) {
    return false;
  }
  const customerName = String(row.customer_name || '').toLowerCase().trim();
  if (customerName === 'network test' || customerName === 'test customer') {
    return false;
  }

  // Only alert on genuinely fresh orders (blocks WebSocket reconnect replays / DB restores)
  if (!row.created_at) return false;
  const createdMs = new Date(row.created_at).getTime();
  if (Number.isNaN(createdMs)) return false;
  if (Math.abs(Date.now() - createdMs) > MAX_CHIME_AGE_MS) {
    return false;
  }

  return true;
}

export function claimOrderNotification(orderId: string): boolean {
  if (!orderId) return false;
  if (chimedOrderIds.has(orderId)) return false;
  chimedOrderIds.add(orderId);

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LS_KEY);
      const parsed: Record<string, number> = raw ? JSON.parse(raw) : {};
      if (parsed[orderId]) {
        return false;
      }
      const now = Date.now();
      const cleaned: Record<string, number> = { [orderId]: now };
      Object.entries(parsed).forEach(([k, ts]) => {
        if (typeof ts === 'number' && now - ts < 10 * 60 * 1000 && Object.keys(cleaned).length < 100) {
          cleaned[k] = ts;
        }
      });
      localStorage.setItem(LS_KEY, JSON.stringify(cleaned));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  return true;
}

export async function verifyRealOrderExists(
  supabase: SupabaseClient,
  orderId: string
): Promise<boolean> {
  // Brief settle window so transient verification/test inserts or rolled-back writes vanish first
  await new Promise((r) => setTimeout(r, 450));
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('id, order_number, customer_name, status, deleted_at, created_at')
      .eq('id', orderId)
      .maybeSingle();

    if (error || !data) return false;
    return isRealNewOrderPayload(data as OrderRealtimeCandidate);
  } catch {
    return false;
  }
}

export function playOrderChime() {
  if (typeof window === 'undefined') return;
  ensureAudioUnlocked();

  try {
    const audio = new Audio('/mp3/ChingChang.mp3');
    audio.volume = 1.0;
    audio.preload = 'auto';

    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise.catch((err) => {
        console.warn('[orderChime] Audio file playback failed, falling back to Web Audio synth:', err);
        playSynthesizedChime();
      });
    }
  } catch (err) {
    console.warn('[orderChime] HTMLAudioElement instantiation failed, falling back to Web Audio synth:', err);
    playSynthesizedChime();
  }
}
