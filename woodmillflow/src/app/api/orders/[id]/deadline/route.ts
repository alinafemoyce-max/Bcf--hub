import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, readJson } from '@/server/http';
import { changeConfirmedCompletion } from '@/server/orders';
import { deadlineChangeSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Woodmill only: change the confirmed completion date, with a reason the requester will see. */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { db, user } = await context();
  const body = await readJson(req, deadlineChangeSchema);
  const order = await changeConfirmedCompletion(db, user, (await ctx.params).id, body);
  return NextResponse.json({ order });
});
