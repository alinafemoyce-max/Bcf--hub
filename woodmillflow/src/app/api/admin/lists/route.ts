import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, readJson } from '@/server/http';
import { addListItem, getReferenceData, setListItemActive } from '@/server/org';
import { listNameSchema, listToggleSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Add an item to a configurable list (sheds, departments, teams, production lines). Administrators only. */
export const POST = handler(async (req: NextRequest) => {
  const { db, user } = await context();
  const { list, name } = await readJson(req, listNameSchema);
  await addListItem(db, user, list, name);
  return NextResponse.json({ reference: await getReferenceData(db, true) });
});

/** Switch an item on or off. Items are never deleted, so past orders keep their details. */
export const PATCH = handler(async (req: NextRequest) => {
  const { db, user } = await context();
  const { list, id, active } = await readJson(req, listToggleSchema);
  await setListItemActive(db, user, list, id, active);
  return NextResponse.json({ reference: await getReferenceData(db, true) });
});
