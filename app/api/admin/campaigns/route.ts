import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getSmtpCredentials } from '@/lib/services/settings/server-secrets';
import {
  CampaignAudienceSource,
  getAudienceAndDailyStats,
  resolveCampaignAudience,
} from '@/lib/services/campaigns/campaignAudience';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const [{ data: campaigns, error }, stats, creds] = await Promise.all([
      supabaseAdmin
        .from('email_campaigns')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      getAudienceAndDailyStats(),
      getSmtpCredentials(),
    ]);

    if (error) throw error;

    const gmailReady = Boolean(creds?.smtp_email && creds?.smtp_app_password);
    const resendReady = Boolean(creds?.resend_api_key && creds?.resend_from_email);

    return NextResponse.json({
      campaigns: campaigns || [],
      audienceCounts: stats.audienceCounts,
      todaySent: stats.todaySent,
      transportReady: {
        gmail: gmailReady,
        resend: resendReady,
        defaultMode: creds?.email_provider || 'gmail',
      },
    });
  } catch (err: unknown) {
    console.error('[api/admin/campaigns GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load campaigns' },
      { status: 500 }
    );
  }
}

interface CreateCampaignBody {
  title?: string;
  subject: string;
  headline?: string;
  promo_badge?: string;
  coupon_code?: string;
  message_body?: string;
  cta_label?: string;
  cta_url?: string;
  product_ids?: string[];
  audience_sources?: CampaignAudienceSource[];
  abandoned_cart_ids?: string[];
  order_ids?: string[];
  customer_ids?: string[];
  only_unplaced_carts?: boolean;
  custom_emails?: string[];
  provider_mode?: 'auto' | 'gmail' | 'resend';
  start_immediately?: boolean;
}

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const body = (await req.json()) as CreateCampaignBody;
    const subject = (body.subject || '').trim();
    if (!subject) {
      return NextResponse.json({ error: 'Email Subject is required.' }, { status: 400 });
    }

    const recipients = await resolveCampaignAudience({
      sources: body.audience_sources || [],
      abandonedCartIds: body.abandoned_cart_ids,
      orderIds: body.order_ids,
      customerIds: body.customer_ids,
      onlyUnplacedCarts: body.only_unplaced_carts,
      customEmails: body.custom_emails,
    });

    if (recipients.length === 0) {
      return NextResponse.json(
        { error: 'No valid email addresses found in the selected audience.' },
        { status: 400 }
      );
    }

    const providerMode =
      body.provider_mode === 'gmail' || body.provider_mode === 'resend' || body.provider_mode === 'auto'
        ? body.provider_mode
        : 'auto';

    const nowIso = new Date().toISOString();
    const { data: campaign, error: insertErr } = await supabaseAdmin
      .from('email_campaigns')
      .insert({
        title: (body.title || subject).trim().slice(0, 140),
        subject,
        headline: (body.headline || subject).trim(),
        promo_badge: (body.promo_badge || '').trim(),
        coupon_code: (body.coupon_code || '').trim().toUpperCase(),
        message_body: (body.message_body || '').trim(),
        cta_label: (body.cta_label || 'Shop Offer Now').trim(),
        cta_url: (body.cta_url || '').trim(),
        product_ids: Array.isArray(body.product_ids) ? body.product_ids.filter(Boolean) : [],
        audience_sources: Array.isArray(body.audience_sources) ? body.audience_sources : [],
        audience_filter: {
          abandoned_cart_ids: body.abandoned_cart_ids || [],
          order_ids: body.order_ids || [],
          customer_ids: body.customer_ids || [],
          only_unplaced_carts: body.only_unplaced_carts ?? true,
        },
        provider_mode: providerMode,
        status: body.start_immediately ? 'running' : 'draft',
        total_count: recipients.length,
        sent_count: 0,
        failed_count: 0,
        pending_count: recipients.length,
        started_at: body.start_immediately ? nowIso : null,
      })
      .select('*')
      .single();

    if (insertErr || !campaign) {
      throw insertErr || new Error('Failed to create campaign');
    }

    // Batch insert deduplicated recipient queue (chunks of 500)
    const rows = recipients.map((r) => ({
      campaign_id: campaign.id,
      email: r.email,
      name: r.name,
      source_type: r.source_type,
      source_ref_id: r.source_ref_id || null,
      status: 'pending',
    }));

    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const { error: recErr } = await supabaseAdmin
        .from('email_campaign_recipients')
        .upsert(chunk, { onConflict: 'campaign_id,email', ignoreDuplicates: true });
      if (recErr) throw recErr;
    }

    return NextResponse.json({
      success: true,
      campaign,
      recipientsQueued: recipients.length,
    });
  } catch (err: unknown) {
    console.error('[api/admin/campaigns POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create campaign' },
      { status: 500 }
    );
  }
}
