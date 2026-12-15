import { randomBytes } from 'node:crypto';
import type { Queryable } from './db';
import { DEMO_EMPLOYEE, DEMO_OPERATOR } from '@/lib/config';
import { defaultCompletion, requestedCompletion } from '@/lib/deadlines';
import type { CuttingRequirement, GrainDirection, MaterialCategory, OrderStatus, ScopeType, UserRole } from '@/lib/domain';
import { ukCalendarDate } from '@/lib/format';
import { DEFAULT_SETTINGS } from '@/lib/settings';

/**
 * Demonstration data. EVERYTHING HERE IS FICTIONAL: names, clock numbers, sheds, departments,
 * teams, production lines, boat numbers and orders. The organisation structure is an
 * illustration only; Sunseeker's real structure has not been validated.
 */

export const SHEDS = ['Shed 1', 'Shed 2', 'Shed 3', 'Shed 4'];
export const DEPARTMENTS = ['Interior Joinery', 'Deck & Superstructure', 'Systems Fit-Out', 'Prototype Workshop'];
export const TEAMS = ['Interiors Team A', 'Interiors Team B', 'Deck Team', 'Systems Team', 'Prototype Team'];
export const PRODUCTION_LINES = ['Manhattan 68', 'Solent 50', 'Purbeck 74', 'Studland 42', 'Stock & General'];

interface SeedPerson {
  name: string;
  clock: string;
  role: UserRole;
  title: string;
  shed?: string;
  dept?: string;
  team?: string;
  scopes?: [ScopeType, string?][];
}

/** Demo identities (simulated sign-in). Approval areas are data, not code, and can be changed by an administrator. */
export const PEOPLE: SeedPerson[] = [
  { name: DEMO_EMPLOYEE.name, clock: DEMO_EMPLOYEE.clockNumber, role: 'employee', title: 'Joiner', shed: DEMO_EMPLOYEE.shed, dept: DEMO_EMPLOYEE.department, team: DEMO_EMPLOYEE.team },
  { name: 'Priya Shah', clock: '318842', role: 'employee', title: 'Systems Fitter', shed: 'Shed 1', dept: 'Systems Fit-Out', team: 'Systems Team' },
  { name: 'Jordan Hughes', clock: '204518', role: 'employee', title: 'Deck Fitter', shed: 'Shed 3', dept: 'Deck & Superstructure', team: 'Deck Team' },
  { name: 'Chris Bennett', clock: '410275', role: 'employee', title: 'Joiner', shed: 'Shed 2', dept: 'Interior Joinery', team: 'Interiors Team B' },
  { name: 'Morgan Ellis', clock: '507193', role: 'employee', title: 'Prototype Technician', shed: 'Shed 4', dept: 'Prototype Workshop', team: 'Prototype Team' },
  { name: 'Taylor Reid', clock: '611024', role: 'employee', title: 'Deck Fitter', shed: 'Shed 1', dept: 'Deck & Superstructure', team: 'Deck Team' },
  { name: DEMO_OPERATOR.name, clock: DEMO_OPERATOR.clockNumber, role: 'operator', title: DEMO_OPERATOR.role },
  { name: 'Jamie Clarke', clock: '700201', role: 'team_leader', title: 'Team Leader, Shed 2', shed: 'Shed 2', scopes: [['shed', 'Shed 2']] },
  { name: 'Rowan Patel', clock: '700202', role: 'team_leader', title: 'Team Leader, Deck & Superstructure', dept: 'Deck & Superstructure', scopes: [['department', 'Deck & Superstructure']] },
  { name: 'Casey Lee', clock: '700203', role: 'team_leader', title: 'Team Leader, Systems Team', team: 'Systems Team', scopes: [['team', 'Systems Team']] },
  { name: 'Dana Whitfield', clock: '800301', role: 'manager', title: 'Production Manager', scopes: [['shed', 'Shed 1'], ['shed', 'Shed 3'], ['department', 'Prototype Workshop']] },
  { name: 'Ellis Grant', clock: '800302', role: 'manager', title: 'Operations Manager', scopes: [['all']] },
  { name: 'Robin Hale', clock: '950001', role: 'admin', title: 'System Administrator' }
];

interface SeedItem {
  category: MaterialCategory;
  description: string;
  thickness: number | null;
  length: number;
  width: number;
  qty: number;
  grain?: GrainDirection;
  cutting: CuttingRequirement[];
  drawing?: string;
  notes?: string;
}

