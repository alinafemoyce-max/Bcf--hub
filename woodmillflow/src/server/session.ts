import { cookies } from 'next/headers';
import { getDb } from './db';
import { getSignedInUser } from './org';
import type { SignedInUser } from '@/lib/types';

/**
 * SIMULATED SIGN-IN — NOT AUTHENTICATION.
 *
 * In demo mode the presenter picks one of the fictional demo identities. The browser only stores
 * WHICH identity was picked; that person's role and approval areas are always read from the
 * database on the server, and every action is checked against them there.
 *
 * There is no password, so anyone using a demo can pick any identity. With DEMO_MODE=false the
 * identity picker is switched off and every protected action is refused until real company
 * sign-in (for example Microsoft Entra ID) replaces this module.
 */

export const IDENTITY_COOKIE = 'wf_user';
export const ACCESS_COOKIE = 'wf_access';

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE !== 'false';
}

/** The signed-in demo identity, or null. */
export async function getCurrentUser(): Promise<SignedInUser | null> {
  if (!isDemoMode()) return null;
  const id = (await cookies()).get(IDENTITY_COOKIE)?.value;
  if (!id) return null;
  return getSignedInUser(await getDb(), id);
}
