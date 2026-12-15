import { randomBytes } from 'node:crypto';
import type { Database, Queryable } from './db';
import { forbidden, notFound, ServiceError } from './errors';
import { getSettings, requireCapability } from './org';
import {
  canTransition,
  OPEN_STATUSES,
  ORDER_STATUSES,
  PRIORITY_LABELS,
  REASON_REQUIRED,
  REQUESTER_CANCEL_REASON,
  roleCan,
  STATUS_LABELS,
  type Actor,
  type OrderStatus,
  type Priority,
  type UrgencyState,
  type UserRole
} from '@/lib/domain';
import { ORDER_REFERENCE_PREFIX } from '@/lib/config';
import { defaultCompletion, isOverdue, requestedCompletion, ukLocalToUtc } from '@/lib/deadlines';
import { ukCalendarDate } from '@/lib/format';
import type { AppSettings } from '@/lib/settings';
import type { OrderData } from '@/lib/validation';
import type {
  CreatedOrder,
  HistoryEntry,
  HistoryEventType,
  OperatorOrder,
  OrderItem,
  SignedInUser,
  StatusCounts,
  TrackedOrder
} from '@/lib/types';

export { ServiceError } from './errors';
export { getReferenceData } from './org';

/*
 * Order service. Every action that changes an order checks, on the server and inside the
 * database transaction, that the signed-in person's ROLE and APPROVAL AREAS (both read from the
 * database) allow it. The browser is never trusted for permissions.
 */

const ISO = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const ORDER_COLUMNS = `
  o.id, o.reference, o.status, o.hold_from_status, o.status_reason,
  ${ISO('o.submitted_at')} AS submitted_at, ${ISO('o.updated_at')} AS updated_at, ${ISO('o.closed_at')} AS closed_at,
  ${ISO('o.requested_completion_at')} AS requested_completion_at, ${ISO('o.confirmed_completion_at')} AS confirmed_completion_at,
  o.requested_priority, o.urgent_reason, o.priority, o.urgency_status, ${ISO('o.urgency_decided_at')} AS urgency_decided_at,
  o.urgency_decision_reason, ud.name AS urgency_decided_by, ud.job_title AS urgency_decided_by_title,
  o.requester_id, o.requester_name, o.requester_clock, s.name AS shed, d.name AS department, t.name AS team,
  pl.name AS production_line, o.hull_reference, o.notes, o.tracking_token`;

const ORDER_FROM = `
  FROM orders o
  JOIN departments d ON d.id = o.department_id
  JOIN production_lines pl ON pl.id = o.production_line_id
  LEFT JOIN sheds s ON s.id = o.shed_id
  LEFT JOIN teams t ON t.id = o.team_id
  LEFT JOIN users ud ON ud.id = o.urgency_decided_by`;

/** True when the person (param) has an approval area covering the order `o`. */
const IN_APPROVAL_AREA = (param: string) => `EXISTS (
  SELECT 1 FROM approval_scopes sc WHERE sc.user_id = ${param} AND (
    sc.scope_type = 'all'
    OR (sc.scope_type = 'shed' AND sc.scope_id = o.shed_id)
    OR (sc.scope_type = 'department' AND sc.scope_id = o.department_id)
    OR (sc.scope_type = 'team' AND sc.scope_id = o.team_id)))`;

interface OrderRow {
  id: string;
  reference: string;
  status: OrderStatus;
  hold_from_status: OrderStatus | null;
  status_reason: string | null;
  submitted_at: string;
  updated_at: string;
  closed_at: string | null;
  requested_completion_at: string | null;
  confirmed_completion_at: string | null;
  requested_priority: 'normal' | 'urgent';
  urgent_reason: string | null;
  priority: Priority;
  urgency_status: UrgencyState | null;
  urgency_decided_at: string | null;
  urgency_decision_reason: string | null;
  urgency_decided_by: string | null;
  urgency_decided_by_title: string | null;
  requester_id: string;
  requester_name: string;
  requester_clock: string;
  shed: string | null;
  department: string;
  team: string | null;
  production_line: string;
  hull_reference: string | null;
  notes: string | null;
  tracking_token: string;
}

interface ItemRow {
  id: string;
  order_id: string;
  position: number;
  material_category: OrderItem['materialCategory'];
  material_description: string;
  thickness_mm: number | null;
  length_mm: number;
  width_mm: number;
  quantity: number;
  grain_direction: OrderItem['grainDirection'];
  cutting_requirements: OrderItem['cuttingRequirements'];
  cutting_other: string | null;
  drawing_reference: string | null;
  notes: string | null;
}

