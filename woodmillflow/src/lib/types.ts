import type {
  CuttingRequirement,
  GrainDirection,
  MaterialCategory,
  OrderStatus,
  Priority,
  RequestedPriority,
  ScopeType,
  UrgencyState,
  UserRole
} from './domain';
import type { AppSettings } from './settings';

export interface OrderItem {
  id: string;
  position: number;
  materialCategory: MaterialCategory;
  materialDescription: string;
  thicknessMm: number | null;
  lengthMm: number;
  widthMm: number;
  quantity: number;
  grainDirection: GrainDirection | null;
  cuttingRequirements: CuttingRequirement[];
  cuttingOther: string | null;
  drawingReference: string | null;
  notes: string | null;
}

export type HistoryEventType = 'status' | 'priority' | 'deadline' | 'message' | 'note';

export interface HistoryEntry {
  id: string;
  eventType: HistoryEventType;
  previousStatus: OrderStatus | null;
  newStatus: OrderStatus;
  changedAt: string;
  changedBy: string;
  changedByRole: UserRole;
  changedByTitle: string | null;
  comment: string | null;
  commentInternal: boolean;
  detailFrom: string | null;
  detailTo: string | null;
}

export interface UrgencyInfo {
  status: UrgencyState;
  requestedReason: string | null;
  decidedBy: string | null;
  decidedByTitle: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
}

interface OrderBase {
  reference: string;
  status: OrderStatus;
  holdFromStatus: OrderStatus | null;
  statusReason: string | null;
  submittedAt: string;
  updatedAt: string;
  closedAt: string | null;
  requestedCompletionAt: string | null;
  confirmedCompletionAt: string | null;
  overdue: boolean;
  requestedPriority: RequestedPriority;
  priority: Priority;
  urgency: UrgencyInfo | null;
  requesterName: string;
  requesterClock: string;
  shed: string | null;
  department: string;
  team: string | null;
  productionLine: string;
  hullReference: string | null;
  notes: string | null;
  items: OrderItem[];
}

/** Full order as seen by the woodmill and approvers (includes internal notes). */
export interface OperatorOrder extends OrderBase {
  id: string;
  trackingToken: string;
  history: HistoryEntry[];
}

/** Order as seen by the requester through a tracking link. Internal notes are removed. */
export interface TrackedOrder extends OrderBase {
  history: HistoryEntry[];
}

export interface CreatedOrder {
  reference: string;
  status: OrderStatus;
  submittedAt: string;
  trackingToken: string;
}

export interface ListItem {
  id: number;
  name: string;
  active?: boolean;
}

export interface ReferenceData {
  sheds: ListItem[];
  departments: ListItem[];
  teams: ListItem[];
  productionLines: ListItem[];
  settings: AppSettings;
}

export interface StatusCounts {
  counts: Record<OrderStatus, number>;
  overdue: number;
  awaitingApproval: number;
  completedToday: number;
}

export interface ApprovalScope {
  id: number;
  type: ScopeType;
  areaId: number | null;
  areaName: string;
}

/** A demo identity (simulated sign-in) with its role and approval areas from the database. */
export interface SignedInUser {
  id: string;
  name: string;
  clockNumber: string;
  role: UserRole;
  jobTitle: string | null;
  shedId: number | null;
  departmentId: number | null;
  teamId: number | null;
  scopes: ApprovalScope[];
}
