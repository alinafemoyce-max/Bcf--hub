import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { context, handler, readJson } from '@/server/http';
import { createOrder, getNewestOrder, getStatusCounts, listOrders } from '@/server/orders';
import { idempotencyKeySchema, orderSchema } from '@/lib/validation';
import { ORDER_STATUSES, type OrderStatus } from '@/lib/domain';

export const dynamic = 'force-dynamic';

/** Submit a new cutting request. Validation runs again here regardless of the browser. */
export const POST = handler(async (req: NextRequest) => {
  const body = await readJson(req, z.object({ idempotencyKey: idempotencyKeySchema, order: z.unknown() }));
  const data = orderSchema().parse(body.order);
  const { order, created } = await createOrder(await getDb(), data, body.idempotencyKey);
  return NextResponse.json({ order, created }, { status: created ? 201 : 200 });
});

/** The order queue, limited to what the signed-in person may see (checked in the service layer). */
export const GET = handler(async (req: NextRequest) => {
  const { db, user } = await context();
  const params = req.nextUrl.searchParams;
  const status = (params.get('status') ?? '')
    .split(',')
    .filter((s): s is OrderStatus => (ORDER_STATUSES as readonly string[]).includes(s));
  const filters = {
    status,
    search: (params.get('q') ?? '').slice(0, 80),
    overdueOnly: params.get('overdue') === '1',
    awaitingApproval: params.get('approval') === '1'
  };
  const orders = await listOrders(db, user, filters);
  const [summary, newest] = await Promise.all([getStatusCounts(db, user), getNewestOrder(db, user!)]);
  return NextResponse.json({ orders, summary, newest, serverTime: new Date().toISOString() });
});
