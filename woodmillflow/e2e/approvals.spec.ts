import { expect, request as pwRequest, test, type APIRequestContext } from '@playwright/test';
import { fillItem, newLaptop, newPhone, signInAs } from './helpers';

/* Phase 2: approval routing, permissions at the API, deadlines, holds — across separate browser sessions. */

const pin = () => (process.env.E2E_DATABASE_URL ? (process.env.E2E_RESET_PIN ?? 'e2e-pin') : undefined);

test.beforeAll(async ({ request }) => {
  const res = await request.post('/api/demo/reset', { data: { confirm: 'RESET', pin: pin() } });
  expect(res.ok()).toBeTruthy();
});

function inDays(days: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** An API session signed in (simulated) as a named demo identity; null = not signed in. */
async function apiAs(baseURL: string, name: string | null): Promise<APIRequestContext> {
  const ctx = await pwRequest.newContext({ baseURL });
  if (name) {
    const me = await (await ctx.get('/api/me')).json();
    const id = (me.identities as { id: string; name: string }[]).find((i) => i.name === name)!.id;
    expect((await ctx.post('/api/demo/identity', { data: { userId: id } })).ok()).toBeTruthy();
  }
  return ctx;
}

test('urgent request: routed to the requester’s team leader, then prioritised, dated and tracked', async ({ browser }) => {
  const phone = await newPhone(browser);
  const leader = await newLaptop(browser);
  const mill = await newLaptop(browser);

  // Employee (Alex Taylor, Shed 2) requests urgent work with a requested date and time.
  await phone.goto('/');
  await phone.getByTestId('enter-employee').click();
  await expect(phone).toHaveURL(/\/request$/);
  await phone.getByTestId('use-demo-profile').click();
  await phone.getByLabel('Date needed').fill(inDays(5));
  await phone.locator('#timeRequired').fill('11:30');
  await phone.getByRole('radio', { name: 'Urgent', exact: true }).click();
  await phone.getByLabel('Why is this urgent?').fill('Deck locker fit-out stops without these panels.');
  await fillItem(phone, 0, { category: 'Plywood', description: 'Marine plywood', thickness: '12', length: '900', width: '450', quantity: '4' });
  await phone.getByTestId('review-request').click();
  await expect(phone.getByText('Urgent — needs approval')).toBeVisible();
  await phone.getByTestId('submit-request').click();
  const reference = (await phone.getByTestId('order-reference').innerText()).trim();
  await phone.getByTestId('track-request').click();
  await expect(phone.getByTestId('tracking-priority')).toHaveText('Standard');
  await expect(phone.getByText('Urgent requested — awaiting approval by your team leader or a manager')).toBeVisible();

  // A team leader for a different area cannot see it.
  await signInAs(leader, 'Rowan Patel');
  await leader.goto('/approvals');
  await expect(leader.getByText(/orders? · approved urgent first/)).toBeVisible(); // list has loaded
  await expect(leader.locator(`[data-testid="queue-item"][data-reference="${reference}"]`)).toHaveCount(0);

  // The requester's own team leader (Shed 2) approves it, with a justification.
  await signInAs(leader, 'Jamie Clarke');
  await leader.goto('/approvals');
  const card = leader.locator(`[data-testid="queue-item"][data-reference="${reference}"]`);
  await expect(card).toBeVisible();
  await card.getByRole('button').click();
  const detail = leader.getByTestId('order-detail');
  await expect(detail.getByTestId('detail-reference')).toHaveText(reference);
  await expect(detail.getByTestId('operator-actions')).toHaveCount(0); // approvers cannot move the workflow
  await detail.getByTestId('action-approve').click();
  await leader.getByTestId('dialog-confirm').click();
  await expect(leader.getByText('Give a short justification')).toBeVisible(); // justification is mandatory
  await leader.getByTestId('dialog-justification').fill('Fit-out stage blocked; approved as an exception.');
  await leader.getByTestId('dialog-confirm').click();
  await expect(detail).toHaveAttribute('data-priority', 'urgent');
  await expect(detail.getByTestId('urgency-decision')).toContainText('Urgent approved by Jamie Clarke');

  // The woodmill sees it ahead of standard orders, and cannot change priority itself.
  await signInAs(mill, 'Sam Morgan');
  await mill.goto('/operator');
  const items = mill.getByTestId('queue-item');
  await expect(items.first()).toBeVisible();
  const priorities = await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-priority')));
  const refs = await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-reference')));
  const at = refs.indexOf(reference);
  expect(at).toBeGreaterThanOrEqual(0);
  expect(priorities.slice(0, at + 1).every((p) => p === 'urgent')).toBe(true);
  await mill.locator(`[data-testid="queue-item"][data-reference="${reference}"]`).getByRole('button').click();
  const op = mill.getByTestId('order-detail');
  await expect(op.getByTestId('action-raise')).toHaveCount(0);
  await expect(op.getByTestId('action-approve')).toHaveCount(0);

  // Accepting: the woodmill amends the requested date, which requires a reason.
  await op.getByTestId('action-accepted').click();
  await mill.getByTestId('dialog-date').fill(inDays(7));
  await mill.getByTestId('dialog-time').fill('15:00');
  await mill.getByTestId('dialog-confirm').click();
  await expect(mill.getByText('Explain why the date differs from the request')).toBeVisible();
  await mill.getByTestId('dialog-date-reason').fill('Panel saw booked for the Purbeck 74 run until then.');
  await mill.getByTestId('dialog-confirm').click();
  await expect(op).toHaveAttribute('data-order-status', 'accepted');

  // The requester is told: new date, reason, and who approved the urgency.
  await expect(phone.getByTestId('date-change-banner')).toContainText('Panel saw booked', { timeout: 15_000 });
  await expect(phone.getByTestId('tracking-priority')).toHaveText('Urgent');
  await expect(phone.getByText('Urgent approved by Jamie Clarke')).toBeVisible();

  // A later date change is recorded with its reason and shown to the requester.
  await op.getByTestId('action-deadline').click();
  await mill.getByTestId('dialog-date').fill(inDays(8));
  await mill.getByTestId('dialog-reason').fill('Material delivery delayed by one day.');
  await mill.getByTestId('dialog-confirm').click();
  await expect(op.getByTestId('history')).toContainText('Completion date changed');
  await expect(phone.getByTestId('date-change-banner')).toContainText('Material delivery delayed', { timeout: 15_000 });

  // On Hold needs a reason; the requester replies; the woodmill resumes to where it stopped.
  await op.getByTestId('action-on_hold').click();
  await mill.getByTestId('dialog-reason-select').selectOption('Awaiting information');
  await mill.getByTestId('dialog-note').fill('Is 900 mm the finished length?');
  await mill.getByTestId('dialog-confirm').click();
  await expect(op).toHaveAttribute('data-order-status', 'on_hold');
  await expect(phone.getByTestId('hold-banner')).toContainText('Is 900 mm the finished length?', { timeout: 15_000 });
  await phone.getByLabel('Reply to the woodmill').fill('Yes — finished length.');
  await phone.getByRole('button', { name: 'Send reply' }).click();
  await expect(op.getByTestId('history')).toContainText('Yes — finished length.', { timeout: 15_000 });
  await op.getByTestId('action-resume').click();
  await expect(op).toHaveAttribute('data-order-status', 'accepted');
});

test('nobody can approve their own urgent request (screen and API)', async ({ browser, baseURL }) => {
  const laptop = await newLaptop(browser);
  // Jamie (team leader for Shed 2) submits an urgent order for Shed 2 under their own clock number.
  const jamieApi = await apiAs(baseURL!, 'Jamie Clarke');
  const res = await jamieApi.post('/api/orders', {
    data: {
      idempotencyKey: `selfapproval-${Date.now()}-abcdef`,
      order: {
        clockNumber: '700201', employeeName: 'Jamie Clarke', shedId: '2', departmentId: '1', productionLineId: '1',
        requestedPriority: 'urgent', urgentReason: 'Need it this afternoon',
        items: [{ materialCategory: 'mdf', materialDescription: 'Standard MDF', thicknessMm: '18', lengthMm: '600', widthMm: '300', quantity: '2', cuttingRequirements: ['straight_cut'] }]
      }
    }
  });
  expect(res.status()).toBe(201);
  const { order } = await res.json();
  const queue = await (await jamieApi.get('/api/orders?approval=1')).json();
  const mine = (queue.orders as { id: string; reference: string }[]).find((o) => o.reference === order.reference)!;
  expect(mine).toBeTruthy();
  const attempt = await jamieApi.post(`/api/orders/${mine.id}/urgency`, { data: { decision: 'approved', reason: 'Approving my own order' } });
  expect(attempt.status()).toBe(403);
  expect((await attempt.json()).error).toMatch(/own order/);

  await signInAs(laptop, 'Jamie Clarke');
  await laptop.goto(`/approvals/orders/${mine.id}`);
  await expect(laptop.getByText('This is your own order')).toBeVisible();
  await expect(laptop.getByTestId('action-approve')).toHaveCount(0);

  // A manager covering all areas can approve it.
  const ellis = await apiAs(baseURL!, 'Ellis Grant');
  expect((await ellis.post(`/api/orders/${mine.id}/urgency`, { data: { decision: 'approved', reason: 'Approved by operations manager.' } })).status()).toBe(200);
  // A second decision is refused as a duplicate.
  expect((await ellis.post(`/api/orders/${mine.id}/urgency`, { data: { decision: 'declined', reason: 'Changed my mind' } })).status()).toBe(409);
});

test('the API refuses unauthorised actions for every role', async ({ baseURL }) => {
  const operator = await apiAs(baseURL!, 'Sam Morgan');
  const pending = (await (await operator.get('/api/orders?approval=1')).json()).orders as { id: string; reference: string; shed: string }[];
  const shed2 = pending.find((o) => o.shed === 'Shed 2')!; // seeded urgent request from Shed 2
  expect(shed2).toBeTruthy();
  const decide = { data: { decision: 'approved', reason: 'Trying to approve' } };
  const accept = { data: { status: 'accepted', expectedStatus: 'submitted' } };
  const settings = { data: { defaultTurnaroundWorkingDays: 1, endOfShift: '16:00', workingDays: [1, 2, 3, 4, 5], nonWorkingDates: [], overdueIncludesOnHold: true } };

  const nobody = await apiAs(baseURL!, null);
  expect((await nobody.get('/api/orders')).status()).toBe(403);
  expect((await nobody.post(`/api/orders/${shed2.id}/status`, accept)).status()).toBe(403);

  const employee = await apiAs(baseURL!, 'Alex Taylor');
  expect((await employee.get('/api/orders')).status()).toBe(403);
  expect((await employee.post(`/api/orders/${shed2.id}/urgency`, decide)).status()).toBe(403);
  expect((await employee.put('/api/admin/settings', settings)).status()).toBe(403);

  expect((await operator.post(`/api/orders/${shed2.id}/urgency`, decide)).status()).toBe(403);
  expect((await operator.post(`/api/orders/${shed2.id}/priority`, { data: { priority: 'urgent', reason: 'Jumping the queue' } })).status()).toBe(403);
  expect((await operator.get('/api/admin/scopes')).status()).toBe(403);

  const outOfArea = await apiAs(baseURL!, 'Rowan Patel'); // Deck & Superstructure only
  expect((await outOfArea.post(`/api/orders/${shed2.id}/urgency`, decide)).status()).toBe(403);
  expect((await outOfArea.get(`/api/orders/${shed2.id}`)).status()).toBe(404);

  const leader = await apiAs(baseURL!, 'Jamie Clarke');
  expect((await leader.post(`/api/orders/${shed2.id}/status`, accept)).status()).toBe(403);
  expect((await leader.post(`/api/orders/${shed2.id}/deadline`, { data: { completion: { date: inDays(9), time: '12:00' }, reason: 'Not mine to change', expectedConfirmedAt: null } })).status()).toBe(403);

  const manager = await apiAs(baseURL!, 'Ellis Grant');
  expect((await manager.put('/api/admin/settings', settings)).status()).toBe(403);

  const admin = await apiAs(baseURL!, 'Robin Hale');
  expect((await admin.post(`/api/orders/${shed2.id}/status`, accept)).status()).toBe(403);
  expect((await admin.post(`/api/orders/${shed2.id}/urgency`, decide)).status()).toBe(403);
});

test('a repeated submission returns the original order instead of a duplicate', async ({ baseURL }) => {
  const api = await apiAs(baseURL!, null);
  const body = {
    idempotencyKey: `duplicate-${Date.now()}-abcdef`,
    order: {
      clockNumber: '246812', employeeName: 'Test Person', shedId: '1', departmentId: '2', productionLineId: '2', requestedPriority: 'normal',
      items: [{ materialCategory: 'plywood', materialDescription: 'Birch plywood', thicknessMm: '18', lengthMm: '800', widthMm: '400', quantity: '1', cuttingRequirements: ['straight_cut'] }]
    }
  };
  const [a, b] = await Promise.all([api.post('/api/orders', { data: body }), api.post('/api/orders', { data: body })]);
  const [ja, jb] = [await a.json(), await b.json()];
  expect(ja.order.reference).toBe(jb.order.reference);
  expect([ja.created, jb.created].filter(Boolean)).toHaveLength(1);
});

test('an administrator changes the turnaround rule; others cannot reach the page', async ({ browser }) => {
  const laptop = await newLaptop(browser);
  await signInAs(laptop, 'Ellis Grant');
  await laptop.goto('/admin');
  await expect(laptop.getByText('This page is for: Administrator')).toBeVisible();

  await signInAs(laptop, 'Robin Hale');
  await laptop.goto('/admin');
  await expect(laptop.getByTestId('approvers')).toContainText('Dana Whitfield');
  await laptop.getByTestId('setting-turnaround').fill('3');
  await laptop.getByTestId('save-settings').click();
  await expect(laptop.getByText('Rules saved')).toBeVisible();
  await laptop.reload();
  await expect(laptop.getByTestId('setting-turnaround')).toHaveValue('3');
  await laptop.getByTestId('setting-turnaround').fill('2');
  await laptop.getByTestId('save-settings').click();
  await expect(laptop.getByText('Rules saved')).toBeVisible();
});
