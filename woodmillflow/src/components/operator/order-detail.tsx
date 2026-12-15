'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import {
  ArrowRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Hammer,
  Lock,
  PackageCheck,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  ShieldX,
  ThumbsUp,
  type LucideIcon
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { OverdueBadge, StatusBadge, UrgencyFlag, UrgentBadge } from '@/components/status';
import { ItemSpecTable } from '@/components/order-items';
import { Meta, MetaGrid, SubmittedAt } from '@/components/order-meta';
import { api, ApiError, fetcher } from '@/lib/client';
import { defaultCompletion, ukDate, waitingMs } from '@/lib/deadlines';
import { CANCEL_REASONS, HOLD_REASONS, PRIORITY_LABELS, ROLE_LABELS, STATUS_LABELS, type OrderStatus } from '@/lib/domain';
import { formatDuration, formatUkDateTime, formatUkTime, relativeTime } from '@/lib/format';
import type { HistoryEntry, OperatorOrder, ReferenceData } from '@/lib/types';
import { cn } from '@/lib/utils';

type Res = { order: OperatorOrder; serverTime?: string };
type Mode = 'operator' | 'approver';

const NEXT_STEP: Partial<Record<OrderStatus, { to: OrderStatus; label: string; icon: LucideIcon; variant: 'primary' | 'success' }>> = {
  submitted: { to: 'accepted', label: 'Accept & Confirm Date', icon: ThumbsUp, variant: 'primary' },
  accepted: { to: 'in_progress', label: 'Start Cutting', icon: Hammer, variant: 'primary' },
  in_progress: { to: 'ready', label: 'Mark Ready for Collection', icon: PackageCheck, variant: 'success' },
  ready: { to: 'collected', label: 'Mark Collected', icon: CheckCircle2, variant: 'primary' }
};

type DialogKind = 'accept' | 'hold' | 'cancel' | 'collected' | 'deadline' | 'approve' | 'decline' | 'raise' | 'lower' | null;

/** Splits a UTC instant into the UK date and time inputs. */
function toInputs(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const d = new Date(iso);
  return { date: ukDate(d), time: formatUkTime(d) };
}

