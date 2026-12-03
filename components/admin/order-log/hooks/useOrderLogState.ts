'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  pktStartISO, pktEndISO, pktStartISOFromYMD, pktEndISOFromYMD,
  pktStartMs, pktEndMs, pktStartMsFromYMD, pktEndMsFromYMD,
} from '@/lib/utils/dateFilters';
import { Order, StoreSettings } from '@/lib/types';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { mapOrderRow, isOrderPaid, isOrderUnfulfilled, isOrderFulfilled, OrderRow } from '../orderLogUtils';
import { useOrderLogBulkActions } from './useOrderLogBulkActions';
import {
  buildOrdersCacheKey,
  getCachedOrders,
  setCachedOrders,
  invalidateOrdersCache,
} from '../ordersCache';
import {
  isRealNewOrderPayload,
  OrderRealtimeCandidate,
} from '@/lib/utils/orderChime';
import { getOrderNavContext, restoreOrderScrollAndHighlight, ORDERS_FILTER_STORAGE_KEY } from '@/lib/hooks/useOrderNav';
import { notifyAdminCountsChanged } from '@/lib/utils/adminCountsSync';

export interface CustomerFilter {
  id?: string;
  phone?: string;
  name?: string;
}

interface UseOrderLogStateProps {
  initialOrders: Order[];
  initialTotalRows?: number;
  initialDateFilter?: string;
  settings: StoreSettings;
}

