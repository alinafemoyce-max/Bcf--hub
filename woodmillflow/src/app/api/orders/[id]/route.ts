import { NextResponse, type NextRequest } from 'next/server';
import { context, handler, jsonError } from '@/server/http';
import { getOrderById } from '@/server/orders';

export const dynamic = 'force-dynamic';

export const GET = handler(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { db, user } = await context();
  const order = await getOrderById(db, user, (await ctx.params).id);
  return order ? NextResponse.json({ order, serverTime: new Date().toISOString() }) : jsonError('Order not found.', 404);
});
