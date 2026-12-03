import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const { id } = await context.params;
    const [{ data: campaign, error }, { data: recipients }] = await Promise.all([
      supabaseAdmin.from('email_campaigns').select('*').eq('id', id).maybeSingle(),
      supabaseAdmin
        .from('email_campaign_recipients')
        .select('id, email, name, source_type, status, provider_used, error_message, sent_at')
        .eq('campaign_id', id)
        .order('sent_at', { ascending: false, nullsFirst: false })
        .limit(120),
    ]);

    if (error) throw error;
    if (!campaign) {
      return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
    }

    return NextResponse.json({ campaign, recipients: recipients || [] });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch campaign' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'pause' | 'resume' | 'retry_failed';
    };

    if (body.action === 'pause') {
      const { data } = await supabaseAdmin
        .from('email_campaigns')
        .update({ status: 'paused', updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('*')
        .single();
      return NextResponse.json({ campaign: data });
    }

    if (body.action === 'resume') {
      const { data } = await supabaseAdmin
        .from('email_campaigns')
        .update({
          status: 'running',
          started_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select('*')
        .single();
      return NextResponse.json({ campaign: data });
    }

    if (body.action === 'retry_failed') {
      await supabaseAdmin
        .from('email_campaign_recipients')
        .update({ status: 'pending', error_message: null })
        .eq('campaign_id', id)
        .eq('status', 'failed');

      const { data: rows } = await supabaseAdmin
        .from('email_campaign_recipients')
        .select('status')
        .eq('campaign_id', id);

      const total = (rows || []).length;
      const sent = (rows || []).filter((r) => r.status === 'sent').length;
      const pending = (rows || []).filter((r) => r.status === 'pending').length;

      const { data } = await supabaseAdmin
        .from('email_campaigns')
        .update({
          status: pending > 0 ? 'running' : 'completed',
          total_count: total,
          sent_count: sent,
          failed_count: 0,
          pending_count: pending,
          last_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select('*')
        .single();

      return NextResponse.json({ campaign: data });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update campaign' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  try {
    const { id } = await context.params;
    const { error } = await supabaseAdmin.from('email_campaigns').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete campaign' },
      { status: 500 }
    );
  }
}