interface HistoryRow {
  id: string;
  event_type: HistoryEventType;
  previous_status: OrderStatus | null;
  new_status: OrderStatus;
  changed_at: string;
  changed_by: string;
  changed_by_role: UserRole;
  changed_by_title: string | null;
  comment: string | null;
  comment_internal: boolean;
  detail_from: string | null;
  detail_to: string | null;
}

function mapItem(r: ItemRow): OrderItem {
  return {
    id: r.id,
    position: r.position,
    materialCategory: r.material_category,
    materialDescription: r.material_description,
    thicknessMm: r.thickness_mm === null ? null : Number(r.thickness_mm),
    lengthMm: Number(r.length_mm),
    widthMm: Number(r.width_mm),
    quantity: Number(r.quantity),
    grainDirection: r.grain_direction,
    cuttingRequirements: r.cutting_requirements,
    cuttingOther: r.cutting_other,
    drawingReference: r.drawing_reference,
    notes: r.notes
  };
}

function mapHistory(r: HistoryRow): HistoryEntry {
  return {
    id: String(r.id),
    eventType: r.event_type,
    previousStatus: r.previous_status,
    newStatus: r.new_status,
    changedAt: r.changed_at,
    changedBy: r.changed_by,
    changedByRole: r.changed_by_role,
    changedByTitle: r.changed_by_title,
    comment: r.comment,
    commentInternal: r.comment_internal,
    detailFrom: r.detail_from,
    detailTo: r.detail_to
  };
}

async function loadItems(db: Queryable, orderIds: string[]): Promise<Map<string, OrderItem[]>> {
  const map = new Map<string, OrderItem[]>();
  if (!orderIds.length) return map;
  const rows = await db.query<ItemRow>(
    `SELECT id, order_id, position, material_category, material_description, thickness_mm::float8 AS thickness_mm,
            length_mm, width_mm, quantity, grain_direction, cutting_requirements, cutting_other, drawing_reference, notes
       FROM order_items WHERE order_id = ANY($1::uuid[]) ORDER BY order_id, position`,
    [orderIds]
  );
  for (const r of rows) {
    const list = map.get(r.order_id) ?? [];
    list.push(mapItem(r));
    map.set(r.order_id, list);
  }
  return map;
}

async function loadHistory(db: Queryable, orderId: string): Promise<HistoryEntry[]> {
  const rows = await db.query<HistoryRow>(
    `SELECT h.id::text AS id, h.event_type, h.previous_status, h.new_status, ${ISO('h.changed_at')} AS changed_at,
            u.name AS changed_by, u.role AS changed_by_role, u.job_title AS changed_by_title,
            h.comment, h.comment_internal, h.detail_from, h.detail_to
       FROM status_history h JOIN users u ON u.id = h.changed_by
      WHERE h.order_id = $1 ORDER BY h.changed_at, h.id`,
    [orderId]
  );
  return rows.map(mapHistory);
}

function mapOrder(r: OrderRow, items: OrderItem[], history: HistoryEntry[], settings: AppSettings, now: Date): OperatorOrder {
  return {
    id: r.id,
    reference: r.reference,
    status: r.status,
    holdFromStatus: r.hold_from_status,
    statusReason: r.status_reason,
    submittedAt: r.submitted_at,
    updatedAt: r.updated_at,
    closedAt: r.closed_at,
    requestedCompletionAt: r.requested_completion_at,
    confirmedCompletionAt: r.confirmed_completion_at,
    overdue: isOverdue({ status: r.status, confirmedCompletionAt: r.confirmed_completion_at }, now, settings),
    requestedPriority: r.requested_priority,
    priority: r.priority,
    urgency: r.urgency_status
      ? {
          status: r.urgency_status,
          requestedReason: r.urgent_reason,
          decidedBy: r.urgency_decided_by,
          decidedByTitle: r.urgency_decided_by_title,
          decidedAt: r.urgency_decided_at,
          decisionReason: r.urgency_decision_reason
        }
      : null,
    requesterName: r.requester_name,
    requesterClock: r.requester_clock,
    shed: r.shed,
    department: r.department,
    team: r.team,
    productionLine: r.production_line,
    hullReference: r.hull_reference,
    notes: r.notes,
    trackingToken: r.tracking_token,
    items,
    history
  };
}

