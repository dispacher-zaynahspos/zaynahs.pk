'use client';

import type { CartItem } from '@/lib/types';
import { getItemVariant } from '@/lib/utils/formatVariant';

export interface OrderPdfInput {
  orderNumber: string;
  createdAt: string;
  storeName?: string;
  storeUrl?: string;
  currencySymbol?: string;
  customerName?: string;
  phone?: string;
  email?: string;
  address?: string;
  apartment?: string;
  city?: string;
  postalCode?: string;
  paymentMethodName?: string;
  shippingMethodName?: string;
  subtotal: number;
  discountAmount?: number;
  shippingCost: number;
  total: number;
  orderTrackUrl?: string;
  items: CartItem[];
}

function sanitizePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfLiteral(text: string): string {
  return sanitizePdfText(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current ? `${current} ${word}` : word).length <= maxChars) {
      current = current ? `${current} ${word}` : word;
    } else {
      if (current) lines.push(current);
      if (word.length > maxChars) {
        lines.push(word.slice(0, maxChars - 1) + '-');
        current = word.slice(maxChars - 1);
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function formatMoney(amount: number, symbol: string): string {
  const num = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${symbol} ${num.toLocaleString('en-US')}`;
}

export function buildOrderReceiptPdfBytes(input: OrderPdfInput): Uint8Array {
  const symbol = sanitizePdfText(input.currencySymbol || 'Rs.') || 'Rs.';
  const storeName = sanitizePdfText(input.storeName || 'Online Store') || 'Online Store';
  const orderDate = (() => {
    try {
      return new Date(input.createdAt).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return input.createdAt;
    }
  })();

  const pages: string[][] = [];
  let cmds: string[] = [];
  let y = 785;

  const startNewPage = () => {
    if (cmds.length > 0) pages.push(cmds);
    cmds = [];
    y = 785;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 65) {
      startNewPage();
    }
  };

  const drawText = (
    x: number,
    yPos: number,
    text: string,
    options?: { bold?: boolean; size?: number; gray?: number; alignRight?: boolean }
  ) => {
    const size = options?.size ?? 10;
    const font = options?.bold ? 'F2' : 'F1';
    const g = options?.gray ?? 0.1;
    const escaped = escapePdfLiteral(text);
    const estWidth = escaped.length * size * 0.5;
    const finalX = options?.alignRight ? Math.max(36, x - estWidth) : x;
    cmds.push(`BT ${g.toFixed(2)} g /${font} ${size} Tf 1 0 0 1 ${finalX.toFixed(1)} ${yPos.toFixed(1)} Tm (${escaped}) Tj ET`);
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number, width = 0.75, gray = 0.85) => {
    cmds.push(`${width.toFixed(2)} w ${gray.toFixed(2)} G ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
  };

  const drawRect = (x: number, yPos: number, w: number, h: number, fillGray: number) => {
    cmds.push(`${fillGray.toFixed(2)} g ${x.toFixed(1)} ${yPos.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
  };

  // Header Banner
  drawRect(36, 738, 523, 56, 0.96);
  drawText(50, 770, storeName.toUpperCase(), { bold: true, size: 16, gray: 0.08 });
  drawText(50, 752, 'ORDER RECEIPT / INVOICE', { size: 9, gray: 0.4 });
  drawText(545, 770, `Order #${input.orderNumber}`, { bold: true, size: 13, gray: 0.08, alignRight: true });
  drawText(545, 752, orderDate, { size: 9, gray: 0.4, alignRight: true });
  y = 716;

  // Shipping & Order Meta
  drawText(36, y, 'SHIPPING & CUSTOMER DETAILS', { bold: true, size: 8.5, gray: 0.45 });
  drawText(320, y, 'PAYMENT & DELIVERY', { bold: true, size: 8.5, gray: 0.45 });
  y -= 15;

  const leftLines: string[] = [];
  if (input.customerName) leftLines.push(input.customerName);
  if (input.phone) leftLines.push(`Phone: ${input.phone}`);
  if (input.email) leftLines.push(`Email: ${input.email}`);
  const fullAddr = [input.address, input.apartment, input.city, input.postalCode].filter(Boolean).join(', ');
  if (fullAddr) {
    leftLines.push(...wrapText(fullAddr, 42));
  }

  const rightLines: string[] = [];
  rightLines.push(`Payment: ${input.paymentMethodName || 'Cash on Delivery'}`);
  rightLines.push(`Shipping: ${input.shippingMethodName || 'Standard Delivery'}`);
  if (input.orderTrackUrl) {
    rightLines.push(...wrapText(`Track: ${input.orderTrackUrl}`, 40));
  }

  const blockRows = Math.max(leftLines.length, rightLines.length);
  for (let i = 0; i < blockRows; i++) {
    if (leftLines[i]) drawText(36, y, leftLines[i], { size: 9.5, gray: 0.15, bold: i === 0 });
    if (rightLines[i]) drawText(320, y, rightLines[i], { size: 9.5, gray: 0.15 });
    y -= 13;
  }

  y -= 10;
  drawLine(36, y, 559, y, 0.8, 0.82);
  y -= 18;

  // Table Header
  drawRect(36, y - 6, 523, 22, 0.94);
  drawText(44, y + 1, 'ITEM', { bold: true, size: 8.5, gray: 0.3 });
  drawText(360, y + 1, 'QTY', { bold: true, size: 8.5, gray: 0.3, alignRight: true });
  drawText(445, y + 1, 'PRICE', { bold: true, size: 8.5, gray: 0.3, alignRight: true });
  drawText(551, y + 1, 'TOTAL', { bold: true, size: 8.5, gray: 0.3, alignRight: true });
  y -= 24;

  // Line Items
  for (const item of input.items || []) {
    const qty = Number(item.quantity ?? 1);
    const unitPrice = Number(item.unit_price ?? item.product?.price ?? 0);
    const lineTotal = Number(item.total ?? unitPrice * qty);
    const variantDetails = getItemVariant(item);
    const titleLines = wrapText(item.product?.name || 'Item', 46);
    const variantLine = variantDetails.summary ? `Variant: ${variantDetails.summary}` : '';

    const neededHeight = (titleLines.length + (variantLine ? 1 : 0)) * 13 + 12;
    ensureSpace(neededHeight);

    titleLines.forEach((line, idx) => {
      drawText(44, y, line, { bold: idx === 0, size: 9.5, gray: 0.1 });
      if (idx === 0) {
        drawText(360, y, String(qty), { size: 9.5, gray: 0.2, alignRight: true });
        drawText(445, y, formatMoney(unitPrice, symbol), { size: 9.5, gray: 0.2, alignRight: true });
        drawText(551, y, formatMoney(lineTotal, symbol), { bold: true, size: 9.5, gray: 0.1, alignRight: true });
      }
      y -= 13;
    });

    if (variantLine) {
      drawText(44, y, variantLine, { size: 8.5, gray: 0.45 });
      y -= 13;
    }

    drawLine(36, y + 3, 559, y + 3, 0.4, 0.91);
    y -= 10;
  }

  // Totals Section
  ensureSpace(95);
  y -= 6;
  drawText(390, y, 'Subtotal', { size: 10, gray: 0.35 });
  drawText(551, y, formatMoney(input.subtotal, symbol), { size: 10, gray: 0.15, alignRight: true });
  y -= 16;

  if ((input.discountAmount ?? 0) > 0) {
    drawText(390, y, 'Discount', { size: 10, gray: 0.35 });
    drawText(551, y, `-${formatMoney(input.discountAmount || 0, symbol)}`, { size: 10, gray: 0.15, alignRight: true });
    y -= 16;
  }

  drawText(390, y, 'Shipping', { size: 10, gray: 0.35 });
  drawText(
    551,
    y,
    input.shippingCost === 0 ? 'FREE' : formatMoney(input.shippingCost, symbol),
    { size: 10, gray: 0.15, alignRight: true }
  );
  y -= 12;

  drawLine(385, y, 559, y, 0.8, 0.75);
  y -= 18;

  drawText(390, y, 'Total', { bold: true, size: 12, gray: 0.08 });
  drawText(551, y, formatMoney(input.total, symbol), { bold: true, size: 12, gray: 0.08, alignRight: true });
  y -= 34;

  // Footer
  ensureSpace(40);
  drawLine(36, y + 10, 559, y + 10, 0.5, 0.88);
  drawText(36, y - 4, `Thank you for shopping with ${storeName}!`, { bold: true, size: 9.5, gray: 0.3 });
  if (input.storeUrl) {
    drawText(559, y - 4, input.storeUrl, { size: 8.5, gray: 0.45, alignRight: true });
  }

  if (cmds.length > 0) pages.push(cmds);

  // Assemble PDF 1.4 objects cleanly with exact byte xref offsets
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica, Obj 4: Helvetica-Bold
  const firstPageObj = 5;
  pages.forEach((_, idx) => {
    pageObjNums.push(firstPageObj + idx * 2);
  });

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  pages.forEach((pageCmds, idx) => {
    const pageObjNum = firstPageObj + idx * 2;
    const contentObjNum = pageObjNum + 1;
    const streamStr = pageCmds.join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjNum} 0 R >>`
    );
    objects.push(`<< /Length ${streamStr.length} >>\nstream\n${streamStr}\nendstream`);
  });

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;

  const pushStr = (s: string) => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    offset += bytes.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
  const offsets: number[] = [0];
  objects.forEach((objBody, idx) => {
    offsets.push(offset);
    pushStr(`${idx + 1} 0 obj\n${objBody}\nendobj\n`);
  });

  const xrefOffset = offset;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

export function downloadOrderReceiptPdf(input: OrderPdfInput): void {
  if (typeof window === 'undefined') return;
  const pdfBytes = buildOrderReceiptPdfBytes(input);
  const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const safeStore = sanitizePdfText(input.storeName || 'Order')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '');
  const safeNum = sanitizePdfText(input.orderNumber || 'Receipt').replace(/[^a-zA-Z0-9_-]+/g, '');
  const filename = `${safeStore || 'Store'}-Order-${safeNum}.pdf`;

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 1500);
}
