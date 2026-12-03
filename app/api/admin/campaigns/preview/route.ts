import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { getAdminSettings } from '@/lib/services/settings';
import { getSiteUrl } from '@/lib/site-url-server';
import { sendEmail, EmailProviderMode } from '@/lib/email/sendEmail';
import { buildOfferCampaignHtml, loadCampaignProducts } from '@/lib/email/campaignTemplate';
import {
  CampaignAudienceSource,
  resolveCampaignAudience,
} from '@/lib/services/campaigns/campaignAudience';

export const dynamic = 'force-dynamic';

interface PreviewCampaignBody {
  subject?: string;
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
  send_test_to?: string;
  provider_mode?: EmailProviderMode;
}

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const body = (await req.json()) as PreviewCampaignBody;
    const settings = await getAdminSettings();
    const siteUrl = await getSiteUrl(settings);

    const [products, recipients] = await Promise.all([
      loadCampaignProducts(body.product_ids || [], siteUrl),
      resolveCampaignAudience({
        sources: body.audience_sources || [],
        abandonedCartIds: body.abandoned_cart_ids,
        orderIds: body.order_ids,
        customerIds: body.customer_ids,
        onlyUnplacedCarts: body.only_unplaced_carts,
        customEmails: body.custom_emails,
      }),
    ]);

    const html = buildOfferCampaignHtml({
      subject: body.subject || 'Special Store Offer',
      headline: body.headline || body.subject || 'Exclusive Offer Just For You!',
      promoBadge: body.promo_badge,
      couponCode: body.coupon_code,
      messageBody: body.message_body || '',
      ctaLabel: body.cta_label,
      ctaUrl: body.cta_url,
      recipientName: recipients[0]?.name || 'Valued Customer',
      products,
      settings,
      siteUrl,
    });

    if (body.send_test_to) {
      const targetEmail = body.send_test_to.trim();
      const sendRes = await sendEmail({
        to: targetEmail,
        subject: `[TEST] ${body.subject || 'Store Offer Preview'}`,
        html,
        providerOverride: body.provider_mode || 'auto',
      });
      if (!sendRes.success) {
        return NextResponse.json(
          { success: false, error: sendRes.error || 'Failed to send test preview' },
          { status: 400 }
        );
      }
      return NextResponse.json({
        success: true,
        providerUsed: sendRes.providerUsed,
        testSentTo: targetEmail,
        html,
        resolvedCount: recipients.length,
        sampleEmails: recipients.slice(0, 8).map((r) => ({ email: r.email, name: r.name, source: r.source_type })),
      });
    }

    return NextResponse.json({
      success: true,
      html,
      resolvedCount: recipients.length,
      sampleEmails: recipients.slice(0, 8).map((r) => ({ email: r.email, name: r.name, source: r.source_type })),
    });
  } catch (err: unknown) {
    console.error('[api/admin/campaigns/preview POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Preview failed' },
      { status: 500 }
    );
  }
}
