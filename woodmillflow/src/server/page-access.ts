import { getDb } from './db';
import { listDemoIdentities } from './org';
import { getCurrentUser, isDemoMode } from './session';
import type { UserRole } from '@/lib/domain';

/** For pages: who is signed in, whether their role fits, and the demo identities to offer if not. */
export async function pageAccess(roles: UserRole[]) {
  const user = await getCurrentUser();
  const allowed = Boolean(user && roles.includes(user.role));
  const identities = allowed || !isDemoMode() ? [] : await listDemoIdentities(await getDb());
  return { user, allowed, identities, demoMode: isDemoMode() };
}
