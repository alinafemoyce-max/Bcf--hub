'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  BookOpen,
  ClipboardList,
  ClipboardPlus,
  Factory,
  Home,
  Menu,
  QrCode,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  type LucideIcon
} from 'lucide-react';
import { toast } from 'sonner';
import { DemoNotice, Wordmark } from './brand';
import { Dialog, DialogContent } from './ui/dialog';
import { cn } from '@/lib/utils';
import { switchIdentity } from '@/lib/client';
import { ROLE_LABELS, type UserRole } from '@/lib/domain';
import type { SignedInUser } from '@/lib/types';

export interface DemoIdentity {
  id: string;
  name: string;
  role: UserRole;
  job_title: string | null;
}

interface NavItem {
  href: string;
  label: string;
  short?: string;
  icon: LucideIcon;
}

/** Where each role starts after choosing a demo identity. */
export function homeFor(role: UserRole): string {
  if (role === 'operator') return '/operator';
  if (role === 'team_leader' || role === 'manager') return '/approvals';
  if (role === 'admin') return '/admin';
  return '/request';
}

/** Menu for the signed-in role. Pages and the server enforce access; the menu just hides what is not relevant. */
function navFor(role: UserRole | null): { heading: string; items: NavItem[] }[] {
  const groups: { heading: string; items: NavItem[] }[] = [
    { heading: '', items: [{ href: '/', label: 'Home', icon: Home }] },
    {
      heading: 'Employee',
      items: [
        { href: '/request', label: 'New Request', short: 'Request', icon: ClipboardPlus },
        { href: '/requests', label: 'My Requests', short: 'My requests', icon: ClipboardList }
      ]
    }
  ];
  if (role === 'operator') {
    groups.push({ heading: 'Woodmill', items: [{ href: '/operator', label: 'Work Queue', short: 'Queue', icon: Factory }] });
  }
  if (role === 'team_leader' || role === 'manager') {
    groups.push({
      heading: role === 'manager' ? 'Management' : 'Team leader',
      items: [{ href: '/approvals', label: 'Approvals & Area Orders', short: 'Approvals', icon: ShieldCheck }]
    });
  }
  if (role === 'admin') {
    groups.push({ heading: 'Administration', items: [{ href: '/admin', label: 'Configuration', short: 'Admin', icon: SlidersHorizontal }] });
  }
  groups.push({
    heading: 'Demonstration',
    items: [
      { href: '/qr', label: 'QR Code & Poster', icon: QrCode },
      { href: '/guide', label: 'Presentation Guide', icon: BookOpen },
      { href: '/demo', label: 'Demo Settings', icon: Settings2 }
    ]
  });
  return groups;
}

