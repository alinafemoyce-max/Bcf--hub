import type { Queryable } from './db';

type Migratable = Queryable & { transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T> };

/**
 * Version 1 schema (the original prototype). Kept exactly as first released so that existing
 * databases and new ones follow the same path: create v1, then apply the numbered migrations.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS departments (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  sort_order  INT NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS production_lines (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  sort_order  INT NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clock_number  TEXT NOT NULL UNIQUE CHECK (length(clock_number) BETWEEN 1 AND 20),
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  role          TEXT NOT NULL CHECK (role IN ('employee', 'operator')),
  department_id INT REFERENCES departments(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_sequences (
  year        INT PRIMARY KEY,
  last_value  INT NOT NULL CHECK (last_value >= 0)
);

CREATE TABLE IF NOT EXISTS orders (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference           TEXT NOT NULL UNIQUE,
  requester_id        UUID NOT NULL REFERENCES users(id),
  requester_name      TEXT NOT NULL,
  requester_clock     TEXT NOT NULL,
  department_id       INT NOT NULL REFERENCES departments(id),
  production_line_id  INT NOT NULL REFERENCES production_lines(id),
  hull_reference      TEXT CHECK (length(hull_reference) <= 40),
  date_required       DATE,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  status              TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN
                        ('submitted','clarification_required','accepted','in_progress','ready','collected','rejected','cancelled')),
  requested_priority  TEXT NOT NULL DEFAULT 'normal' CHECK (requested_priority IN ('normal','urgent')),
  urgent_reason       TEXT CHECK (length(urgent_reason) <= 300),
  approved_priority   TEXT CHECK (approved_priority IN ('normal','high','urgent')),
  notes               TEXT CHECK (length(notes) <= 1000),
  tracking_token      TEXT NOT NULL UNIQUE CHECK (length(tracking_token) >= 32),
  idempotency_key     TEXT UNIQUE,
  CHECK (requested_priority = 'normal' OR urgent_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);
CREATE INDEX IF NOT EXISTS orders_submitted_idx ON orders (submitted_at);
CREATE INDEX IF NOT EXISTS orders_requester_idx ON orders (requester_id);

CREATE TABLE IF NOT EXISTS order_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  position              INT NOT NULL CHECK (position >= 1),
  material_category     TEXT NOT NULL CHECK (material_category IN
                          ('plywood','mdf','hardwood','softwood','veneered_board','laminate','other')),
  material_description  TEXT NOT NULL CHECK (length(material_description) BETWEEN 1 AND 120),
  thickness_mm          NUMERIC(6,1) CHECK (thickness_mm > 0),
  length_mm             INT NOT NULL CHECK (length_mm > 0),
  width_mm              INT NOT NULL CHECK (width_mm > 0),
  quantity              INT NOT NULL CHECK (quantity > 0),
  grain_direction       TEXT CHECK (grain_direction IN ('lengthways','widthways','not_applicable')),
  cutting_requirements  TEXT[] NOT NULL CHECK (cardinality(cutting_requirements) >= 1),
  cutting_other         TEXT CHECK (length(cutting_other) <= 120),
  drawing_reference     TEXT CHECK (length(drawing_reference) <= 60),
  notes                 TEXT CHECK (length(notes) <= 1000),
  UNIQUE (order_id, position)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

CREATE TABLE IF NOT EXISTS status_history (
  id                BIGSERIAL PRIMARY KEY,
  order_id          UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event_type        TEXT NOT NULL DEFAULT 'status' CHECK (event_type IN ('status','priority')),
  previous_status   TEXT,
  new_status        TEXT NOT NULL,
  changed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  changed_by        UUID NOT NULL REFERENCES users(id),
  comment           TEXT CHECK (length(comment) <= 1000),
  comment_internal  BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS status_history_order_idx ON status_history (order_id, changed_at);
`;

/**
 * Version 2 (Phase 2): seven-stage workflow, configurable organisation structure, urgent-request
 * approval, requested vs confirmed completion dates, and a fuller audit history.
 * Existing data is converted, never deleted:
 *   Clarification Required → On Hold (reason "Awaiting information")
 *   Rejected               → Cancelled (reason "Rejected by woodmill")
 *   Operator-set priority   → not carried over (urgent now requires an authorised approval); noted in history
 */
