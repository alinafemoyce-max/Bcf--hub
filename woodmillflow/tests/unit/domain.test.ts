import { describe, expect, it } from 'vitest';
import {
  allowedTransitions,
  CANCEL_REASONS,
  canTransition,
  HOLD_REASONS,
  HOLDABLE_STATUSES,
  MAIN_PATH,
  ORDER_STATUSES,
  REASON_REQUIRED,
  roleCan,
  TERMINAL_STATUSES
} from '@/lib/domain';
import { formatCalendarDate, formatUkDate, formatUkDateTime, formatUkTime, ukCalendarDate } from '@/lib/format';

describe('status transitions (seven-stage workflow)', () => {
  it('allows the woodmill to follow the main path step by step', () => {
    for (let i = 0; i < MAIN_PATH.length - 1; i++) {
      expect(canTransition(MAIN_PATH[i], MAIN_PATH[i + 1], 'operator')).toBe(true);
    }
  });
  it('does not allow skipping steps or going backwards', () => {
    expect(canTransition('submitted', 'in_progress', 'operator')).toBe(false);
    expect(canTransition('submitted', 'ready', 'operator')).toBe(false);
    expect(canTransition('accepted', 'collected', 'operator')).toBe(false);
    expect(canTransition('ready', 'in_progress', 'operator')).toBe(false);
    expect(canTransition('in_progress', 'accepted', 'operator')).toBe(false);
  });
  it('lets the woodmill put active work on hold and resume it only to where it stopped', () => {
    for (const s of HOLDABLE_STATUSES) expect(canTransition(s, 'on_hold', 'operator')).toBe(true);
    expect(canTransition('ready', 'on_hold', 'operator')).toBe(false);
    expect(canTransition('on_hold', 'in_progress', 'operator', { holdFrom: 'in_progress' })).toBe(true);
    expect(canTransition('on_hold', 'ready', 'operator', { holdFrom: 'in_progress' })).toBe(false);
    expect(canTransition('on_hold', 'accepted', 'operator', { holdFrom: 'in_progress' })).toBe(false);
    expect(canTransition('on_hold', 'in_progress', 'requester', { holdFrom: 'in_progress' })).toBe(false);
  });
  it('treats Collected and Cancelled as final', () => {
    for (const s of TERMINAL_STATUSES) {
      expect(allowedTransitions(s, 'operator')).toEqual([]);
      expect(allowedTransitions(s, 'requester')).toEqual([]);
    }
  });
  it('limits requesters to cancelling before the woodmill accepts', () => {
    expect(allowedTransitions('submitted', 'requester')).toEqual(['cancelled']);
    expect(canTransition('on_hold', 'cancelled', 'requester', { holdFrom: 'submitted' })).toBe(true);
    expect(canTransition('on_hold', 'cancelled', 'requester', { holdFrom: 'accepted' })).toBe(false);
    for (const s of ['accepted', 'in_progress', 'ready'] as const) expect(allowedTransitions(s, 'requester')).toEqual([]);
    expect(canTransition('submitted', 'accepted', 'requester')).toBe(false);
  });
  it('requires a reason for On Hold and Cancelled', () => {
    expect(REASON_REQUIRED.sort()).toEqual(['cancelled', 'on_hold']);
    expect(HOLD_REASONS).toContain('Awaiting information');
    expect(CANCEL_REASONS).toContain('Rejected by woodmill');
  });
  it('has exactly the seven agreed statuses', () => {
    expect([...ORDER_STATUSES]).toEqual(['submitted', 'accepted', 'in_progress', 'ready', 'collected', 'on_hold', 'cancelled']);
  });
});

describe('role capabilities', () => {
  it('gives each role only its own powers', () => {
    expect(roleCan('operator', 'orders.process')).toBe(true);
    expect(roleCan('operator', 'priority.approve')).toBe(false);
    expect(roleCan('team_leader', 'priority.approve')).toBe(true);
    expect(roleCan('team_leader', 'orders.process')).toBe(false);
    expect(roleCan('manager', 'priority.approve')).toBe(true);
    expect(roleCan('employee', 'priority.approve')).toBe(false);
    expect(roleCan('admin', 'settings.manage')).toBe(true);
    expect(roleCan('admin', 'orders.process')).toBe(false);
  });
});

describe('UK date and time formatting', () => {
  it('formats dates as DD/MM/YYYY and times as 24-hour HH:mm', () => {
    expect(formatUkDate('2026-01-05T09:07:00Z')).toBe('05/01/2026');
    expect(formatUkTime('2026-01-05T21:07:00Z')).toBe('21:07');
  });
  it('converts UTC to British Summer Time', () => {
    // 12 October 2026 is BST (UTC+1)
    expect(formatUkDateTime('2026-10-12T09:42:00Z')).toBe('12/10/2026 10:42');
    expect(formatUkDateTime('2026-10-12T23:30:00Z')).toBe('13/10/2026 00:30');
  });
  it('uses GMT after the clocks go back', () => {
    // Clocks go back at 01:00 UTC on 25 October 2026
    expect(formatUkTime('2026-10-25T00:30:00Z')).toBe('01:30');
    expect(formatUkTime('2026-10-25T01:30:00Z')).toBe('01:30');
    expect(formatUkTime('2026-12-01T10:42:00Z')).toBe('10:42');
  });
  it('gives the UK calendar date for "today" comparisons', () => {
    expect(ukCalendarDate('2026-10-12T23:30:00Z')).toBe('2026-10-13');
    expect(ukCalendarDate('2026-12-31T23:30:00Z')).toBe('2026-12-31');
  });
  it('formats stored calendar dates without time-zone shifts', () => {
    expect(formatCalendarDate('2026-10-15')).toBe('15/10/2026');
  });
});
