import { describe, expect, it } from 'vitest';
import { createPgliteDatabase, createPostgresDatabase, type Database } from '@/server/db';
import { migrate, SCHEMA_SQL, SCHEMA_VERSION } from '@/server/schema';
import { seedIfEmpty } from '@/server/seed';

async function emptyDatabase(): Promise<Database> {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? await createPostgresDatabase(url) : await createPgliteDatabase();
  if (url) {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
  }
  return db;
}

describe('upgrading a version 1 database (existing data is converted, not lost)', () => {
  it('converts old statuses, keeps every order and history row, and records why', async () => {
    const db = await emptyDatabase();
    // Build the database exactly as the first prototype did, with old-style data.
    for (const statement of SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean)) await db.query(statement);
    await db.query(`INSERT INTO departments (name) VALUES ('Shed 2')`);
    await db.query(`INSERT INTO production_lines (name) VALUES ('Manhattan 68')`);
    const [u] = await db.query<{ id: string }>(`INSERT INTO users (clock_number, name, role) VALUES ('111111','Legacy Person','employee') RETURNING id`);
    const [op] = await db.query<{ id: string }>(`INSERT INTO users (clock_number, name, role) VALUES ('900101','Operator','operator') RETURNING id`);
    const legacy = [
      ['WM-2026-0001', 'clarification_required', 'normal', null, null],
      ['WM-2026-0002', 'rejected', 'normal', null, null],
      ['WM-2026-0003', 'in_progress', 'urgent', 'Line stoppage', 'high'],
      ['WM-2026-0004', 'collected', 'normal', null, 'normal']
    ] as const;
    for (const [ref, status, reqPri, reason, approved] of legacy) {
      const [o] = await db.query<{ id: string }>(
        `INSERT INTO orders (reference, requester_id, requester_name, requester_clock, department_id, production_line_id,
           status, requested_priority, urgent_reason, approved_priority, date_required, tracking_token)
         VALUES ($1,$2,'Legacy Person','111111',1,1,$3,$4,$5,$6,'2026-10-15',$7) RETURNING id`,
        [ref, u.id, status, reqPri, reason, approved, `tok-${ref}-aaaaaaaaaaaaaaaaaaaaaaaa`]
      );
      await db.query(
        `INSERT INTO order_items (order_id, position, material_category, material_description, thickness_mm, length_mm, width_mm, quantity, cutting_requirements)
         VALUES ($1,1,'plywood','Birch plywood',18,800,400,3,ARRAY['straight_cut'])`,
        [o.id]
      );
      await db.query(`INSERT INTO status_history (order_id, previous_status, new_status, changed_by) VALUES ($1,NULL,'submitted',$2)`, [o.id, u.id]);
      if (status !== 'in_progress' && status !== 'collected') {
        await db.query(`INSERT INTO status_history (order_id, previous_status, new_status, changed_by, comment) VALUES ($1,'submitted',$2,$3,'old comment')`, [o.id, status, op.id]);
      }
    }

    await migrate(db);
    await migrate(db); // running again changes nothing

    const [{ version }] = await db.query<{ version: number }>('SELECT max(version)::int AS version FROM schema_migrations');
    expect(version).toBe(SCHEMA_VERSION);
    const rows = await db.query<{ reference: string; status: string; status_reason: string | null; hold_from_status: string | null; priority: string; urgency_status: string | null; requested_completion_at: Date | string | null }>(
      'SELECT reference, status, status_reason, hold_from_status, priority, urgency_status, requested_completion_at FROM orders ORDER BY reference'
    );
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ status: 'on_hold', status_reason: 'Awaiting information', hold_from_status: 'submitted' });
    expect(rows[1]).toMatchObject({ status: 'cancelled', status_reason: 'Rejected by woodmill' });
    expect(rows[2]).toMatchObject({ status: 'in_progress', priority: 'normal', urgency_status: 'pending' });
    expect(new Date(rows[0].requested_completion_at!).toISOString()).toBe('2026-10-15T15:00:00.000Z'); // 16:00 BST

    const statuses = await db.query<{ s: string }>(`SELECT DISTINCT new_status AS s FROM status_history WHERE event_type = 'status'`);
    expect(statuses.map((r) => r.s).sort()).toEqual(['cancelled', 'on_hold', 'submitted']);
    const [{ items }] = await db.query<{ items: number }>('SELECT count(*)::int AS items FROM order_items');
    expect(items).toBe(4);
    const notes = await db.query<{ comment: string }>(`SELECT comment FROM status_history WHERE event_type = 'note'`);
    expect(notes).toHaveLength(1);
    expect(notes[0].comment).toMatch(/was not carried over/);
    await db.close();
  });

  it('builds and seeds a brand-new database', async () => {
    const db = await emptyDatabase();
    await migrate(db);
    await seedIfEmpty(db);
    const [{ n }] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM orders');
    expect(n).toBe(10);
    const [{ scopes }] = await db.query<{ scopes: number }>('SELECT count(*)::int AS scopes FROM approval_scopes');
    expect(scopes).toBe(7);
    await db.close();
  });
});

describe('rules enforced by the database itself', () => {
  it('rejects self-approval, unapproved urgency and holds without reasons', async () => {
    const db = await emptyDatabase();
    await migrate(db);
    await seedIfEmpty(db);
    const [o] = await db.query<{ id: string; requester_id: string }>(`SELECT id, requester_id FROM orders WHERE status = 'submitted' LIMIT 1`);
    const attempt = (sql: string, params: unknown[]) => db.query(sql, params).then(() => 'ok', (e: { message?: string }) => e.message ?? 'error');
    expect(await attempt(
      `UPDATE orders SET urgency_status='approved', priority='urgent', urgency_decided_by=$2, urgency_decided_at=now(), urgency_decision_reason='x' WHERE id=$1`,
      [o.id, o.requester_id]
    )).toMatch(/orders_no_self_approval/);
    expect(await attempt(`UPDATE orders SET priority='urgent' WHERE id=$1`, [o.id])).toMatch(/orders_urgent_needs_approval/);
    expect(await attempt(`UPDATE orders SET status='on_hold', hold_from_status='submitted' WHERE id=$1`, [o.id])).toMatch(/orders_reason_check/);
    expect(await attempt(
      `UPDATE orders SET urgency_status='approved', priority='urgent' WHERE id=$1`, [o.id]
    )).toMatch(/orders_decision_recorded/);
    await db.close();
  });
});