/** Events after submission. `at` is in working minutes after submission. */
type SeedEvent =
  | { kind: 'status'; to: OrderStatus; at: number; reason?: string; comment?: string; internal?: boolean }
  | { kind: 'confirm'; at: number; offset?: number; reason?: string }
  | { kind: 'amend'; at: number; offset: number; reason: string }
  | { kind: 'urgency'; at: number; by: string; decision: 'approved' | 'declined'; reason: string };

interface SeedOrder {
  seq: number;
  clock: string;
  line: string;
  hull?: string;
  minutesAgo: number;
  /** Requested completion: working days from today (with optional time), or working minutes after submission. */
  requested?: { days: number; time?: string } | { afterSubmission: number };
  urgentReason?: string;
  notes?: string;
  items: SeedItem[];
  events: SeedEvent[];
}

const DAY = 600; // one working day (07:00–17:00)

const ORDERS: SeedOrder[] = [
  {
    seq: 9, clock: '318842', line: 'Solent 50', hull: 'S50-DEMO-03', minutesAgo: 3 * DAY + 200,
    items: [{ category: 'plywood', description: 'Birch plywood', thickness: 12, length: 1200, width: 600, qty: 4, grain: 'lengthways', cutting: ['straight_cut'] }],
    events: [
      { kind: 'status', to: 'accepted', at: 22 }, { kind: 'confirm', at: 22 },
      { kind: 'status', to: 'in_progress', at: 95 },
      { kind: 'status', to: 'ready', at: 170, comment: 'Four panels on the collection rack, labelled with the order reference.' },
      { kind: 'status', to: 'collected', at: 255 }
    ]
  },
  {
    seq: 10, clock: '410275', line: 'Purbeck 74', minutesAgo: 2 * DAY + 310, notes: 'Oak strips for locker trims.',
    items: [
      { category: 'hardwood', description: 'Oak', thickness: 27, length: 2100, width: 140, qty: 6, grain: 'lengthways', cutting: ['straight_cut'] },
      { category: 'veneered_board', description: 'Teak-faced plywood', thickness: 6, length: 900, width: 450, qty: 2, grain: 'lengthways', cutting: ['shaped_cut'], drawing: 'DRG-DEMO-0412' }
    ],
    events: [
      { kind: 'status', to: 'accepted', at: 35 }, { kind: 'confirm', at: 35 },
      { kind: 'status', to: 'in_progress', at: 140 }, { kind: 'status', to: 'ready', at: 300 }, { kind: 'status', to: 'collected', at: 420 }
    ]
  },
  {
    seq: 11, clock: '204518', line: 'Studland 42', minutesAgo: DAY + 380,
    items: [{ category: 'mdf', description: 'Standard MDF', thickness: 18, length: 2100, width: 140, qty: 6, grain: 'not_applicable', cutting: ['straight_cut'] }],
    events: [{ kind: 'status', to: 'cancelled', at: 30, reason: 'Rejected by woodmill', comment: 'This duplicates a request already cut for Shed 3 yesterday. Please contact the woodmill if more are needed.' }]
  },
  {
    seq: 12, clock: '507193', line: 'Manhattan 68', hull: 'M68-DEMO-11', minutesAgo: DAY + 120,
    items: [{ category: 'mdf', description: 'Moisture-resistant MDF', thickness: 18, length: 1800, width: 500, qty: 2, grain: 'not_applicable', cutting: ['straight_cut', 'drilling'], notes: 'Four 8 mm holes per panel, 50 mm in from each corner.' }],
    events: [
      { kind: 'status', to: 'accepted', at: 40 }, { kind: 'confirm', at: 40 },
      { kind: 'status', to: 'in_progress', at: 300 }, { kind: 'status', to: 'ready', at: 420, comment: 'Ready on the collection rack.' }
    ]
  },
  {
    seq: 13, clock: '611024', line: 'Stock & General', minutesAgo: 6 * 60, requested: { afterSubmission: 150 },
    urgentReason: 'Deck hatch template needed to keep the Purbeck 74 deck fit-out on schedule.',
    items: [{ category: 'laminate', description: 'Compact laminate panel', thickness: 12, length: 600, width: 400, qty: 3, grain: 'not_applicable', cutting: ['straight_cut', 'routing'], drawing: 'DRG-DEMO-0533', notes: '3 mm radius on all external corners.' }],
    events: [
      { kind: 'urgency', at: 10, by: '700202', decision: 'approved', reason: 'Deck fit-out stage blocked without the templates; approved as an exception.' },
      { kind: 'status', to: 'accepted', at: 20 }, { kind: 'confirm', at: 20, offset: 150 },
      { kind: 'status', to: 'in_progress', at: 210, comment: 'Routing after the current sheet run.', internal: true }
    ]
  },
  {
    seq: 14, clock: DEMO_EMPLOYEE.clockNumber, line: DEMO_EMPLOYEE.productionLine, hull: 'M68-DEMO-07', minutesAgo: 4 * 60 + 10,
    requested: { days: 1 },
    items: [{ category: 'plywood', description: 'Marine plywood', thickness: 9, length: 1500, width: 700, qty: 2, grain: 'lengthways', cutting: ['straight_cut'] }],
    events: [
      { kind: 'status', to: 'accepted', at: 30 }, { kind: 'confirm', at: 30 },
      { kind: 'status', to: 'in_progress', at: 150 },
      { kind: 'amend', at: 160, offset: 2 * DAY, reason: 'Panel saw booked for the Purbeck 74 deck run; moved by one working day.' }
    ]
  },
  {
    seq: 15, clock: '318842', line: 'Solent 50', minutesAgo: 3 * 60, requested: { days: 1 },
    urgentReason: 'Would like these before the weekend.',
    items: [{ category: 'hardwood', description: 'Sapele', thickness: 20, length: 1200, width: 95, qty: 8, grain: 'lengthways', cutting: ['straight_cut'] }],
    events: [
      { kind: 'urgency', at: 25, by: '700203', decision: 'declined', reason: 'The standard turnaround meets the fit-out schedule. Order sooner where possible.' },
      { kind: 'status', to: 'accepted', at: 45 }, { kind: 'confirm', at: 45 }
    ]
  },
  {
    seq: 16, clock: '204518', line: 'Studland 42', hull: 'S42-DEMO-02', minutesAgo: 2 * 60,
    items: [{ category: 'plywood', description: 'Lightweight poplar plywood', thickness: 15, length: 1100, width: 540, qty: 2, grain: 'widthways', cutting: ['straight_cut', 'shaped_cut'], drawing: 'DRG-DEMO-0388' }],
    events: [{ kind: 'status', to: 'on_hold', at: 25, reason: 'Awaiting information', comment: 'Drawing DRG-DEMO-0388 shows a 450 mm width but the request says 540 mm. Which is correct?' }]
  },
  {
    seq: 17, clock: '410275', line: 'Purbeck 74', minutesAgo: 40, requested: { afterSubmission: 240 },
    urgentReason: 'Panel needed for deck locker fit-out this afternoon.',
    items: [{ category: 'veneered_board', description: 'Oak-faced board', thickness: 18, length: 1000, width: 450, qty: 1, grain: 'lengthways', cutting: ['straight_cut'] }],
    events: []
  },
  {
    seq: 18, clock: DEMO_EMPLOYEE.clockNumber, line: DEMO_EMPLOYEE.productionLine, minutesAgo: 15,
    notes: 'Please confirm the dimensions before cutting.',
    items: [
      { category: 'plywood', description: 'Birch plywood', thickness: 18, length: 800, width: 400, qty: 3, grain: 'lengthways', cutting: ['straight_cut'] },
      { category: 'mdf', description: 'Moisture-resistant MDF', thickness: 12, length: 600, width: 250, qty: 2, grain: 'not_applicable', cutting: ['straight_cut'] }
    ],
    events: []
  }
];

