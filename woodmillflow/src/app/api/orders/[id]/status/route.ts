import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, readJson } from '@/server/http';
import { changeStatusAsOperator } from '@/server/orders';
import { statusChangeSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Woodmill only: move an order through the workflow (checked in the service layer). */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { db, user } = await context();
  const body = await readJson(req, statusChangeSchema);
  const order = await changeStatusAsOperator(db, user, (await ctx.params).id, body);
  return NextResponse.json({ order });
});