function isActive(pathname: string, href: string) {
  if (href === '/') return pathname === '/';
  if (href === '/request') return pathname === '/request';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Simulated sign-in: pick a fictional demo identity. The server decides what that person may do. */
export function IdentityPicker({
  user,
  identities,
  compact,
  onSwitched
}: {
  user: SignedInUser | null;
  identities: DemoIdentity[];
  compact?: boolean;
  onSwitched?: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const roles = [...new Set(identities.map((i) => i.role))];
  const change = (id: string) => {
    const next = identities.find((i) => i.id === id);
    if (!next || next.id === user?.id) return;
    start(async () => {
      try {
        await switchIdentity(next.id);
        toast.success(`Signed in (simulated) as ${next.name}, ${ROLE_LABELS[next.role]}`);
        onSwitched?.();
        router.push(homeFor(next.role));
        router.refresh();
      } catch (e) {
        toast.error((e as Error).message);
      }
    });
  };
  return (
    <label className={cn('flex flex-col gap-1', compact ? 'w-full' : 'w-64')}>
      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Demo sign-in (simulated)</span>
      <select
        className={cn(
          'h-11 w-full rounded-lg border border-line-strong bg-white px-3 text-[15px] font-semibold text-ink focus:border-marine focus:outline-none focus:ring-3 focus:ring-accent/25',
          pending && 'opacity-60'
        )}
        value={user?.id ?? ''}
        disabled={pending}
        onChange={(e) => change(e.target.value)}
        data-testid={compact ? 'identity-picker-menu' : 'identity-picker'}
        aria-label="Demo sign-in (simulated)"
      >
        <option value="" disabled>
          Choose a demo identity…
        </option>
        {roles.map((role) => (
          <optgroup key={role} label={ROLE_LABELS[role]}>
            {identities
              .filter((i) => i.role === role)
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                  {i.job_title ? ` — ${i.job_title}` : ''}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

function Identity({ user }: { user: SignedInUser | null }) {
  if (!user) return <span className="text-sm text-muted">Not signed in</span>;
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-navy text-[13px] font-bold text-white">
        {user.name.split(' ').map((p) => p[0]).join('')}
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-semibold text-ink">{user.name}</span>
        <span className="block truncate text-xs text-muted">{user.jobTitle ?? ROLE_LABELS[user.role]}</span>
      </span>
    </span>
  );
}

export function AppShell({
  user,
  identities,
  children
}: {
  user: SignedInUser | null;
  identities: DemoIdentity[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const focusMode = pathname === '/request';
  const nav = navFor(user?.role ?? null);
  const roleItem = nav.flatMap((g) => g.items).find((i) => ['/operator', '/approvals', '/admin'].includes(i.href));
  const bottom: NavItem[] = [
    { href: '/request', label: 'Request', icon: ClipboardPlus },
    { href: '/requests', label: 'My requests', icon: ClipboardList },
    ...(roleItem ? [{ ...roleItem, label: roleItem.short ?? roleItem.label }] : [{ href: '/', label: 'Home', icon: Home }])
  ];

  return (
    <div className="min-h-dvh lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-navy text-white lg:flex">
        <Link href="/" className="flex h-16 items-center px-5">
          <Wordmark inverted />
        </Link>
        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Main">
          {nav.map((group) => (
            <div key={group.heading || 'root'}>
              {group.heading && (
                <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/45">{group.heading}</p>
              )}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14.5px] font-medium transition-colors',
                          active ? 'bg-white/10 text-white' : 'text-white/70 hover:bg-white/5 hover:text-white'
                        )}
                      >
                        <item.icon className={cn('size-[18px]', active ? 'text-accent' : '')} aria-hidden />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-white/10 p-4 text-xs leading-relaxed text-white/50">
          Independent concept demonstration using fictional data. Sign-in is simulated. Not an official Sunseeker system.
        </div>
      </aside>

      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85">
        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:min-h-16">
          <Link href="/" className="lg:hidden" aria-label="WoodmillFlow home">
            <Wordmark />
          </Link>
          <div className="hidden lg:block">
            <DemoNotice />
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden items-center gap-4 md:flex">
              <Identity user={user} />
              <IdentityPicker user={user} identities={identities} />
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="grid size-11 place-items-center rounded-lg text-ink hover:bg-surface md:hidden"
              aria-label="Open menu"
              data-testid="mobile-menu"
            >
              <Menu className="size-6" />
            </button>
          </div>
        </div>
        <div className="border-t border-line bg-warn-50/60 px-3 py-1.5 text-center text-[10.5px] font-semibold uppercase tracking-[0.02em] text-warn lg:hidden">
          Independent Concept Demonstration — Fictional Data
        </div>
      </header>

      <main className={cn('mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6 sm:py-8', focusMode ? 'pb-48 lg:pb-10' : 'pb-28 lg:pb-10')}>
        {children}
      </main>

      {/* Mobile bottom navigation */}
      {!focusMode && (
        <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-safe lg:hidden" aria-label="Quick">
          <ul className="grid grid-cols-4">
            {bottom.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn('flex h-16 flex-col items-center justify-center gap-1 text-[11.5px] font-semibold', active ? 'text-marine' : 'text-muted')}
                  >
                    <item.icon className="size-6" aria-hidden />
                    {item.label}
                  </Link>
                </li>
              );
            })}
            <li>
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                className="flex h-16 w-full flex-col items-center justify-center gap-1 text-[11.5px] font-semibold text-muted"
              >
                <Menu className="size-6" aria-hidden />
                More
              </button>
            </li>
          </ul>
        </nav>
      )}

      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <DialogContent title="WoodmillFlow" description="Independent concept demonstration — fictional data">
          <div className="space-y-5">
            <div className="space-y-3">
              <Identity user={user} />
              <IdentityPicker user={user} identities={identities} compact onSwitched={() => setMenuOpen(false)} />
            </div>
            <nav className="grid gap-1" aria-label="Menu">
              {nav.flatMap((g) => g.items).map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    'flex h-12 items-center gap-3 rounded-lg px-3 text-[15px] font-medium',
                    isActive(pathname, item.href) ? 'bg-marine-50 text-navy' : 'text-ink hover:bg-surface'
                  )}
                >
                  <item.icon className="size-5 text-marine" aria-hidden />
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