const SEQUENCE_AFTER_SEED = 18;

const token = () => randomBytes(24).toString('base64url');

const ukWeekHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });

/** Woodmill working hours for sample data: Monday–Friday, 07:00–17:00 UK time. */
function isWorkingMinute(d: Date): boolean {
  const parts = ukWeekHour.formatToParts(d);
  const weekday = parts.find((p) => p.type === 'weekday')?.value;
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  return weekday !== 'Sat' && weekday !== 'Sun' && hour >= 7 && hour < 17;
}

/** Moves a time by working minutes, so sample activity always falls within a working day. */
function shiftWorking(from: Date, minutes: number, limit?: Date): Date {
  const step = minutes < 0 ? -60000 : 60000;
  let remaining = Math.abs(minutes);
  let t = from.getTime();
  while (remaining > 0) {
    t += step;
    if (limit && t >= limit.getTime()) return new Date(limit.getTime() - 60000);
    if (isWorkingMinute(new Date(t))) remaining--;
  }
  return new Date(t);
}

/** Moves a calendar date forward by working days (Mon–Fri). */
function addWorkingDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

async function idMap(db: Queryable, table: string): Promise<Map<string, number>> {
  const rows = await db.query<{ id: number; name: string }>(`SELECT id, name FROM ${table}`);
  return new Map(rows.map((r) => [r.name, r.id]));
}

