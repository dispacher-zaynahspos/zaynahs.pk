'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useAbandonedCartTracker } from '@/lib/hooks/useAbandonedCartTracker';
import type { CartItem } from '@/lib/types';

export interface PlacedOrder {
  orderNumber: string;
  createdAt: string;
  total: number;
  items: CartItem[];
  customerName: string;
  phone: string;
  address: string;
  apartment: string;
  city: string;
  postalCode: string;
  emailOrPhone: string;
  shippingMethodName: string;
  shippingCost: number;
  subtotal: number;
  discountAmount: number;
  paymentMethodName: string;
  paymentInstructions?: string;
  orderTrackUrl?: string;
  whatsappUrl?: string;
}

export interface SavedCheckoutInfo {
  emailOrPhone?: string;
  firstName?: string;
  lastName?: string;
  address?: string;
  apartment?: string;
  city?: string;
  postalCode?: string;
  phone?: string;
}

const CHECKOUT_INFO_KEY = 'checkout_info';
const SAVE_INFO_PREF_KEY = 'checkout_save_info';
const ONE_YEAR_SEC = 60 * 60 * 24 * 365;

function getCookieDomainAttr(): string {
  if (typeof window === 'undefined') return '';
  const host = window.location.hostname;
  if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.endsWith('.workers.dev')) {
    return '';
  }
  const parts = host.split('.');
  if (parts.length >= 2) {
    const root = parts.slice(-2).join('.');
    return `; Domain=.${root}`;
  }
  return '';
}

