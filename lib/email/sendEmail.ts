import nodemailer from 'nodemailer';
import { render } from '@react-email/render';
import { getAdminSettings } from '@/lib/services/settings';
import { getSmtpCredentials } from '@/lib/services/settings/server-secrets';
import { getSiteUrl } from '@/lib/site-url-server';
import { cfSmtpSendMail, isCloudflareSocketsAvailable } from './cfSmtp';
import React from 'react';

interface SendEmailParams {
  to: string;
  subject: string;
  template?: React.ReactElement;
  html?: string;
  smtpOverride?: {
    smtp_email?: string;
    smtp_app_password?: string;
    smtp_from_name?: string;
  };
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
  smtpOverride,
}: SendEmailParams): Promise<{ success: boolean; error?: string }> {
  try {
    const settings = await getAdminSettings();
    const dbSmtp = await getSmtpCredentials();

    const smtpEmail = (smtpOverride?.smtp_email ?? dbSmtp?.smtp_email ?? '').trim();
    const smtpPass = (smtpOverride?.smtp_app_password || dbSmtp?.smtp_app_password || '').replace(/\s+/g, '');
    const smtpFromName = (smtpOverride?.smtp_from_name ?? dbSmtp?.smtp_from_name ?? settings.smtp_from_name ?? settings.store_name ?? 'Online Store').trim();

    if (!smtpEmail || !smtpPass) {
      console.error('[Email] SMTP is not configured in settings.');
      return { success: false, error: 'SMTP Email or Gmail App Password is not configured in Email Settings.' };
    }

    let htmlContent = html;
    if (template) {
      htmlContent = await render(template);
    }

    if (!htmlContent) {
      console.error('[Email] No email content provided.');
      return { success: false, error: 'No email content' };
    }

    const siteUrl = await getSiteUrl(settings);
    let emailDomain = 'localhost';
    try {
      if (siteUrl && !siteUrl.includes('localhost') && !siteUrl.includes('127.0.0.1')) {
        const parsed = new URL(siteUrl);
        emailDomain = parsed.hostname.replace(/^www\./, '');
      } else if (settings.store_name) {
        const cleaned = settings.store_name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (cleaned) {
          emailDomain = `${cleaned}.com`;
        }
      }
    } catch (e) {
      console.warn('[Email] Error parsing site domain for Message-ID:', e);
    }

    const randomId = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    const customMessageId = `${randomId}@${emailDomain}`;
    const safeFromName = smtpFromName.replace(/["\r\n]/g, '').trim() || 'Online Store';
    const fromHeader = `"${safeFromName}" <${smtpEmail}>`;
    const plainText = htmlToText(htmlContent);

    // 1. Prefer Cloudflare Sockets SMTPS on Cloudflare Workers (`workerd`)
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
        html: htmlContent,
        messageId: customMessageId,
        ehloDomain: emailDomain,
      });

      if (cfRes.success) {
        console.log(`[Email] Sent via Cloudflare Sockets SMTPS: ${customMessageId}`);
        return { success: true };
      }
      console.error('[Email] Cloudflare Sockets SMTPS failed:', cfRes.error);
      return cfRes;
    }

    // 2. Node.js runtime (Vercel / Local Dev) via Nodemailer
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
      html: htmlContent,
      messageId: customMessageId,
      headers: {
        'X-Mailer': 'Nodemailer',
        'X-Priority': '3',
        'X-MSMail-Priority': 'Normal',
        'Importance': 'Normal',
      },
    });

    console.log(`[Email] Message sent successfully: ${info.messageId}`);
    return { success: true };
  } catch (error: unknown) {
    console.error('[Email] Failed to send email via SMTP transporter:', error);
    return { success: false, error: error instanceof Error ? error.message : 'SMTP delivery failed' };
  }
}
