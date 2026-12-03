import { getAdminSettings } from '@/lib/services/settings';
import { getSmtpCredentials } from '@/lib/services/settings/server-secrets';

/**
 * Shared SSOT resolver for the store's admin notification email.
 * Uses uncached `getAdminSettings()` (falling back to decrypted SMTP email)
 * so changes made in Admin -> Settings -> Email take effect immediately.
 */
export async function getAdminNotificationEmail(): Promise<string> {
  const settings = await getAdminSettings();
  const configured = settings.admin_notification_email?.trim() || settings.smtp_email?.trim();
  if (configured) return configured;

  const dbSmtp = await getSmtpCredentials();
  return dbSmtp?.smtp_email?.trim() || '';
}
