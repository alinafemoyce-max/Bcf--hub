import { describe, expect, it } from 'vitest';
import { normaliseDatabaseUrl } from '@/server/db';

describe('database connection strings (hosted PostgreSQL such as Neon)', () => {
  it('removes client-only options that the server would reject', () => {
    const url = normaliseDatabaseUrl(
      'postgresql://user:secret@ep-demo-123-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require'
    );
    const parsed = new URL(url);
    expect(parsed.searchParams.get('channel_binding')).toBeNull();
    expect(parsed.searchParams.get('sslmode')).toBe('require');
    expect(parsed.username).toBe('user');
    expect(parsed.password).toBe('secret');
    expect(parsed.hostname).toBe('ep-demo-123-pooler.eu-west-2.aws.neon.tech');
    expect(parsed.pathname).toBe('/neondb');
  });

  it('treats sslrootcert=system as full certificate verification', () => {
    const parsed = new URL(normaliseDatabaseUrl('postgres://u:p@db.example.com/app?sslrootcert=system'));
    expect(parsed.searchParams.get('sslmode')).toBe('verify-full');
    expect(parsed.searchParams.get('sslrootcert')).toBeNull();
  });

  it('leaves ordinary connection strings unchanged in meaning', () => {
    const parsed = new URL(normaliseDatabaseUrl('postgres://wf:wf@127.0.0.1:5432/wf_test'));
    expect(parsed.host).toBe('127.0.0.1:5432');
    expect([...parsed.searchParams.keys()]).toEqual([]);
  });
});
