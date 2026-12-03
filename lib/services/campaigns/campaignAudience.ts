import { supabaseAdmin } from '@/lib/supabase/admin';
import { extractStructuredNotesFields } from '@/lib/utils/whatsapp';

export type CampaignAudienceSource =
  | 'abandoned_carts'
  | 'orders'
  | 'customers'
  | 'email_subscribers'
  | 'whatsapp_leads';

export interface ResolvedRecipient {
  email: string;
  name: string;
  source_type: CampaignAudienceSource | 'manual';
  source_ref_id?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw?: string | null): string {
  const clean = (raw || '').trim().toLowerCase();
  return EMAIL_RE.test(clean) ? clean : '';
}

export interface AudienceSelectionOptions {
  sources: CampaignAudienceSource[];
  abandonedCartIds?: string[];
  orderIds?: string[];
  customerIds?: string[];
  onlyUnplacedCarts?: boolean;
  customEmails?: string[];
}

/**
 * Resolves and deduplicates unique recipient email addresses across the chosen
 * store audiences (Abandoned Carts, Orders, Customers, Email Leads, WhatsApp Leads).
 * Each email receives at most one message per campaign.
 */
export async function resolveCampaignAudience(
  opts: AudienceSelectionOptions
): Promise<ResolvedRecipient[]> {
  const dedup = new Map<string, ResolvedRecipient>();
  const add = (emailRaw: string | null | undefined, nameRaw: string | null | undefined, src: CampaignAudienceSource | 'manual', refId?: string) => {
    const email = normalizeEmail(emailRaw);
    if (!email) return;
    const cleanName = (nameRaw || '').trim();
    const existing = dedup.get(email);
    if (!existing) {
      dedup.set(email, { email, name: cleanName, source_type: src, source_ref_id: refId });
    } else if (!existing.name && cleanName) {
      existing.name = cleanName;
    }
  };

  const sources = new Set(opts.sources || []);

  if (sources.has('abandoned_carts') || (opts.abandonedCartIds && opts.abandonedCartIds.length > 0)) {
    let q = supabaseAdmin
      .from('abandoned_carts')
      .select('id, customer_email, customer_name, order_placed')
      .not('customer_email', 'is', null)
      .order('last_activity', { ascending: false })
      .limit(2000);
    if (opts.abandonedCartIds && opts.abandonedCartIds.length > 0) {
      q = q.in('id', opts.abandonedCartIds);
    } else if (opts.onlyUnplacedCarts !== false) {
      q = q.eq('order_placed', false);
    }
    const { data } = await q;
    for (const row of data || []) {
      add(row.customer_email, row.customer_name, 'abandoned_carts', String(row.id));
    }
  }

  if (sources.has('orders') || (opts.orderIds && opts.orderIds.length > 0)) {
    let q = supabaseAdmin
      .from('orders')
      .select('id, customer_name, customer_email, notes, status, deleted_at')
      .is('deleted_at', null)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(3000);
    if (opts.orderIds && opts.orderIds.length > 0) {
      q = q.in('id', opts.orderIds);
    }
    const { data } = await q;
    for (const row of data || []) {
      const fields = extractStructuredNotesFields(row.notes);
      const email = row.customer_email || fields['contact'] || '';
      add(email, row.customer_name, 'orders', String(row.id));
    }
  }

  if (sources.has('customers') || (opts.customerIds && opts.customerIds.length > 0)) {
    let q = supabaseAdmin
      .from('customers')
      .select('id, name, email')
      .is('deleted_at', null)
      .not('email', 'is', null)
      .limit(5000);
    if (opts.customerIds && opts.customerIds.length > 0) {
      q = q.in('id', opts.customerIds);
    }
    const { data } = await q;
    for (const row of data || []) {
      add(row.email, row.name, 'customers', String(row.id));
    }
  }

  if (sources.has('email_subscribers')) {
    const { data } = await supabaseAdmin
      .from('email_subscribers')
      .select('id, email, subscribed')
      .is('deleted_at', null)
      .eq('subscribed', true)
      .limit(5000);
    for (const row of data || []) {
      add(row.email, '', 'email_subscribers', String(row.id));
    }
  }

  if (sources.has('whatsapp_leads')) {
    const { data } = await supabaseAdmin
      .from('whatsapp_subscribers')
      .select('id, name, email')
      .is('deleted_at', null)
      .not('email', 'is', null)
      .limit(5000);
    for (const row of data || []) {
      add(row.email, row.name, 'whatsapp_leads', String(row.id));
    }
  }

  for (const extra of opts.customEmails || []) {
    add(extra, '', 'manual');
  }

  return Array.from(dedup.values());
}

/**
 * Returns live unique email counts per source and today's Gmail / Resend send tally.
 */
export async function getAudienceAndDailyStats() {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [abandoned, orders, customers, emailSubs, waLeads, todayLogs] = await Promise.all([
    resolveCampaignAudience({ sources: ['abandoned_carts'], onlyUnplacedCarts: true }),
    resolveCampaignAudience({ sources: ['orders'] }),
    resolveCampaignAudience({ sources: ['customers'] }),
    resolveCampaignAudience({ sources: ['email_subscribers'] }),
    resolveCampaignAudience({ sources: ['whatsapp_leads'] }),
    supabaseAdmin
      .from('email_campaign_recipients')
      .select('provider_used')
      .eq('status', 'sent')
      .gte('sent_at', startOfDay.toISOString()),
  ]);

  let gmailToday = 0;
  let resendToday = 0;
  for (const row of todayLogs.data || []) {
    if (row.provider_used === 'resend') resendToday++;
    else if (row.provider_used === 'gmail') gmailToday++;
  }

  return {
    audienceCounts: {
      abandoned_carts: abandoned.length,
      orders: orders.length,
      customers: customers.length,
      email_subscribers: emailSubs.length,
      whatsapp_leads: waLeads.length,
    },
    todaySent: {
      gmail: gmailToday,
      resend: resendToday,
      total: gmailToday + resendToday,
    },
  };
}
