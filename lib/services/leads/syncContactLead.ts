import { supabaseAdmin } from '@/lib/supabase/admin';
import { isValidPkMobile, normalizePkPhone } from '@/lib/phone';

export interface ContactSyncInput {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  source?: 'checkout' | 'order' | 'wheel' | 'exit_intent' | 'newsletter';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanContactEmail(raw?: string | null): string {
  const trimmed = (raw || '').trim().toLowerCase();
  return EMAIL_RE.test(trimmed) ? trimmed : '';
}

export function cleanContactPhone(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7) return '';
  if (isValidPkMobile(trimmed)) return normalizePkPhone(trimmed);
  return normalizePkPhone(trimmed).length === 11 && /^03[0-4]/.test(normalizePkPhone(trimmed))
    ? normalizePkPhone(trimmed)
    : digits.slice(0, 15);
}

export function hasMeaningfulContact(input: {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}): boolean {
  const name = (input.name || '').trim();
  const phone = cleanContactPhone(input.phone);
  const email = cleanContactEmail(input.email);
  return name.length >= 2 || phone.length >= 7 || Boolean(email);
}

/**
 * Idempotently syncs ANY entered checkout / order contact (name, phone, and/or email) into:
 * 1) `whatsapp_subscribers` (when phone provided)
 * 2) `email_subscribers` (when email provided)
 * 3) `customers` (whenever name >= 2 chars, phone, or email is provided — without duplicates)
 */
export async function syncContactToLeadsAndCustomer(
  input: ContactSyncInput,
  options: { syncCustomer?: boolean } = { syncCustomer: true }
): Promise<void> {
  const name = (input.name || '').trim();
  const phone = cleanContactPhone(input.phone);
  const email = cleanContactEmail(input.email);
  const sourceType = input.source || 'checkout';

  if (name.length < 2 && !phone && !email) return;

  const jobs: Promise<unknown>[] = [];

  if (phone) {
    jobs.push(
      (async () => {
        const { data: existing } = await supabaseAdmin
          .from('whatsapp_subscribers')
          .select('id, name, email, deleted_at')
          .eq('phone', phone)
          .maybeSingle();

        if (!existing) {
          await supabaseAdmin
            .from('whatsapp_subscribers')
            .insert({
              phone,
              name: name || null,
              email: email || null,
              source_type: sourceType,
            })
            .then(({ error }) => {
              if (error && error.code !== '23505') {
                console.warn('[syncContactLead] whatsapp insert err:', error.message);
              }
            });
        } else if (!existing.deleted_at) {
          const patch: Record<string, string> = {};
          if (name && !existing.name) patch.name = name;
          if (email && !existing.email) patch.email = email;
          if (Object.keys(patch).length > 0) {
            await supabaseAdmin.from('whatsapp_subscribers').update(patch).eq('id', existing.id);
          }
        }
      })()
    );
  }

  if (email) {
    jobs.push(
      (async () => {
        const { data: existing } = await supabaseAdmin
          .from('email_subscribers')
          .select('id, source, deleted_at')
          .eq('email', email)
          .maybeSingle();

        if (!existing) {
          await supabaseAdmin
            .from('email_subscribers')
            .insert({
              email,
              source: sourceType,
              subscribed: true,
            })
            .then(({ error }) => {
              if (error && error.code !== '23505') {
                console.warn('[syncContactLead] email insert err:', error.message);
              }
            });
        }
      })()
    );
  }

  if (options.syncCustomer !== false) {
    jobs.push(
      (async () => {
        const [byEmailRes, byPhoneRes] = await Promise.all([
          email
            ? supabaseAdmin
                .from('customers')
                .select('id, name, email, phone, deleted_at')
                .eq('email', email)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          phone
            ? supabaseAdmin
                .from('customers')
                .select('id, name, email, phone, deleted_at')
                .eq('phone', phone)
                .maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        let matched = byEmailRes.data || byPhoneRes.data;

        // If visitor only entered Name (no phone & no email yet), avoid duplicates by name
        if (!matched && !email && !phone && name.length >= 2) {
          const { data: byName } = await supabaseAdmin
            .from('customers')
            .select('id, name, email, phone, deleted_at')
            .ilike('name', name)
            .is('email', null)
            .is('phone', null)
            .maybeSingle();
          matched = byName;
        }

        if (!matched) {
          const fallbackName = name || (email ? email.split('@')[0] : phone) || 'Customer';
          await supabaseAdmin
            .from('customers')
            .insert({
              name: fallbackName,
              email: email || null,
              phone: phone || null,
              password_hash: null,
            })
            .then(({ error }) => {
              if (error && error.code !== '23505') {
                console.warn('[syncContactLead] customer insert err:', error.message);
              }
            });
        } else if (!matched.deleted_at) {
          const patch: Record<string, string> = {};
          if (name && (!matched.name || matched.name === 'Guest Customer')) patch.name = name;
          if (email && !matched.email && !byEmailRes.data) patch.email = email;
          if (phone && !matched.phone && !byPhoneRes.data) patch.phone = phone;
          if (Object.keys(patch).length > 0) {
            await supabaseAdmin.from('customers').update(patch).eq('id', matched.id);
          }
        }
      })()
    );
  }

  await Promise.allSettled(jobs);
}
