import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '@/server/db';
import {
  changeConfirmedCompletion,
  changeStatusAsOperator,
  createOrder,
  decideUrgentRequest,
  getOrderById,
  getStatusCounts,
  getTrackedOrder,
  listOrders,
  requesterAction,
  setPriorityException
} from '@/server/orders';
import { addListItem, addScope, getReferenceData, getSettings, listApprovers, removeScope, updateSettings } from '@/server/org';
import { resetDemoData } from '@/server/seed';
import { defaultCompletion } from '@/lib/deadlines';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import type { SignedInUser } from '@/lib/types';
import { as, CLOCK, daysFromToday, freshDatabase, key, parseOrder, sampleOrder } from '../helpers';

let db: Database;
const people: Record<keyof typeof CLOCK, SignedInUser> = {} as never;

beforeAll(async () => {
  db = await freshDatabase();
  for (const [name, clock] of Object.entries(CLOCK)) people[name as keyof typeof CLOCK] = await as(db, clock);
});
afterAll(async () => db?.close());

async function submit(overrides = {}) {
  return createOrder(db, parseOrder(sampleOrder(overrides)), key());
}
async function idOf(reference: string) {
  return (await listOrders(db, people.operator, { search: reference }))[0].id;
}
const expectStatus = (p: Promise<unknown>, status: number) => expect(p).rejects.toMatchObject({ status });

describe('seeded demonstration data (all fictional)', () => {
  it('has orders in every one of the seven statuses, including overdue and awaiting approval', async () => {
    const orders = await listOrders(db, people.operator);
    expect(orders).toHaveLength(10);
    expect(new Set(orders.map((o) => o.status))).toEqual(
      new Set(['submitted', 'accepted', 'in_progress', 'ready', 'collected', 'on_hold', 'cancelled'])
    );
    const counts = await getStatusCounts(db, people.operator);
    expect(counts.overdue).toBeGreaterThanOrEqual(1);
    expect(counts.awaitingApproval).toBe(1);
    expect(orders.find((o) => o.status === 'on_hold')!.statusReason).toBe('Awaiting information');
    expect(orders.find((o) => o.status === 'cancelled')!.statusReason).toBe('Rejected by woodmill');
  });
});

describe('creating orders', () => {
  it('saves shed, department, team, boat number and items, with a server timestamp', async () => {
    const before = Date.now();
    const { order, created } = await submit({ hullReference: 'M68-DEMO-30' });
    expect(created).toBe(true);
    expect(new Date(order.submittedAt).getTime()).toBeGreaterThanOrEqual(before - 5000);
    const tracked = (await getTrackedOrder(db, order.trackingToken))!;
    expect(tracked).toMatchObject({ shed: 'Shed 2', department: 'Interior Joinery', team: 'Interiors Team A', hullReference: 'M68-DEMO-30', status: 'submitted', priority: 'normal' });
    expect(tracked.items).toHaveLength(2);
    expect(tracked.confirmedCompletionAt).toBeNull();
  });

  it('keeps the requested completion date separate from any confirmed date', async () => {
    const { order } = await submit({ dateRequired: daysFromToday(10), timeRequired: '11:30' });
    const tracked = (await getTrackedOrder(db, order.trackingToken))!;
    expect(tracked.requestedCompletionAt).not.toBeNull();
    expect(tracked.confirmedCompletionAt).toBeNull();
  });

  it('rejects an unknown or switched-off shed', async () => {
    await expectStatus(createOrder(db, parseOrder(sampleOrder({ shedId: 999 })), key()), 422);
  });

  it('prevents duplicates: a repeated submission returns the original order', async () => {
    const k = key();
    const data = parseOrder(sampleOrder());
    const [a, b] = await Promise.all([createOrder(db, data, k), createOrder(db, data, k)]);
    expect(a.order.reference).toBe(b.order.reference);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
  });

  it('handles 80 simultaneous submissions with unique, sequential references', async () => {
    const results = await Promise.all(Array.from({ length: 80 }, () => submit()));
    const numbers = results.map((r) => Number(r.order.reference.slice(-4))).sort((x, y) => x - y);
    expect(new Set(numbers).size).toBe(80);
    expect(numbers[79] - numbers[0]).toBe(79);
  });
});

