import { DISPLAY_TIME_ZONE } from './config';
import { OPEN_STATUSES, type OrderStatus } from './domain';
import type { AppSettings } from './settings';

/**
 * Completion dates, overdue status and waiting time. Pure functions so the rules can be tested
 * and changed in one place. Dates are UK local (Europe/London); instants are stored in UTC.
 */

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

function ukParts(instant: Date) {
  const p = Object.fromEntries(partsFmt.formatToParts(instant).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Converts a UK wall-clock date and time to a UTC instant (handles GMT/BST). */
export function ukLocalToUtc(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const target = Date.UTC(y, m - 1, d, h, mi);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = ukParts(new Date(guess));
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    const diff = shown - target;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

/** UK calendar date (YYYY-MM-DD) of an instant. */
export function ukDate(instant: Date): string {
  const p = ukParts(instant);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

function addCalendarDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday of a calendar date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export function isWorkingDay(date: string, settings: AppSettings): boolean {
  return settings.workingDays.includes(isoWeekday(date)) && !settings.nonWorkingDates.includes(date);
}

/**
 * The proposed completion date when the requester did not ask for one: the given number of
 * working days after the day the order was submitted, at the end of the shift.
 * Example (defaults): submitted Monday 10:00 → Wednesday 16:00; Friday → Tuesday.
 */
export function defaultCompletion(submittedAt: Date, settings: AppSettings): Date {
  let date = ukDate(submittedAt);
  let remaining = settings.defaultTurnaroundWorkingDays;
  let guard = 0;
  while (remaining > 0 && guard++ < 400) {
    date = addCalendarDays(date, 1);
    if (isWorkingDay(date, settings)) remaining--;
  }
  if (settings.defaultTurnaroundWorkingDays === 0) {
    while (!isWorkingDay(date, settings) && guard++ < 400) date = addCalendarDays(date, 1);
  }
  return ukLocalToUtc(date, settings.endOfShift);
}

/** A requested date with an optional time (UK); without a time the end of the shift is used. */
export function requestedCompletion(date: string, time: string | undefined, settings: AppSettings): Date {
  return ukLocalToUtc(date, time || settings.endOfShift);
}

export interface DeadlineFacts {
  status: OrderStatus;
  confirmedCompletionAt: string | null;
}

/**
 * Overdue: an order that is still active and has passed its CONFIRMED completion date and time.
 * Orders the woodmill has not yet confirmed cannot be overdue; their waiting time is tracked instead.
 */
export function isOverdue(order: DeadlineFacts, now: Date, settings: AppSettings): boolean {
  if (!order.confirmedCompletionAt) return false;
  if (!OPEN_STATUSES.includes(order.status)) return false;
  if (order.status === 'on_hold' && !settings.overdueIncludesOnHold) return false;
  return now.getTime() > new Date(order.confirmedCompletionAt).getTime();
}

/** Elapsed time since submission, stopping when the order is collected or cancelled. */
export function waitingMs(submittedAt: string, closedAt: string | null, now: Date): number {
  const end = closedAt ? new Date(closedAt).getTime() : now.getTime();
  return Math.max(0, end - new Date(submittedAt).getTime());
}
