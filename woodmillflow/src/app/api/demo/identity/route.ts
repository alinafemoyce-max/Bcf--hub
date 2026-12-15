import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { handler, jsonError, readJson } from '@/server/http';
import { getSignedInUser } from '@/server/org';
import { IDENTITY_COOKIE, isDemoMode } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Simulated sign-in: choose a fictional demo identity. Disabled entirely when DEMO_MODE=false. */
export const POST = handler(async (req: NextRequest) => {
  if (!isDemoMode()) return jsonError('Demo sign-in is only available in demo mode.', 403);
  const { userId } = await readJson(req, z.object({ userId: z.string().uuid() }));
  const user = await getSignedInUser(await getDb(), userId);
  if (!user) return jsonError('That demo identity does not exist.', 404);
  const res = NextResponse.json({ user });
  res.cookies.set(IDENTITY_COOKIE, user.id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: 60 * 60 * 24 * 30
  });
  return res;
});

/** Sign out of the demo identity. */
export const DELETE = handler(async () => {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(IDENTITY_COOKIE);
  return res;
});
