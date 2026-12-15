import type { Database, Queryable } from './db';
import { forbidden, ServiceError } from './errors';
import { roleCan, SCOPE_LABELS, type Capability, type ScopeType, type UserRole } from '@/lib/domain';
import { resolveSettings, settingsSchema, type AppSettings } from '@/lib/settings';
import type { ApprovalScope, ListItem, ReferenceData, SignedInUser } from '@/lib/types';

/**
 * Organisation structure, approval areas and rules. None of Sunseeker's real structure is
 * assumed: sheds, departments, teams and production lines are editable lists, and who may
 * approve urgent requests for which areas is stored as data.
 */

export function requireCapability(actor: SignedInUser | null, capability: Capability, message?: string): SignedInUser {
  if (!actor) throw forbidden('Please choose who you are signed in as (demo sign-in).');
  if (!roleCan(actor.role, capability)) throw forbidden(message ?? 'Your role does not allow this action.');
  return actor;
}

async function loadScopes(db: Queryable, userId: string): Promise<ApprovalScope[]> {
  const rows = await db.query<{ id: number; scope_type: ScopeType; scope_id: number | null; area_name: string | null }>(
    `SELECT sc.id, sc.scope_type, sc.scope_id,
            CASE sc.scope_type WHEN 'shed' THEN s.name WHEN 'department' THEN d.name WHEN 'team' THEN t.name END AS area_name
       FROM approval_scopes sc
       LEFT JOIN sheds s ON sc.scope_type = 'shed' AND s.id = sc.scope_id
       LEFT JOIN departments d ON sc.scope_type = 'department' AND d.id = sc.scope_id
       LEFT JOIN teams t ON sc.scope_type = 'team' AND t.id = sc.scope_id
      WHERE sc.user_id = $1 ORDER BY sc.scope_type, area_name`,
    [userId]
  );
  return rows.map((r) => ({
    id: r.id,
    type: r.scope_type,
    areaId: r.scope_id,
    areaName: r.scope_type === 'all' ? SCOPE_LABELS.all : `${SCOPE_LABELS[r.scope_type]}: ${r.area_name ?? 'unknown'}`
  }));
}

/** Loads a person by id, with role and approval areas from the database (never from the browser). */
export async function getSignedInUser(db: Queryable, userId: string | null | undefined): Promise<SignedInUser | null> {
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const [u] = await db.query<{
    id: string; name: string; clock_number: string; role: UserRole; job_title: string | null;
    shed_id: number | null; department_id: number | null; team_id: number | null;
  }>(
    `SELECT id, name, clock_number, role, job_title, shed_id, department_id, team_id
       FROM users WHERE id = $1 AND active AND is_demo_identity AND role <> 'system'`,
    [userId]
  );
  if (!u) return null;
  return {
    id: u.id, name: u.name, clockNumber: u.clock_number, role: u.role, jobTitle: u.job_title,
    shedId: u.shed_id, departmentId: u.department_id, teamId: u.team_id, scopes: await loadScopes(db, u.id)
  };
}

export async function listDemoIdentities(db: Queryable) {
  return db.query<{ id: string; name: string; role: UserRole; job_title: string | null; clock_number: string }>(
    `SELECT id, name, role, job_title, clock_number FROM users WHERE is_demo_identity AND active AND role <> 'system'
      ORDER BY CASE role WHEN 'employee' THEN 0 WHEN 'operator' THEN 1 WHEN 'team_leader' THEN 2 WHEN 'manager' THEN 3 ELSE 4 END, name`
  );
}

/* ----------------------------------- settings ----------------------------------- */

