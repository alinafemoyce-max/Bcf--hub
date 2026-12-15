import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, readJson } from '@/server/http';
import { setPriorityException } from '@/server/orders';
import { priorityExceptionSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Authorised exception (raise to Urgent or return to Standard): approvers only, with a justification. */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { db, user } = await context();
  const body = await readJson(req, priorityExceptionSchema);
  const order = await setPriorityException(db, user, (await ctx.params).id, body);
  return NextResponse.json({ order });
});
