import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { handler, readJson } from '@/server/http';
import { getTokensForClock, getTrackedSummaries } from '@/server/orders';
import { getCurrentUser } from '@/server/session';
import { trackingTokenSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/**
 * "My requests": orders whose tracking links are saved on this device, plus — when signed in with a
 * demo identity — that person's own orders.
 */
export const POST = handler(async (req: NextRequest) => {
  const { tokens } = await readJson(req, z.object({ tokens: z.array(trackingTokenSchema).max(50) }));
  const db = await getDb();
  const all = new Set(tokens);
  // Signed in (simulated) as a demo identity: also show that person's own orders.
  const user = await getCurrentUser();
  if (user) {
    for (const t of await getTokensForClock(db, user.clockNumber)) all.add(t);
  }
  const orders = await getTrackedSummaries(db, [...all]);
  return NextResponse.json({ orders, serverTime: new Date().toISOString() });
});