/** Removes what the requester should not see: internal notes, system notes and woodmill staff names. */
export function toTrackedOrder(order: OperatorOrder): TrackedOrder {
  const { id: _id, trackingToken: _token, ...rest } = order;
  void _id;
  void _token;
  return {
    ...rest,
    history: order.history
      .filter((h) => !(h.eventType === 'note' && h.commentInternal))
      .filter((h) => h.eventType !== 'message' || !h.commentInternal)
      .map((h) => ({
        ...h,
        changedBy: h.changedByRole === 'operator' ? 'Woodmill' : h.changedBy,
        changedByTitle: h.changedByRole === 'operator' ? null : h.changedByTitle,
        comment: h.commentInternal ? null : h.comment,
        commentInternal: false
      }))
  };
}

const newTrackingToken = () => randomBytes(24).toString('base64url');

function isUniqueViolation(err: unknown, constraintFragment: string): boolean {
  const e = err as { code?: string; constraint?: string; constraint_name?: string; message?: string };
  const constraint = e.constraint ?? e.constraint_name ?? e.message ?? '';
  return e.code === '23505' && constraint.includes(constraintFragment);
}

async function findByIdempotencyKey(db: Queryable, key: string): Promise<CreatedOrder | null> {
  const [row] = await db.query<{ reference: string; status: OrderStatus; submitted_at: string; tracking_token: string }>(
    `SELECT reference, status, ${ISO('submitted_at')} AS submitted_at, tracking_token FROM orders WHERE idempotency_key = $1`,
    [key]
  );
  return row
    ? { reference: row.reference, status: row.status, submittedAt: row.submitted_at, trackingToken: row.tracking_token }
    : null;
}

async function addHistory(
  db: Queryable,
  e: {
    orderId: string;
    type: HistoryEventType;
    previous: OrderStatus | null;
    next: OrderStatus;
    by: string;
    comment?: string | null;
    internal?: boolean;
    from?: string | null;
    to?: string | null;
  }
) {
  await db.query(
    `INSERT INTO status_history (order_id, event_type, previous_status, new_status, changed_by, comment, comment_internal, detail_from, detail_to)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [e.orderId, e.type, e.previous, e.next, e.by, e.comment ?? null, e.internal ?? false, e.from ?? null, e.to ?? null]
  );
}

/* --------------------------------- submission ----------------------------------- */

/**
 * Creates an order and all its cutting items in one transaction. The submission time and order
 * reference are generated by the database server. Repeating a request with the same idempotency
 * key returns the original order instead of creating a duplicate. Standard orders join the queue
 * first come, first served; an urgent request waits for an authorised approver.
 */
export async function createOrder(
  db: Database,
  data: OrderData,
  idempotencyKey: string,
  now: Date = new Date()
): Promise<{ order: CreatedOrder; created: boolean }> {
  const existing = await findByIdempotencyKey(db, idempotencyKey);
  if (existing) return { order: existing, created: false };
  const settings = await getSettings(db);

  try {
    const order = await db.transaction(async (tx) => {
      const check = async (table: string, id: number, field: string, message: string) => {
        const [row] = await tx.query<{ id: number }>(`SELECT id FROM ${table} WHERE id = $1 AND active`, [id]);
        if (!row) throw new ServiceError(message, 422, { [field]: message });
      };
      await check('sheds', data.shedId, 'shedId', 'Choose your shed');
      await check('departments', data.departmentId, 'departmentId', 'Choose your department');
      await check('production_lines', data.productionLineId, 'productionLineId', 'Choose the production line');

      // The clock number identifies the requester. Known people keep their recorded details;
      // anyone new is added as an employee.
      const [user] = await tx.query<{ id: string; role: UserRole; name: string; team_id: number | null }>(
        `INSERT INTO users (clock_number, name, role, department_id, shed_id) VALUES ($1, $2, 'employee', $3, $4)
         ON CONFLICT (clock_number) DO UPDATE SET
           name = CASE WHEN users.role = 'employee' AND NOT users.is_demo_identity THEN EXCLUDED.name ELSE users.name END
         RETURNING id, role, name, team_id`,
        [data.clockNumber, data.employeeName, data.departmentId, data.shedId]
      );
      if (user.role === 'system') {
        throw new ServiceError('This clock number cannot be used for requests.', 422, { clockNumber: 'This clock number cannot be used for requests' });
      }

      const year = Number(ukCalendarDate(now).slice(0, 4));
      const [seq] = await tx.query<{ last_value: number }>(
        `INSERT INTO order_sequences (year, last_value) VALUES ($1, 1)
         ON CONFLICT (year) DO UPDATE SET last_value = order_sequences.last_value + 1
         RETURNING last_value`,
        [year]
      );
      const reference = `${ORDER_REFERENCE_PREFIX}-${year}-${String(seq.last_value).padStart(4, '0')}`;
      const requestedAt = data.dateRequired ? requestedCompletion(data.dateRequired, data.timeRequired, settings) : null;
      const urgent = data.requestedPriority === 'urgent';

      const [row] = await tx.query<{ id: string; submitted_at: string; tracking_token: string }>(
        `INSERT INTO orders (reference, requester_id, requester_name, requester_clock, shed_id, department_id, team_id,
           production_line_id, hull_reference, date_required, requested_completion_at, requested_priority, urgent_reason,
           urgency_status, notes, tracking_token, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         RETURNING id, ${ISO('submitted_at')} AS submitted_at, tracking_token`,
        [
          reference, user.id, user.name, data.clockNumber, data.shedId, data.departmentId, user.team_id,
          data.productionLineId, data.hullReference ?? null, data.dateRequired ?? null, requestedAt?.toISOString() ?? null,
          data.requestedPriority, urgent ? data.urgentReason ?? null : null, urgent ? 'pending' : null,
          data.notes ?? null, newTrackingToken(), idempotencyKey
        ]
      );

      for (const [i, item] of data.items.entries()) {
        await tx.query(
          `INSERT INTO order_items (order_id, position, material_category, material_description, thickness_mm, length_mm,
             width_mm, quantity, grain_direction, cutting_requirements, cutting_other, drawing_reference, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            row.id, i + 1, item.materialCategory, item.materialDescription, item.thicknessMm ?? null, item.lengthMm,
            item.widthMm, item.quantity, item.grainDirection ?? null, item.cuttingRequirements,
            item.cuttingRequirements.includes('other') ? item.cuttingOther ?? null : null,
            item.drawingReference ?? null, item.notes ?? null
          ]
        );
      }

      await tx.query(
        `INSERT INTO status_history (order_id, previous_status, new_status, changed_at, changed_by)
         SELECT id, NULL, 'submitted', submitted_at, requester_id FROM orders WHERE id = $1`,
        [row.id]
      );
      if (urgent) {
        await addHistory(tx, {
          orderId: row.id, type: 'priority', previous: 'submitted', next: 'submitted', by: user.id,
          comment: data.urgentReason ?? null, from: PRIORITY_LABELS.normal, to: 'Urgent requested'
        });
      }

      return { reference, status: 'submitted' as const, submittedAt: row.submitted_at, trackingToken: row.tracking_token };
    });
    return { order, created: true };
  } catch (err) {
    // Two identical submissions raced each other: return the one that won.
    if (isUniqueViolation(err, 'idempotency')) {
      const winner = await findByIdempotencyKey(db, idempotencyKey);
      if (winner) return { order: winner, created: false };
    }
    throw err;
  }
}

