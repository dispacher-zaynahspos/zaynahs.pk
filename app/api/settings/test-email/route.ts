import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { getAdminSettings } from '@/lib/services/settings';
import { getSmtpCredentials } from '@/lib/services/settings/server-secrets';
import { sendEmail } from '@/lib/email/sendEmail';

interface TestEmailBody {
  smtpEmail?: string;
  smtpAppPassword?: string;
  smtpFromName?: string;
  adminNotificationEmail?: string;
}

export async function POST(request: NextRequest) {
  const _denied = await requireAdmin(request);
  if (_denied) return _denied;

  try {
    const body = (await request.json().catch(() => ({}))) as TestEmailBody;
    const settings = await getAdminSettings();
    const dbSmtp = await getSmtpCredentials();

    const rawTypedPass = (body.smtpAppPassword || '').trim();
    const effectiveSmtpEmail = (body.smtpEmail?.trim() || dbSmtp?.smtp_email || settings.smtp_email || '').trim();
    const effectiveAppPass = (
      rawTypedPass && !rawTypedPass.startsWith('enc:v1:')
        ? rawTypedPass
        : dbSmtp?.smtp_app_password || ''
    ).trim();
    const effectiveFromName = (body.smtpFromName?.trim() || dbSmtp?.smtp_from_name || settings.smtp_from_name || settings.store_name || 'Online Store').trim();
    const adminEmail = (body.adminNotificationEmail?.trim() || settings.admin_notification_email || effectiveSmtpEmail).trim();

    if (!effectiveSmtpEmail) {
      return NextResponse.json({ success: false, error: 'Gmail SMTP Address is not configured.' }, { status: 400 });
    }
    if (!effectiveAppPass) {
      return NextResponse.json({ success: false, error: 'Gmail App Password is missing. Enter your 16-character App Password and try again.' }, { status: 400 });
    }
    if (!adminEmail) {
      return NextResponse.json({ success: false, error: 'Admin notification email is not configured.' }, { status: 400 });
    }

    const brandName = settings.store_name || process.env.NEXT_PUBLIC_BRAND_NAME || 'Your Store';
    const result = await sendEmail({
      to: adminEmail,
      subject: `Test Email from ${brandName}`,
      html: `
        <div style="font-family: sans-serif; padding: 20px; color: #1a1a1a;">
          <h2 style="color: #1a1a2e;">SMTP Configuration Verified!</h2>
          <p>If you received this message, your SMTP settings for <strong>${brandName}</strong> are working correctly!</p>
          <p style="color: #6b7280; font-size: 13px; margin-top: 24px;">This is a test notification from the Admin Panel.</p>
        </div>
      `,
      smtpOverride: {
        smtp_email: effectiveSmtpEmail,
        smtp_app_password: effectiveAppPass,
        smtp_from_name: effectiveFromName,
      },
    });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || 'Failed to dispatch test mail' }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: `Test email dispatched successfully to ${adminEmail}` });
  } catch (error: unknown) {
    console.error('[API test-email] POST failed:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
