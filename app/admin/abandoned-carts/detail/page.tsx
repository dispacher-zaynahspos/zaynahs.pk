import React from 'react';
import { notFound } from 'next/navigation';
import { getAbandonedCartById } from '@/lib/services/abandonedCarts';
import { getSettings } from '@/lib/services/settings';
import AbandonedCartDetailCanvas from '../components/AbandonedCartDetailCanvas';
import { AbandonedCart, AbandonedCartItem } from '../components/AbandonedCartTypes';

export const revalidate = 0;

interface PageProps {
  searchParams: Promise<{ id?: string }>;
}

export default async function AdminAbandonedCartDetailPage(props: PageProps) {
  const searchParams = await props.searchParams;
  const cartId = searchParams.id;

  if (!cartId) {
    notFound();
  }

  const [cart, settings] = await Promise.all([
    getAbandonedCartById(cartId),
    getSettings(),
  ]);

  if (!cart) {
    notFound();
  }

  const typedCart: AbandonedCart = {
    ...cart,
    items: (cart.items || []) as AbandonedCartItem[],
  };

  return <AbandonedCartDetailCanvas cart={typedCart} settings={settings} />;
}
