import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { OperatorDashboard } from '@/components/operator/dashboard';
import { SignInGate } from '@/components/role-gate';
import { pageAccess } from '@/server/page-access';

export const metadata: Metadata = { title: 'Approvals & Area Orders' };
export const dynamic = 'force-dynamic';

export default async function ApprovalsPage() {
  const roles = ['team_leader', 'manager'] as const;
  const { user, allowed, identities, demoMode } = await pageAccess([...roles]);
  if (!allowed) return <SignInGate title="Approvals and area orders" roles={[...roles]} identities={identities} demoMode={demoMode} />;
  const areas = user!.scopes.map((s) => s.areaName).join(', ') || 'none assigned';
  return (
    <>
      <PageHeader
        eyebrow={user!.role === 'manager' ? 'Manager' : 'Team Leader'}
        title="Approvals & Area Orders"
        description={`Urgent requests and orders for your approval areas: ${areas}. Signed in (simulated) as ${user!.name}.`}
      />
      <Suspense>
        <OperatorDashboard mode="approver" currentClock={user!.clockNumber} />
      </Suspense>
    </>
  );
}
