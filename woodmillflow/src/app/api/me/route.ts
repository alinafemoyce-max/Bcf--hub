import { NextResponse } from 'next/server';
import { context, handler } from '@/server/http';
import { listDemoIdentities } from '@/server/org';
import { isDemoMode } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Who is signed in (simulated), and the demo identities that can be chosen. */
export const GET = handler(async () => {
  const { db, user } = await context();
  return NextResponse.json({ user, demoMode: isDemoMode(), identities: isDemoMode() ? await listDemoIdentities(db) : [] });
});