export function useOrderLogState({
  initialOrders,
  initialTotalRows,
  initialDateFilter = 'today',
  settings,
}: UseOrderLogStateProps) {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>(initialOrders);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Layout and view states
  const [isFullWidth, setIsFullWidth] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'unfulfilled' | 'fulfilled' | 'unpaid' | 'open' | 'archived'>('all');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);

  // Order Creator Canvas
  const [isCreateCanvasOpen, setIsCreateCanvasOpen] = useState(false);

  // Column Visibility Customizer
  const [visibleColumns] = useState<string[]>([
    'order', 'date', 'customer', 'channel', 'total', 'paymentStatus', 'fulfillmentStatus', 'items', 'deliveryStatus', 'paymentMethod'
  ]);
  const [sortKey] = useState<'date-desc' | 'date-asc' | 'order-asc' | 'order-desc' | 'customer-asc' | 'customer-desc' | 'total-desc' | 'total-asc'>('date-desc');

  // Search & Filters inputs (initialized with deterministic defaults matching SSR)
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>(initialDateFilter);
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerFilter | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(50);
  const [totalRows, setTotalRows] = useState(initialTotalRows ?? initialOrders.length);

  const isFirstFetch = useRef(true);
  const prevSearchTermRef = useRef('');

  useEffect(() => {
    if (!selectedCustomer && !searchQuery.trim() && dateFilter === initialDateFilter && statusFilter === 'all' && activeTab === 'all') {
      setOrders(initialOrders);
    }
  }, [initialOrders, selectedCustomer, searchQuery, dateFilter, initialDateFilter, statusFilter, activeTab]);

  // Global order search: when the user types a query, search the FULL orders table
  // (ignoring the date window) instead of only filtering the current date-paginated
  // page. Debounced so we don't hit Supabase on every keystroke. When the query is
  // cleared we fall back to the normal date-based fetch (handled by the effect below).
  const searchOrders = async (rawQuery: string) => {
    const term = rawQuery.trim();
    if (!term) return;
    setIsRefreshing(true);
    try {
      const supabase = createClient();
      // Strip PostgREST filter metacharacters to avoid `.or()` filter injection.
      const safe = term.replace(/[%,()*:]/g, ' ').trim();
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .is('deleted_at', null)
        .not('status', 'in', '("trash","deleted")')
        .or(
          `order_number.ilike.%${safe}%,customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%`
        )
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      if (data) {
        setOrders(data.map(mapOrderRow));
        setTotalRows(data.length);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to search orders');
    } finally {
      setIsRefreshing(false);
    }
  };

  const fetchOrdersForCustomer = async (cust: CustomerFilter) => {
    setIsRefreshing(true);
    try {
      const supabase = createClient();
      let query = supabase
        .from('orders')
        .select('*', { count: 'exact' })
        .is('deleted_at', null)
        .not('status', 'in', '("trash","deleted")')
        .order('created_at', { ascending: false });

      if (cust.id && cust.phone) {
        const safePhone = cust.phone.replace(/[%,()*:]/g, ' ').trim();
        query = query.or(`customer_id.eq.${cust.id},customer_phone.ilike.%${safePhone}%`);
      } else if (cust.id) {
        query = query.eq('customer_id', cust.id);
      } else if (cust.phone) {
        const safePhone = cust.phone.replace(/[%,()*:]/g, ' ').trim();
        query = query.ilike('customer_phone', `%${safePhone}%`);
      } else if (cust.name) {
        const safeName = cust.name.replace(/[%,()*:]/g, ' ').trim();
        query = query.ilike('customer_name', `%${safeName}%`);
      }

      const { data, error, count } = await query;
      if (error) throw error;
      if (data) {
        setOrders(data.map(mapOrderRow));
        setTotalRows(count ?? data.length);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to load customer orders');
    } finally {
      setIsRefreshing(false);
    }
  };

  const clearCustomerFilter = () => {
    setSelectedCustomer(null);
    setDateFilter('today');
    setCurrentPage(1);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      params.delete('customerId');
      params.delete('customerPhone');
      params.delete('customerName');
      params.delete('timeRange');
      params.delete('startDate');
      params.delete('endDate');
      params.delete('page');
      const newQs = params.toString();
      const newUrl = window.location.pathname + (newQs ? '?' + newQs : '');
      window.history.replaceState(null, '', newUrl);

      // Clean up sessionStorage so customer filter never gets restored
      try {
        const savedRaw = sessionStorage.getItem(ORDERS_FILTER_STORAGE_KEY);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw);
          delete saved.selectedCustomer;
          saved.dateFilter = 'today';
          delete saved.customStartDate;
          delete saved.customEndDate;
          saved.currentPage = 1;
          sessionStorage.setItem(ORDERS_FILTER_STORAGE_KEY, JSON.stringify(saved));
        }
        sessionStorage.setItem('admin_orders_return_url', '/admin/orders');
      } catch {}
    }
    fetchOrdersByDate('today', undefined, undefined, 1, rowsPerPage, activeTab, statusFilter);
    toast.success('All orders restored');
  };

  const clearAllFilters = () => {
    setSelectedCustomer(null);
    setSearchQuery('');
    setIsSearchExpanded(false);
    setStatusFilter('all');
    setActiveTab('all');
    setDateFilter('today');
    setCustomStartDate('');
    setCustomEndDate('');
    setCurrentPage(1);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem(ORDERS_FILTER_STORAGE_KEY);
        sessionStorage.setItem('admin_orders_return_url', window.location.pathname);
      } catch {}
      window.history.replaceState(null, '', window.location.pathname);
    }
    fetchOrdersByDate('today', undefined, undefined, 1, rowsPerPage, 'all', 'all');
    toast.success('Filters cleared');
  };

  useEffect(() => {
    if (!isInitialized) return;
    const term = searchQuery.trim();
    const prevTerm = prevSearchTermRef.current;
    prevSearchTermRef.current = term;

    if (!term) {
      // Only trigger refetch on search clear (not on initial mount)
      if (prevTerm) {
        if (selectedCustomer) {
          fetchOrdersForCustomer(selectedCustomer);
        } else {
          fetchOrdersByDate(dateFilter, customStartDate, customEndDate, 1, rowsPerPage, activeTab, statusFilter);
        }
      }
      return;
    }
    const t = setTimeout(() => {
      searchOrders(term);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isInitialized, searchQuery]);

  // Sync filters with URL search params and restore from sessionStorage on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const validDates = ['today', 'yesterday', 'tomorrow', 'last7', 'last30', 'custom', 'all'];
    const validTabs = ['all', 'unfulfilled', 'fulfilled', 'unpaid', 'open', 'archived'] as const;
    type TabKey = typeof validTabs[number];

    const params = new URLSearchParams(window.location.search);
    const hasUrlParams =
      params.has('timeRange') ||
      params.has('tab') ||
      params.has('status') ||
      params.has('search') ||
      params.has('customerId') ||
      params.has('customerPhone') ||
      params.has('customerName') ||
      params.has('startDate') ||
      params.has('endDate') ||
      params.has('page');

    if (hasUrlParams) {
      const timeParam = params.get('timeRange');
      if (timeParam && validDates.includes(timeParam)) {
        setDateFilter(timeParam);
      }
      const sDate = params.get('startDate');
      if (sDate) setCustomStartDate(sDate);
      const eDate = params.get('endDate');
      if (eDate) setCustomEndDate(eDate);

      const tabParam = params.get('tab') as TabKey | null;
      if (tabParam && (validTabs as readonly string[]).includes(tabParam)) {
        setActiveTab(tabParam);
      }

      const stParam = params.get('status');
      if (stParam) {
        setStatusFilter(stParam);
        if (stParam !== 'all') setIsFiltersExpanded(true);
      }

      const qParam = params.get('search');
      if (qParam) {
        setSearchQuery(qParam);
        setIsSearchExpanded(true);
      }

      const pageParam = params.get('page');
      if (pageParam && !isNaN(Number(pageParam))) {
        setCurrentPage(Math.max(1, Number(pageParam)));
      }

      const cId = params.get('customerId') || undefined;
      const cPhone = params.get('customerPhone') || undefined;
      const cName = params.get('customerName') || undefined;
      if (cId || cPhone || cName) {
        const cust: CustomerFilter = { id: cId, phone: cPhone, name: cName };
        setSelectedCustomer(cust);
        fetchOrdersForCustomer(cust);
      } else {
        setSelectedCustomer(null);
      }
    } else {
      // Restore previously active filters from sessionStorage so back-navigation never loses filters
      try {
        const savedRaw = sessionStorage.getItem(ORDERS_FILTER_STORAGE_KEY);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw);
          if (saved.dateFilter && validDates.includes(saved.dateFilter)) {
            setDateFilter(saved.dateFilter);
          }
          if (saved.customStartDate) setCustomStartDate(saved.customStartDate);
          if (saved.customEndDate) setCustomEndDate(saved.customEndDate);
          if (saved.activeTab && (validTabs as readonly string[]).includes(saved.activeTab)) {
            setActiveTab(saved.activeTab);
          }
          if (saved.statusFilter && saved.statusFilter !== 'all') {
            setStatusFilter(saved.statusFilter);
            setIsFiltersExpanded(true);
          }
          if (saved.searchQuery) {
            setSearchQuery(saved.searchQuery);
            setIsSearchExpanded(true);
          }
          if (saved.selectedCustomer) {
            setSelectedCustomer(saved.selectedCustomer);
            fetchOrdersForCustomer(saved.selectedCustomer);
          }
          if (saved.currentPage && typeof saved.currentPage === 'number') {
            setCurrentPage(saved.currentPage);
          }
          if (saved.rowsPerPage && typeof saved.rowsPerPage === 'number') {
            setRowsPerPage(saved.rowsPerPage);
          }
        }
      } catch (e) {
        console.error('Failed to parse saved order filters', e);
      }
    }

    const handlePopState = () => {
      const p = new URLSearchParams(window.location.search);
      const timeParam = p.get('timeRange');
      setDateFilter(timeParam && validDates.includes(timeParam) ? timeParam : 'today');
      const tabParam = p.get('tab') as TabKey | null;
      setActiveTab(tabParam && (validTabs as readonly string[]).includes(tabParam) ? tabParam : 'all');
      const stParam = p.get('status');
      setStatusFilter(stParam || 'all');
      const qParam = p.get('search');
      setSearchQuery(qParam || '');
      const cId = p.get('customerId') || undefined;
      const cPhone = p.get('customerPhone') || undefined;
      const cName = p.get('customerName') || undefined;
      if (cId || cPhone || cName) {
        const cust: CustomerFilter = { id: cId, phone: cPhone, name: cName };
        setSelectedCustomer(cust);
        fetchOrdersForCustomer(cust);
      } else {
        setSelectedCustomer(null);
      }
    };

    window.addEventListener('popstate', handlePopState);
    setIsInitialized(true);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Save state to sessionStorage and update URL query params whenever filters change
  useEffect(() => {
    if (!isInitialized || typeof window === 'undefined') return;

    try {
      const stateToSave = {
        dateFilter,
        customStartDate,
        customEndDate,
        activeTab,
        statusFilter,
        searchQuery,
        selectedCustomer,
        currentPage,
        rowsPerPage,
      };
      sessionStorage.setItem(ORDERS_FILTER_STORAGE_KEY, JSON.stringify(stateToSave));
    } catch {
      // ignore
    }

    const params = new URLSearchParams();
    if (dateFilter && dateFilter !== 'today') {
      params.set('timeRange', dateFilter);
    }
    if (customStartDate) params.set('startDate', customStartDate);
    if (customEndDate) params.set('endDate', customEndDate);
    if (activeTab && activeTab !== 'all') {
      params.set('tab', activeTab);
    }
    if (statusFilter && statusFilter !== 'all') {
      params.set('status', statusFilter);
    }
    if (searchQuery.trim()) {
      params.set('search', searchQuery.trim());
    }
    if (selectedCustomer?.id) {
      params.set('customerId', selectedCustomer.id);
    }
    if (selectedCustomer?.phone) {
      params.set('customerPhone', selectedCustomer.phone);
    }
    if (selectedCustomer?.name) {
      params.set('customerName', selectedCustomer.name);
    }
    if (currentPage > 1) {
      params.set('page', String(currentPage));
    }

    const newQs = params.toString();
    const newUrl = window.location.pathname + (newQs ? '?' + newQs : '');
    window.history.replaceState(null, '', newUrl);
    try {
      sessionStorage.setItem('admin_orders_return_url', newUrl);
    } catch {}
  }, [
    isInitialized,
    dateFilter,
    customStartDate,
    customEndDate,
    activeTab,
    statusFilter,
    searchQuery,
    selectedCustomer,
    currentPage,
    rowsPerPage,
  ]);

  // Seed SSR orders into cache on mount so initial render skips redundant refetch/skeleton
  useEffect(() => {
    if (initialOrders.length > 0 || (initialTotalRows ?? 0) === 0) {
      const ssrKey = buildOrdersCacheKey(initialDateFilter, undefined, undefined, 1, 50, 'all', 'all');
      if (!getCachedOrders(ssrKey)) {
        setCachedOrders(ssrKey, initialOrders, initialTotalRows ?? initialOrders.length);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch orders from Supabase with date constraints + tab/status filtering + pagination
  const fetchOrdersByDate = async (
    filter: string,
    startDate?: string,
    endDate?: string,
    page = 1,
    rpp = 50,
    tab = activeTab,
    stFilter = statusFilter,
    forceSilent = false
  ) => {
    // ── SWR Cache hit: show immediately (0ms), silently refresh if stale ──
    const cacheKey = buildOrdersCacheKey(filter, startDate, endDate, page, rpp, tab, stFilter);
    const cached = getCachedOrders(cacheKey);
    if (cached) {
      setOrders(cached.orders as Order[]);
      setTotalRows(cached.count);
      setIsRefreshing(false);
      if (!cached.isStale) return;
      forceSilent = true;
    }

    if (!forceSilent) {
      setIsRefreshing(true);
    }
    try {
      const supabase = createClient();
      const from = (page - 1) * rpp;
      const to = from + rpp - 1;

      let query = supabase
        .from('orders')
        .select('*', { count: 'exact', head: false })
        .is('deleted_at', null)
        .not('status', 'in', '("trash","deleted")')
        .order('created_at', { ascending: false });

      // Tab filters on DB level so pagination & counts are exact
      if (tab === 'unfulfilled') {
        query = query
          .in('status', ['pending', 'placed', 'confirmed'])
          .or('fulfillment_status.is.null,fulfillment_status.neq.fulfilled');
      } else if (tab === 'fulfilled') {
        query = query
          .neq('status', 'cancelled')
          .or('fulfillment_status.eq.fulfilled,status.in.("shipped","out_for_delivery","delivered")');
      } else if (tab === 'unpaid') {
        query = query
          .neq('payment_status', 'paid')
          .not('status', 'in', '("cancelled","refunded")');
      } else if (tab === 'open') {
        query = query.not('status', 'in', '("delivered","cancelled","refunded")');
      } else if (tab === 'archived') {
        query = query.in('status', ['delivered', 'cancelled', 'refunded']);
      }

      // Status dropdown filter on DB
      if (stFilter && stFilter !== 'all') {
        query = query.eq('status', stFilter);
      }

      const now = Date.now();
      const DAY = 86400000;

      if (filter === 'today') {
        query = query.gte('created_at', pktStartISO(now)).lte('created_at', pktEndISO(now));
      } else if (filter === 'yesterday') {
        query = query.gte('created_at', pktStartISO(now - DAY)).lte('created_at', pktEndISO(now - DAY));
      } else if (filter === 'tomorrow') {
        query = query.gte('created_at', pktStartISO(now + DAY)).lte('created_at', pktEndISO(now + DAY));
      } else if (filter === 'last7') {
        query = query.gte('created_at', pktStartISO(now - 7 * DAY)).lte('created_at', pktEndISO(now));
      } else if (filter === 'last30') {
        query = query.gte('created_at', pktStartISO(now - 30 * DAY)).lte('created_at', pktEndISO(now));
      } else if (filter === 'custom') {
        // Strict date-to-date requirement: do not load all-time orders when dates are missing
        if (!startDate || !endDate) {
          setOrders([]);
          setTotalRows(0);
          setIsRefreshing(false);
          return;
        }
        query = query.gte('created_at', pktStartISOFromYMD(startDate)).lte('created_at', pktEndISOFromYMD(endDate));
      }

      query = query.range(from, to);

      const { data, error, count } = await query;
      if (error) throw error;
      if (data) {
        const mapped = data.map(mapOrderRow);
        setOrders(mapped);
        const total = count ?? mapped.length;
        setTotalRows(total);
        // ── Cache write ─────────────────────────────────────────────────
        const cacheKey = buildOrdersCacheKey(filter, startDate, endDate, page, rpp, tab, stFilter);
        setCachedOrders(cacheKey, mapped, total);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to load orders');
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    if (!isInitialized) return;
    if (selectedCustomer) return;
    if (searchQuery.trim()) return;

    if (dateFilter === 'custom' && (!customStartDate || !customEndDate)) {
      setOrders([]);
      setTotalRows(0);
      return;
    }

    if (isFirstFetch.current) {
      isFirstFetch.current = false;
      fetchOrdersByDate(dateFilter, customStartDate, customEndDate, currentPage, rowsPerPage, activeTab, statusFilter);
    } else {
      setCurrentPage(1);
      fetchOrdersByDate(dateFilter, customStartDate, customEndDate, 1, rowsPerPage, activeTab, statusFilter);
    }
  }, [isInitialized, dateFilter, customStartDate, customEndDate, activeTab, statusFilter]);

  const goToPage = (page: number) => {
    setCurrentPage(page);
    if (selectedCustomer || searchQuery.trim()) return;
    fetchOrdersByDate(dateFilter, customStartDate, customEndDate, page, rowsPerPage, activeTab, statusFilter);
  };

  const handleRowsPerPageChange = (newRpp: number) => {
    setRowsPerPage(newRpp);
    setCurrentPage(1);
    if (selectedCustomer || searchQuery.trim()) return;
    fetchOrdersByDate(dateFilter, customStartDate, customEndDate, 1, newRpp, activeTab, statusFilter);
  };

  // Realtime subscription setup
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('orders-log-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newOrder = mapOrderRow(payload.new as unknown as OrderRow);
            if (newOrder.deleted_at || (newOrder.status as string) === 'trash' || (newOrder.status as string) === 'deleted') {
              return;
            }
            const candidate = payload.new as unknown as OrderRealtimeCandidate;
            setOrders(prev => {
              if (prev.some(o => o.id === newOrder.id)) return prev;
              setTotalRows(t => t + 1);
              return [newOrder, ...prev];
            });
            // Chime is handled by useOrderNotification (SSOT) in AdminClientLayout;
            // only show toast here when the row is a genuine real order (not synthetic test).
            if (isRealNewOrderPayload(candidate)) {
              toast.info(`New Order received: ${newOrder.order_number}`);
            }
            invalidateOrdersCache(); // new order → bust stale counts/pages
            notifyAdminCountsChanged();
          } else if (payload.eventType === 'UPDATE') {
            const updatedOrder = mapOrderRow(payload.new as unknown as OrderRow);
            const isTrashed = Boolean(
              updatedOrder.deleted_at ||
              (updatedOrder.status as string) === 'trash' ||
              (updatedOrder.status as string) === 'deleted'
            );
            setOrders(prev => {
              const existed = prev.some(o => o.id === updatedOrder.id);
              if (isTrashed) {
                if (existed) setTotalRows(t => Math.max(0, t - 1));
                return prev.filter(o => o.id !== updatedOrder.id);
              }
              if (existed) {
                return prev.map(o => o.id === updatedOrder.id ? updatedOrder : o);
              }
              return prev;
            });
            invalidateOrdersCache(); // updated order status → bust stale cache
            notifyAdminCountsChanged();
          } else if (payload.eventType === 'DELETE') {
            setOrders(prev => {
              const existed = prev.some(o => o.id === payload.old.id);
              if (existed) setTotalRows(t => Math.max(0, t - 1));
              return prev.filter(o => o.id !== payload.old.id);
            });
            invalidateOrdersCache();
            notifyAdminCountsChanged();
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Filter & Search Logic
  const filteredOrders = orders.filter(o => {
    if (o.deleted_at || (o.status as string) === 'trash' || (o.status as string) === 'deleted') return false;

    if (selectedCustomer) {
      const matchId = selectedCustomer.id && o.customer_id === selectedCustomer.id;
      const cleanFilterPhone = selectedCustomer.phone ? selectedCustomer.phone.replace(/\D/g, '') : '';
      const cleanOrderPhone = o.customer_phone ? o.customer_phone.replace(/\D/g, '') : '';
      const matchPhone = cleanFilterPhone && cleanOrderPhone && (cleanOrderPhone.includes(cleanFilterPhone) || cleanFilterPhone.includes(cleanOrderPhone));
      const matchName = selectedCustomer.name && o.customer_name && o.customer_name.toLowerCase().trim() === selectedCustomer.name.toLowerCase().trim();

      if (!matchId && !matchPhone && !matchName) return false;
    }

    if (activeTab === 'unfulfilled') {
      if (!isOrderUnfulfilled(o)) return false;
    } else if (activeTab === 'fulfilled') {
      if (!isOrderFulfilled(o)) return false;
    } else if (activeTab === 'unpaid') {
      if (isOrderPaid(o)) return false;
      if (['cancelled', 'refunded'].includes(o.status)) return false;
    } else if (activeTab === 'open') {
      if (['delivered', 'cancelled', 'refunded'].includes(o.status)) return false;
    } else if (activeTab === 'archived') {
      if (!['delivered', 'cancelled', 'refunded'].includes(o.status)) return false;
    }

    if (statusFilter !== 'all' && o.status !== statusFilter) return false;

    const matchesSearch =
      !searchQuery.trim() ||
      (o.order_number && o.order_number.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (o.customer_name && o.customer_name.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (o.customer_phone && o.customer_phone.toLowerCase().includes(searchQuery.toLowerCase()));
    if (!matchesSearch) return false;

    // When customer filter, search query, or all-time filter is active, skip date-window filter
    if (selectedCustomer || searchQuery.trim() || dateFilter === 'all') {
      return true;
    }

    const orderTime = new Date(o.created_at).getTime();
    const now = Date.now();
    const DAY = 86400000;

    // All boundaries use PKT (UTC+5) days — matches the server fetch + badge count.
    if (dateFilter === 'today') {
      if (orderTime < pktStartMs(now) || orderTime > pktEndMs(now)) return false;
    } else if (dateFilter === 'yesterday') {
      if (orderTime < pktStartMs(now - DAY) || orderTime > pktEndMs(now - DAY)) return false;
    } else if (dateFilter === 'tomorrow') {
      if (orderTime < pktStartMs(now + DAY) || orderTime > pktEndMs(now + DAY)) return false;
    } else if (dateFilter === 'last7') {
      if (orderTime < pktStartMs(now - 7 * DAY) || orderTime > pktEndMs(now)) return false;
    } else if (dateFilter === 'last30') {
      if (orderTime < pktStartMs(now - 30 * DAY) || orderTime > pktEndMs(now)) return false;
    } else if (dateFilter === 'custom') {
      const start = customStartDate ? pktStartMsFromYMD(customStartDate) : 0;
      const end = customEndDate ? pktEndMsFromYMD(customEndDate) : Infinity;
      if (orderTime < start || orderTime > end) return false;
    }

    return true;
  });

  const sortedOrders = [...filteredOrders].sort((a, b) => {
    if (sortKey === 'date-desc') {
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    } else if (sortKey === 'date-asc') {
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    } else if (sortKey === 'order-desc') {
      return (b.order_number || '').localeCompare(a.order_number || '');
    } else if (sortKey === 'order-asc') {
      return (a.order_number || '').localeCompare(b.order_number || '');
    } else if (sortKey === 'customer-desc') {
      return (b.customer_name || '').localeCompare(a.customer_name || '');
    } else if (sortKey === 'customer-asc') {
      return (a.customer_name || '').localeCompare(b.customer_name || '');
    } else if (sortKey === 'total-desc') {
      return b.total - a.total;
    } else if (sortKey === 'total-asc') {
      return a.total - b.total;
    }
    return 0;
  });

  // Cache the active filtered orders in sessionStorage for 0ms order-detail adjacent swapping
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!sortedOrders || sortedOrders.length === 0) return;

    try {
      const orderIds = sortedOrders.map(o => o.id);
      const ordersMap: Record<string, Order> = {};
      // Cache up to 100 orders so sessionStorage remains light (~50-100KB)
      sortedOrders.slice(0, 100).forEach(o => {
        ordersMap[o.id] = o;
      });

      sessionStorage.setItem('admin_active_orders_cache', JSON.stringify({
        orderIds,
        orders: ordersMap,
        timestamp: Date.now(),
      }));
    } catch {
      // ignore storage quota error
    }
  }, [sortedOrders]);

  const bulkActions = useOrderLogBulkActions(
    selectedOrderIds,
    setSelectedOrderIds,
    setOrders,
    setIsRefreshing
  );

  const hasActiveFilter = Boolean(
    selectedCustomer ||
    searchQuery.trim() ||
    statusFilter !== 'all' ||
    activeTab !== 'all' ||
    (dateFilter && dateFilter !== 'today')
  );

  return {
    router,
    orders,
    isRefreshing,
    isFullWidth,
    setIsFullWidth,
    activeTab,
    setActiveTab,
    selectedOrderIds,
    setSelectedOrderIds,
    isSearchExpanded,
    setIsSearchExpanded,
    isFiltersExpanded,
    setIsFiltersExpanded,
    isCreateCanvasOpen,
    setIsCreateCanvasOpen,
    visibleColumns,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    dateFilter,
    setDateFilter,
    customStartDate,
    setCustomStartDate,
    customEndDate,
    setCustomEndDate,
    selectedCustomer,
    setSelectedCustomer,
    clearCustomerFilter,
    clearAllFilters,
    hasActiveFilter,
    currentPage,
    rowsPerPage,
    totalRows,
    filteredOrders,
    sortedOrders,
    goToPage,
    handleRowsPerPageChange,
    ...bulkActions,
    fetchOrdersByDate,
  };
}
