import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { OperatorDashboard } from '@/components/operator/dashboard';
import { SignInGate } from '@/components/role-gate';
import { pageAccess } from '@/server/page-access';

export const metadata: Metadata = { title: 'Woodmill Work Queue' };
export const dynamic = 'force-dynamic';

export default async function OperatorPage() {
  const { user, allowed, identities, demoMode } = await pageAccess(['operator']);
  if (!allowed) return <SignInGate title="Woodmill work queue" roles={['operator']} identities={identities} demoMode={demoMode} />;
  return (
    <>
      <PageHeader
        eyebrow="Woodmill Operator"
        title="Work Queue"
        description={`Approved urgent orders first, then first come, first served. Signed in (simulated) as ${user!.name}.`}
      />
      <Suspense>
        <OperatorDashboard mode="operator" currentClock={user!.clockNumber} />
      </Suspense>
    </>
  );
}
