import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { OrderDetail } from '@/components/operator/order-detail';
import { SignInGate } from '@/components/role-gate';
import { pageAccess } from '@/server/page-access';

export const metadata: Metadata = { title: 'Order Details' };
export const dynamic = 'force-dynamic';

export default async function ApproverOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const roles = ['team_leader', 'manager'] as const;
  const { user, allowed, identities, demoMode } = await pageAccess([...roles]);
  if (!allowed) return <SignInGate title="Approvals and area orders" roles={[...roles]} identities={identities} demoMode={demoMode} />;
  const { id } = await params;
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/approvals" className="mb-4 inline-flex h-11 items-center gap-2 text-sm font-semibold text-marine">
        <ArrowLeft className="size-4" aria-hidden /> Back to approvals
      </Link>
      <OrderDetail orderId={id} mode="approver" currentClock={user!.clockNumber} />
    </div>
  );
}