describe('permissions are enforced by the server, not the screen', () => {
  it('refuses anyone not signed in', async () => {
    await expectStatus(listOrders(db, null), 403);
  });

  it('stops employees and administrators from processing or approving orders', async () => {
    const { order } = await submit({ requestedPriority: 'urgent', urgentReason: 'Needed for fit-out today' });
    const id = await idOf(order.reference);
    await expectStatus(listOrders(db, people.alex), 403);
    await expectStatus(changeStatusAsOperator(db, people.alex, id, { status: 'accepted', expectedStatus: 'submitted' }), 403);
    await expectStatus(decideUrgentRequest(db, people.alex, id, { decision: 'approved', reason: 'Approve my own' }), 403);
    await expectStatus(changeStatusAsOperator(db, people.robin, id, { status: 'accepted', expectedStatus: 'submitted' }), 403);
  });

  it('stops the woodmill from changing priority, and approvers from moving the workflow', async () => {
    const { order } = await submit({ requestedPriority: 'urgent', urgentReason: 'Needed for fit-out today' });
    const id = await idOf(order.reference);
    await expectStatus(decideUrgentRequest(db, people.operator, id, { decision: 'approved', reason: 'Jumping the queue' }), 403);
    await expectStatus(setPriorityException(db, people.operator, id, { priority: 'urgent', reason: 'Jumping the queue' }), 403);
    await expectStatus(changeStatusAsOperator(db, people.jamie, id, { status: 'accepted', expectedStatus: 'submitted' }), 403);
  });

  it('shows team leaders only the orders in their approval areas', async () => {
    const jamie = await listOrders(db, people.jamie);
    expect(jamie.length).toBeGreaterThan(0);
    expect(jamie.every((o) => o.shed === 'Shed 2')).toBe(true);
    const shed1 = (await listOrders(db, people.operator)).find((o) => o.shed === 'Shed 1')!;
    expect(await getOrderById(db, people.jamie, shed1.id)).toBeNull();
    expect((await listOrders(db, people.ellis)).length).toBe((await listOrders(db, people.operator)).length);
  });

  it('keeps configuration changes to administrators', async () => {
    await expectStatus(updateSettings(db, people.ellis, DEFAULT_SETTINGS), 403);
    await expectStatus(listApprovers(db, people.operator), 403);
    await expectStatus(addListItem(db, people.jamie, 'sheds', 'Shed 9'), 403);
  });
});

