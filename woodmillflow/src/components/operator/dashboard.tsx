'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { toast } from 'sonner';
import { CalendarClock, ChevronRight, Clock, Clock3, Inbox, Search, ShieldQuestion, X, type LucideIcon } from 'lucide-react';
import { Input } from '@/components/ui/form';
import { OverdueBadge, STATUS_STYLE, StatusBadge, UrgencyFlag, UrgentBadge } from '@/components/status';
import { ItemLines } from '@/components/order-items';
import { OrderDetail } from './order-detail';
import { fetcher } from '@/lib/client';
import { waitingMs } from '@/lib/deadlines';
import { OPEN_STATUSES, type OrderStatus } from '@/lib/domain';
import { formatDuration, formatUkDate, formatUkDateTime, formatUkTime } from '@/lib/format';
import type { OperatorOrder, StatusCounts } from '@/lib/types';
import { cn } from '@/lib/utils';

type Res = {
  orders: OperatorOrder[];
  summary: StatusCounts;
  newest: { id: string; reference: string } | null;
  serverTime: string;
};

type Mode = 'operator' | 'approver';

interface Filter {
  key: string;
  label: string;
  statuses?: OrderStatus[];
  overdue?: boolean;
  approval?: boolean;
}

const OPERATOR_FILTERS: Filter[] = [
  { key: 'active', label: 'All active', statuses: OPEN_STATUSES },
  { key: 'new', label: 'New', statuses: ['submitted'] },
  { key: 'accepted', label: 'Accepted', statuses: ['accepted'] },
  { key: 'in_progress', label: 'In progress', statuses: ['in_progress'] },
  { key: 'ready', label: 'Ready', statuses: ['ready'] },
  { key: 'on_hold', label: 'On hold', statuses: ['on_hold'] },
  { key: 'overdue', label: 'Overdue', overdue: true },
  { key: 'approval', label: 'Awaiting approval', approval: true },
  { key: 'collected', label: 'Collected', statuses: ['collected'] },
  { key: 'cancelled', label: 'Cancelled', statuses: ['cancelled'] },
  { key: 'all', label: 'All orders', statuses: [] }
];

const APPROVER_FILTERS: Filter[] = [
  { key: 'approval', label: 'Awaiting your approval', approval: true },
  { key: 'active', label: 'All active in your areas', statuses: OPEN_STATUSES },
  { key: 'overdue', label: 'Overdue', overdue: true },
  { key: 'collected', label: 'Collected', statuses: ['collected'] },
  { key: 'cancelled', label: 'Cancelled', statuses: ['cancelled'] },
  { key: 'all', label: 'All orders', statuses: [] }
];

interface CardDef {
  key: string;
  label: string;
  icon: LucideIcon;
  value: (s: StatusCounts) => number;
  tone?: 'warn' | 'danger';
}

const OPERATOR_CARDS: CardDef[] = [
  { key: 'new', label: 'New Requests', icon: STATUS_STYLE.submitted.icon, value: (s) => s.counts.submitted },
  { key: 'accepted', label: 'Accepted', icon: STATUS_STYLE.accepted.icon, value: (s) => s.counts.accepted },
  { key: 'in_progress', label: 'In Progress', icon: STATUS_STYLE.in_progress.icon, value: (s) => s.counts.in_progress },
  { key: 'ready', label: 'Ready for Collection', icon: STATUS_STYLE.ready.icon, value: (s) => s.counts.ready },
  { key: 'on_hold', label: 'On Hold', icon: STATUS_STYLE.on_hold.icon, value: (s) => s.counts.on_hold, tone: 'warn' },
  { key: 'overdue', label: 'Overdue', icon: Clock3, value: (s) => s.overdue, tone: 'warn' }
];

const APPROVER_CARDS: CardDef[] = [
  { key: 'approval', label: 'Awaiting Your Approval', icon: ShieldQuestion, value: (s) => s.awaitingApproval, tone: 'danger' },
  { key: 'active', label: 'Active in Your Areas', icon: STATUS_STYLE.in_progress.icon, value: (s) => OPEN_STATUSES.reduce((n, st) => n + s.counts[st], 0) },
  { key: 'overdue', label: 'Overdue', icon: Clock3, value: (s) => s.overdue, tone: 'warn' },
  { key: 'collected', label: 'Collected', icon: STATUS_STYLE.collected.icon, value: (s) => s.counts.collected }
];

const DESKTOP_QUERY = '(min-width: 1024px)';

function useIsDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(DESKTOP_QUERY);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false
  );
}