export async function getSettings(db: Queryable): Promise<AppSettings> {
  const [row] = await db.query<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'rules'`);
  let value = row?.value;
  // Tolerate a value stored as JSON text (some drivers double-encode JSON parameters).
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = undefined;
    }
  }
  return resolveSettings(value);
}

export async function updateSettings(db: Database, actor: SignedInUser | null, input: unknown): Promise<AppSettings> {
  const admin = requireCapability(actor, 'settings.manage', 'Only an administrator can change these rules.');
  const parsed = settingsSchema.parse(input);
  parsed.workingDays = [...new Set(parsed.workingDays)].sort();
  parsed.nonWorkingDates = [...new Set(parsed.nonWorkingDates)].sort();
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES ('rules', ($1::text)::jsonb, now(), $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [JSON.stringify(parsed), admin.id]
  );
  return parsed;
}

/* ------------------------------- reference lists -------------------------------- */

const LIST_TABLES = { sheds: 'sheds', departments: 'departments', teams: 'teams', production_lines: 'production_lines' } as const;
export type ListName = keyof typeof LIST_TABLES;

async function list(db: Queryable, table: string, includeInactive: boolean): Promise<ListItem[]> {
  return db.query<ListItem>(
    `SELECT id, name, active FROM ${table} ${includeInactive ? '' : 'WHERE active'} ORDER BY sort_order, name`
  );
}

export async function getReferenceData(db: Queryable, includeInactive = false): Promise<ReferenceData> {
  const [sheds, departments, teams, productionLines, settings] = await Promise.all([
    list(db, 'sheds', includeInactive),
    list(db, 'departments', includeInactive),
    list(db, 'teams', includeInactive),
    list(db, 'production_lines', includeInactive),
    getSettings(db)
  ]);
  return { sheds, departments, teams, productionLines, settings };
}

export async function addListItem(db: Queryable, actor: SignedInUser | null, listName: ListName, name: string) {
  requireCapability(actor, 'settings.manage', 'Only an administrator can change these lists.');
  const table = LIST_TABLES[listName];
  try {
    await db.query(`INSERT INTO ${table} (name, sort_order) VALUES ($1, (SELECT COALESCE(max(sort_order), 0) + 1 FROM ${table}))`, [name]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ServiceError(`"${name}" is already in the list.`, 409, { name: 'Already in the list' });
    throw e;
  }
}

/** Items are switched off rather than deleted, so past orders keep their details. */
export async function setListItemActive(db: Queryable, actor: SignedInUser | null, listName: ListName, id: number, active: boolean) {
  requireCapability(actor, 'settings.manage', 'Only an administrator can change these lists.');
  const rows = await db.query(`UPDATE ${LIST_TABLES[listName]} SET active = $2 WHERE id = $1 RETURNING id`, [id, active]);
  if (!rows.length) throw new ServiceError('That list item was not found.', 404);
}

/* ------------------------------- approval areas --------------------------------- */

export async function listApprovers(db: Queryable, actor: SignedInUser | null) {
  requireCapability(actor, 'settings.manage', 'Only an administrator can view approval assignments.');
  const people = await db.query<{ id: string; name: string; role: UserRole; job_title: string | null }>(
    `SELECT id, name, role, job_title FROM users WHERE role IN ('team_leader','manager') AND active ORDER BY role DESC, name`
  );
  return Promise.all(people.map(async (p) => ({ ...p, scopes: await loadScopes(db, p.id) })));
}

export async function addScope(
  db: Queryable,
  actor: SignedInUser | null,
  input: { userId: string; type: ScopeType; areaId: number | null }
) {
  requireCapability(actor, 'settings.manage', 'Only an administrator can change approval assignments.');
  const [target] = await db.query<{ role: UserRole }>('SELECT role FROM users WHERE id = $1 AND active', [input.userId]);
  if (!target) throw new ServiceError('That person was not found.', 404);
  if (target.role !== 'team_leader' && target.role !== 'manager') {
    throw new ServiceError('Approval areas can only be given to team leaders and managers.', 422);
  }
  if (input.type === 'all') {
    if (target.role !== 'manager') throw new ServiceError('Only managers can approve for all areas.', 422);
    input.areaId = null;
  } else {
    if (!input.areaId) throw new ServiceError('Choose an area.', 422, { areaId: 'Choose an area' });
    const table = input.type === 'shed' ? 'sheds' : input.type === 'department' ? 'departments' : 'teams';
    const [area] = await db.query(`SELECT id FROM ${table} WHERE id = $1`, [input.areaId]);
    if (!area) throw new ServiceError('That area was not found.', 404);
  }
  try {
    await db.query('INSERT INTO approval_scopes (user_id, scope_type, scope_id) VALUES ($1, $2, $3)', [input.userId, input.type, input.areaId]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ServiceError('That person already approves for this area.', 409);
    throw e;
  }
}

export async function removeScope(db: Queryable, actor: SignedInUser | null, scopeId: number) {
  requireCapability(actor, 'settings.manage', 'Only an administrator can change approval assignments.');
  const rows = await db.query('DELETE FROM approval_scopes WHERE id = $1 RETURNING id', [scopeId]);
  if (!rows.length) throw new ServiceError('That approval area was not found.', 404);
}

/** Demo identities with their approval areas, for the Demo Settings page (fictional data only). */
export async function listDemoIdentitiesWithAreas(db: Queryable) {
  const people = await listDemoIdentities(db);
  return Promise.all(people.map(async (p) => ({ ...p, areas: (await loadScopes(db, p.id)).map((s) => s.areaName) })));
}
