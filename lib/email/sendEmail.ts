import { getAdminSettings } from '@/lib/services/settings';
import { getSmtpCredentials } from '@/lib/services/settings/server-secrets';
import { getSiteUrl } from '@/lib/site-url-server';
import { cfSmtpSendMail, isCloudflareSocketsAvailable } from './cfSmtp';
import { sendViaResend } from './resendTransport';
import type React from 'react';

export type EmailProviderMode = 'gmail' | 'resend' | 'auto';

interface SendEmailParams {
  to: string;
  subject: string;
  template?: React.ReactElement;
  html?: string;
  providerOverride?: EmailProviderMode;
  smtpOverride?: {
    smtp_email?: string;
    smtp_app_password?: string;
    smtp_from_name?: string;
  };
  resendOverride?: {
    resend_api_key?: string;
    resend_from_email?: string;
    resend_from_name?: string;
  };
}

export interface SendEmailResult {
  success: boolean;
  error?: string;
  providerUsed?: 'gmail' | 'resend';
  messageId?: string;
  rateLimited?: boolean;
}

function htmlToText(html: string): string {
  return html
    .replace(/<style([\s\S]*?)<\/style>/gi, '')
    .replace(/<script([\s\S]*?)<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function sendEmail({
  to,
  subject,
  template,
  html,
  providerOverride,
  smtpOverride,
  resendOverride,
}: SendEmailParams): Promise<SendEmailResult> {
  try {
    const settings = await getAdminSettings();
    const dbCreds = await getSmtpCredentials();

    const mode: EmailProviderMode =
      providerOverride ?? dbCreds?.email_provider ?? settings.email_provider ?? 'gmail';

    const smtpEmail = (smtpOverride?.smtp_email ?? dbCreds?.smtp_email ?? '').trim();
    const smtpPass = (smtpOverride?.smtp_app_password || dbCreds?.smtp_app_password || '').replace(/\s+/g, '');
    const smtpFromName = (
      smtpOverride?.smtp_from_name ??
      dbCreds?.smtp_from_name ??
      settings.smtp_from_name ??
      settings.store_name ??
      'Online Store'
    ).trim();

    const resendApiKey = (resendOverride?.resend_api_key || dbCreds?.resend_api_key || '').trim();
    const resendFromEmail = (
      resendOverride?.resend_from_email ??
      dbCreds?.resend_from_email ??
      settings.resend_from_email ??
      ''
    ).trim();
    const resendFromName = (
      resendOverride?.resend_from_name ??
      dbCreds?.resend_from_name ??
      settings.resend_from_name ??
      settings.store_name ??
      'Online Store'
    ).trim();

    let htmlContent = html;
    if (template) {
      const { render } = await import('@react-email/render');
      htmlContent = await render(template);
    }
    if (!htmlContent) {
      return { success: false, error: 'No email content provided.' };
    }

    const plainText = htmlToText(htmlContent);
    const hasGmail = Boolean(smtpEmail && smtpPass);
    const hasResend = Boolean(resendApiKey && resendFromEmail);

    const tryResend = async (): Promise<SendEmailResult> => {
      if (!hasResend) {
        return {
          success: false,
          error: 'Resend API Key or Verified From Email is not configured in Email Settings.',
        };
      }
      const safeName = resendFromName.replace(/["\r\n<>]/g, '').trim() || 'Online Store';
      const fromHeader = `${safeName} <${resendFromEmail}>`;
      const replyTo = smtpEmail || resendFromEmail;
      const res = await sendViaResend({
        apiKey: resendApiKey,
        from: fromHeader,
        to,
        replyTo,
        subject,
        html: htmlContent!,
        text: plainText,
      });
      if (res.success) {
        console.log(`[Email] Sent via Resend API: ${res.messageId || 'ok'}`);
        return { success: true, providerUsed: 'resend', messageId: res.messageId };
      }
      return { success: false, error: res.error, providerUsed: 'resend', rateLimited: res.rateLimited };
    };

    const tryGmail = async (): Promise<SendEmailResult> => {
      if (!hasGmail) {
        return {
          success: false,
          error: 'Gmail SMTP Email or App Password is not configured in Email Settings.',
        };
      }

      const siteUrl = await getSiteUrl(settings);
      let emailDomain = 'localhost';
      try {
        if (siteUrl && !siteUrl.includes('localhost') && !siteUrl.includes('127.0.0.1')) {
          emailDomain = new URL(siteUrl).hostname.replace(/^www\./, '');
        } else if (settings.store_name) {
          const cleaned = settings.store_name.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (cleaned) emailDomain = `${cleaned}.com`;
        }
      } catch {
        // ignore URL parse error
      }

      const randomId =
        Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
      const customMessageId = `${randomId}@${emailDomain}`;
      const safeFromName = smtpFromName.replace(/["\r\n]/g, '').trim() || 'Online Store';
      const fromHeader = `"${safeFromName}" <${smtpEmail}>`;

      if (await isCloudflareSocketsAvailable()) {
        const cfRes = await cfSmtpSendMail({
          host: 'smtp.gmail.com',
          port: 465,
          username: smtpEmail,
          password: smtpPass,
          from: fromHeader,
          to,
          replyTo: smtpEmail,
          subject,
          text: plainText,
          html: htmlContent!,
          messageId: customMessageId,
          ehloDomain: emailDomain,
        });

        if (cfRes.success) {
          console.log(`[Email] Sent via Cloudflare Sockets SMTPS: ${customMessageId}`);
          return { success: true, providerUsed: 'gmail', messageId: customMessageId };
        }
        const rateLimited = /421|450|454|550.*limit|quota|too many/i.test(cfRes.error || '');
        console.error('[Email] Cloudflare Sockets SMTPS failed:', cfRes.error);
        return { ...cfRes, providerUsed: 'gmail', rateLimited };
      }

      const { default: nodemailer } = await import('nodemailer');
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: {
          user: smtpEmail,
          pass: smtpPass,
        },
      });

      const info = await transporter.sendMail({
        from: fromHeader,
        to,
        replyTo: smtpEmail,
        subject,
        text: plainText,
        html: htmlContent!,
        messageId: customMessageId,
        headers: {
          'X-Mailer': 'Nodemailer',
          'X-Priority': '3',
          'X-MSMail-Priority': 'Normal',
          Importance: 'Normal',
        },
      });

      console.log(`[Email] Sent via Nodemailer Gmail SMTP: ${info.messageId}`);
      return { success: true, providerUsed: 'gmail', messageId: info.messageId };
    };

    if (mode === 'resend') {
      return await tryResend();
    }

    if (mode === 'auto') {
      if (hasResend) {
        const res = await tryResend();
        if (res.success || !hasGmail) return res;
        console.warn('[Email] Resend failed in auto mode, falling back to Gmail SMTP:', res.error);
      }
      return await tryGmail();
    }

    // Default: 'gmail'
    return await tryGmail();
  } catch (error: unknown) {
    console.error('[Email] Failed to send email:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Email delivery failed',
    };
  }
}
