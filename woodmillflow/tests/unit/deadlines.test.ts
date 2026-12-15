import { describe, expect, it } from 'vitest';
import { defaultCompletion, isOverdue, isWorkingDay, requestedCompletion, ukLocalToUtc, waitingMs } from '@/lib/deadlines';
import { DEFAULT_SETTINGS, resolveSettings, type AppSettings } from '@/lib/settings';
import { formatUkDateTime } from '@/lib/format';

const S = DEFAULT_SETTINGS;

describe('UK local time conversion', () => {
  it('handles British Summer Time and GMT', () => {
    expect(ukLocalToUtc('2026-07-01', '16:00').toISOString()).toBe('2026-07-01T15:00:00.000Z');
    expect(ukLocalToUtc('2026-12-01', '16:00').toISOString()).toBe('2026-12-01T16:00:00.000Z');
  });
});

describe('default completion date (configurable, demonstration default 2 working days)', () => {
  it('Monday morning → Wednesday at end of shift', () => {
    const at = defaultCompletion(new Date('2026-12-14T10:00:00Z'), S); // Mon 14 Dec
    expect(formatUkDateTime(at)).toBe('16/12/2026 16:00');
  });
  it('skips the weekend: Friday → Tuesday', () => {
    const at = defaultCompletion(new Date('2026-12-11T10:00:00Z'), S); // Fri 11 Dec
    expect(formatUkDateTime(at)).toBe('15/12/2026 16:00');
  });
  it('skips configured non-working dates such as bank holidays', () => {
    const settings: AppSettings = { ...S, nonWorkingDates: ['2026-12-25', '2026-12-28'] };
    const at = defaultCompletion(new Date('2026-12-24T09:00:00Z'), settings); // Thu 24 Dec
    // Fri 25 (holiday), Sat, Sun, Mon 28 (holiday) skipped → Tue 29, Wed 30
    expect(formatUkDateTime(at)).toBe('30/12/2026 16:00');
  });
  it('uses the configured turnaround and end-of-shift time', () => {
    const at = defaultCompletion(new Date('2026-12-14T10:00:00Z'), { ...S, defaultTurnaroundWorkingDays: 5, endOfShift: '15:30' });
    expect(formatUkDateTime(at)).toBe('21/12/2026 15:30');
  });
  it('knows which days are working days', () => {
    expect(isWorkingDay('2026-12-12', S)).toBe(false); // Saturday
    expect(isWorkingDay('2026-12-14', S)).toBe(true);
  });
});

describe('requested completion date', () => {
  it('uses the end of shift when no time is given', () => {
    expect(formatUkDateTime(requestedCompletion('2026-12-17', undefined, S))).toBe('17/12/2026 16:00');
    expect(formatUkDateTime(requestedCompletion('2026-12-17', '11:30', S))).toBe('17/12/2026 11:30');
  });
});

describe('overdue rule', () => {
  const now = new Date('2026-12-16T17:00:00Z');
  const past = '2026-12-16T16:00:00.000Z';
  const future = '2026-12-17T16:00:00.000Z';
  it('is overdue only when active and past the confirmed date and time', () => {
    expect(isOverdue({ status: 'in_progress', confirmedCompletionAt: past }, now, S)).toBe(true);
    expect(isOverdue({ status: 'in_progress', confirmedCompletionAt: future }, now, S)).toBe(false);
    expect(isOverdue({ status: 'collected', confirmedCompletionAt: past }, now, S)).toBe(false);
    expect(isOverdue({ status: 'cancelled', confirmedCompletionAt: past }, now, S)).toBe(false);
  });
  it('is never overdue before the woodmill confirms a date', () => {
    expect(isOverdue({ status: 'submitted', confirmedCompletionAt: null }, now, S)).toBe(false);
  });
  it('lets the On Hold rule be configured', () => {
    expect(isOverdue({ status: 'on_hold', confirmedCompletionAt: past }, now, S)).toBe(true);
    expect(isOverdue({ status: 'on_hold', confirmedCompletionAt: past }, now, { ...S, overdueIncludesOnHold: false })).toBe(false);
  });
});

describe('waiting time', () => {
  it('runs from submission until the order is closed', () => {
    expect(waitingMs('2026-12-16T09:00:00Z', null, new Date('2026-12-16T10:30:00Z'))).toBe(90 * 60000);
    expect(waitingMs('2026-12-16T09:00:00Z', '2026-12-16T09:45:00Z', new Date('2026-12-20T00:00:00Z'))).toBe(45 * 60000);
  });
});

describe('settings', () => {
  it('falls back to defaults for missing or invalid values', () => {
    expect(resolveSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(resolveSettings({ defaultTurnaroundWorkingDays: 3 }).defaultTurnaroundWorkingDays).toBe(3);
    expect(resolveSettings({ endOfShift: '25:99' })).toEqual(DEFAULT_SETTINGS);
  });
});
