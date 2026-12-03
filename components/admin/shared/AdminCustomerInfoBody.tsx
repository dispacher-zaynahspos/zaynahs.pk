'use client';

import React, { useState } from 'react';
import { Copy, Check } from '@/components/common/Icons';
import { toast } from 'sonner';

interface AdminCustomerInfoBodyProps {
  customerName?: string | null;
  onNameClick?: () => void;
  nameTitle?: string;
  badgeText?: string | null;
  onBadgeClick?: () => void;
  phone?: string | null;
  whatsappHref?: string;
  email?: string | null;
  emailHref?: string;
  address?: string | null;
  apartment?: string | null;
  city?: string | null;
  postalCode?: string | null;
  coordinates?: string | null;
  emptyNameFallback?: string;
  emptyAddressFallback?: string;
  showBillingAddress?: boolean;
}

/**
 * Shared SSOT Customer Contact, Actions & Shipping Address card body
 * used identically by both Admin Orders (`OrderCustomerCard`) and
 * Admin Abandoned Carts (`AbandonedCartDetailCanvas`).
 */
export function AdminCustomerInfoBody({
  customerName,
  onNameClick,
  nameTitle,
  badgeText,
  onBadgeClick,
  phone,
  whatsappHref,
  email,
  emailHref,
  address,
  apartment,
  city,
  postalCode,
  coordinates,
  emptyNameFallback = 'Guest Customer',
  emptyAddressFallback = 'No address provided',
  showBillingAddress = true,
}: AdminCustomerInfoBodyProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, value: string, label: string) => {
    const clean = value.trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      toast.error(`Failed to copy ${label.toLowerCase()}`);
    }
  };

  const displayName = customerName?.trim() || emptyNameFallback;
  const addrParts = [address?.trim(), apartment?.trim()].filter(Boolean) as string[];
  const cityParts = [city?.trim(), postalCode?.trim()].filter(Boolean) as string[];
  const fullShippingCopy = [displayName, ...addrParts, cityParts.join(' ')].filter(Boolean).join(', ');
  const hasAddress = addrParts.length > 0 || cityParts.length > 0 || Boolean(coordinates?.trim());
  const telHref = phone ? `tel:${phone.replace(/[\s\-()]/g, '')}` : undefined;
  const mapHref = coordinates?.trim()
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates.trim())}`
    : addrParts.length > 0 || cityParts.length > 0
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([...addrParts, city?.trim()].filter(Boolean).join(' '))}`
      : undefined;

  const CopyBtn = ({ fieldKey, value, label }: { fieldKey: string; value: string; label: string }) => (
    <button
      type="button"
      onClick={() => handleCopy(fieldKey, value, label)}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-[11px] font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors cursor-pointer shrink-0 active:scale-95"
      title={`Copy ${label}`}
    >
      {copiedKey === fieldKey ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      <span>{copiedKey === fieldKey ? 'Copied' : 'Copy'}</span>
    </button>
  );

  return (
    <div className="space-y-4 text-[13px]">
      <div>
        {onNameClick ? (
          <button
            type="button"
            onClick={onNameClick}
            className="text-[13.5px] font-semibold text-[#2c6ecb] dark:text-blue-400 cursor-pointer hover:underline decoration-[#2c6ecb] text-left block"
            title={nameTitle}
          >
            {displayName}
          </button>
        ) : (
          <div className="text-[13.5px] font-semibold text-gray-900 dark:text-white">{displayName}</div>
        )}

        {badgeText && (
          <div className="mt-1">
            {onBadgeClick ? (
              <button
                type="button"
                onClick={onBadgeClick}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 text-[#2c6ecb] dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors text-[12px] font-semibold cursor-pointer group"
                title={nameTitle}
              >
                <span>{badgeText}</span>
                <span className="text-[11px] text-gray-400 group-hover:text-blue-600 dark:group-hover:text-blue-300">→</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 text-[#2c6ecb] dark:text-blue-400 text-[12px] font-semibold">
                {badgeText}
              </span>
            )}
          </div>
        )}
      </div>

      <div>
        <div className="text-[12px] font-semibold text-gray-900 dark:text-white mb-1.5">Contact information</div>
        {phone ? (
          <>
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200 font-mono font-semibold text-[12.5px] truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                <span className="truncate">{phone}</span>
              </span>
              <CopyBtn fieldKey="phone" value={phone} label="Phone" />
            </div>

            <div className="grid grid-cols-2 gap-2 mt-2">
              <a
                href={telHref}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-gray-800 text-slate-800 dark:text-gray-200 hover:bg-slate-200 dark:hover:bg-gray-700 text-[12px] font-semibold transition-colors border border-slate-200 dark:border-gray-700 active:scale-95"
                title="Call customer"
              >
                <span>Call</span>
              </a>
              <a
                href={whatsappHref || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-[12px] font-semibold transition-colors border border-emerald-200 dark:border-emerald-900/50 active:scale-95"
                title="Message via WhatsApp"
              >
                <span>WhatsApp</span>
              </a>
            </div>
          </>
        ) : (
          <div className="text-gray-500 italic text-xs">No phone</div>
        )}

        {email && (
          <div className="mt-2.5 flex items-center justify-between gap-2 min-w-0">
            <a
              href={emailHref || (email.includes('@') ? `mailto:${email}` : undefined)}
              className="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50/80 dark:bg-blue-950/35 border border-blue-200/80 dark:border-blue-800/50 text-xs text-[#2c6ecb] dark:text-blue-300 hover:underline truncate font-semibold"
              title="Email customer with pre-filled details"
            >
              {email}
            </a>
            <CopyBtn fieldKey="email" value={email} label="Email" />
          </div>
        )}
      </div>

      <hr className="border-t border-gray-200 dark:border-gray-800 my-2" />

      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="text-[12px] font-semibold text-gray-900 dark:text-white">Shipping address</div>
          {hasAddress && fullShippingCopy && (
            <CopyBtn fieldKey="address" value={fullShippingCopy} label="Address" />
          )}
        </div>
        <div className="p-2.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-800/40 text-gray-900 dark:text-white leading-relaxed space-y-1">
          <div className="font-semibold text-[13px] text-gray-900 dark:text-white">{displayName}</div>
          {addrParts.length > 0 && (
            <div className="text-[12.5px] text-gray-700 dark:text-gray-300 break-words [overflow-wrap:anywhere]">
              {addrParts.join(', ')}
            </div>
          )}
          {cityParts.length > 0 && (
            <div className="pt-0.5">
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-sky-100/90 dark:bg-sky-900/45 border border-sky-200 dark:border-sky-800/60 text-sky-900 dark:text-sky-100 font-bold text-[11.5px]">
                {cityParts.join(' ')}
              </span>
            </div>
          )}
          {coordinates?.trim() && (
            <div className="text-[11.5px] text-violet-700 dark:text-violet-300 mt-1 min-w-0">
              GPS:{' '}
              <span className="font-mono bg-violet-50 dark:bg-violet-950/40 px-1.5 py-0.5 rounded border border-violet-200 dark:border-violet-800/60 break-all [overflow-wrap:anywhere] inline-block">
                {coordinates.trim()}
              </span>
            </div>
          )}
          {!hasAddress && <span className="text-gray-500 italic text-xs">{emptyAddressFallback}</span>}
          {mapHref && (
            <div className="pt-1">
              <a
                href={mapHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 text-[12px] font-semibold text-[#2c6ecb] dark:text-blue-400 cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
              >
                View map →
              </a>
            </div>
          )}
        </div>
      </div>

      {showBillingAddress && (
        <>
          <hr className="border-t border-gray-200 dark:border-gray-800 my-2" />
          <div>
            <div className="text-[12px] font-semibold text-gray-900 dark:text-white mb-1.5">Billing address</div>
            <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-gray-800/70 border border-slate-200/80 dark:border-gray-700 text-slate-600 dark:text-gray-300 text-[12px] font-medium">
              Same as shipping address
            </div>
          </div>
        </>
      )}
    </div>
  );
}
