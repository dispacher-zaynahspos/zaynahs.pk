import { NextRequest, NextResponse } from 'next/server';
import { CartItem } from '@/lib/types';
import { checkRateLimit, getClientIp, tooManyRequests } from '@/lib/security/abuseProtection';
import { validateCartItemsStock } from '@/lib/services/orders/stockCheck';

export async function POST(req: NextRequest) {
  try {
    const rl = checkRateLimit(`validate-stock:${await getClientIp()}`, {
      max: 60,
      windowMs: 60_000,
    });
    if (!rl.allowed) return tooManyRequests(rl.retryAfter);

    const body = (await req.json().catch(() => ({}))) as { items?: CartItem[] };
    const items = Array.isArray(body.items) ? body.items : [];
    const { issues } = await validateCartItemsStock(items);

    return NextResponse.json({
      ok: issues.length === 0,
      stockIssues: issues,
    });
  } catch (err: unknown) {
    console.error('[api/cart/validate-stock] error:', err);
    return NextResponse.json({ ok: true, stockIssues: [] });
  }
}
