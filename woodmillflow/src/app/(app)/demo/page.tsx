import type { Metadata } from 'next';
import { Database, ShieldCheck, UserRound } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { IdentityPicker } from '@/components/app-shell';
import { ResetDemo } from '@/components/reset-demo';
import { getDb, storageDescription } from '@/server/db';
import { getCurrentUser, isDemoMode } from '@/server/session';
import { listDemoIdentitiesWithAreas } from '@/server/org';
import { ROLE_LABELS } from '@/lib/domain';
import { formatUkDateTime } from '@/lib/format';

export const metadata: Metadata = { title: 'Demo Settings' };
export const dynamic = 'force-dynamic';

export default async function DemoPage() {
  const user = await getCurrentUser().catch(() => null);
  const demo = isDemoMode();
  let identities: Awaited<ReturnType<typeof listDemoIdentitiesWithAreas>> = [];
  let storage = 'Unavailable';
  let orderCount: number | null = null;
  let kind: 'pglite' | 'postgres' | null = null;
  try {
    const db = await getDb();
    kind = db.kind;
    storage = storageDescription(db.kind);
    const [row] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM orders');
    orderCount = row.n;
    identities = await listDemoIdentitiesWithAreas(db);
  } catch (e) {
    storage = (e as Error).message;
  }
  const pinSet = Boolean(process.env.DEMO_RESET_PIN);
  const resetAvailable = demo && kind !== null && (pinSet || kind === 'pglite');

  return (
    <>
      <PageHeader eyebrow="Demonstration" title="Demo Settings" description="Controls for presenting the concept. None of these exist in a production system." />
      <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="size-5 text-marine" aria-hidden /> Demo sign-in (simulated)
              </CardTitle>
              <CardDescription>
                Choose who you are acting as. There is no password: this is a demonstration convenience, not security. The server
                checks every action against the chosen person’s role and approval areas, which are stored in the database.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="max-w-md">
              <IdentityPicker user={user} identities={identities} compact />
            </div>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[560px] text-left text-sm" data-testid="identities-table">
                <thead className="bg-surface text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Fictional person</th>
                    <th className="px-3 py-2 font-semibold">Role</th>
                    <th className="px-3 py-2 font-semibold">Can approve urgent requests for</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {identities.map((i) => (
                    <tr key={i.id}>
                      <td className="px-3 py-2">
                        <span className="font-semibold text-ink">{i.name}</span>
                        <span className="block text-xs text-muted tabular">
                          Clock {i.clock_number}
                          {i.job_title ? ` · ${i.job_title}` : ''}
                        </span>
                      </td>
                      <td className="px-3 py-2">{ROLE_LABELS[i.role]}</td>
                      <td className="px-3 py-2 text-muted">{i.areas.length ? i.areas.join(', ') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="rounded-lg bg-warn-50 px-3.5 py-2.5 text-sm text-ink">
              With <code className="font-semibold">DEMO_MODE=false</code> the picker is switched off and every protected action is refused
              until company sign-in (for example Microsoft Entra ID) is connected. The organisation structure shown is invented and has
              not been validated with Sunseeker.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-marine" aria-hidden /> What is real, what is simulated
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-ink">
            <p>
              <span className="font-semibold text-ok">Working:</span> order submission, the seven-stage workflow, urgent-request
              approval by area, completion dates, overdue flags, the audit history, and permission checks on the server and in the database.
            </p>
            <p>
              <span className="font-semibold text-warn">Simulated:</span> sign-in (demo identities, no password), notifications
              (shown on the tracking page only; no email or Teams), and all people, sheds, departments, teams and orders.
            </p>
            <p>
              <span className="font-semibold text-muted">Demonstration defaults, not targets:</span> 2 working-day turnaround,
              16:00 end of shift, Monday–Friday working days.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Database className="size-5 text-marine" aria-hidden /> Data
              </CardTitle>
              <CardDescription>Orders are stored on the server, so every connected device sees the same data.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="font-semibold text-muted">Storage</dt>
                <dd className="text-ink" data-testid="storage">{storage}</dd>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="font-semibold text-muted">Orders stored</dt>
                  <dd className="text-ink tabular" data-testid="order-count">{orderCount ?? '—'}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-muted">Server time (UK)</dt>
                  <dd className="text-ink tabular">{formatUkDateTime(new Date())}</dd>
                </div>
              </div>
            </dl>
            <ResetDemo
              pinRequired={pinSet}
              available={resetAvailable}
              unavailableReason={
                !demo ? 'Reset is disabled outside demo mode.' : kind === 'postgres' && !pinSet ? 'Set DEMO_RESET_PIN on the server to enable reset for a hosted database.' : undefined
              }
            />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2" id="about">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-marine" aria-hidden /> About this prototype
              </CardTitle>
              <CardDescription>Scope, data handling and what a real pilot would need.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-6 text-sm leading-relaxed text-ink md:grid-cols-2">
            <div className="space-y-2">
              <h3 className="font-semibold text-navy">What this is</h3>
              <p>
                An independent proof of concept created by an apprentice to support a conversation with IT. It is not approved
                for operational use and is not connected to any company system.
              </p>
              <h3 className="pt-2 font-semibold text-navy">Data</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>All names, clock numbers, production lines and orders are fictional.</li>
                <li>Clock-number format is a configurable placeholder, not a real company format.</li>
                <li>Times are stored in UTC and shown in UK time.</li>
              </ul>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-navy">Safeguards already in the concept</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>All submissions are validated again on the server.</li>
                <li>Tracking links use random, unguessable tokens — not order numbers.</li>
                <li>Operator internal notes are never sent to the tracking page.</li>
                <li>Status changes follow fixed rules and are recorded in a history log.</li>
                <li>Duplicate submissions are prevented (idempotency key).</li>
              </ul>
              <h3 className="pt-2 font-semibold text-navy">Needed before any real pilot</h3>
              <p>
                Company sign-in (for example Microsoft Entra ID), role permissions, an IT-approved hosting environment, a data
                retention policy, audit requirements and a security review — or use of an existing company platform instead.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