/* --------------------------------- visibility ----------------------------------- */

/** Woodmill operators see every order; team leaders and managers see orders in their approval areas. */
function visibilityClause(actor: SignedInUser, params: unknown[]): string {
  if (roleCan(actor.role, 'orders.view_all')) return 'TRUE';
  if (roleCan(actor.role, 'orders.view_area')) {
    params.push(actor.id);
    return IN_APPROVAL_AREA(`$${params.length}`);
  }
  throw forbidden('Your role cannot view the order queue.');
}

export interface OrderFilters {
  status?: OrderStatus[];
  search?: string;
  overdueOnly?: boolean;
  awaitingApproval?: boolean;
}

/**
 * The queue, as allowed for this person. Approved urgent orders first, then strictly first come,
 * first served by submission time. Nobody can reorder the queue any other way.
 */
export async function listOrders(
  db: Queryable,
  actor: SignedInUser | null,
  filters: OrderFilters = {},
  now: Date = new Date()
): Promise<OperatorOrder[]> {
  if (!actor) throw forbidden('Please choose who you are signed in as (demo sign-in).');
  const params: unknown[] = [];
  const where: string[] = [visibilityClause(actor, params)];
  if (filters.status?.length) {
    params.push(filters.status);
    where.push(`o.status = ANY($${params.length}::text[])`);
  }
  if (filters.awaitingApproval) where.push(`o.urgency_status = 'pending' AND o.status <> ALL('{collected,cancelled}'::text[])`);
  if (filters.search?.trim()) {
    params.push(`%${filters.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const p = `$${params.length}`;
    where.push(`(o.reference ILIKE ${p} OR o.requester_name ILIKE ${p} OR o.requester_clock ILIKE ${p}
      OR d.name ILIKE ${p} OR pl.name ILIKE ${p} OR s.name ILIKE ${p} OR t.name ILIKE ${p} OR o.hull_reference ILIKE ${p}
      OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.material_description ILIKE ${p}))`);
  }
  const rows = await db.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} ${ORDER_FROM}
      WHERE ${where.join(' AND ')}
      ORDER BY CASE o.priority WHEN 'urgent' THEN 0 ELSE 1 END, o.submitted_at ASC, o.reference ASC
      LIMIT 500`,
    params
  );
  const settings = await getSettings(db);
  const items = await loadItems(db, rows.map((r) => r.id));
  const orders = rows.map((r) => mapOrder(r, items.get(r.id) ?? [], [], settings, now));
  return filters.overdueOnly ? orders.filter((o) => o.overdue) : orders;
}