export function OperatorDashboard({ mode = 'operator', currentClock }: { mode?: Mode; currentClock?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const isDesktop = useIsDesktop();
  const filters = mode === 'operator' ? OPERATOR_FILTERS : APPROVER_FILTERS;
  const cards = mode === 'operator' ? OPERATOR_CARDS : APPROVER_CARDS;
  const basePath = mode === 'operator' ? '/operator' : '/approvals';
  const [filter, setFilter] = useState(params.get('filter') ?? filters[0].key);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [chosenId, setSelectedId] = useState<string | null>(params.get('order'));
  const [highlight, setHighlight] = useState<string | null>(null);
  const newestSeen = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const f = filters.find((x) => x.key === filter) ?? filters[0];
  const query = new URLSearchParams();
  if (f.statuses) query.set('status', f.statuses.join(','));
  if (f.overdue) query.set('overdue', '1');
  if (f.approval) query.set('approval', '1');
  if (debounced) query.set('q', debounced);
  const { data, error, mutate } = useSWR<Res>(`/api/orders?${query}`, fetcher, { refreshInterval: 4000, keepPreviousData: true });

  // Announce orders that arrive while the dashboard is open.
  useEffect(() => {
    if (!data) return;
    const newest = data.newest?.id ?? null;
    if (newestSeen.current !== undefined && newest && newest !== newestSeen.current) {
      toast.info(`New request received: ${data.newest!.reference}`, { duration: 8000 });
      setHighlight(newest);
      setTimeout(() => setHighlight(null), 10000);
    }
    newestSeen.current = newest;
  }, [data]);

  const orders = useMemo(() => data?.orders ?? [], [data]);
  const selectedId = chosenId ?? (isDesktop ? (orders[0]?.id ?? null) : null);
  const selectedIndex = orders.findIndex((o) => o.id === selectedId);

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      const q = new URLSearchParams(window.location.search);
      if (id) q.set('order', id);
      else q.delete('order');
      router.replace(`${basePath}${q.toString() ? `?${q}` : ''}`, { scroll: false });
    },
    [router, basePath]
  );

  const chooseFilter = (key: string) => {
    setFilter(key);
    const q = new URLSearchParams(window.location.search);
    q.set('filter', key);
    router.replace(`${basePath}?${q}`, { scroll: false });
  };

  const now = data ? new Date(data.serverTime) : new Date();

  return (
    <div className="space-y-5">
      {/* Summary cards */}
      <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3', cards.length === 6 ? 'xl:grid-cols-6' : 'xl:grid-cols-4')}>
        {cards.map((c) => {
          const active = filter === c.key;
          const value = data ? c.value(data.summary) : null;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => chooseFilter(active ? filters[0].key : c.key)}
              aria-pressed={active}
              data-testid={`summary-${c.key}`}
              className={cn(
                'rounded-xl border bg-white p-4 text-left shadow-card transition-colors',
                active ? 'border-marine ring-1 ring-marine' : 'border-line hover:border-line-strong',
                c.tone === 'warn' && value ? 'bg-warn-50' : '',
                c.tone === 'danger' && value ? 'bg-danger-50' : ''
              )}
            >
              <span className="flex items-start justify-between gap-2">
                <span className="text-[13px] font-semibold leading-tight text-muted">{c.label}</span>
                <c.icon className="size-[18px] shrink-0 text-subtle" aria-hidden />
              </span>
              <span className="mt-2 block text-[30px] font-bold leading-none tracking-tight text-navy tabular" data-testid={`count-${c.key}`}>
                {value ?? '–'}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(340px,420px)_minmax(0,1fr)] lg:items-start">
        <section aria-label="Order queue" className="min-w-0 space-y-3">
          <div className="space-y-3 rounded-xl border border-line bg-white p-3 shadow-card">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-subtle" aria-hidden />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reference, name, clock no., shed, boat…"
                className="pl-11"
                aria-label="Search orders"
                data-testid="queue-search"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-surface"
                  aria-label="Clear search"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Filter orders">
              {filters.map((x) => (
                <button
                  key={x.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === x.key}
                  onClick={() => chooseFilter(x.key)}
                  className={cn(
                    'h-9 shrink-0 rounded-full px-3.5 text-[13px] font-semibold transition-colors',
                    filter === x.key ? 'bg-navy text-white' : 'bg-surface text-muted hover:text-ink'
                  )}
                >
                  {x.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between px-1 text-xs text-muted">
            <span>
              {orders.length} {orders.length === 1 ? 'order' : 'orders'} · approved urgent first, then first come, first served
            </span>
            <span className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', error ? 'bg-danger' : 'bg-ok')} aria-hidden />
              {error ? 'Reconnecting…' : 'Live'}
            </span>
          </div>

          {!data && !error && <div className="h-64 animate-pulse rounded-xl bg-white shadow-card" />}
          {error && !data && <p className="rounded-xl bg-white p-5 text-sm text-danger shadow-card">{(error as Error).message}</p>}
          {data && !orders.length && (
            <div className="rounded-xl border border-dashed border-line-strong bg-white p-10 text-center">
              <Inbox className="mx-auto size-8 text-subtle" aria-hidden />
              <p className="mt-2 font-semibold text-navy">No orders here</p>
              <p className="text-sm text-muted">{debounced ? 'Try a different search.' : 'Nothing in this view right now.'}</p>
            </div>
          )}

          <ul className="space-y-2.5" data-testid="queue">
            {orders.map((o, i) => {
              const selected = isDesktop && o.id === selectedId;
              const closed = o.status === 'collected' || o.status === 'cancelled';
              const content = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[17px] font-bold tracking-tight text-navy tabular">{o.reference}</span>
                        {o.priority === 'urgent' && <UrgentBadge />}
                        {o.overdue && <OverdueBadge />}
                      </div>
                      <p className="mt-0.5 truncate text-sm text-ink">
                        <span className="font-semibold">{o.requesterName}</span> <span className="text-muted tabular">· {o.requesterClock}</span>
                      </p>
                    </div>
                    <StatusBadge status={o.status} size="sm" />
                  </div>
                  <p className="mt-1 truncate text-[13px] text-muted">
                    {[o.shed, o.department, o.productionLine].filter(Boolean).join(' · ')}
                  </p>
                  {o.urgency && o.priority !== 'urgent' && (
                    <div className="mt-1.5">
                      <UrgencyFlag urgency={o.urgency} />
                    </div>
                  )}
                  <div className="mt-2.5">
                    <ItemLines items={o.items} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line pt-2.5 text-[13px]">
                    <span className="flex items-center gap-1.5 text-muted tabular">
                      <Clock className="size-3.5" aria-hidden />
                      {formatUkDate(o.submittedAt)} {formatUkTime(o.submittedAt)}
                      {!closed && <span>· waiting {formatDuration(waitingMs(o.submittedAt, null, now))}</span>}
                    </span>
                    {o.confirmedCompletionAt && !closed && (
                      <span className={cn('flex items-center gap-1 tabular', o.overdue ? 'font-semibold text-warn' : 'text-muted')}>
                        <CalendarClock className="size-3.5" aria-hidden /> Due {formatUkDateTime(o.confirmedCompletionAt)}
                      </span>
                    )}
                    <span className="ml-auto inline-flex items-center rounded-md bg-marine px-2.5 py-1 text-xs font-semibold text-white lg:hidden">
                      View Order <ChevronRight className="size-3.5" aria-hidden />
                    </span>
                  </div>
                </>
              );
              const cls = cn(
                'block w-full rounded-xl border bg-white p-4 text-left shadow-card transition-colors',
                selected ? 'border-marine ring-2 ring-marine/60' : 'border-line hover:border-line-strong',
                highlight === o.id && 'ring-2 ring-accent'
              );
              return (
                <li key={o.id} data-testid="queue-item" data-reference={o.reference} data-status={o.status} data-priority={o.priority} data-index={i}>
                  {isDesktop ? (
                    <button type="button" className={cls} onClick={() => select(o.id)} aria-current={selected || undefined}>
                      {content}
                    </button>
                  ) : (
                    <Link href={`${basePath}/orders/${o.id}`} className={cls}>
                      {content}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-label="Order details" className="hidden min-w-0 lg:block">
          {isDesktop && selectedId ? (
            <OrderDetail
              key={selectedId}
              orderId={selectedId}
              mode={mode}
              currentClock={currentClock}
              initial={orders.find((o) => o.id === selectedId)}
              onChanged={() => mutate()}
              onPrev={selectedIndex > 0 ? () => select(orders[selectedIndex - 1].id) : undefined}
              onNext={selectedIndex >= 0 && selectedIndex < orders.length - 1 ? () => select(orders[selectedIndex + 1].id) : undefined}
            />
          ) : (
            <div className="grid h-80 place-items-center rounded-xl border border-dashed border-line-strong bg-white text-sm text-muted">
              Select an order to view its details.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