export function OrderDetail({
  orderId,
  mode,
  currentClock,
  initial,
  onChanged,
  onPrev,
  onNext
}: {
  orderId: string;
  mode: Mode;
  /** Clock number of the signed-in person; approvers cannot act on their own orders. */
  currentClock?: string;
  initial?: OperatorOrder;
  onChanged?: (order: OperatorOrder) => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const { data, error, mutate } = useSWR<Res>(`/api/orders/${orderId}`, fetcher, {
    refreshInterval: 5000,
    fallbackData: initial ? { order: initial } : undefined,
    revalidateOnMount: true
  });
  const { data: reference } = useSWR<ReferenceData>('/api/reference', fetcher);
  const [comment, setComment] = useState('');
  const [shareComment, setShareComment] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [form, setForm] = useState({ date: '', time: '', reason: '', note: '', dateReason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (error && !data) {
    return (
      <Card>
        <CardContent className="text-center text-sm text-muted">
          {(error as ApiError).status === 404 ? 'This order is not available (it may be outside your areas, or the demo was reset).' : (error as Error).message}
        </CardContent>
      </Card>
    );
  }
  if (!data) return <div className="h-96 animate-pulse rounded-xl bg-white shadow-card" />;
  const o = data.order;
  const closed = o.status === 'collected' || o.status === 'cancelled';
  const own = !!currentClock && currentClock === o.requesterClock;
  const next = NEXT_STEP[o.status];
  const canHold = ['submitted', 'accepted', 'in_progress'].includes(o.status);

  const done = (res: Res, message: string) => {
    void mutate(res, { revalidate: false });
    onChanged?.(res.order);
    setDialog(null);
    setComment('');
    setErrors({});
    toast.success(message);
  };
  const failed = async (e: unknown) => {
    const err = e as ApiError;
    setErrors(err.fieldErrors ?? {});
    toast.error(err.message);
    if (err.status === 409) {
      setDialog(null);
      const fresh = await mutate();
      if (fresh) onChanged?.(fresh.order);
    }
  };
  const run = async (key: string, fn: () => Promise<Res>, message: string) => {
    setPending(key);
    try {
      done(await fn(), message);
    } catch (e) {
      await failed(e);
    } finally {
      setPending(null);
    }
  };
  const changeStatus = (to: OrderStatus, extra: Record<string, unknown> = {}) =>
    run(to, () => api<Res>(`/api/orders/${o.id}/status`, { body: { status: to, expectedStatus: o.status, ...extra } }), `${o.reference} → ${STATUS_LABELS[to]}`);

  const open = (kind: DialogKind) => {
    setErrors({});
    if (kind === 'accept') {
      const proposed = o.requestedCompletionAt ?? (reference ? defaultCompletion(new Date(o.submittedAt), reference.settings).toISOString() : null);
      setForm({ ...toInputs(proposed), reason: '', note: '', dateReason: '' });
    } else if (kind === 'deadline') {
      setForm({ ...toInputs(o.confirmedCompletionAt), reason: '', note: '', dateReason: '' });
    } else {
      setForm({ date: '', time: '', reason: kind === 'hold' ? HOLD_REASONS[0] : kind === 'cancel' ? CANCEL_REASONS[0] : '', note: comment, dateReason: '' });
    }
    setDialog(kind);
  };

  const requestedInputs = toInputs(o.requestedCompletionAt);
  const acceptDiffers = !!o.requestedCompletionAt && (form.date !== requestedInputs.date || form.time !== requestedInputs.time);

  const submitDialog = () => {
    if (dialog === 'accept') {
      if (acceptDiffers && form.dateReason.trim().length < 2) return setErrors({ dateReason: 'Explain why the date differs from the request' });
      return changeStatus('accepted', {
        confirmedCompletion: { date: form.date, time: form.time },
        dateReason: acceptDiffers ? form.dateReason : undefined,
        comment: comment || undefined,
        commentInternal: !shareComment
      });
    }
    if (dialog === 'hold' || dialog === 'cancel') {
      return changeStatus(dialog === 'hold' ? 'on_hold' : 'cancelled', { reason: form.reason, comment: form.note.trim() || undefined });
    }
    if (dialog === 'collected') return changeStatus('collected', { comment: comment || undefined, commentInternal: !shareComment });
    if (dialog === 'deadline') {
      if (form.reason.trim().length < 5) return setErrors({ reason: 'Give the reason for the new date' });
      return run(
        'deadline',
        () => api<Res>(`/api/orders/${o.id}/deadline`, {
          body: { completion: { date: form.date, time: form.time }, reason: form.reason, expectedConfirmedAt: o.confirmedCompletionAt }
        }),
        'Completion date changed — the requester can see the new date and reason'
      );
    }
    if (dialog === 'approve' || dialog === 'decline') {
      if (form.reason.trim().length < 5) return setErrors({ reason: 'Give a short justification' });
      return run(
        dialog,
        () => api<Res>(`/api/orders/${o.id}/urgency`, { body: { decision: dialog === 'approve' ? 'approved' : 'declined', reason: form.reason } }),
        dialog === 'approve' ? 'Urgent request approved' : 'Urgent request declined'
      );
    }
    if (dialog === 'raise' || dialog === 'lower') {
      if (form.reason.trim().length < 5) return setErrors({ reason: 'Give a short justification' });
      return run(
        dialog,
        () => api<Res>(`/api/orders/${o.id}/priority`, { body: { priority: dialog === 'raise' ? 'urgent' : 'normal', reason: form.reason } }),
        dialog === 'raise' ? 'Order raised to Urgent' : 'Order returned to Standard'
      );
    }
  };

  const pieces = o.items.reduce((s, i) => s + i.quantity, 0);
  const waiting = formatDuration(waitingMs(o.submittedAt, o.closedAt, new Date()));

  return (
    <div className="space-y-4" data-testid="order-detail" data-order-status={o.status} data-priority={o.priority}>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-2xl font-bold tracking-tight text-navy tabular" data-testid="detail-reference">
                {o.reference}
              </h2>
              {o.priority === 'urgent' && <UrgentBadge />}
              <UrgencyFlag urgency={o.urgency} />
              {o.overdue && <OverdueBadge />}
            </div>
            <p className="mt-0.5 text-sm text-muted">
              Updated {relativeTime(o.updatedAt)} · {o.items.length} {o.items.length === 1 ? 'item' : 'items'}, {pieces} {pieces === 1 ? 'piece' : 'pieces'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge status={o.status} size="lg" />
            {(onPrev || onNext) && (
              <div className="hidden items-center gap-1 lg:flex">
                <Button variant="ghost" size="icon" onClick={onPrev} disabled={!onPrev} aria-label="Previous order">
                  <ChevronLeft />
                </Button>
                <Button variant="ghost" size="icon" onClick={onNext} disabled={!onNext} aria-label="Next order">
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Dates and waiting time */}
        <dl className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
          <Fact label="Requested by employee" testId="requested-date">
            {o.requestedCompletionAt ? formatUkDateTime(o.requestedCompletionAt) : <span className="font-normal text-subtle">No date requested</span>}
          </Fact>
          <Fact label="Confirmed by woodmill" testId="confirmed-date" warn={o.overdue}>
            {o.confirmedCompletionAt ? formatUkDateTime(o.confirmedCompletionAt) : <span className="font-normal text-subtle">Set when accepted</span>}
          </Fact>
          <Fact label={closed ? 'Total time' : 'Waiting'}>{waiting}</Fact>
          <Fact label="Priority">
            {PRIORITY_LABELS[o.priority]}
            {o.priority === 'normal' && <span className="block text-xs font-normal text-muted">First come, first served</span>}
          </Fact>
        </dl>

        {o.statusReason && (o.status === 'on_hold' || o.status === 'cancelled') && (
          <p className={cn('border-b border-line px-5 py-3 text-sm sm:px-6', o.status === 'on_hold' ? 'bg-warn-50 text-ink' : 'bg-surface text-ink')}>
            <span className="font-semibold">{o.status === 'on_hold' ? `On hold (was ${STATUS_LABELS[o.holdFromStatus!]}):` : 'Cancelled:'}</span> {o.statusReason}
          </p>
        )}

        {/* Woodmill actions */}
        {mode === 'operator' && (
          <div className="space-y-4 border-b border-line bg-surface/70 px-5 py-4 sm:px-6" data-testid="operator-actions">
            {closed ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <Lock className="size-4" aria-hidden /> This order is closed ({STATUS_LABELS[o.status]}). No further actions are available.
              </p>
            ) : (
              <>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {o.status === 'on_hold' && o.holdFromStatus ? (
                    <Button size="xl" onClick={() => changeStatus(o.holdFromStatus!)} loading={pending === o.holdFromStatus} disabled={pending !== null} data-testid="action-resume">
                      {pending !== o.holdFromStatus && <PlayCircle aria-hidden />}
                      Resume — back to {STATUS_LABELS[o.holdFromStatus]}
                    </Button>
                  ) : (
                    next && (
                      <Button
                        size="xl"
                        variant={next.variant}
                        className="sm:min-w-64"
                        onClick={() => (next.to === 'accepted' ? open('accept') : next.to === 'collected' ? open('collected') : changeStatus(next.to, { comment: comment || undefined, commentInternal: !shareComment }))}
                        loading={pending === next.to}
                        disabled={pending !== null}
                        data-testid={`action-${next.to}`}
                      >
                        {pending !== next.to && <next.icon aria-hidden />}
                        {next.label}
                        {next.to !== 'accepted' && next.to !== 'collected' && <ArrowRight className="ml-auto sm:ml-1" aria-hidden />}
                      </Button>
                    )
                  )}
                  {canHold && (
                    <Button size="xl" variant="secondary" onClick={() => open('hold')} disabled={pending !== null} data-testid="action-on_hold">
                      <PauseCircle aria-hidden /> Put On Hold
                    </Button>
                  )}
                  <Button size="xl" variant="danger" onClick={() => open('cancel')} disabled={pending !== null} data-testid="action-cancelled">
                    <Ban aria-hidden /> Cancel / Reject
                  </Button>
                  {o.confirmedCompletionAt && (
                    <Button size="xl" variant="secondary" onClick={() => open('deadline')} disabled={pending !== null} data-testid="action-deadline">
                      <CalendarClock aria-hidden /> Change Date
                    </Button>
                  )}
                </div>
                <div className="grid gap-3 lg:grid-cols-[1fr_auto] lg:items-end">
                  <Field label="Operator comment" htmlFor={`comment-${o.id}`} optional>
                    <Textarea
                      id={`comment-${o.id}`}
                      rows={2}
                      className="min-h-12 bg-white"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      maxLength={1000}
                      placeholder="Saved with the next status update"
                    />
                  </Field>
                  <label className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-sm text-ink">
                    <input type="checkbox" checked={shareComment} onChange={(e) => setShareComment(e.target.checked)} className="size-5 accent-[#176B9A]" />
                    Visible to requester
                  </label>
                </div>
              </>
            )}
          </div>
        )}

        {/* Urgency */}
        <UrgencyPanel
          order={o}
          mode={mode}
          own={own}
          closed={closed}
          pending={pending}
          onAction={(kind) => {
            setForm({ date: '', time: '', reason: '', note: '', dateReason: '' });
            setErrors({});
            setDialog(kind);
          }}
        />

        <CardContent className="space-y-5">
          <MetaGrid>
            <Meta label="Requester">{o.requesterName}</Meta>
            <Meta label="Clock number">
              <span className="tabular" data-testid="detail-clock">{o.requesterClock}</span>
            </Meta>
            <Meta label="Shed">{o.shed ?? <span className="font-normal text-subtle">Not recorded</span>}</Meta>
            <Meta label="Department">{o.department}</Meta>
            <Meta label="Team">{o.team ?? <span className="font-normal text-subtle">Not recorded</span>}</Meta>
            <Meta label="Production line">{o.productionLine}</Meta>
            <Meta label="Boat / hull number">{o.hullReference ?? <span className="font-normal text-subtle">—</span>}</Meta>
            <Meta label="Submitted">
              <SubmittedAt value={o.submittedAt} />
            </Meta>
          </MetaGrid>
          {o.notes && (
            <div className="rounded-lg border border-warn/30 bg-warn-50 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-warn">Instructions from requester</p>
              <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink">{o.notes}</p>
            </div>
          )}
          <div>
            <h3 className="mb-3 text-sm font-semibold text-navy">Cutting items ({o.items.length})</h3>
            <ItemSpecTable items={o.items} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <h3 className="mb-3 text-sm font-semibold text-navy">History (who, when and why)</h3>
          <HistoryList history={o.history} />
        </CardContent>
      </Card>

      <Dialog open={dialog !== null} onOpenChange={(v) => !v && setDialog(null)}>
        {dialog && (
          <DialogContent title={DIALOG_TITLES[dialog]} description={`${o.reference} · ${o.requesterName}. ${DIALOG_HELP[dialog]}`}>
            <div className="space-y-4">
              {(dialog === 'accept' || dialog === 'deadline') && (
                <>
                  {dialog === 'accept' && (
                    <p className="rounded-lg bg-surface px-3 py-2 text-sm text-ink">
                      {o.requestedCompletionAt
                        ? `Requested: ${formatUkDateTime(o.requestedCompletionAt)}. Keep it, or change it if workload or capacity will not allow it.`
                        : `No date requested. Proposed: the standard turnaround of ${reference?.settings.defaultTurnaroundWorkingDays ?? 2} working days (demonstration default).`}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Completion date" htmlFor="dlg-date" error={errors.confirmedCompletion ?? errors.completion}>
                      <Input id="dlg-date" type="date" value={form.date} min={ukDate(new Date())} onChange={(e) => setForm({ ...form, date: e.target.value })} data-testid="dialog-date" />
                    </Field>
                    <Field label="Time (UK)" htmlFor="dlg-time">
                      <Input id="dlg-time" type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} data-testid="dialog-time" />
                    </Field>
                  </div>
                  {dialog === 'accept' && acceptDiffers && (
                    <Field label="Why does this differ from the requested date?" htmlFor="dlg-datereason" error={errors.dateReason} hint="The requester will see this.">
                      <Textarea id="dlg-datereason" rows={2} value={form.dateReason} onChange={(e) => setForm({ ...form, dateReason: e.target.value })} data-testid="dialog-date-reason" />
                    </Field>
                  )}
                  {dialog === 'deadline' && (
                    <Field label="Reason for the change" htmlFor="dlg-reason" error={errors.reason} hint="Recorded in the history and shown to the requester.">
                      <Textarea id="dlg-reason" rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} data-testid="dialog-reason" />
                    </Field>
                  )}
                </>
              )}
              {(dialog === 'hold' || dialog === 'cancel') && (
                <>
                  <Field label="Reason" htmlFor="dlg-reason-select" error={errors.reason}>
                    <Select id="dlg-reason-select" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} data-testid="dialog-reason-select">
                      {(dialog === 'hold' ? HOLD_REASONS : CANCEL_REASONS).map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Message to requester" htmlFor="dlg-note" optional={form.reason !== 'Other'} hint="Shown on their tracking page.">
                    <Textarea id="dlg-note" rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} data-testid="dialog-note" />
                  </Field>
                </>
              )}
              {(dialog === 'approve' || dialog === 'decline' || dialog === 'raise' || dialog === 'lower') && (
                <Field label="Justification" htmlFor="dlg-justification" error={errors.reason} hint="Recorded with your name and the time. The requester and woodmill will see it.">
                  <Textarea id="dlg-justification" rows={3} autoFocus value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} data-testid="dialog-justification" />
                </Field>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="secondary" size="lg" onClick={() => setDialog(null)}>
                  Go back
                </Button>
                <Button
                  size="lg"
                  variant={dialog === 'cancel' || dialog === 'decline' || dialog === 'lower' ? 'dangerSolid' : 'primary'}
                  loading={pending !== null}
                  data-testid="dialog-confirm"
                  onClick={submitDialog}
                >
                  {DIALOG_TITLES[dialog]}
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

const DIALOG_TITLES: Record<Exclude<DialogKind, null>, string> = {
  accept: 'Accept and confirm date',
  hold: 'Put on hold',
  cancel: 'Cancel order',
  collected: 'Mark collected',
  deadline: 'Change completion date',
  approve: 'Approve urgent request',
  decline: 'Decline urgent request',
  raise: 'Raise to Urgent',
  lower: 'Return to Standard'
};

const DIALOG_HELP: Record<Exclude<DialogKind, null>, string> = {
  accept: 'The confirmed date is what the woodmill commits to.',
  hold: 'The order keeps its place and resumes where it stopped.',
  cancel: 'This closes the order and cannot be undone.',
  collected: 'Confirm the requester has picked up the materials.',
  deadline: 'The requester is shown the new date and your reason.',
  approve: 'Approved urgent orders go ahead of standard orders.',
  decline: 'The order stays first come, first served.',
  raise: 'An authorised exception: this order will go ahead of standard orders.',
  lower: 'The order returns to first come, first served.'
};

function Fact({ label, children, testId, warn }: { label: string; children: React.ReactNode; testId?: string; warn?: boolean }) {
  return (
    <div className={cn('bg-white px-4 py-3 sm:px-5', warn && 'bg-warn-50')}>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className={cn('mt-0.5 text-[15px] font-semibold tabular', warn ? 'text-warn' : 'text-ink')} data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

function UrgencyPanel({
  order: o,
  mode,
  own,
  closed,
  pending,
  onAction
}: {
  order: OperatorOrder;
  mode: Mode;
  own: boolean;
  closed: boolean;
  pending: string | null;
  onAction: (kind: 'approve' | 'decline' | 'raise' | 'lower') => void;
}) {
  const u = o.urgency;
  if (!u && mode === 'operator') return null;
  return (
    <div className="space-y-3 border-b border-line px-5 py-4 sm:px-6" data-testid="urgency-panel">
      {u?.requestedReason && (
        <p className="text-sm text-ink">
          <span className="font-semibold text-danger">Urgent requested:</span> {u.requestedReason}
        </p>
      )}
      {u?.status === 'pending' && mode === 'operator' && (
        <p className="text-sm text-muted">Awaiting approval by the requester’s team leader or a manager. Until approved, this order stays first come, first served.</p>
      )}
      {u && u.status !== 'pending' && (
        <p className="text-sm text-ink" data-testid="urgency-decision">
          <span className="font-semibold">
            {u.status === 'approved' ? 'Urgent approved' : u.status === 'declined' ? 'Urgent declined' : 'Returned to Standard'}
          </span>{' '}
          by {u.decidedBy}
          {u.decidedByTitle ? ` (${u.decidedByTitle})` : ''} on {u.decidedAt ? formatUkDateTime(u.decidedAt) : '—'}: “{u.decisionReason}”
        </p>
      )}
      {mode === 'approver' && !closed && (
        own ? (
          <p className="text-sm text-muted">This is your own order — another authorised team leader or manager must decide its priority.</p>
        ) : u?.status === 'pending' ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="xl" onClick={() => onAction('approve')} disabled={pending !== null} data-testid="action-approve">
              <ShieldCheck aria-hidden /> Approve Urgent
            </Button>
            <Button size="xl" variant="danger" onClick={() => onAction('decline')} disabled={pending !== null} data-testid="action-decline">
              <ShieldX aria-hidden /> Decline
            </Button>
          </div>
        ) : o.priority === 'urgent' ? (
          <Button variant="secondary" size="lg" onClick={() => onAction('lower')} disabled={pending !== null} data-testid="action-lower">
            Return to Standard (authorised exception)
          </Button>
        ) : (
          <Button variant="secondary" size="lg" onClick={() => onAction('raise')} disabled={pending !== null} data-testid="action-raise">
            Raise to Urgent (authorised exception)
          </Button>
        )
      )}
    </div>
  );
}

function describeEvent(h: HistoryEntry): React.ReactNode {
  if (h.eventType === 'status') {
    return (
      <>
        <span className="font-semibold">{STATUS_LABELS[h.newStatus]}</span>
        {h.previousStatus && <span className="text-muted"> (from {STATUS_LABELS[h.previousStatus]})</span>}
      </>
    );
  }
  if (h.eventType === 'deadline') {
    return (
      <>
        <span className="font-semibold">Completion date {h.previousStatus !== h.newStatus ? 'confirmed' : 'changed'}</span>
        <span className="text-muted">
          {' '}
          {h.detailFrom ? `${formatUkDateTime(h.detailFrom)} → ` : ''}
          {h.detailTo ? formatUkDateTime(h.detailTo) : ''}
        </span>
      </>
    );
  }
  if (h.eventType === 'priority') {
    return (
      <>
        <span className="font-semibold">Priority: {h.detailTo}</span>
        {h.detailFrom && <span className="text-muted"> (was {h.detailFrom})</span>}
      </>
    );
  }
  if (h.eventType === 'message') return <span className="font-semibold">Message from requester</span>;
  return <span className="font-semibold">System note</span>;
}

export function HistoryList({ history }: { history: HistoryEntry[] }) {
  return (
    <ol className="space-y-3" data-testid="history">
      {[...history].reverse().map((h) => (
        <li key={h.id} className="flex gap-3 text-sm" data-event={h.eventType}>
          <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', h.eventType === 'priority' ? 'bg-danger' : h.eventType === 'deadline' ? 'bg-warn' : 'bg-marine')} aria-hidden />
          <div className="min-w-0">
            <p className="text-ink">{describeEvent(h)}</p>
            <p className="text-xs text-muted tabular">
              {formatUkDateTime(h.changedAt)} · {h.changedBy}
              {h.changedByRole === 'employee' ? ' (requester)' : h.changedByTitle ? ` (${h.changedByTitle})` : h.changedByRole !== 'operator' ? ` (${ROLE_LABELS[h.changedByRole]})` : ''}
            </p>
            {h.comment && (
              <p className="mt-1 rounded-md bg-surface px-2.5 py-1.5 text-ink">
                {h.commentInternal && (
                  <span className="mr-1.5 rounded bg-navy px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Internal</span>
                )}
                {h.comment}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
