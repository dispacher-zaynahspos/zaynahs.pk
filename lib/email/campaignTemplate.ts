import { supabaseAdmin } from '@/lib/supabase/admin';
import { StoreSettings } from '@/lib/types';

export interface CampaignProductCard {
  id: string;
  name: string;
  slug: string;
  price: number;
  compare_price: number | null;
  image_url: string;
  variants_summary: string;
}

export interface CampaignHtmlOptions {
  subject: string;
  headline: string;
  promoBadge?: string;
  couponCode?: string;
  messageBody: string;
  ctaLabel?: string;
  ctaUrl?: string;
  recipientName?: string;
  products: CampaignProductCard[];
  settings: Partial<StoreSettings>;
  siteUrl: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toAbsoluteUrl(url: string | null | undefined, siteUrl: string): string {
  const clean = (url || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  const base = siteUrl.replace(/\/$/, '');
  return clean.startsWith('/') ? `${base}${clean}` : `${base}/${clean}`;
}

/**
 * Batch-fetches selected products, their primary image, and summarized size/color
 * tags for inclusion in Bulk Offer emails.
 */
export async function loadCampaignProducts(
  productIds: string[],
  siteUrl: string
): Promise<CampaignProductCard[]> {
  const cleanIds = Array.from(new Set((productIds || []).map((id) => id.trim()).filter(Boolean))).slice(0, 24);
  if (cleanIds.length === 0) return [];

  const [{ data: products }, { data: images }, { data: variants }] = await Promise.all([
    supabaseAdmin
      .from('products')
      .select('id, name, slug, price, compare_price, is_active')
      .in('id', cleanIds),
    supabaseAdmin
      .from('product_images')
      .select('product_id, url, is_primary, sort_order')
      .in('product_id', cleanIds)
      .order('sort_order', { ascending: true }),
    supabaseAdmin
      .from('product_variants')
      .select('product_id, color, size, stock')
      .in('product_id', cleanIds),
  ]);

  const imgMap = new Map<string, string>();
  for (const img of images || []) {
    const pid = String(img.product_id);
    if (!imgMap.has(pid) || img.is_primary) {
      imgMap.set(pid, toAbsoluteUrl(img.url, siteUrl));
    }
  }

  const varMap = new Map<string, { sizes: Set<string>; colors: Set<string> }>();
  for (const v of variants || []) {
    const pid = String(v.product_id);
    if (!varMap.has(pid)) varMap.set(pid, { sizes: new Set(), colors: new Set() });
    const entry = varMap.get(pid)!;
    if (v.size) entry.sizes.add(String(v.size));
    if (v.color) entry.colors.add(String(v.color));
  }

  const byId = new Map<string, CampaignProductCard>();
  for (const p of products || []) {
    const pid = String(p.id);
    const vEntry = varMap.get(pid);
    const sizePreview = vEntry && vEntry.sizes.size > 0 ? `Sizes: ${Array.from(vEntry.sizes).slice(0, 4).join(', ')}` : '';
    const colorPreview = vEntry && vEntry.colors.size > 0 ? `${vEntry.colors.size} Colors` : '';
    byId.set(pid, {
      id: pid,
      name: String(p.name || 'Product'),
      slug: String(p.slug || pid),
      price: Number(p.price || 0),
      compare_price: p.compare_price != null ? Number(p.compare_price) : null,
      image_url: imgMap.get(pid) || '',
      variants_summary: [colorPreview, sizePreview].filter(Boolean).join(' · '),
    });
  }

  return cleanIds.map((id) => byId.get(id)).filter((x): x is CampaignProductCard => Boolean(x));
}

/**
 * Renders responsive, email-client-safe HTML for Offer / Promotional campaigns
 * supporting Gmail, Apple Mail, and Outlook.
 */
export function buildOfferCampaignHtml(opts: CampaignHtmlOptions): string {
  const storeName = (opts.settings.store_name || process.env.NEXT_PUBLIC_BRAND_NAME || 'Our Store').trim();
  const currency = (opts.settings.currency_symbol || 'Rs.').trim();
  const baseUrl = (opts.siteUrl || opts.settings.store_url || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  const accent = (opts.settings.theme_config?.colors?.primary || '#e94560').trim();
  const logoUrl = toAbsoluteUrl(opts.settings.logo_url, baseUrl);
  const recipientName = (opts.recipientName || '').trim() || 'Valued Customer';
  const ctaHref = toAbsoluteUrl(opts.ctaUrl, baseUrl) || `${baseUrl}/shop`;

  const applyVars = (raw: string) =>
    raw
      .replace(/\{\{\s*name\s*\}\}/gi, recipientName)
      .replace(/\{\{\s*store_name\s*\}\}/gi, storeName)
      .replace(/\{\{\s*coupon_code\s*\}\}/gi, (opts.couponCode || '').trim());

  const safeHeadline = escapeHtml(applyVars(opts.headline || opts.subject));
  const bodyHtml = escapeHtml(applyVars(opts.messageBody || ''))
    .split('\n')
    .map((line) => (line.trim() ? `<p style="margin:0 0 10px 0;color:#334155;font-size:15px;line-height:1.6;">${line}</p>` : '<div style="height:6px;"></div>'))
    .join('');

  const productCardsHtml =
    opts.products.length > 0
      ? `
      <tr>
        <td style="padding:12px 24px 8px 24px;">
          <div style="font-size:12px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;margin-bottom:12px;">
            Featured Offer Picks
          </div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            ${Array.from({ length: Math.ceil(opts.products.length / 2) }, (_, rowIdx) => {
              const pair = opts.products.slice(rowIdx * 2, rowIdx * 2 + 2);
              return `<tr>${pair
                .map((p) => {
                  const pUrl = `${baseUrl}/product/${encodeURIComponent(p.slug)}`;
                  const hasSale = p.compare_price && p.compare_price > p.price;
                  const pct = hasSale
                    ? Math.round(((p.compare_price! - p.price) / p.compare_price!) * 100)
                    : 0;
                  return `
                  <td width="50%" valign="top" style="padding:6px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;background:#ffffff;">
                      <tr>
                        <td style="background:#f8fafc;text-align:center;">
                          <a href="${escapeHtml(pUrl)}" style="text-decoration:none;display:block;">
                            ${
                              p.image_url
                                ? `<img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" width="240" style="width:100%;max-width:260px;height:185px;object-fit:cover;display:block;border:0;" />`
                                : `<div style="height:140px;line-height:140px;color:#94a3b8;font-size:12px;">View Product</div>`
                            }
                          </a>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:12px;">
                          ${
                            pct > 0
                              ? `<span style="display:inline-block;background:${accent};color:#ffffff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:999px;margin-bottom:6px;">SAVE ${pct}%</span>`
                              : ''
                          }
                          <div style="font-size:13.5px;font-weight:700;color:#0f172a;line-height:1.35;margin-bottom:4px;">
                            <a href="${escapeHtml(pUrl)}" style="color:#0f172a;text-decoration:none;">${escapeHtml(p.name)}</a>
                          </div>
                          ${
                            p.variants_summary
                              ? `<div style="font-size:11px;color:#64748b;margin-bottom:8px;">${escapeHtml(p.variants_summary)}</div>`
                              : ''
                          }
                          <div style="margin-bottom:10px;">
                            <span style="font-size:15px;font-weight:800;color:${accent};">${escapeHtml(currency)} ${Math.round(p.price).toLocaleString('en-PK')}</span>
                            ${
                              hasSale
                                ? `<span style="font-size:12px;color:#94a3b8;text-decoration:line-through;margin-left:6px;">${escapeHtml(currency)} ${Math.round(p.compare_price!).toLocaleString('en-PK')}</span>`
                                : ''
                            }
                          </div>
                          <a href="${escapeHtml(pUrl)}" style="display:inline-block;width:100%;box-sizing:border-box;text-align:center;background:#0f172a;color:#ffffff;font-size:12px;font-weight:700;padding:9px 12px;border-radius:8px;text-decoration:none;">
                            Shop Now →
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>`;
                })
                .join('')}${pair.length === 1 ? '<td width="50%" style="padding:6px;"></td>' : ''}</tr>`;
            }).join('')}
          </table>
        </td>
      </tr>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="padding:22px 24px;background:#0f172a;text-align:center;">
              ${
                logoUrl
                  ? `<a href="${escapeHtml(baseUrl)}" style="text-decoration:none;"><img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(storeName)}" style="max-height:46px;max-width:180px;display:inline-block;border:0;" /></a>`
                  : `<a href="${escapeHtml(baseUrl)}" style="color:#ffffff;font-size:20px;font-weight:900;text-decoration:none;letter-spacing:0.03em;">${escapeHtml(storeName)}</a>`
              }
              ${
                opts.promoBadge?.trim()
                  ? `<div style="margin-top:10px;"><span style="display:inline-block;background:${accent};color:#ffffff;font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;padding:4px 12px;border-radius:999px;">${escapeHtml(opts.promoBadge.trim())}</span></div>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px 10px 24px;">
              <h1 style="margin:0 0 14px 0;font-size:22px;line-height:1.3;color:#0f172a;font-weight:800;">
                ${safeHeadline}
              </h1>
              ${bodyHtml}
            </td>
          </tr>
          ${
            opts.couponCode?.trim()
              ? `<tr>
                  <td style="padding:4px 24px 16px 24px;">
                    <div style="background:#fff7ed;border:1.5px dashed ${accent};border-radius:12px;padding:14px 18px;text-align:center;">
                      <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#9a3412;margin-bottom:4px;">Use Promo Code at Checkout</div>
                      <div style="font-size:20px;font-weight:900;letter-spacing:0.12em;color:${accent};font-family:monospace;">${escapeHtml(opts.couponCode.trim())}</div>
                    </div>
                  </td>
                </tr>`
              : ''
          }
          ${productCardsHtml}
          <tr>
            <td style="padding:22px 24px 28px 24px;text-align:center;">
              <a href="${escapeHtml(ctaHref)}" style="display:inline-block;background:${accent};color:#ffffff;font-size:14px;font-weight:800;padding:13px 28px;border-radius:10px;text-decoration:none;">
                ${escapeHtml(opts.ctaLabel?.trim() || 'Shop Offer Now')} →
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;font-size:11.5px;color:#64748b;">
              <div style="font-weight:700;color:#334155;margin-bottom:4px;">${escapeHtml(storeName)}</div>
              <div>
                <a href="${escapeHtml(baseUrl)}" style="color:#64748b;text-decoration:none;">${escapeHtml(baseUrl.replace(/^https?:\/\//, ''))}</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
