import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleDot,
  Clock3,
  Hammer,
  Inbox,
  type LucideIcon,
  PackageCheck,
  PauseCircle,
  ThumbsUp,
  XCircle
} from 'lucide-react';
import { STATUS_LABELS, type OrderStatus } from '@/lib/domain';
import type { UrgencyInfo } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Status colours are always paired with an icon and a word, so they never rely on colour alone. */
export const STATUS_STYLE: Record<OrderStatus, { icon: LucideIcon; className: string; dot: string }> = {
  submitted: { icon: Inbox, className: 'bg-marine-50 text-marine-700 ring-marine/25', dot: 'bg-marine' },
  accepted: { icon: ThumbsUp, className: 'bg-violet-50 text-violet ring-violet/25', dot: 'bg-violet' },
  in_progress: { icon: Hammer, className: 'bg-navy text-white ring-navy', dot: 'bg-navy' },
  ready: { icon: PackageCheck, className: 'bg-ok-50 text-ok ring-ok/30', dot: 'bg-ok' },
  collected: { icon: CheckCircle2, className: 'bg-surface text-muted ring-line-strong', dot: 'bg-subtle' },
  on_hold: { icon: PauseCircle, className: 'bg-warn-50 text-warn ring-warn/30', dot: 'bg-warn' },
  cancelled: { icon: Ban, className: 'bg-surface text-muted ring-line-strong', dot: 'bg-subtle' }
};

export function StatusBadge({ status, size = 'md', className }: { status: OrderStatus; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const s = STATUS_STYLE[status];
  const Icon = s.icon;
  return (
    <span
      data-status={status}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full font-semibold whitespace-nowrap ring-1 ring-inset',
        size === 'sm' && 'px-2 py-0.5 text-xs [&_svg]:size-3.5',
        size === 'md' && 'px-2.5 py-1 text-[13px] [&_svg]:size-4',
        size === 'lg' && 'px-3.5 py-1.5 text-[15px] [&_svg]:size-[18px]',
        s.className,
        className
      )}
    >
      <Icon aria-hidden />
      {STATUS_LABELS[status]}
    </span>
  );
}

/** Urgent priority, shown only when an authorised person approved it. */
export function UrgentBadge({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md bg-danger px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white [&_svg]:size-3.5', className)}>
      <AlertTriangle aria-hidden />
      Urgent
    </span>
  );
}

/** Urgency request state for orders that are not (yet) urgent. */
export function UrgencyFlag({ urgency }: { urgency: UrgencyInfo | null }) {
  if (!urgency || urgency.status === 'approved') return null;
  const text =
    urgency.status === 'pending' ? 'Urgent requested — awaiting approval' : urgency.status === 'declined' ? 'Urgent declined' : 'Urgent withdrawn';
  return (
    <span
      data-urgency={urgency.status}
      className={cn(
        'inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-xs font-semibold',
        urgency.status === 'pending' ? 'border-danger/50 text-danger' : 'border-line-strong text-muted'
      )}
    >
      {urgency.status === 'pending' ? <CircleDot className="size-3.5" aria-hidden /> : <XCircle className="size-3.5" aria-hidden />}
      {text}
    </span>
  );
}

export function OverdueBadge({ className }: { className?: string }) {
  return (
    <span data-overdue="true" className={cn('inline-flex items-center gap-1 rounded-md bg-warn px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white [&_svg]:size-3.5', className)}>
      <Clock3 aria-hidden />
      Overdue
    </span>
  );
}