describe('urgent requests: approval routing', () => {
  it('routes to the requester’s own team leader or an authorised manager only', async () => {
    const { order } = await submit({ requestedPriority: 'urgent', urgentReason: 'Line will stop without it' });
    const id = await idOf(order.reference);
    // Alex: Shed 2, Interior Joinery, Interiors Team A
    await expectStatus(decideUrgentRequest(db, people.rowan, id, { decision: 'approved', reason: 'Approving' }), 403); // Deck dept only
    await expectStatus(decideUrgentRequest(db, people.casey, id, { decision: 'approved', reason: 'Approving' }), 403); // Systems Team only
    await expectStatus(decideUrgentRequest(db, people.dana, id, { decision: 'approved', reason: 'Approving' }), 403); // Sheds 1 and 3 only
    const approved = await decideUrgentRequest(db, people.jamie, id, { decision: 'approved', reason: 'Fit-out stage blocked without it.' });
    expect(approved.priority).toBe('urgent');
    expect(approved.urgency).toMatchObject({ status: 'approved', decidedBy: 'Jamie Clarke', decisionReason: 'Fit-out stage blocked without it.' });
    expect(approved.urgency!.decidedAt).toBeTruthy();
    const event = approved.history.find((h) => h.eventType === 'priority' && h.detailTo === 'Urgent approved')!;
    expect(event).toMatchObject({ changedBy: 'Jamie Clarke', comment: 'Fit-out stage blocked without it.' });
  });

  it('lets a manager with all areas approve, and rejects a second decision', async () => {
    const { order } = await submit({ requestedPriority: 'urgent', urgentReason: 'Line will stop without it' });
    const id = await idOf(order.reference);
    await decideUrgentRequest(db, people.ellis, id, { decision: 'declined', reason: 'Standard turnaround is sufficient.' });
    await expectStatus(decideUrgentRequest(db, people.jamie, id, { decision: 'approved', reason: 'Changed my mind' }), 409);
    const o = (await getOrderById(db, people.operator, id))!;
    expect(o).toMatchObject({ priority: 'normal', urgency: { status: 'declined', decidedBy: 'Ellis Grant' } });
  });

  it('prevents anyone approving their own urgent request — in the service and in the database', async () => {
    // Jamie (team leader for Shed 2) places an urgent order for Shed 2 under their own clock number.
    const { order } = await submit({ clockNumber: CLOCK.jamie, employeeName: 'Jamie Clarke', requestedPriority: 'urgent', urgentReason: 'Need it now' });
    const id = await idOf(order.reference);
    await expectStatus(decideUrgentRequest(db, people.jamie, id, { decision: 'approved', reason: 'Approving my own' }), 403);
    await expectStatus(setPriorityException(db, people.jamie, id, { priority: 'urgent', reason: 'Approving my own' }), 403);
    const ok = await decideUrgentRequest(db, people.ellis, id, { decision: 'approved', reason: 'Approved by operations manager.' });
    expect(ok.priority).toBe('urgent');
  });

  it('requires a justification', async () => {
    const { order } = await submit({ requestedPriority: 'urgent', urgentReason: 'Line will stop without it' });
    await expectStatus(decideUrgentRequest(db, people.jamie, await idOf(order.reference), { decision: 'approved', reason: 'ok' }), 422);
  });

  it('keeps first come, first served: only approved urgent orders move ahead', async () => {
    const queue = await listOrders(db, people.operator, { status: ['submitted', 'accepted', 'in_progress', 'on_hold'] });
    const firstStandard = queue.findIndex((o) => o.priority === 'normal');
    expect(queue.slice(0, firstStandard).every((o) => o.priority === 'urgent' && o.urgency?.status === 'approved')).toBe(true);
    const standard = queue.slice(firstStandard);
    expect(standard.every((o) => o.priority === 'normal')).toBe(true);
    for (let i = 1; i < standard.length; i++) expect(standard[i].submittedAt >= standard[i - 1].submittedAt).toBe(true);
    // A pending (unapproved) urgent request does not jump the queue.
    expect(standard.some((o) => o.urgency?.status === 'pending')).toBe(true);
  });

  it('allows an authorised exception and its reversal, both recorded with a justification', async () => {
    const { order } = await submit({ clockNumber: CLOCK.priya, employeeName: 'Priya Shah', shedId: 1, departmentId: 3 });
    const id = await idOf(order.reference);
    await expectStatus(setPriorityException(db, people.jamie, id, { priority: 'urgent', reason: 'Not my area' }), 403);
    const up = await setPriorityException(db, people.dana, id, { priority: 'urgent', reason: 'Sea trial date brought forward.' });
    expect(up).toMatchObject({ priority: 'urgent', urgency: { status: 'approved', decidedBy: 'Dana Whitfield' } });
    const down = await setPriorityException(db, people.dana, id, { priority: 'normal', reason: 'Sea trial moved back again.' });
    expect(down).toMatchObject({ priority: 'normal', urgency: { status: 'revoked' } });
    expect(down.history.filter((h) => h.eventType === 'priority').map((h) => h.detailTo)).toEqual(['Urgent (authorised exception)', 'Standard']);
  });

  it('follows approval areas set by an administrator (not hard-coded)', async () => {
    const { order } = await submit({ requestedPriority: 'urgent', urgentReason: 'Line will stop without it' });
    const id = await idOf(order.reference);
    await expectStatus(decideUrgentRequest(db, people.casey, id, { decision: 'approved', reason: 'Approving' }), 403);
    const ref = await getReferenceData(db);
    const shed2 = ref.sheds.find((s) => s.name === 'Shed 2')!.id;
    await addScope(db, people.robin, { userId: people.casey.id, type: 'shed', areaId: shed2 });
    await decideUrgentRequest(db, people.casey, id, { decision: 'approved', reason: 'Covering for Jamie today.' });
    const casey = (await listApprovers(db, people.robin)).find((p) => p.name === 'Casey Lee')!;
    await removeScope(db, people.robin, casey.scopes.find((s) => s.type === 'shed')!.id);
    expect((await listApprovers(db, people.robin)).find((p) => p.name === 'Casey Lee')!.scopes.every((s) => s.type !== 'shed')).toBe(true);
  });
});

