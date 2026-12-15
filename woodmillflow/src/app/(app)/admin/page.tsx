import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import { AdminConfig } from '@/components/admin/admin-config';
import { SignInGate } from '@/components/role-gate';
import { pageAccess } from '@/server/page-access';

export const metadata: Metadata = { title: 'Configuration' };
export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const { user, allowed, identities, demoMode } = await pageAccess(['admin']);
  if (!allowed) return <SignInGate title="Configuration" roles={['admin']} identities={identities} demoMode={demoMode} />;
  return (
    <>
      <PageHeader
        eyebrow="Administrator"
        title="Configuration"
        description={`Approval areas, organisation lists and completion-date rules. Signed in (simulated) as ${user!.name}. Only administrators can change these — checked by the server.`}
      />
      <AdminConfig />
    </>
  );
}
