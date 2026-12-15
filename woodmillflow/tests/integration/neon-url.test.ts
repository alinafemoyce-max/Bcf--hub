import { describe, expect, it } from 'vitest';
import { createPostgresDatabase } from '@/server/db';

// Runs only when a real PostgreSQL server is available (TEST_DATABASE_URL).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('connecting with a Neon-style connection string', () => {
  it('connects even when the string carries channel_binding=require', async () => {
    const withNeonParams = `${url}${url!.includes('?') ? '&' : '?'}sslmode=disable&channel_binding=require`;
    const db = await createPostgresDatabase(withNeonParams);
    const [row] = await db.query<{ ok: number }>('SELECT 1 AS ok');
    expect(row.ok).toBe(1);
    await db.close();
  });
});