async function loadOrder(db: Queryable, where: string, param: string, now: Date): Promise<(OperatorOrder & { requesterId: string }) | null> {
  const [row] = await db.query<OrderRow>(`SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE ${where}`, [param]);
  if (!row) return null;
  const [items, history, settings] = await Promise.all([loadItems(db, [row.id]), loadHistory(db, row.id), getSettings(db)]);
  return { ...mapOrder(row, items.get(row.id) ?? [], history, settings, now), requesterId: row.requester_id };
}

async function actorCanSee(db: Queryable, actor: SignedInUser, orderId: string): Promise<boolean> {
  if (roleCan(actor.role, 'orders.view_all')) return true;
  if (!roleCan(actor.role, 'orders.view_area')) return false;
  const [row] = await db.query(`SELECT 1 FROM orders o WHERE o.id = $1 AND ${IN_APPROVAL_AREA('$2')}`, [orderId, actor.id]);
  return Boolean(row);
}

export async function getOrderById(db: Queryable, actor: SignedInUser | null, id: string, now: Date = new Date()): Promise<OperatorOrder | null> {
  if (!actor) throw forbidden('Please choose who you are signed in as (demo sign-in).');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  if (!roleCan(actor.role, 'orders.view_all') && !roleCan(actor.role, 'orders.view_area')) {
    throw forbidden('Your role cannot view orders in the queue.');
  }
  if (!(await actorCanSee(db, actor, id))) return null; // outside their areas: indistinguishable from not found
  const order = await loadOrder(db, 'o.id = $1', id, now);
  if (!order) return null;
  const { requesterId: _r, ...rest } = order;
  void _r;
  return rest;
}

export async function getTrackedOrder(db: Queryable, token: string, now: Date = new Date()): Promise<TrackedOrder | null> {
  const order = await loadOrder(db, 'o.tracking_token = $1', token, now);
  if (!order) return null;
  const { requesterId: _r, ...rest } = order;
  void _r;
  return toTrackedOrder(rest);
}