function writeCookie(name: string, value: string, maxAgeSec: number): void {
  if (typeof document === 'undefined') return;
  try {
    const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
    const encoded = encodeURIComponent(value);
    const domainAttr = getCookieDomainAttr();
    // Write host cookie and (if on real domain) apex-shared cookie so www/non-www share it seamlessly
    document.cookie = `${name}=${encoded}; Path=/; Max-Age=${maxAgeSec}; SameSite=Lax${secure}`;
    if (domainAttr) {
      document.cookie = `${name}=${encoded}; Path=/; Max-Age=${maxAgeSec}; SameSite=Lax${domainAttr}${secure}`;
    }
  } catch {}
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const prefix = `${name}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch {}
  return null;
}

export function readSaveInfoPreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const ls = localStorage.getItem(SAVE_INFO_PREF_KEY);
    if (ls === 'false') return false;
    if (ls === 'true') return true;
  } catch {}
  const ck = readCookie(SAVE_INFO_PREF_KEY);
  if (ck === 'false') return false;
  return true;
}

export function persistSaveInfoPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const val = enabled ? 'true' : 'false';
  try {
    localStorage.setItem(SAVE_INFO_PREF_KEY, val);
  } catch {}
  writeCookie(SAVE_INFO_PREF_KEY, val, ONE_YEAR_SEC);
}

export function readSavedCheckoutInfo(): SavedCheckoutInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const ls = localStorage.getItem(CHECKOUT_INFO_KEY);
    if (ls) {
      const parsed = JSON.parse(ls) as SavedCheckoutInfo;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  try {
    const ck = readCookie(CHECKOUT_INFO_KEY);
    if (ck) {
      const parsed = JSON.parse(ck) as SavedCheckoutInfo;
      if (parsed && typeof parsed === 'object') {
        try {
          localStorage.setItem(CHECKOUT_INFO_KEY, JSON.stringify(parsed));
        } catch {}
        return parsed;
      }
    }
  } catch {}
  return null;
}

export function persistCheckoutInfo(info: SavedCheckoutInfo): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(info);
  try {
    localStorage.setItem(CHECKOUT_INFO_KEY, serialized);
  } catch {}
  writeCookie(CHECKOUT_INFO_KEY, serialized, ONE_YEAR_SEC);
}

export function clearSavedCheckoutInfo(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(CHECKOUT_INFO_KEY);
  } catch {}
  writeCookie(CHECKOUT_INFO_KEY, '', 0);
}

export function useCheckoutFormState(
  currency: string,
  view: 'cart' | 'checkout' | 'success',
  initialCustomer?: { id: string; name: string; email: string | null; phone: string | null } | null
) {
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [address, setAddress] = useState('');
  const [apartment, setApartment] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [phone, setPhone] = useState('');

  const { updateContact, markOrdered } = useAbandonedCartTracker(currency || 'PKR');
  const [saveInfo, setSaveInfoState] = useState<boolean>(true);
  const [notes, setNotes] = useState('');
  const [placedOrder, setPlacedOrder] = useState<PlacedOrder | null>(null);
  const [coordinates, setCoordinates] = useState('');
  const hydratedRef = useRef(false);

  // Hydrate saved checkout info & saveInfo preference on mount / initialCustomer update
  useEffect(() => {
    const pref = readSaveInfoPreference();
    setSaveInfoState(pref);

    const saved = pref ? readSavedCheckoutInfo() : null;
    if (saved) {
      if (saved.emailOrPhone) setEmailOrPhone((prev) => prev || saved.emailOrPhone || '');
      if (saved.firstName) setFirstName((prev) => prev || saved.firstName || '');
      if (saved.lastName) setLastName((prev) => prev || saved.lastName || '');
      if (saved.address) setAddress((prev) => prev || saved.address || '');
      if (saved.apartment) setApartment((prev) => prev || saved.apartment || '');
      if (saved.city) setCity((prev) => prev || saved.city || '');
      if (saved.postalCode) setPostalCode((prev) => prev || saved.postalCode || '');
      if (saved.phone) setPhone((prev) => prev || saved.phone || '');
    }

    if (initialCustomer) {
      const parts = (initialCustomer.name || '').trim().split(/\s+/);
      const fName = parts[0] || '';
      const lName = parts.slice(1).join(' ') || '';
      if (fName && !saved?.firstName) setFirstName((prev) => prev || fName);
      if (lName && !saved?.lastName) setLastName((prev) => prev || lName);
      if (!saved?.emailOrPhone) {
        if (initialCustomer.email) setEmailOrPhone((prev) => prev || initialCustomer.email || '');
        else if (initialCustomer.phone) setEmailOrPhone((prev) => prev || initialCustomer.phone || '');
      }
      if (initialCustomer.phone && !saved?.phone) setPhone((prev) => prev || initialCustomer.phone || '');
    }

    hydratedRef.current = true;
  }, [initialCustomer]);

  // Continuously sync fields to localStorage + shared cookie when saveInfo is enabled
  useEffect(() => {
    if (!hydratedRef.current || !saveInfo) return;
    const hasAnyValue = Boolean(
      firstName.trim() ||
        lastName.trim() ||
        address.trim() ||
        apartment.trim() ||
        city.trim() ||
        postalCode.trim() ||
        phone.trim() ||
        emailOrPhone.trim()
    );
    if (!hasAnyValue) return;

    persistCheckoutInfo({
      emailOrPhone: emailOrPhone.trim(),
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      address: address.trim(),
      apartment: apartment.trim(),
      city: city.trim(),
      postalCode: postalCode.trim(),
      phone: phone.trim(),
    });
  }, [saveInfo, emailOrPhone, firstName, lastName, address, apartment, city, postalCode, phone]);

  // Real enable/disable toggle for "Save this info for next time"
  const setSaveInfo = useCallback(
    (enabled: boolean) => {
      setSaveInfoState(enabled);
      persistSaveInfoPreference(enabled);
      if (enabled) {
        persistCheckoutInfo({
          emailOrPhone: emailOrPhone.trim(),
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          address: address.trim(),
          apartment: apartment.trim(),
          city: city.trim(),
          postalCode: postalCode.trim(),
          phone: phone.trim(),
        });
      } else {
        clearSavedCheckoutInfo();
      }
    },
    [emailOrPhone, firstName, lastName, address, apartment, city, postalCode, phone]
  );

  useEffect(() => {
    if (view === 'checkout' && typeof window !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setCoordinates(`${position.coords.latitude},${position.coords.longitude}`);
        },
        (error) => {
          console.log('Error getting coordinates:', error);
        },
        { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
      );
    }
  }, [view]);

  useEffect(() => {
    if (view === 'checkout') {
      const email = emailOrPhone.includes('@') ? emailOrPhone.trim() : undefined;
      const phoneVal =
        phone.trim() || (emailOrPhone.trim() && !emailOrPhone.includes('@') ? emailOrPhone.trim() : undefined);
      const name = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');

      updateContact({
        name: name || undefined,
        email,
        phone: phoneVal,
        address: address.trim() || undefined,
        apartment: apartment.trim() || undefined,
        city: city.trim() || undefined,
        postalCode: postalCode.trim() || undefined,
      });
    }
  }, [view, emailOrPhone, firstName, lastName, phone, address, apartment, city, postalCode, updateContact]);

  useEffect(() => {
    if (view === 'success') {
      const saved = localStorage.getItem('last_placed_order');
      if (saved) {
        try {
          setPlacedOrder(JSON.parse(saved));
        } catch {}
      }
    }
  }, [view]);

  return {
    emailOrPhone, setEmailOrPhone,
    firstName, setFirstName,
    lastName, setLastName,
    address, setAddress,
    apartment, setApartment,
    city, setCity,
    postalCode, setPostalCode,
    phone, setPhone,
    saveInfo, setSaveInfo,
    notes, setNotes,
    placedOrder, setPlacedOrder,
    coordinates,
    markOrdered
  };
}
