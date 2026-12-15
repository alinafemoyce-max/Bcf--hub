import { AppShell } from '@/components/app-shell';
import { getDb } from '@/server/db';
import { listDemoIdentities } from '@/server/org';
import { getCurrentUser, isDemoMode } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser().catch(() => null);
  const identities = isDemoMode() ? await listDemoIdentities(await getDb()).catch(() => []) : [];
  return (
    <AppShell user={user} identities={identities}>
      {children}
    </AppShell>
  );
}