/** Lightweight summaries for the "My requests" list, looked up by tracking tokens held on the device. */
export async function getTrackedSummaries(db: Queryable, tokens: string[], now: Date = new Date()): Promise<(TrackedOrder & { trackingToken: string })[]> {
  if (!tokens.length) return [];
  const rows = await db.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE o.tracking_token = ANY($1::text[]) ORDER BY o.submitted_at DESC`,
    [tokens.slice(0, 50)]
  );
  const settings = await getSettings(db);
  const items = await loadItems(db, rows.map((r) => r.id));
  return rows.map((r) => ({ ...toTrackedOrder(mapOrder(r, items.get(r.id) ?? [], [], settings, now)), trackingToken: r.tracking_token }));
}

/** Tracking tokens of the fictional demo employee's orders (demo mode only). */
export async function getTokensForClock(db: Queryable, clockNumber: string): Promise<string[]> {
  const rows = await db.query<{ tracking_token: string }>(
    'SELECT tracking_token FROM orders WHERE requester_clock = $1 ORDER BY submitted_at DESC LIMIT 50',
    [clockNumber]
  );
  return rows.map((r) => r.tracking_token);
}

export async function getUserIdByClock(db: Queryable, clockNumber: string): Promise<string | null> {
  const [row] = await db.query<{ id: string }>('SELECT id FROM users WHERE clock_number = $1', [clockNumber]);
  return row?.id ?? null;
}

/* ------------------------------------ workflow ----------------------------------- */

interface LockedOrder {
  id: string;
  status: OrderStatus;
  hold_from_status: OrderStatus | null;
  requester_id: string;
  submitted_at: Date | string;
  requested_completion_at: Date | string | null;
  confirmed_completion_at: Date | string | null;
  priority: Priority;
  urgency_status: UrgencyState | null;
}

async function lockOrder(tx: Queryable, where: { id?: string; token?: string }): Promise<LockedOrder> {
  const [row] = await tx.query<LockedOrder>(
    `SELECT id, status, hold_from_status, requester_id, submitted_at, requested_completion_at, confirmed_completion_at,
            priority, urgency_status
       FROM orders WHERE ${where.id ? 'id = $1' : 'tracking_token = $1'} FOR UPDATE`,
    [where.id ?? where.token]
  );
  if (!row) throw notFound();
  return row;
}

const asDate = (v: Date | string | null) => (v === null ? null : new Date(v));

export interface StatusChangeInput {
  status: OrderStatus;
  expectedStatus: OrderStatus;
  reason?: string;
  comment?: string;
  commentInternal?: boolean;
  confirmedCompletion?: { date: string; time: string };
  dateReason?: string;
}

async function applyStatusChange(
  tx: Queryable,
  current: LockedOrder,
  actorKind: Actor,
  actorUserId: string,
  input: StatusChangeInput,
  settings: AppSettings,
  now: Date
) {
  if (current.status !== input.expectedStatus) {
    throw new ServiceError(
      `This order is now "${STATUS_LABELS[current.status]}" — it was updated elsewhere. The latest details have been loaded.`,
      409
    );
  }
  const to = input.status;
  if (!canTransition(current.status, to, actorKind, { holdFrom: current.hold_from_status })) {
    throw new ServiceError(
      `An order that is "${STATUS_LABELS[current.status]}" cannot be changed to "${STATUS_LABELS[to]}".`,
      422
    );
  }
  const reason = input.reason?.trim();
  if (REASON_REQUIRED.includes(to) && !reason) {
    throw new ServiceError('Please choose a reason for this change.', 422, { reason: 'A reason is required' });
  }

  let confirmed: Date | null = asDate(current.confirmed_completion_at);
  if (to === 'accepted') {
    // The woodmill confirms the completion date when it accepts the order.
    const requested = asDate(current.requested_completion_at);
    confirmed = input.confirmedCompletion
      ? ukLocalToUtc(input.confirmedCompletion.date, input.confirmedCompletion.time)
      : requested ?? defaultCompletion(new Date(current.submitted_at), settings);
    if (confirmed.getTime() < now.getTime()) {
      throw new ServiceError('The confirmed completion date and time cannot be in the past.', 422, { confirmedCompletion: 'Choose a future date and time' });
    }
    const differs = requested && requested.getTime() !== confirmed.getTime();
    if (differs && !input.dateReason?.trim()) {
      throw new ServiceError('Explain why the date differs from the one requested — the requester will see this.', 422, {
        dateReason: 'A reason is required when the date differs from the request'
      });
    }
  }

  const closing = to === 'collected' || to === 'cancelled';
  const holding = to === 'on_hold';
  await tx.query(
    `UPDATE orders SET status = $2, updated_at = now(),
       hold_from_status = $3, status_reason = $4, confirmed_completion_at = $5,
       closed_at = CASE WHEN $6 THEN now() ELSE closed_at END
     WHERE id = $1`,
    [current.id, to, holding ? current.status : null, holding || to === 'cancelled' ? reason : null, confirmed?.toISOString() ?? null, closing]
  );

  // A reason is always shown to the requester; an optional comment can be internal.
  const internal = !reason && actorKind === 'operator' ? Boolean(input.commentInternal) : false;
  const comment = [reason, input.comment?.trim()].filter(Boolean).join(' — ') || null;
  await addHistory(tx, { orderId: current.id, type: 'status', previous: current.status, next: to, by: actorUserId, comment, internal });

  if (to === 'accepted' && confirmed) {
    await addHistory(tx, {
      // A confirmation is recorded as part of the acceptance step (previous ≠ next); later changes keep the status.
      orderId: current.id, type: 'deadline', previous: current.status, next: to, by: actorUserId,
      comment: input.dateReason?.trim() || 'Completion date confirmed by the woodmill.',
      from: current.requested_completion_at ? asDate(current.requested_completion_at)!.toISOString() : null,
      to: confirmed.toISOString()
    });
  }
}

/** Woodmill operators move orders through the workflow. */
export async function changeStatusAsOperator(
  db: Database,
  actor: SignedInUser | null,
  orderId: string,
  input: StatusChangeInput,
  now: Date = new Date()
): Promise<OperatorOrder> {
  const operator = requireCapability(actor, 'orders.process', 'Only the woodmill can change the status of an order.');
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw notFound();
  const settings = await getSettings(db);
  await db.transaction(async (tx) => {
    const current = await lockOrder(tx, { id: orderId });
    await applyStatusChange(tx, current, 'operator', operator.id, input, settings, now);
  });
  return (await getOrderById(db, operator, orderId, now))!;
}

/** The woodmill changes a confirmed completion date. The reason is recorded and shown to the requester. */
export async function changeConfirmedCompletion(
  db: Database,
  actor: SignedInUser | null,
  orderId: string,
  input: { completion: { date: string; time: string }; reason: string; expectedConfirmedAt: string | null },
  now: Date = new Date()
): Promise<OperatorOrder> {
  const operator = requireCapability(actor, 'orders.process', 'Only the woodmill can change a confirmed completion date.');
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw notFound();
  await db.transaction(async (tx) => {
    const current = await lockOrder(tx, { id: orderId });
    if (!OPEN_STATUSES.includes(current.status)) throw new ServiceError('This order is closed; its date can no longer change.', 422);
    const before = asDate(current.confirmed_completion_at);
    if (!before) throw new ServiceError('Accept the order first — the completion date is confirmed on acceptance.', 422);
    if ((input.expectedConfirmedAt ? new Date(input.expectedConfirmedAt).getTime() : null) !== before.getTime()) {
      throw new ServiceError('The completion date was changed elsewhere. The latest details have been loaded.', 409);
    }
    const next = ukLocalToUtc(input.completion.date, input.completion.time);
    if (next.getTime() < now.getTime()) {
      throw new ServiceError('The new completion date and time cannot be in the past.', 422, { completion: 'Choose a future date and time' });
    }
    if (next.getTime() === before.getTime()) throw new ServiceError('That is the same date and time as now.', 422, { completion: 'Choose a different date or time' });
    const reason = input.reason.trim();
    if (reason.length < 5) throw new ServiceError('Give the reason for the new date.', 422, { reason: 'A reason is required' });
    await tx.query('UPDATE orders SET confirmed_completion_at = $2, updated_at = now() WHERE id = $1', [current.id, next.toISOString()]);
    await addHistory(tx, {
      orderId: current.id, type: 'deadline', previous: current.status, next: current.status, by: operator.id,
      comment: reason, from: before.toISOString(), to: next.toISOString()
    });
  });
  return (await getOrderById(db, operator, orderId, now))!;
}

/* ------------------------------- urgent priority ---------------------------------- */

async function lockForApprover(tx: Queryable, approver: SignedInUser, orderId: string): Promise<LockedOrder> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw notFound();
  const current = await lockOrder(tx, { id: orderId });
  const [inArea] = await tx.query(`SELECT 1 FROM orders o WHERE o.id = $1 AND ${IN_APPROVAL_AREA('$2')}`, [orderId, approver.id]);
  if (!inArea) throw forbidden('This order is outside your approval areas.');
  if (current.requester_id === approver.id) throw forbidden('You cannot approve or change the priority of your own order.');
  if (!OPEN_STATUSES.includes(current.status)) throw new ServiceError('This order is closed; its priority can no longer change.', 422);
  return current;
}

/** An authorised team leader or manager approves or declines an urgent request, with a justification. */
export async function decideUrgentRequest(
  db: Database,
  actor: SignedInUser | null,
  orderId: string,
  input: { decision: 'approved' | 'declined'; reason: string },
  now: Date = new Date()
): Promise<OperatorOrder> {
  const approver = requireCapability(actor, 'priority.approve', 'Only an authorised team leader or manager can approve urgent requests.');
  const reason = input.reason.trim();
  if (reason.length < 5) throw new ServiceError('Give a short justification.', 422, { reason: 'A justification is required' });
  await db.transaction(async (tx) => {
    const current = await lockForApprover(tx, approver, orderId);
    if (current.urgency_status !== 'pending') {
      throw new ServiceError('This urgent request has already been decided. The latest details have been loaded.', 409);
    }
    await tx.query(
      `UPDATE orders SET urgency_status = $2, priority = $3, urgency_decided_by = $4, urgency_decided_at = now(),
         urgency_decision_reason = $5, updated_at = now() WHERE id = $1`,
      [current.id, input.decision, input.decision === 'approved' ? 'urgent' : 'normal', approver.id, reason]
    );
    await addHistory(tx, {
      orderId: current.id, type: 'priority', previous: current.status, next: current.status, by: approver.id, comment: reason,
      from: 'Urgent requested', to: input.decision === 'approved' ? 'Urgent approved' : 'Urgent declined'
    });
  });
  return (await getOrderById(db, approver, orderId, now))!;
}

/**
 * An authorised exception: an approver raises a standard order to Urgent, or returns an urgent
 * order to Standard (first come, first served). Always with a justification, always recorded.
 */
export async function setPriorityException(
  db: Database,
  actor: SignedInUser | null,
  orderId: string,
  input: { priority: Priority; reason: string },
  now: Date = new Date()
): Promise<OperatorOrder> {
  const approver = requireCapability(actor, 'priority.approve', 'Only an authorised team leader or manager can change priority.');
  const reason = input.reason.trim();
  if (reason.length < 5) throw new ServiceError('Give a short justification.', 422, { reason: 'A justification is required' });
  await db.transaction(async (tx) => {
    const current = await lockForApprover(tx, approver, orderId);
    if (current.priority === input.priority) {
      throw new ServiceError(`This order is already ${PRIORITY_LABELS[input.priority]}.`, 409);
    }
    if (current.urgency_status === 'pending') {
      throw new ServiceError('Approve or decline the urgent request instead.', 422);
    }
    await tx.query(
      `UPDATE orders SET urgency_status = $2, priority = $3, urgency_decided_by = $4, urgency_decided_at = now(),
         urgency_decision_reason = $5, updated_at = now() WHERE id = $1`,
      [current.id, input.priority === 'urgent' ? 'approved' : 'revoked', input.priority, approver.id, reason]
    );
    await addHistory(tx, {
      orderId: current.id, type: 'priority', previous: current.status, next: current.status, by: approver.id, comment: reason,
      from: PRIORITY_LABELS[current.priority], to: input.priority === 'urgent' ? 'Urgent (authorised exception)' : PRIORITY_LABELS.normal
    });
  });
  return (await getOrderById(db, approver, orderId, now))!;
}

/* ------------------------------ requester actions --------------------------------- */

/** Requester actions via the tracking link: reply to the woodmill, or cancel before acceptance. */
export async function requesterAction(
  db: Database,
  token: string,
  action: { type: 'reply'; message: string } | { type: 'cancel'; reason?: string },
  now: Date = new Date()
): Promise<TrackedOrder> {
  const settings = await getSettings(db);
  await db.transaction(async (tx) => {
    const current = await lockOrder(tx, { token });
    if (action.type === 'reply') {
      if (current.status !== 'on_hold') throw new ServiceError('The woodmill has not asked for anything on this order.', 422);
      await addHistory(tx, {
        orderId: current.id, type: 'message', previous: current.status, next: current.status, by: current.requester_id,
        comment: action.message.trim()
      });
      await tx.query('UPDATE orders SET updated_at = now() WHERE id = $1', [current.id]);
    } else {
      await applyStatusChange(
        tx, current, 'requester', current.requester_id,
        { status: 'cancelled', expectedStatus: current.status, reason: REQUESTER_CANCEL_REASON, comment: action.reason },
        settings, now
      );
    }
  });
  return (await getTrackedOrder(db, token, now))!;
}

/* ------------------------------------ summary ------------------------------------- */

export async function getStatusCounts(db: Queryable, actor: SignedInUser | null, now: Date = new Date()): Promise<StatusCounts> {
  if (!actor) throw forbidden('Please choose who you are signed in as (demo sign-in).');
  const params: unknown[] = [];
  const visible = visibilityClause(actor, params);
  const rows = await db.query<{ status: OrderStatus; count: number }>(
    `SELECT o.status, count(*)::int AS count FROM orders o WHERE ${visible} GROUP BY o.status`,
    params
  );
  const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as Record<OrderStatus, number>;
  for (const r of rows) counts[r.status] = Number(r.count);
  const settings = await getSettings(db);
  const open = await db.query<{ status: OrderStatus; confirmed: string | null; urgency: UrgencyState | null }>(
    `SELECT o.status, ${ISO('o.confirmed_completion_at')} AS confirmed, o.urgency_status AS urgency
       FROM orders o WHERE ${visible} AND o.status <> ALL('{collected,cancelled}'::text[])`,
    params
  );
  const [today] = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM orders o
      WHERE ${visible} AND o.status = 'collected' AND (o.closed_at AT TIME ZONE 'Europe/London')::date = $${params.length + 1}::date`,
    [...params, ukCalendarDate(now)]
  );
  return {
    counts,
    overdue: open.filter((o) => isOverdue({ status: o.status, confirmedCompletionAt: o.confirmed }, now, settings)).length,
    awaitingApproval: open.filter((o) => o.urgency === 'pending').length,
    completedToday: Number(today?.count ?? 0)
  };
}

/** Most recently submitted order visible to this person — lets the dashboard announce new arrivals. */
export async function getNewestOrder(db: Queryable, actor: SignedInUser): Promise<{ id: string; reference: string } | null> {
  const params: unknown[] = [];
  const visible = visibilityClause(actor, params);
  const [row] = await db.query<{ id: string; reference: string }>(
    `SELECT o.id, o.reference FROM orders o WHERE ${visible} ORDER BY o.submitted_at DESC, o.reference DESC LIMIT 1`,
    params
  );
  return row ?? null;
}