const MIGRATION_2 = `
-- Configurable organisation lists (no fixed structure is assumed)
CREATE TABLE sheds (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  sort_order  INT NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE teams (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  sort_order  INT NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('employee','operator','team_leader','manager','admin','system'));
ALTER TABLE users ADD COLUMN shed_id INT REFERENCES sheds(id);
ALTER TABLE users ADD COLUMN team_id INT REFERENCES teams(id);
ALTER TABLE users ADD COLUMN job_title TEXT CHECK (length(job_title) <= 80);
ALTER TABLE users ADD COLUMN is_demo_identity BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;
INSERT INTO users (clock_number, name, role) VALUES ('SYSTEM', 'System', 'system') ON CONFLICT (clock_number) DO NOTHING;

-- Who may approve urgent requests, and for which areas
CREATE TABLE approval_scopes (
  id          SERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_type  TEXT NOT NULL CHECK (scope_type IN ('shed','department','team','all')),
  scope_id    INT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'all') = (scope_id IS NULL))
);
CREATE UNIQUE INDEX approval_scopes_area_uq ON approval_scopes (user_id, scope_type, scope_id) WHERE scope_id IS NOT NULL;
CREATE UNIQUE INDEX approval_scopes_all_uq ON approval_scopes (user_id) WHERE scope_type = 'all';

-- Configurable rules (turnaround, shift end, working days, overdue)
CREATE TABLE app_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES users(id)
);

-- Orders: organisation fields, completion dates, hold/cancel reasons, urgency approval
ALTER TABLE orders ADD COLUMN shed_id INT REFERENCES sheds(id);
ALTER TABLE orders ADD COLUMN team_id INT REFERENCES teams(id);
ALTER TABLE orders ADD COLUMN requested_completion_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN confirmed_completion_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN hold_from_status TEXT;
ALTER TABLE orders ADD COLUMN status_reason TEXT CHECK (length(status_reason) <= 1000);
ALTER TABLE orders ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE orders ADD COLUMN urgency_status TEXT;
ALTER TABLE orders ADD COLUMN urgency_decided_by UUID REFERENCES users(id);
ALTER TABLE orders ADD COLUMN urgency_decided_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN urgency_decision_reason TEXT CHECK (length(urgency_decision_reason) <= 500);
ALTER TABLE orders ADD COLUMN closed_at TIMESTAMPTZ;

-- Convert existing data (nothing is deleted). The old status list must be lifted first.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
UPDATE orders SET requested_completion_at = ((date_required::text || ' 16:00')::timestamp AT TIME ZONE 'Europe/London')
  WHERE date_required IS NOT NULL;
UPDATE orders SET urgency_status = 'pending' WHERE requested_priority = 'urgent';
UPDATE orders SET status = 'on_hold', hold_from_status = 'submitted', status_reason = 'Awaiting information'
  WHERE status = 'clarification_required';
UPDATE orders SET status = 'cancelled', status_reason = 'Rejected by woodmill' WHERE status = 'rejected';
UPDATE orders SET closed_at = updated_at WHERE status IN ('collected','cancelled');

ALTER TABLE status_history DROP CONSTRAINT IF EXISTS status_history_event_type_check;
ALTER TABLE status_history ADD CONSTRAINT status_history_event_type_check
  CHECK (event_type IN ('status','priority','deadline','message','note'));
ALTER TABLE status_history ADD COLUMN detail_from TEXT CHECK (length(detail_from) <= 200);
ALTER TABLE status_history ADD COLUMN detail_to TEXT CHECK (length(detail_to) <= 200);
UPDATE status_history SET new_status = 'on_hold' WHERE new_status = 'clarification_required';
UPDATE status_history SET previous_status = 'on_hold' WHERE previous_status = 'clarification_required';
UPDATE status_history SET new_status = 'cancelled' WHERE new_status = 'rejected';
UPDATE status_history SET previous_status = 'cancelled' WHERE previous_status = 'rejected';
INSERT INTO status_history (order_id, event_type, previous_status, new_status, changed_by, comment, comment_internal)
  SELECT o.id, 'note', o.status, o.status, (SELECT id FROM users WHERE clock_number = 'SYSTEM'),
         'System update: the woodmill priority (' || o.approved_priority || ') set under the old process was not carried over. Urgent priority now needs approval from an authorised team leader or manager.',
         TRUE
    FROM orders o WHERE o.approved_priority IS NOT NULL AND o.approved_priority <> 'normal';

-- New rules, enforced by the database itself
ALTER TABLE orders ADD CONSTRAINT orders_status_check
  CHECK (status IN ('submitted','accepted','in_progress','ready','collected','on_hold','cancelled'));
ALTER TABLE orders ADD CONSTRAINT orders_hold_check
  CHECK ((status = 'on_hold') = (hold_from_status IS NOT NULL) AND (hold_from_status IS NULL OR hold_from_status IN ('submitted','accepted','in_progress')));
ALTER TABLE orders ADD CONSTRAINT orders_reason_check
  CHECK (status NOT IN ('on_hold','cancelled') OR status_reason IS NOT NULL);
ALTER TABLE orders ADD CONSTRAINT orders_priority_check CHECK (priority IN ('normal','urgent'));
ALTER TABLE orders ADD CONSTRAINT orders_urgency_status_check
  CHECK (urgency_status IS NULL OR urgency_status IN ('pending','approved','declined','revoked'));
-- Urgent only when an authorised person has approved it
ALTER TABLE orders ADD CONSTRAINT orders_urgent_needs_approval CHECK (priority = 'normal' OR urgency_status = 'approved');
-- Every decision records who made it, when, and why
ALTER TABLE orders ADD CONSTRAINT orders_decision_recorded
  CHECK ((urgency_status IN ('approved','declined','revoked')) =
         (urgency_decided_by IS NOT NULL AND urgency_decided_at IS NOT NULL AND urgency_decision_reason IS NOT NULL)
         OR urgency_status IS NULL OR urgency_status = 'pending');
-- Nobody can approve their own urgent request
ALTER TABLE orders ADD CONSTRAINT orders_no_self_approval
  CHECK (urgency_decided_by IS NULL OR urgency_decided_by <> requester_id);

CREATE INDEX orders_urgency_idx ON orders (urgency_status);
CREATE INDEX orders_shed_idx ON orders (shed_id);
`;

interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [{ version: 2, name: 'workflow, approvals and completion dates', sql: MIGRATION_2 }];
export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

const MIGRATION_LOCK = 72_640_216;

function statements(sql: string): string[] {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
}

/** Creates the v1 tables if needed, then applies any migrations not yet applied — each in a transaction. */
export async function migrate(db: Migratable): Promise<void> {
  for (const statement of SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean)) {
    await db.query(statement);
  }
  await db.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INT PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())'
  );
  for (const m of MIGRATIONS) {
    await db.transaction(async (tx) => {
      // Serialises concurrent first starts (for example several serverless instances).
      await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
      const [done] = await tx.query<{ version: number }>('SELECT version FROM schema_migrations WHERE version = $1', [m.version]);
      if (done) return;
      for (const statement of statements(m.sql)) await tx.query(statement);
      await tx.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
    });
  }
}