describe('completion dates', () => {
  it('confirms the configurable default (2 working days) when nothing was requested', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    const accepted = await changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted' });
    expect(accepted.confirmedCompletionAt).toBe(defaultCompletion(new Date(order.submittedAt), DEFAULT_SETTINGS).toISOString());
    expect(accepted.history.at(-1)).toMatchObject({ eventType: 'deadline', comment: 'Completion date confirmed by the woodmill.' });
  });

  it('requires a reason when the woodmill confirms a different date from the one requested, and tells the requester', async () => {
    const { order } = await submit({ dateRequired: daysFromToday(3) });
    const id = await idOf(order.reference);
    const later = { date: daysFromToday(6), time: '15:00' };
    await expectStatus(changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted', confirmedCompletion: later }), 422);
    await changeStatusAsOperator(db, people.operator, id, {
      status: 'accepted', expectedStatus: 'submitted', confirmedCompletion: later, dateReason: 'Saw fully booked until next week.'
    });
    const tracked = (await getTrackedOrder(db, order.trackingToken))!;
    expect(tracked.requestedCompletionAt).not.toBe(tracked.confirmedCompletionAt);
    const notice = tracked.history.find((h) => h.eventType === 'deadline')!;
    expect(notice).toMatchObject({ comment: 'Saw fully booked until next week.', detailFrom: tracked.requestedCompletionAt, detailTo: tracked.confirmedCompletionAt });
  });

  it('records every later change with the reason, and refuses stale or past dates', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    const accepted = await changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted' });
    const first = accepted.confirmedCompletionAt;
    await expectStatus(changeConfirmedCompletion(db, people.operator, id, { completion: { date: daysFromToday(8), time: '12:00' }, reason: 'x', expectedConfirmedAt: first }), 422);
    await expectStatus(changeConfirmedCompletion(db, people.operator, id, { completion: { date: daysFromToday(-2), time: '12:00' }, reason: 'Moved back', expectedConfirmedAt: first }), 422);
    await expectStatus(changeConfirmedCompletion(db, people.jamie, id, { completion: { date: daysFromToday(8), time: '12:00' }, reason: 'Not mine to move', expectedConfirmedAt: first }), 403);
    const changed = await changeConfirmedCompletion(db, people.operator, id, { completion: { date: daysFromToday(8), time: '12:00' }, reason: 'Material delivery delayed.', expectedConfirmedAt: first });
    await expectStatus(changeConfirmedCompletion(db, people.operator, id, { completion: { date: daysFromToday(9), time: '12:00' }, reason: 'Second change', expectedConfirmedAt: first }), 409);
    const event = changed.history.filter((h) => h.eventType === 'deadline').at(-1)!;
    expect(event).toMatchObject({ comment: 'Material delivery delayed.', detailFrom: first, detailTo: changed.confirmedCompletionAt, changedBy: 'Sam Morgan' });
  });

  it('marks an order overdue once it passes its confirmed date and time', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    const accepted = await changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted' });
    expect(accepted.overdue).toBe(false);
    const later = new Date(new Date(accepted.confirmedCompletionAt!).getTime() + 60_000);
    expect((await getOrderById(db, people.operator, id, later))!.overdue).toBe(true);
  });

  it('uses the administrator’s turnaround setting', async () => {
    await updateSettings(db, people.robin, { ...DEFAULT_SETTINGS, defaultTurnaroundWorkingDays: 5 });
    const { order } = await submit();
    const accepted = await changeStatusAsOperator(db, people.operator, await idOf(order.reference), { status: 'accepted', expectedStatus: 'submitted' });
    expect(accepted.confirmedCompletionAt).toBe(defaultCompletion(new Date(order.submittedAt), { ...DEFAULT_SETTINGS, defaultTurnaroundWorkingDays: 5 }).toISOString());
    expect((await getSettings(db)).defaultTurnaroundWorkingDays).toBe(5);
    await updateSettings(db, people.robin, DEFAULT_SETTINGS);
  });
});

