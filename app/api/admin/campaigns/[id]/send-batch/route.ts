import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getAdminSettings } from '@/lib/services/settings';
import { getSiteUrl } from '@/lib/site-url-server';
import { sendEmail, EmailProviderMode } from '@/lib/email/sendEmail';
import { buildOfferCampaignHtml, loadCampaignProducts } from '@/lib/email/campaignTemplate';

export const dynamic = 'force-dynamic';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Processes one safe small batch (default 5 Gmail / 10 Resend) for a running campaign
 * so Cloudflare Workers / Vercel requests never hit wall-clock or CPU timeouts while
 * reporting exact real-time done/remaining/failed progress back to the console.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { batchSize?: number };

    const { data: campaign, error: cErr } = await supabaseAdmin
      .from('email_campaigns')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (cErr || !campaign) {
      return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
    }

    if (campaign.status === 'paused') {
      return NextResponse.json({ paused: true, campaign, batchLogs: [] });
    }

    const providerMode = (
      campaign.provider_mode === 'gmail' || campaign.provider_mode === 'resend' || campaign.provider_mode === 'auto'
        ? campaign.provider_mode
        : 'auto'
    ) as EmailProviderMode;

    const defaultBatch = providerMode === 'gmail' ? 5 : 8;
    const batchSize = Math.max(1, Math.min(12, Number(body.batchSize || defaultBatch)));

    const { data: batchRows, error: qErr } = await supabaseAdmin
      .from('email_campaign_recipients')
      .select('id, email, name, source_type')
      .eq('campaign_id', id)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(batchSize);

    if (qErr) throw qErr;

    if (!batchRows || batchRows.length === 0) {
      const { data: completed } = await supabaseAdmin
        .from('email_campaigns')
        .update({
          status: 'completed',
          pending_count: 0,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select('*')
        .single();
      return NextResponse.json({ done: true, campaign: completed, batchLogs: [] });
    }

    const settings = await getAdminSettings();
    const siteUrl = await getSiteUrl(settings);
    const productIds: string[] = Array.isArray(campaign.product_ids) ? campaign.product_ids : [];
    const products = await loadCampaignProducts(productIds, siteUrl);

    const batchLogs: Array<{
      id: string;
      email: string;
      name: string;
      status: 'sent' | 'failed';
      providerUsed?: string;
      error?: string;
    }> = [];

    let rateLimited = false;
    let lastErr: string | null = null;

    for (let i = 0; i < batchRows.length; i++) {
      const rec = batchRows[i];
      const html = buildOfferCampaignHtml({
        subject: String(campaign.subject || ''),
        headline: String(campaign.headline || campaign.subject || ''),
        promoBadge: campaign.promo_badge ? String(campaign.promo_badge) : undefined,
        couponCode: campaign.coupon_code ? String(campaign.coupon_code) : undefined,
        messageBody: String(campaign.message_body || ''),
        ctaLabel: campaign.cta_label ? String(campaign.cta_label) : undefined,
        ctaUrl: campaign.cta_url ? String(campaign.cta_url) : undefined,
        recipientName: rec.name || undefined,
        products,
        settings,
        siteUrl,
      });

      const sendRes = await sendEmail({
        to: rec.email,
        subject: String(campaign.subject || ''),
        html,
        providerOverride: providerMode,
      });

      if (sendRes.success) {
        await supabaseAdmin
          .from('email_campaign_recipients')
          .update({
            status: 'sent',
            provider_used: sendRes.providerUsed || null,
            message_id: sendRes.messageId || null,
            error_message: null,
            sent_at: new Date().toISOString(),
          })
          .eq('id', rec.id);

        batchLogs.push({
          id: rec.id,
          email: rec.email,
          name: rec.name || '',
          status: 'sent',
          providerUsed: sendRes.providerUsed,
        });
      } else {
        lastErr = sendRes.error || 'Delivery error';
        await supabaseAdmin
          .from('email_campaign_recipients')
          .update({
            status: 'failed',
            provider_used: sendRes.providerUsed || null,
            error_message: lastErr.slice(0, 300),
          })
          .eq('id', rec.id);

        batchLogs.push({
          id: rec.id,
          email: rec.email,
          name: rec.name || '',
          status: 'failed',
          providerUsed: sendRes.providerUsed,
          error: lastErr,
        });

        if (sendRes.rateLimited) {
          rateLimited = true;
          break;
        }
      }

      if (i < batchRows.length - 1) {
        await sleep(sendRes.providerUsed === 'resend' ? 80 : 250);
      }
    }

    // Recompute exact totals from DB (SSOT — zero counter drift)
    const { data: countsRows } = await supabaseAdmin
      .from('email_campaign_recipients')
      .select('status')
      .eq('campaign_id', id);

    const totalCount = (countsRows || []).length;
    const sentCount = (countsRows || []).filter((r) => r.status === 'sent').length;
    const failedCount = (countsRows || []).filter((r) => r.status === 'failed').length;
    const pendingCount = (countsRows || []).filter((r) => r.status === 'pending').length;

    const nextStatus = rateLimited
      ? 'paused'
      : pendingCount === 0
        ? 'completed'
        : 'running';

    const { data: updatedCampaign } = await supabaseAdmin
      .from('email_campaigns')
      .update({
        status: nextStatus,
        total_count: totalCount,
        sent_count: sentCount,
        failed_count: failedCount,
        pending_count: pendingCount,
        last_error: lastErr,
        ...(nextStatus === 'completed' ? { completed_at: new Date().toISOString() } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    return NextResponse.json({
      done: pendingCount === 0,
      rateLimited,
      campaign: updatedCampaign,
      batchLogs,
    });
  } catch (err: unknown) {
    console.error('[api/admin/campaigns/[id]/send-batch POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Batch failed' },
      { status: 500 }
    );
  }
}