/** Inserts the fictional organisation, people and sample orders. Expects empty tables. */
export async function seed(db: Queryable, now: Date = new Date()): Promise<void> {
  const lists: [string, string[]][] = [['sheds', SHEDS], ['departments', DEPARTMENTS], ['teams', TEAMS], ['production_lines', PRODUCTION_LINES]];
  for (const [table, names] of lists) {
    for (const [i, name] of names.entries()) {
      await db.query(`INSERT INTO ${table} (name, sort_order) VALUES ($1, $2)`, [name, i]);
    }
  }
  const shedId = await idMap(db, 'sheds');
  const deptId = await idMap(db, 'departments');
  const teamId = await idMap(db, 'teams');
  const lineId = await idMap(db, 'production_lines');
  const areaId = (type: ScopeType, name?: string) =>
    type === 'shed' ? shedId.get(name!) : type === 'department' ? deptId.get(name!) : type === 'team' ? teamId.get(name!) : null;

  await db.query(`INSERT INTO users (clock_number, name, role) VALUES ('SYSTEM', 'System', 'system') ON CONFLICT (clock_number) DO NOTHING`);
  const userId = new Map<string, string>();
  for (const p of PEOPLE) {
    const [row] = await db.query<{ id: string }>(
      `INSERT INTO users (clock_number, name, role, job_title, shed_id, department_id, team_id, is_demo_identity)
       VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE) RETURNING id`,
      [p.clock, p.name, p.role, p.title, p.shed ? shedId.get(p.shed) : null, p.dept ? deptId.get(p.dept) : null, p.team ? teamId.get(p.team) : null]
    );
    userId.set(p.clock, row.id);
    for (const [type, name] of p.scopes ?? []) {
      await db.query('INSERT INTO approval_scopes (user_id, scope_type, scope_id) VALUES ($1, $2, $3)', [row.id, type, areaId(type, name) ?? null]);
    }
  }
  const operatorId = userId.get(DEMO_OPERATOR.clockNumber)!;

  const year = Number(ukCalendarDate(now).slice(0, 4));
  const today = ukCalendarDate(now);
  const settings = DEFAULT_SETTINGS;

  for (const o of ORDERS) {
    const person = PEOPLE.find((p) => p.clock === o.clock)!;
    const submittedAt = shiftWorking(now, -o.minutesAgo);
    const at = (minutesAfter: number) => shiftWorking(submittedAt, minutesAfter, now);
    const requestedAt = !o.requested
      ? null
      : 'afterSubmission' in o.requested
        ? shiftWorking(submittedAt, o.requested.afterSubmission)
        : requestedCompletion(addWorkingDays(today, o.requested.days), o.requested.time, settings);

    // Work out the final state by replaying the events.
    let status: OrderStatus = 'submitted';
    let holdFrom: OrderStatus | null = null;
    let reason: string | null = null;
    let confirmed: Date | null = null;
    let priority: 'normal' | 'urgent' = 'normal';
    let urgency: { status: string; by?: string; at?: Date; reason?: string } | null = o.urgentReason ? { status: 'pending' } : null;
    let lastAt = submittedAt;
    const history: { type: string; prev: string; next: string; at: Date; by: string; comment?: string | null; internal?: boolean; from?: string | null; to?: string | null }[] = [
      { type: 'status', prev: '', next: 'submitted', at: submittedAt, by: userId.get(o.clock)! }
    ];
    for (const e of o.events) {
      const when = at(e.at);
      lastAt = when > lastAt ? when : lastAt;
      if (e.kind === 'status') {
        if (e.to === 'on_hold') holdFrom = status;
        history.push({ type: 'status', prev: status, next: e.to, at: when, by: operatorId, comment: [e.reason, e.comment].filter(Boolean).join(': ') || null, internal: e.internal });
        status = e.to;
        reason = e.reason ?? (e.to === 'on_hold' || e.to === 'cancelled' ? 'Other' : null);
      } else if (e.kind === 'confirm') {
        const proposed = e.offset !== undefined ? at(e.offset) : requestedAt ?? defaultCompletion(submittedAt, settings);
        confirmed = proposed;
        history.push({ type: 'deadline', prev: 'submitted', next: 'accepted', at: when, by: operatorId, comment: e.reason ?? 'Completion date confirmed by the woodmill.', from: requestedAt?.toISOString() ?? null, to: proposed.toISOString() });
      } else if (e.kind === 'amend') {
        const before = confirmed;
        confirmed = shiftWorking(confirmed ?? submittedAt, e.offset);
        history.push({ type: 'deadline', prev: status, next: status, at: when, by: operatorId, comment: e.reason, from: before?.toISOString() ?? null, to: confirmed.toISOString() });
      } else if (e.kind === 'urgency') {
        urgency = { status: e.decision, by: userId.get(e.by), at: when, reason: e.reason };
        if (e.decision === 'approved') priority = 'urgent';
        history.push({ type: 'priority', prev: status, next: status, at: when, by: userId.get(e.by)!, comment: e.reason, from: 'Urgent requested', to: e.decision === 'approved' ? 'Urgent approved' : 'Urgent declined' });
      }
    }
    const closed = status === 'collected' || status === 'cancelled' ? lastAt : null;

    const [order] = await db.query<{ id: string }>(
      `INSERT INTO orders (reference, requester_id, requester_name, requester_clock, shed_id, department_id, team_id, production_line_id,
         hull_reference, submitted_at, updated_at, status, hold_from_status, status_reason, requested_priority, urgent_reason,
         priority, urgency_status, urgency_decided_by, urgency_decided_at, urgency_decision_reason,
         requested_completion_at, confirmed_completion_at, closed_at, notes, tracking_token)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) RETURNING id`,
      [
        `WM-${year}-${String(o.seq).padStart(4, '0')}`,
        userId.get(o.clock), person.name, o.clock, shedId.get(person.shed!), deptId.get(person.dept!), teamId.get(person.team!) ?? null,
        lineId.get(o.line), o.hull ?? null, submittedAt.toISOString(), lastAt.toISOString(), status, holdFrom, reason,
        o.urgentReason ? 'urgent' : 'normal', o.urgentReason ?? null, priority,
        urgency?.status ?? null, urgency?.by ?? null, urgency?.at?.toISOString() ?? null, urgency?.reason ?? null,
        requestedAt?.toISOString() ?? null, confirmed?.toISOString() ?? null, closed?.toISOString() ?? null, o.notes ?? null, token()
      ]
    );
    for (const [i, item] of o.items.entries()) {
      await db.query(
        `INSERT INTO order_items (order_id, position, material_category, material_description, thickness_mm, length_mm,
           width_mm, quantity, grain_direction, cutting_requirements, drawing_reference, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [order.id, i + 1, item.category, item.description, item.thickness, item.length, item.width, item.qty,
          item.grain ?? null, item.cutting, item.drawing ?? null, item.notes ?? null]
      );
    }
    for (const h of history) {
      await db.query(
        `INSERT INTO status_history (order_id, event_type, previous_status, new_status, changed_at, changed_by, comment, comment_internal, detail_from, detail_to)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [order.id, h.type, h.prev || null, h.next, h.at.toISOString(), h.by, h.comment ?? null, h.internal ?? false, h.from ?? null, h.to ?? null]
      );
    }
  }
  await db.query(
    `INSERT INTO order_sequences (year, last_value) VALUES ($1, $2)
     ON CONFLICT (year) DO UPDATE SET last_value = GREATEST(order_sequences.last_value, EXCLUDED.last_value)`,
    [year, SEQUENCE_AFTER_SEED]
  );
}

const SEED_LOCK = 72_640_215;
type Transactional = { transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T> };

export async function seedIfEmpty(db: Transactional) {
  await db.transaction(async (tx) => {
    // Serialises concurrent first starts (for example several serverless instances).
    await tx.query('SELECT pg_advisory_xact_lock($1)', [SEED_LOCK]);
    const [{ count }] = await tx.query<{ count: number }>('SELECT count(*)::int AS count FROM departments');
    if (count === 0) await seed(tx);
  });
}

/** Deletes every order, person, list and setting, and restores the original fictional data, atomically. */
export async function resetDemoData(db: Transactional, now = new Date()) {
  await db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [SEED_LOCK]);
    await tx.query(
      `TRUNCATE status_history, order_items, orders, approval_scopes, app_settings, users, order_sequences,
         departments, production_lines, sheds, teams RESTART IDENTITY CASCADE`
    );
    await seed(tx, now);
  });
}
