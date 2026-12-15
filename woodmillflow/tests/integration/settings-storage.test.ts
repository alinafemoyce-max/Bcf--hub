import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '@/server/db';
import { getSettings, updateSettings } from '@/server/org';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { as, CLOCK, freshDatabase } from '../helpers';

let db: Database;
beforeAll(async () => {
  db = await freshDatabase();
});
afterAll(async () => db?.close());

it('stores settings as structured data (not double-encoded text) and reads them back', async () => {
  await updateSettings(db, await as(db, CLOCK.robin), { ...DEFAULT_SETTINGS, defaultTurnaroundWorkingDays: 7 });
  const [row] = await db.query<{ kind: string }>(`SELECT jsonb_typeof(value) AS kind FROM app_settings WHERE key = 'rules'`);
  expect(row.kind).toBe('object');
  expect((await getSettings(db)).defaultTurnaroundWorkingDays).toBe(7);
});
