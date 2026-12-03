export interface ResendSendOptions {
  apiKey: string;
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
}

export interface ResendSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  rateLimited?: boolean;
}

/**
 * Lightweight native-fetch Resend HTTP transport.
 * Works identically on Cloudflare Workers and Node/Vercel with zero SDK bloat.
 */
export async function sendViaResend(options: ResendSendOptions): Promise<ResendSendResult> {
  const apiKey = options.apiKey.trim();
  const from = options.from.trim();
  const to = options.to.trim();

  if (!apiKey) {
    return { success: false, error: 'Resend API key is not configured.' };
  }
  if (!from) {
    return { success: false, error: 'Resend From Email (verified domain) is not configured.' };
  }
  if (!to) {
    return { success: false, error: 'Recipient email is missing.' };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(options.replyTo ? { reply_to: options.replyTo } : {}),
        subject: options.subject,
        html: options.html,
        text: options.text,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };

    if (!res.ok) {
      const rateLimited = res.status === 429 || data.name === 'rate_limit_exceeded';
      const errMsg = data.message || `Resend HTTP ${res.status}`;
      return { success: false, error: errMsg, rateLimited };
    }

    return {
      success: true,
      messageId: data.id,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Resend request failed',
    };
  }
}
