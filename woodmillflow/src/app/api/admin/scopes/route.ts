import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { context, handler, readJson } from '@/server/http';
import { addScope, getReferenceData, listApprovers, removeScope } from '@/server/org';
import { scopeSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Approval areas: who may approve urgent requests for which sheds, departments and teams. Administrators only. */
export const GET = handler(async () => {
  const { db, user } = await context();
  const approvers = await listApprovers(db, user);
  return NextResponse.json({ approvers, reference: await getReferenceData(db, true) });
});

export const POST = handler(async (req: NextRequest) => {
  const { db, user } = await context();
  await addScope(db, user, await readJson(req, scopeSchema));
  return NextResponse.json({ approvers: await listApprovers(db, user) });
});

export const DELETE = handler(async (req: NextRequest) => {
  const { db, user } = await context();
  const { id } = await readJson(req, z.object({ id: z.number().int().positive() }));
  await removeScope(db, user, id);
  return NextResponse.json({ approvers: await listApprovers(db, user) });
});