describe('seven-stage workflow with a complete audit history', () => {
  it('records who changed each status, when, and why', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    const steps = [['accepted', 'submitted'], ['in_progress', 'accepted'], ['ready', 'in_progress'], ['collected', 'ready']] as const;
    let o;
    for (const [to, from] of steps) o = await changeStatusAsOperator(db, people.operator, id, { status: to, expectedStatus: from });
    const statusEvents = o!.history.filter((h) => h.eventType === 'status');
    expect(statusEvents.map((h) => h.newStatus)).toEqual(['submitted', 'accepted', 'in_progress', 'ready', 'collected']);
    expect(statusEvents.slice(1).every((h) => h.changedBy === 'Sam Morgan' && !!h.changedAt)).toBe(true);
    expect(o!.closedAt).not.toBeNull();
  });

  it('requires a reason for On Hold and resumes only to where the order stopped', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    await changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted' });
    await changeStatusAsOperator(db, people.operator, id, { status: 'in_progress', expectedStatus: 'accepted' });
    await expectStatus(changeStatusAsOperator(db, people.operator, id, { status: 'on_hold', expectedStatus: 'in_progress' }), 422);
    const held = await changeStatusAsOperator(db, people.operator, id, { status: 'on_hold', expectedStatus: 'in_progress', reason: 'Awaiting material' });
    expect(held).toMatchObject({ status: 'on_hold', holdFromStatus: 'in_progress', statusReason: 'Awaiting material' });
    await expectStatus(changeStatusAsOperator(db, people.operator, id, { status: 'ready', expectedStatus: 'on_hold' }), 422);
    const resumed = await changeStatusAsOperator(db, people.operator, id, { status: 'in_progress', expectedStatus: 'on_hold' });
    expect(resumed).toMatchObject({ status: 'in_progress', holdFromStatus: null, statusReason: null });
  });

  it('cancels with a reason such as Rejected by woodmill', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    await expectStatus(changeStatusAsOperator(db, people.operator, id, { status: 'cancelled', expectedStatus: 'submitted' }), 422);
    const c = await changeStatusAsOperator(db, people.operator, id, { status: 'cancelled', expectedStatus: 'submitted', reason: 'Rejected by woodmill', comment: 'Material not stocked.' });
    expect(c).toMatchObject({ status: 'cancelled', statusReason: 'Rejected by woodmill' });
    expect((await getTrackedOrder(db, order.trackingToken))!.history.at(-1)!.comment).toBe('Rejected by woodmill — Material not stocked.');
  });

  it('detects conflicting updates from two devices', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    await changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted' });
    await expectStatus(changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted' }), 409);
  });

  it('lets the requester answer a hold and cancel only before acceptance', async () => {
    const a = await submit();
    const idA = await idOf(a.order.reference);
    await changeStatusAsOperator(db, people.operator, idA, { status: 'on_hold', expectedStatus: 'submitted', reason: 'Awaiting information', comment: 'Is 800 mm the finished length?' });
    const replied = await requesterAction(db, a.order.trackingToken, { type: 'reply', message: 'Yes, finished length.' });
    expect(replied.history.at(-1)).toMatchObject({ eventType: 'message', comment: 'Yes, finished length.' });
    expect((await requesterAction(db, a.order.trackingToken, { type: 'cancel' })).status).toBe('cancelled');

    const b = await submit();
    await changeStatusAsOperator(db, people.operator, await idOf(b.order.reference), { status: 'accepted', expectedStatus: 'submitted' });
    await expectStatus(requesterAction(db, b.order.trackingToken, { type: 'cancel' }), 422);
  });

  it('hides internal notes and woodmill staff names from the requester', async () => {
    const { order } = await submit();
    const id = await idOf(order.reference);
    await changeStatusAsOperator(db, people.operator, id, { status: 'accepted', expectedStatus: 'submitted', comment: 'Internal: use offcut stock', commentInternal: true });
    const tracked = JSON.stringify(await getTrackedOrder(db, order.trackingToken));
    expect(tracked).not.toContain('offcut');
    expect(tracked).not.toContain('Sam Morgan');
    expect(tracked).not.toContain(order.trackingToken);
  });
});

describe('demo reset', () => {
  it('restores the original fictional data and settings', async () => {
    await updateSettings(db, people.robin, { ...DEFAULT_SETTINGS, defaultTurnaroundWorkingDays: 4 });
    await resetDemoData(db);
    const operator = await as(db, CLOCK.operator);
    expect(await listOrders(db, operator)).toHaveLength(10);
    expect((await getSettings(db)).defaultTurnaroundWorkingDays).toBe(2);
    const { order } = await submit();
    expect(order.reference.endsWith('0019')).toBe(true);
  });
});
