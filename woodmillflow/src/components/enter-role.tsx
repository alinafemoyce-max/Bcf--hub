'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from './ui/button';
import { switchIdentity } from '@/lib/client';
import { cn } from '@/lib/utils';

/** Landing-page buttons: sign in (simulated) as a fictional demo identity, then open that view. */
export function EnterRoleButton({
  userId,
  label,
  href,
  testId,
  variant = 'primary',
  size = 'xl',
  className
}: {
  userId: string | undefined;
  label: string;
  href: string;
  testId: string;
  variant?: 'primary' | 'navy' | 'secondary';
  size?: 'lg' | 'xl';
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size={size}
      className={cn('w-full', className)}
      variant={variant}
      loading={busy}
      disabled={!userId}
      data-testid={testId}
      onClick={async () => {
        if (!userId) return;
        setBusy(true);
        try {
          await switchIdentity(userId);
          router.push(href);
          router.refresh();
        } catch (e) {
          toast.error((e as Error).message);
          setBusy(false);
        }
      }}
    >
      {label} {!busy && <ArrowRight aria-hidden />}
    </Button>
  );
}
