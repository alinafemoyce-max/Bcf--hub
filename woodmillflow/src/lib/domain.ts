/** Shared domain vocabulary: statuses, roles, priorities, material options and the status workflow. */

/* ------------------------------------------------------------------------------------------
 * Workflow: Submitted → Accepted → In Progress → Ready for Collection → Collected,
 * plus On Hold (always with a reason, and resumes to where it stopped) and Cancelled.
 * ---------------------------------------------------------------------------------------- */

export const ORDER_STATUSES = [
  'submitted',
  'accepted',
  'in_progress',
  'ready',
  'collected',
  'on_hold',
  'cancelled'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const STATUS_LABELS: Record<OrderStatus, string> = {
  submitted: 'Submitted',
  accepted: 'Accepted',
  in_progress: 'In Progress',
  ready: 'Ready for Collection',
  collected: 'Collected',
  on_hold: 'On Hold',
  cancelled: 'Cancelled'
};

/** The main path shown on the employee tracking timeline. */
export const MAIN_PATH: OrderStatus[] = ['submitted', 'accepted', 'in_progress', 'ready', 'collected'];

/** Statuses an order can be put on hold from, and therefore resumed to. */
export const HOLDABLE_STATUSES: OrderStatus[] = ['submitted', 'accepted', 'in_progress'];

export const TERMINAL_STATUSES: OrderStatus[] = ['collected', 'cancelled'];
export const OPEN_STATUSES: OrderStatus[] = ORDER_STATUSES.filter((s) => !TERMINAL_STATUSES.includes(s));

/** Who is asking for a status change: the woodmill, or the person who placed the order. */
export type Actor = 'operator' | 'requester';

/**
 * Allowed transitions and who may perform them. Anything not listed is rejected by the server.
 * Leaving On Hold is handled by `canTransition`: it may only return to the status it was held from.
 */
const TRANSITIONS: Record<OrderStatus, Partial<Record<OrderStatus, Actor[]>>> = {
  submitted: { accepted: ['operator'], on_hold: ['operator'], cancelled: ['operator', 'requester'] },
  accepted: { in_progress: ['operator'], on_hold: ['operator'], cancelled: ['operator'] },
  in_progress: { ready: ['operator'], on_hold: ['operator'], cancelled: ['operator'] },
  ready: { collected: ['operator'], cancelled: ['operator'] },
  on_hold: { cancelled: ['operator'] },
  collected: {},
  cancelled: {}
};

export function canTransition(
  from: OrderStatus,
  to: OrderStatus,
  actor: Actor,
  context: { holdFrom?: OrderStatus | null } = {}
): boolean {
  if (from === 'on_hold' && to !== 'cancelled') {
    // Resume: only the woodmill, and only back to where the order was when it was held.
    return actor === 'operator' && !!context.holdFrom && to === context.holdFrom;
  }
  if (from === 'on_hold' && to === 'cancelled' && actor === 'requester') {
    // A requester may withdraw an order the woodmill has not yet accepted.
    return context.holdFrom === 'submitted';
  }
  return TRANSITIONS[from]?.[to]?.includes(actor) ?? false;
}

export function allowedTransitions(
  from: OrderStatus,
  actor: Actor,
  context: { holdFrom?: OrderStatus | null } = {}
): OrderStatus[] {
  return ORDER_STATUSES.filter((to) => to !== from && canTransition(from, to, actor, context));
}

/** Changes that must carry a reason. */
export const REASON_REQUIRED: OrderStatus[] = ['on_hold', 'cancelled'];

export const HOLD_REASONS = [
  'Awaiting information',
  'Awaiting material',
  'Machine or capacity constraint',
  'Other'
] as const;

export const CANCEL_REASONS = ['Rejected by woodmill', 'Duplicate order', 'No longer needed', 'Other'] as const;

export const REQUESTER_CANCEL_REASON = 'Cancelled by requester';

/* ------------------------------------------------------------------------------------------
 * Roles. Sign-in is SIMULATED in this prototype (demo identities); the role and approval areas
 * of each person come from the database and are checked on the server for every action.
 * ---------------------------------------------------------------------------------------- */

export const USER_ROLES = ['employee', 'operator', 'team_leader', 'manager', 'admin', 'system'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  employee: 'Employee',
  operator: 'Woodmill Operator',
  team_leader: 'Team Leader',
  manager: 'Manager',
  admin: 'Administrator',
  system: 'System'
};

export const CAPABILITIES = [
  'orders.process', // move orders through the workflow and set confirmed dates
  'orders.view_all', // see the whole woodmill queue
  'orders.view_area', // see orders in their approval areas
  'priority.approve', // approve/decline urgent requests and make priority exceptions, within their areas
  'settings.manage' // change approval areas, lists and rules
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const ROLE_CAPABILITIES: Record<UserRole, Capability[]> = {
  employee: [],
  operator: ['orders.process', 'orders.view_all'],
  team_leader: ['orders.view_area', 'priority.approve'],
  manager: ['orders.view_area', 'priority.approve'],
  admin: ['settings.manage'],
  system: []
};

export function roleCan(role: UserRole, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role]?.includes(capability) ?? false;
}

/** Areas an approver can be assigned to. "all" covers every order. */
export const SCOPE_TYPES = ['shed', 'department', 'team', 'all'] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export const SCOPE_LABELS: Record<ScopeType, string> = {
  shed: 'Shed',
  department: 'Department',
  team: 'Team',
  all: 'All areas'
};

/* ------------------------------------------------------------------------------------------
 * Priority. First come, first served by default. An order is only treated as Urgent when an
 * authorised team leader or manager approves it (or makes an exception), with a justification.
 * ---------------------------------------------------------------------------------------- */

export const REQUESTED_PRIORITIES = ['normal', 'urgent'] as const;
export type RequestedPriority = (typeof REQUESTED_PRIORITIES)[number];

export const PRIORITIES = ['normal', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRIORITY_LABELS: Record<Priority, string> = { normal: 'Standard', urgent: 'Urgent' };

export const URGENCY_STATES = ['pending', 'approved', 'declined', 'revoked'] as const;
export type UrgencyState = (typeof URGENCY_STATES)[number];

export const MATERIAL_CATEGORIES = [
  'plywood',
  'mdf',
  'hardwood',
  'softwood',
  'veneered_board',
  'laminate',
  'other'
] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export const MATERIAL_CATEGORY_LABELS: Record<MaterialCategory, string> = {
  plywood: 'Plywood',
  mdf: 'MDF',
  hardwood: 'Hardwood',
  softwood: 'Softwood',
  veneered_board: 'Veneered Board',
  laminate: 'Laminate',
  other: 'Other'
};

/** Thickness is required for every category except "Other", where it may not apply. */
export function thicknessRequired(category: MaterialCategory): boolean {
  return category !== 'other';
}

export const GRAIN_DIRECTIONS = ['lengthways', 'widthways', 'not_applicable'] as const;
export type GrainDirection = (typeof GRAIN_DIRECTIONS)[number];

export const GRAIN_LABELS: Record<GrainDirection, string> = {
  lengthways: 'Lengthways',
  widthways: 'Widthways',
  not_applicable: 'Not applicable'
};

export const CUTTING_REQUIREMENTS = ['straight_cut', 'shaped_cut', 'drilling', 'routing', 'other'] as const;
export type CuttingRequirement = (typeof CUTTING_REQUIREMENTS)[number];

export const CUTTING_LABELS: Record<CuttingRequirement, string> = {
  straight_cut: 'Straight cut',
  shaped_cut: 'Shaped cut',
  drilling: 'Drilling',
  routing: 'Routing',
  other: 'Other'
};

export const DIMENSION_LIMITS = {
  thickness: { min: 0.5, max: 200 },
  length: { min: 1, max: 6000 },
  width: { min: 1, max: 3000 },
  quantity: { min: 1, max: 500 }
} as const;

export const MAX_ITEMS_PER_ORDER = 20;
