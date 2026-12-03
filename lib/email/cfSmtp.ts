/**
 * Cloudflare Workers SMTPS Client (TLS port 465 via `cloudflare:sockets`)
 *
 * `nodemailer` relies on Node `net`/`tls` sockets that fail in Cloudflare Workers
 * (`workerd`). This lightweight RFC-5321 SMTPS client speaks directly over
 * `cloudflare:sockets` (`secureTransport: 'on'`) to `smtp.gmail.com:465`.
 */

interface CfSocket {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close: () => Promise<void>;
}

interface CfSocketsModule {
  connect: (
    address: { hostname: string; port: number },
    options?: { secureTransport?: 'on' | 'off' | 'starttls'; allowHalfOpen?: boolean }
  ) => CfSocket;
}

export interface CfSmtpSendOptions {
  host?: string;
  port?: number;
  username: string;
  password: string;
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  messageId: string;
  ehloDomain?: string;
}

let cachedConnect: CfSocketsModule['connect'] | null | undefined;

async function getCfConnect(): Promise<CfSocketsModule['connect'] | null> {
  if (cachedConnect !== undefined) return cachedConnect;
  try {
    // 1. Node-compat builtin lookup (zero eval/unsafe-eval; works cleanly in workerd `nodejs_compat`)
    const proc = typeof process !== 'undefined'
      ? (process as unknown as { getBuiltinModule?: (id: string) => unknown })
      : undefined;
    if (typeof proc?.getBuiltinModule === 'function') {
      const builtin = proc.getBuiltinModule('cloudflare:sockets') as CfSocketsModule | undefined;
      if (typeof builtin?.connect === 'function') {
        cachedConnect = builtin.connect;
        return cachedConnect;
      }
    }

    // 2. Native ESM dynamic import (no `new Function`, so Cloudflare Workers without `unsafe-eval` won't throw EvalError)
    const modId = ['cloudflare', 'sockets'].join(':');
    const mod = (await import(/* webpackIgnore: true */ modId)) as CfSocketsModule;
    cachedConnect = typeof mod?.connect === 'function' ? mod.connect : null;
  } catch {
    cachedConnect = null;
  }
  return cachedConnect;
}

export async function isCloudflareSocketsAvailable(): Promise<boolean> {
  return (await getCfConnect()) !== null;
}

function toBase64Utf8(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64');
}

function chunkBase64(b64: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\r\n');
}

function sanitizeHeaderValue(val: string): string {
  return String(val || '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeSubject(subject: string): string {
  const clean = sanitizeHeaderValue(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${toBase64Utf8(clean)}?=`;
}

function extractEmailAddress(addr: string): string {
  const m = addr.match(/<([^>]+)>/);
  return (m ? m[1] : addr).trim();
}

export async function cfSmtpSendMail(
  opts: CfSmtpSendOptions
): Promise<{ success: boolean; error?: string }> {
  const connect = await getCfConnect();
  if (!connect) {
    return { success: false, error: 'cloudflare:sockets unavailable' };
  }

  const host = opts.host || 'smtp.gmail.com';
  const port = opts.port || 465;
  const socket = connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false });

  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';

  const withTimeout = async <T>(promise: Promise<T>, label: string, ms = 12000): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`SMTP timeout (${label})`)), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const readResponse = async (): Promise<{ code: number; text: string }> => {
    while (true) {
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx + 1).replace(/\r?\n$/, '');
        buffer = buffer.slice(newlineIdx + 1);
        // Multi-line SMTP responses use "-" after 3-digit code; final line uses " "
        if (/^\d{3}\s/.test(line) || /^\d{3}$/.test(line)) {
          return { code: Number(line.slice(0, 3)), text: line };
        }
        newlineIdx = buffer.indexOf('\n');
      }

      const { value, done } = await withTimeout(reader.read(), 'read');
      if (done || !value) {
        throw new Error('SMTP connection closed unexpectedly');
      }
      buffer += decoder.decode(value, { stream: true });
    }
  };

  const sendCommand = async (cmd: string, expectedCodes: number[], label: string) => {
    await withTimeout(writer.write(encoder.encode(`${cmd}\r\n`)), label);
    const res = await readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP ${label} failed (${res.code}): ${res.text}`);
    }
    return res;
  };

  try {
    const greet = await readResponse();
    if (greet.code !== 220) {
      throw new Error(`SMTP greeting failed (${greet.code}): ${greet.text}`);
    }

    const ehloHost = sanitizeHeaderValue(opts.ehloDomain || 'localhost') || 'localhost';
    await sendCommand(`EHLO ${ehloHost}`, [250], 'EHLO');

    await sendCommand('AUTH LOGIN', [334], 'AUTH LOGIN');
    await sendCommand(toBase64Utf8(opts.username.trim()), [334], 'AUTH USER');
    await sendCommand(
      toBase64Utf8(opts.password.replace(/\s+/g, '')),
      [235],
      'AUTH PASS'
    );

    const fromAddr = extractEmailAddress(opts.from);
    const toAddrs = opts.to
      .split(',')
      .map((s) => extractEmailAddress(s))
      .filter(Boolean);

    if (toAddrs.length === 0) {
      throw new Error('No recipient email address provided');
    }

    await sendCommand(`MAIL FROM:<${fromAddr}>`, [250], 'MAIL FROM');
    for (const rcpt of toAddrs) {
      await sendCommand(`RCPT TO:<${rcpt}>`, [250, 251], `RCPT TO ${rcpt}`);
    }

    await sendCommand('DATA', [354], 'DATA');

    const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const mimeHeaders = [
      `Date: ${new Date().toUTCString()}`,
      `From: ${sanitizeHeaderValue(opts.from)}`,
      `To: ${toAddrs.map((r) => `<${r}>`).join(', ')}`,
      opts.replyTo ? `Reply-To: ${sanitizeHeaderValue(opts.replyTo)}` : '',
      `Subject: ${encodeMimeSubject(opts.subject)}`,
      `Message-ID: <${sanitizeHeaderValue(opts.messageId)}>`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ]
      .filter(Boolean)
      .join('\r\n');

    const mimeBody = [
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      chunkBase64(toBase64Utf8(opts.text || '')),
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      chunkBase64(toBase64Utf8(opts.html || '')),
      '',
      `--${boundary}--`,
      '.',
      '',
    ].join('\r\n');

    await withTimeout(writer.write(encoder.encode(`${mimeHeaders}\r\n\r\n${mimeBody}`)), 'DATA BODY');
    const dataRes = await readResponse();
    if (dataRes.code !== 250) {
      throw new Error(`SMTP DATA rejected (${dataRes.code}): ${dataRes.text}`);
    }

    try {
      await sendCommand('QUIT', [221, 250], 'QUIT');
    } catch {
      // Ignore QUIT timeout after 250 OK
    }

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Cloudflare SMTP delivery failed',
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {}
    try {
      writer.releaseLock();
    } catch {}
    try {
      await socket.close();
    } catch {}
  }
}
