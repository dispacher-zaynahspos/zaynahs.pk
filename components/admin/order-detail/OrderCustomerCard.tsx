'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { Order, StoreSettings } from '@/lib/types';
import { Edit } from '@/components/common/Icons';
import { cleanWhatsAppPhone } from '@/lib/utils/whatsapp';
import { getCustomerOrderCount } from '@/lib/services/orders/read';

interface OrderCustomerCardProps {
  order: Order;
  settings: StoreSettings;
  isEditingCustomer: boolean;
  setIsEditingCustomer: (editing: boolean) => void;
  editCustomerName: string;
  setEditCustomerName: (val: string) => void;
  editCustomerPhone: string;
  setEditCustomerPhone: (val: string) => void;
  editAddress: string;
  setEditAddress: (val: string) => void;
  editApt: string;
  setEditApt: (val: string) => void;
  editCity: string;
  setEditCity: (val: string) => void;
  editPostal: string;
  setEditPostal: (val: string) => void;
  editContact: string;
  setEditContact: (val: string) => void;
  editPayment: string;
  setEditPayment: (val: string) => void;
  handleSaveCustomer: () => void;
  isUpdating: boolean;
}

export function OrderCustomerCard({
  order,
  settings,
  isEditingCustomer,
  setIsEditingCustomer,
  editCustomerName,
  setEditCustomerName,
  editCustomerPhone,
  setEditCustomerPhone,
  editAddress,
  setEditAddress,
  editApt,
  setEditApt,
  editCity,
  setEditCity,
  editPostal,
  setEditPostal,
  editContact,
  setEditContact,
  editPayment,
  setEditPayment,
  handleSaveCustomer,
  isUpdating
}: OrderCustomerCardProps) {
  const router = useRouter();
  const [orderCount, setOrderCount] = React.useState<number | null>(null);

  const handleViewCustomerOrders = () => {
    const params = new URLSearchParams();
    if (order.customer_id) params.set('customerId', String(order.customer_id));
    if (order.customer_phone) params.set('customerPhone', order.customer_phone);
    if (order.customer_name) params.set('customerName', order.customer_name);
    params.set('timeRange', 'all');
    router.push(`/admin/orders?${params.toString()}`);
  };

  React.useEffect(() => {
    let alive = true;
    if (!order.customer_id) { setOrderCount(null); return; }
    getCustomerOrderCount(order.customer_id as string)
      .then((n) => { if (alive) setOrderCount(n); })
      .catch(() => { if (alive) setOrderCount(null); });
    return () => { alive = false; };
  }, [order.customer_id]);

  return (
    <div className="bg-white dark:bg-[#16162a] rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
      <div className="px-4 py-3.5 flex items-center justify-between border-b border-gray-200 dark:border-gray-800">
        <div className="text-[13.5px] font-bold text-gray-900 dark:text-white">Customer</div>
        {!isEditingCustomer ? (
          <button
            onClick={() => setIsEditingCustomer(true)}
            className="w-7 h-7 rounded flex items-center justify-center text-gray-500 hover:bg-[#f1f1f1] dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white transition-colors"
            title="Edit Customer"
          >
            <Edit className="h-4 w-4" />
          </button>
        ) : (
          <div className="flex gap-1.5">
            <button onClick={() => setIsEditingCustomer(false)} className="text-[12px] font-medium text-gray-600 px-1.5 hover:underline">Cancel</button>
            <button onClick={handleSaveCustomer} disabled={isUpdating} className="text-[12px] font-bold text-blue-600 px-1.5 hover:underline">Save</button>
          </div>
        )}
      </div>

      <div className="p-4">
        {isEditingCustomer ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Name</label>
                <input
                  type="text"
                  value={editCustomerName}
                  onChange={e => setEditCustomerName(e.target.value)}
                  className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Phone</label>
                <input
                  type="text"
                  value={editCustomerPhone}
                  onChange={e => setEditCustomerPhone(e.target.value)}
                  className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Address</label>
              <input
                type="text"
                value={editAddress}
                onChange={e => setEditAddress(e.target.value)}
                className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Apt/Suite</label>
              <input
                type="text"
                value={editApt}
                onChange={e => setEditApt(e.target.value)}
                className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">City</label>
                <input
                  type="text"
                  value={editCity}
                  onChange={e => setEditCity(e.target.value)}
                  className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Postal Code</label>
                <input
                  type="text"
                  value={editPostal}
                  onChange={e => setEditPostal(e.target.value)}
                  className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Contact / Email</label>
              <input
                type="text"
                value={editContact}
                onChange={e => setEditContact(e.target.value)}
                className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1 tracking-wide">Payment Method</label>
              <input
                type="text"
                value={editPayment}
                onChange={e => setEditPayment(e.target.value)}
                className="w-full text-[13px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-[13px]">
            <div>
              <button
                type="button"
                onClick={handleViewCustomerOrders}
                className="text-[13.5px] font-semibold text-[#2c6ecb] dark:text-blue-400 cursor-pointer hover:underline decoration-[#2c6ecb] text-left block"
                title="Click to view all orders from this customer"
              >
                {order.customer_name || 'Guest Customer'}
              </button>
              <div className="mt-1">
                <button
                  type="button"
                  onClick={handleViewCustomerOrders}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 text-[#2c6ecb] dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors text-[12px] font-semibold cursor-pointer group"
                  title="Click to view all orders from this customer"
                >
                  <span>
                    {orderCount === null
                      ? (order.customer_id ? 'Loading orders…' : 'Guest (no account)')
                      : `${orderCount} order${orderCount === 1 ? '' : 's'}`}
                  </span>
                  <span className="text-[11px] text-gray-400 group-hover:text-blue-600 dark:group-hover:text-blue-300">→</span>
                </button>
              </div>
            </div>

            <div>
              <div className="text-[12px] font-semibold text-gray-900 dark:text-white mb-1.5">Contact information</div>
              {order.customer_phone ? (
                <>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200 font-mono font-semibold text-[12.5px]">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                    <span>{order.customer_phone}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <a
                      href={`tel:${order.customer_phone.replace(/[\s\-\(\)]/g, '')}`}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-gray-800 text-slate-800 dark:text-gray-200 hover:bg-slate-200 dark:hover:bg-gray-700 text-[12px] font-semibold transition-colors border border-slate-200 dark:border-gray-700 active:scale-95"
                      title="Call customer"
                    >
                      <svg className="h-3.5 w-3.5 shrink-0" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" /></svg>
                      <span>Call</span>
                    </a>
                    <a
                      href={`https://wa.me/${cleanWhatsAppPhone(order.customer_phone)}?text=${encodeURIComponent(`Hello ${order.customer_name || 'Customer'}, we are contacting you regarding your ${settings.store_name || 'order'} ${order.order_number} for ${settings.currency_symbol || 'Rs.'}${order.total}.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-[12px] font-semibold transition-colors border border-emerald-200 dark:border-emerald-900/50 active:scale-95"
                      title={`Message via WhatsApp regarding ${order.order_number}`}
                    >
                      <svg className="h-3.5 w-3.5 shrink-0" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" /></svg>
                      <span>WhatsApp</span>
                    </a>
                  </div>
                </>
              ) : (
                <div className="text-gray-500 italic">No phone</div>
              )}
              {(() => {
                const notesText = order.notes || '';
                const lines = notesText.split('\n');
                const contactLine = lines.find(l => l.toLowerCase().startsWith('contact:'));
                if (contactLine) {
                  const emailVal = contactLine.substring('contact:'.length).trim();
                  return (
                    <a
                      href={emailVal.includes('@') ? `mailto:${emailVal}` : undefined}
                      className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg bg-blue-50/80 dark:bg-blue-950/35 border border-blue-200/80 dark:border-blue-800/50 text-[#2c6ecb] dark:text-blue-300 hover:underline text-[12px] font-semibold break-all [overflow-wrap:anywhere]"
                    >
                      {emailVal}
                    </a>
                  );
                }
                return null;
              })()}
            </div>

            <hr className="border-t border-gray-200 dark:border-gray-800 my-2" />

            <div>
              <div className="text-[12px] font-semibold text-gray-900 dark:text-white mb-1.5">Shipping address</div>
              <div className="p-2.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-800/40 text-gray-900 dark:text-white leading-relaxed space-y-1">
                <div className="font-semibold text-[13px] text-gray-900 dark:text-white">{order.customer_name || 'Guest Customer'}</div>
                {(() => {
                  const notesText = order.notes || '';
                  const lines = notesText.split('\n');
                  let addr = '', apt = '', city = '', postal = '', coords = '';
                  lines.forEach(line => {
                    const l = line.toLowerCase();
                    if (l.startsWith('address:')) addr = line.substring('address:'.length).trim();
                    if (l.startsWith('apt/suite:')) apt = line.substring('apt/suite:'.length).trim();
                    if (l.startsWith('city:')) city = line.substring('city:'.length).trim();
                    if (l.startsWith('postal:')) postal = line.substring('postal:'.length).trim();
                    if (l.startsWith('coordinates:')) coords = line.substring('coordinates:'.length).trim();
                  });

                  const addrParts = [];
                  if (addr) addrParts.push(addr);
                  if (apt) addrParts.push(apt);

                  const cityParts = [];
                  if (city) cityParts.push(city);
                  if (postal) cityParts.push(postal);

                  return (
                    <>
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
                      {coords && (
                        <div className="text-[11.5px] text-violet-700 dark:text-violet-300 mt-1 min-w-0">
                          GPS: <span className="font-mono bg-violet-50 dark:bg-violet-950/40 px-1.5 py-0.5 rounded border border-violet-200 dark:border-violet-800/60 break-all [overflow-wrap:anywhere] inline-block">{coords}</span>
                        </div>
                      )}
                      {!addr && !city && <span className="text-gray-500 italic">No address provided</span>}
                      {(coords || addr || city) && (
                        <div className="pt-1">
                          <a
                            href={coords ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coords)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${addr} ${city}`)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 text-[12px] font-semibold text-[#2c6ecb] dark:text-blue-400 cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
                          >
                            View map →
                          </a>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            <hr className="border-t border-gray-200 dark:border-gray-800 my-2" />

            <div>
              <div className="text-[12px] font-semibold text-gray-900 dark:text-white mb-1.5">Billing address</div>
              <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-gray-800/70 border border-slate-200/80 dark:border-gray-700 text-slate-600 dark:text-gray-300 text-[12px] font-medium">
                Same as shipping address
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
