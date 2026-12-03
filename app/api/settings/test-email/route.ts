import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { getAdminSettings } from '@/lib/services/settings';
import { getSmtpCredentials } from '@/lib/services/settings/server-secrets';
import { sendEmail } from '@/lib/email/sendEmail';

interface TestEmailBody {
  provider?: 'gmail' | 'resend' | 'auto';
  smtpEmail?: string;
  smtpAppPassword?: string;
  smtpFromName?: string;
  resendApiKey?: string;
  resendFromEmail?: string;
  resendFromName?: string;
  adminNotificationEmail?: string;
}

export async function POST(request: NextRequest) {
  const _denied = await requireAdmin(request);
  if (_denied) return _denied;

  try {
    const body = (await request.json().catch(() => ({}))) as TestEmailBody;
    const settings = await getAdminSettings();
    const dbCreds = await getSmtpCredentials();

    const mode = body.provider || dbCreds?.email_provider || settings.email_provider || 'gmail';

    const rawTypedPass = (body.smtpAppPassword || '').trim();
    const effectiveSmtpEmail = (body.smtpEmail?.trim() || dbCreds?.smtp_email || settings.smtp_email || '').trim();
    const effectiveAppPass = (
      rawTypedPass && !rawTypedPass.startsWith('enc:v1:')
        ? rawTypedPass
        : dbCreds?.smtp_app_password || ''
    ).trim();
    const effectiveFromName = (
      body.smtpFromName?.trim() ||
      dbCreds?.smtp_from_name ||
      settings.smtp_from_name ||
      settings.store_name ||
      'Online Store'
    ).trim();

    const rawTypedResend = (body.resendApiKey || '').trim();
    const effectiveResendKey = (
      rawTypedResend && !rawTypedResend.startsWith('enc:v1:')
        ? rawTypedResend
        : dbCreds?.resend_api_key || ''
    ).trim();
    const effectiveResendFrom = (
      body.resendFromEmail?.trim() ||
      dbCreds?.resend_from_email ||
      settings.resend_from_email ||
      ''
    ).trim();
    const effectiveResendName = (
      body.resendFromName?.trim() ||
      dbCreds?.resend_from_name ||
      settings.resend_from_name ||
      settings.store_name ||
      'Online Store'
    ).trim();

    const adminEmail = (
      body.adminNotificationEmail?.trim() ||
      settings.admin_notification_email ||
      effectiveSmtpEmail ||
      effectiveResendFrom
    ).trim();

    if (mode === 'gmail') {
      if (!effectiveSmtpEmail) {
        return NextResponse.json({ success: false, error: 'Gmail SMTP Address is not configured.' }, { status: 400 });
      }
      if (!effectiveAppPass) {
        return NextResponse.json({ success: false, error: 'Gmail App Password is missing.' }, { status: 400 });
      }
    } else if (mode === 'resend') {
      if (!effectiveResendKey) {
        return NextResponse.json({ success: false, error: 'Resend API Key is missing.' }, { status: 400 });
      }
      if (!effectiveResendFrom) {
        return NextResponse.json({ success: false, error: 'Resend Verified From Email is missing.' }, { status: 400 });
      }
    }

    if (!adminEmail) {
      return NextResponse.json({ success: false, error: 'Admin Notification Email (test recipient) is not configured.' }, { status: 400 });
    }

    const brandName = settings.store_name || process.env.NEXT_PUBLIC_BRAND_NAME || 'Your Store';
    const result = await sendEmail({
      to: adminEmail,
      subject: `Test Email (${mode.toUpperCase()}) from ${brandName}`,
      providerOverride: mode,
      html: `
        <div style="font-family: sans-serif; padding: 20px; color: #1a1a1a;">
          <h2 style="color: #1a1a2e;">${mode === 'resend' ? 'Resend API' : 'Email Delivery'} Verified!</h2>
          <p>If you received this message, your <strong>${mode.toUpperCase()}</strong> email settings for <strong>${brandName}</strong> are working correctly!</p>
          <p style="color: #6b7280; font-size: 13px; margin-top: 24px;">Sent via Admin Console Test Action.</p>
        </div>
      `,
      smtpOverride: {
        smtp_email: effectiveSmtpEmail,
        smtp_app_password: effectiveAppPass,
        smtp_from_name: effectiveFromName,
      },
      resendOverride: {
        resend_api_key: effectiveResendKey,
        resend_from_email: effectiveResendFrom,
        resend_from_name: effectiveResendName,
      },
    });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || 'Failed to dispatch test mail' }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      providerUsed: result.providerUsed,
      message: `Test email sent via ${(result.providerUsed || mode).toUpperCase()} to ${adminEmail}`,
    });
  } catch (err: unknown) {
    console.error('[api/settings/test-email] error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
