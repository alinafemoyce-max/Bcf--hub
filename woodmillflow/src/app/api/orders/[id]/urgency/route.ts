import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, readJson } from '@/server/http';
import { decideUrgentRequest } from '@/server/orders';
import { urgencyDecisionSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Authorised team leaders and managers only, within their approval areas, never for their own orders. */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { db, user } = await context();
  const body = await readJson(req, urgencyDecisionSchema);
  const order = await decideUrgentRequest(db, user, (await ctx.params).id, body);
  return NextResponse.json({ order });
});
