'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ShieldAlert, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';
import type { DemoIdentity } from './app-shell';
import { switchIdentity } from '@/lib/client';
import { ROLE_LABELS, type UserRole } from '@/lib/domain';

/**
 * Shown when a page needs a role the current (simulated) sign-in does not have. The server
 * refuses the page's data anyway; this just offers the matching demo identities.
 */
export function SignInGate({
  title,
  roles,
  identities,
  demoMode
}: {
  title: string;
  roles: UserRole[];
  identities: DemoIdentity[];
  demoMode: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  if (!demoMode) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardContent className="flex gap-4">
          <ShieldAlert className="size-8 shrink-0 text-danger" aria-hidden />
          <div>
            <h2 className="font-semibold text-navy">Sign-in required</h2>
            <p className="mt-1 text-sm text-muted">Demo mode is switched off and company sign-in has not been set up.</p>
          </div>
        </CardContent>
      </Card>
    );
  }
  const options = identities.filter((i) => roles.includes(i.role));
  return (
    <Card className="mx-auto max-w-lg">
      <CardContent>
        <h2 className="text-xl font-semibold text-navy">{title}</h2>
        <p className="mt-1.5 text-sm text-muted">
          This page is for: {roles.map((r) => ROLE_LABELS[r]).join(', ')}. Choose a fictional demo identity. Sign-in is
          simulated here; a real system would use company sign-in.
        </p>
        <ul className="mt-5 grid gap-2">
          {options.map((i) => (
            <li key={i.id}>
              <Button
                variant="secondary"
                size="lg"
                className="w-full justify-start"
                loading={busy === i.id}
                disabled={busy !== null}
                data-testid={`sign-in-${i.id}`}
                onClick={async () => {
                  setBusy(i.id);
                  try {
                    await switchIdentity(i.id);
                    router.refresh();
                  } catch (e) {
                    toast.error((e as Error).message);
                    setBusy(null);
                  }
                }}
              >
                {busy !== i.id && <UserRound aria-hidden />}
                <span className="truncate">
                  {i.name}
                  <span className="font-normal text-muted"> — {i.job_title ?? ROLE_LABELS[i.role]}</span>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
