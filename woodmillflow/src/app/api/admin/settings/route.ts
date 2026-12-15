import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, readJson } from '@/server/http';
import { getSettings, requireCapability, updateSettings } from '@/server/org';
import { settingsSchema } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const { db, user } = await context();
  requireCapability(user, 'settings.manage', 'Only an administrator can view these rules.');
  return NextResponse.json({ settings: await getSettings(db) });
});

export const PUT = handler(async (req: NextRequest) => {
  const { db, user } = await context();
  const body = await readJson(req, settingsSchema);
  return NextResponse.json({ settings: await updateSettings(db, user, body) });
});
