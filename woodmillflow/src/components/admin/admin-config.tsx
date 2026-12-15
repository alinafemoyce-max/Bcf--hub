'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Plus, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { api, ApiError, fetcher } from '@/lib/client';
import { ROLE_LABELS, SCOPE_LABELS, type ScopeType, type UserRole } from '@/lib/domain';
import type { AppSettings } from '@/lib/settings';
import type { ApprovalScope, ReferenceData } from '@/lib/types';
import { cn } from '@/lib/utils';

type Approver = { id: string; name: string; role: UserRole; job_title: string | null; scopes: ApprovalScope[] };
type ScopesRes = { approvers: Approver[]; reference: ReferenceData };

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LISTS: { key: 'sheds' | 'departments' | 'teams' | 'production_lines'; label: string; field: keyof ReferenceData }[] = [
  { key: 'sheds', label: 'Sheds', field: 'sheds' },
  { key: 'departments', label: 'Departments', field: 'departments' },
  { key: 'teams', label: 'Teams', field: 'teams' },
  { key: 'production_lines', label: 'Production lines', field: 'productionLines' }
];

export function AdminConfig() {
  const { data: settingsRes, mutate: mutateSettings } = useSWR<{ settings: AppSettings }>('/api/admin/settings', fetcher);
  const { data, error, mutate } = useSWR<ScopesRes>('/api/admin/scopes', fetcher);

  if (error) return <p className="rounded-xl bg-white p-5 text-sm text-danger shadow-card">{(error as Error).message}</p>;
  if (!data || !settingsRes) return <div className="h-80 animate-pulse rounded-xl bg-white shadow-card" />;

  return (
    <div className="space-y-5">
      <RulesForm key={JSON.stringify(settingsRes.settings)} settings={settingsRes.settings} onSaved={(s) => mutateSettings({ settings: s }, { revalidate: false })} />
      <ApprovalAreas data={data} onChanged={(approvers) => mutate({ ...data, approvers }, { revalidate: true })} />
      <Lists reference={data.reference} onChanged={(reference) => mutate({ ...data, reference }, { revalidate: false })} />
    </div>
  );
}

function RulesForm({ settings, onSaved }: { settings: AppSettings; onSaved: (s: AppSettings) => void }) {
  const [form, setForm] = useState({ ...settings, nonWorkingText: settings.nonWorkingDates.join('\n') });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      const body: AppSettings = {
        defaultTurnaroundWorkingDays: Number(form.defaultTurnaroundWorkingDays),
        endOfShift: form.endOfShift,
        workingDays: form.workingDays,
        nonWorkingDates: form.nonWorkingText.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean),
        overdueIncludesOnHold: form.overdueIncludesOnHold
      };
      const res = await api<{ settings: AppSettings }>('/api/admin/settings', { method: 'PUT', body });
      onSaved(res.settings);
      toast.success('Rules saved');
    } catch (e) {
      const err = e as ApiError;
      setErrors(err.fieldErrors ?? {});
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Completion dates and overdue rules</CardTitle>
          <CardDescription>Demonstration defaults, not confirmed operational targets. Changes apply to orders accepted from now on.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Standard turnaround (working days)" htmlFor="turnaround" error={errors.defaultTurnaroundWorkingDays} hint="Used to propose a completion date when the employee did not ask for one.">
            <Input id="turnaround" type="number" inputMode="numeric" min={0} max={30} value={form.defaultTurnaroundWorkingDays} onChange={(e) => setForm({ ...form, defaultTurnaroundWorkingDays: Number(e.target.value) })} data-testid="setting-turnaround" />
          </Field>
          <Field label="End of shift (UK time)" htmlFor="endOfShift" error={errors.endOfShift} hint="Used for dates given without a time.">
            <Input id="endOfShift" type="time" value={form.endOfShift} onChange={(e) => setForm({ ...form, endOfShift: e.target.value })} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold text-ink">Working days</legend>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d, i) => {
              const day = i + 1;
              const on = form.workingDays.includes(day);
              return (
                <label key={d} className={cn('flex h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold', on ? 'border-marine bg-marine-50 text-navy' : 'border-line-strong text-muted')}>
                  <input
                    type="checkbox"
                    className="size-4 accent-[#176B9A]"
                    checked={on}
                    onChange={() => setForm({ ...form, workingDays: on ? form.workingDays.filter((x) => x !== day) : [...form.workingDays, day].sort() })}
                  />
                  {d}
                </label>
              );
            })}
          </div>
        </fieldset>
        <Field label="Non-working dates (bank holidays, shutdowns)" htmlFor="nonWorking" optional hint="One date per line, YYYY-MM-DD." error={errors.nonWorkingDates}>
          <Textarea id="nonWorking" rows={3} value={form.nonWorkingText} onChange={(e) => setForm({ ...form, nonWorkingText: e.target.value })} placeholder="2026-12-25" />
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
          <input type="checkbox" className="size-5 accent-[#176B9A]" checked={form.overdueIncludesOnHold} onChange={(e) => setForm({ ...form, overdueIncludesOnHold: e.target.checked })} />
          Orders that are On Hold can still be overdue
        </label>
        <Button onClick={save} loading={busy} data-testid="save-settings">
          <Save aria-hidden /> Save rules
        </Button>
      </CardContent>
    </Card>
  );
}

function ApprovalAreas({ data, onChanged }: { data: ScopesRes; onChanged: (a: Approver[]) => void }) {
  const [adding, setAdding] = useState<Record<string, { type: ScopeType; areaId: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const areas = (type: ScopeType) =>
    type === 'shed' ? data.reference.sheds : type === 'department' ? data.reference.departments : type === 'team' ? data.reference.teams : [];

  const add = async (a: Approver) => {
    const choice = adding[a.id] ?? { type: 'shed', areaId: '' };
    setBusy(a.id);
    try {
      const res = await api<{ approvers: Approver[] }>('/api/admin/scopes', {
        body: { userId: a.id, type: choice.type, areaId: choice.type === 'all' ? null : Number(choice.areaId) || null }
      });
      onChanged(res.approvers);
      toast.success(`Approval area added for ${a.name}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (a: Approver, scope: ApprovalScope) => {
    setBusy(`${scope.id}`);
    try {
      const res = await api<{ approvers: Approver[] }>('/api/admin/scopes', { method: 'DELETE', body: { id: scope.id } });
      onChanged(res.approvers);
      toast.success(`Removed ${scope.areaName} from ${a.name}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Who can approve urgent requests</CardTitle>
          <CardDescription>
            Team leaders and managers approve urgent requests for the areas listed. Nobody can approve their own request. This
            structure is invented for the demonstration and needs validating with Sunseeker.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-line" data-testid="approvers">
          {data.approvers.map((a) => {
            const choice = adding[a.id] ?? { type: 'shed' as ScopeType, areaId: '' };
            return (
              <li key={a.id} className="grid gap-3 py-4 lg:grid-cols-[220px_minmax(0,1fr)]">
                <div>
                  <p className="font-semibold text-navy">{a.name}</p>
                  <p className="text-xs text-muted">{a.job_title ?? ROLE_LABELS[a.role]}</p>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {a.scopes.length === 0 && <span className="text-sm text-muted">No approval areas</span>}
                    {a.scopes.map((s) => (
                      <span key={s.id} className="inline-flex items-center gap-1 rounded-full bg-marine-50 py-1 pl-3 pr-1 text-sm font-medium text-navy">
                        {s.areaName}
                        <button
                          type="button"
                          className="grid size-7 place-items-center rounded-full hover:bg-white"
                          aria-label={`Remove ${s.areaName} from ${a.name}`}
                          disabled={busy !== null}
                          onClick={() => remove(a, s)}
                        >
                          <X className="size-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Select
                      aria-label={`Area type for ${a.name}`}
                      className="h-11 w-40"
                      value={choice.type}
                      onChange={(e) => setAdding({ ...adding, [a.id]: { type: e.target.value as ScopeType, areaId: '' } })}
                    >
                      {(a.role === 'manager' ? (['shed', 'department', 'team', 'all'] as ScopeType[]) : (['shed', 'department', 'team'] as ScopeType[])).map((t) => (
                        <option key={t} value={t}>
                          {SCOPE_LABELS[t]}
                        </option>
                      ))}
                    </Select>
                    {choice.type !== 'all' && (
                      <Select
                        aria-label={`Area for ${a.name}`}
                        className="h-11 w-52"
                        value={choice.areaId}
                        onChange={(e) => setAdding({ ...adding, [a.id]: { ...choice, areaId: e.target.value } })}
                      >
                        <option value="">Choose…</option>
                        {areas(choice.type).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                            {x.active === false ? ' (switched off)' : ''}
                          </option>
                        ))}
                      </Select>
                    )}
                    <Button variant="secondary" onClick={() => add(a)} loading={busy === a.id} disabled={choice.type !== 'all' && !choice.areaId}>
                      <Plus aria-hidden /> Add area
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function Lists({ reference, onChanged }: { reference: ReferenceData; onChanged: (r: ReferenceData) => void }) {
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const call = async (key: string, fn: () => Promise<{ reference: ReferenceData }>, message: string) => {
    setBusy(key);
    try {
      onChanged((await fn()).reference);
      toast.success(message);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Organisation lists</CardTitle>
          <CardDescription>Shown on the order form. Items are switched off rather than deleted, so past orders keep their details.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        {LISTS.map((l) => {
          const items = reference[l.field] as { id: number; name: string; active?: boolean }[];
          return (
            <section key={l.key} className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold text-navy">{l.label}</h3>
              <ul className="space-y-1">
                {items.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2 rounded-md bg-surface px-2.5 py-1.5 text-sm">
                    <span className={cn('min-w-0 truncate', i.active === false && 'text-subtle line-through')}>{i.name}</span>
                    <button
                      type="button"
                      className="shrink-0 rounded px-2 py-1 text-xs font-semibold text-marine hover:bg-white"
                      disabled={busy !== null}
                      onClick={() =>
                        call(`${l.key}-${i.id}`, () => api('/api/admin/lists', { method: 'PATCH', body: { list: l.key, id: i.id, active: i.active === false } }), `${i.name} ${i.active === false ? 'switched on' : 'switched off'}`)
                      }
                    >
                      {i.active === false ? 'Switch on' : 'Switch off'}
                    </button>
                  </li>
                ))}
              </ul>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = (names[l.key] ?? '').trim();
                  if (!name) return;
                  void call(`${l.key}-add`, () => api('/api/admin/lists', { body: { list: l.key, name } }), `${name} added`).then(() => setNames({ ...names, [l.key]: '' }));
                }}
              >
                <Input aria-label={`New ${l.label.toLowerCase()} name`} className="h-10" value={names[l.key] ?? ''} onChange={(e) => setNames({ ...names, [l.key]: e.target.value })} placeholder="Add…" maxLength={60} />
                <Button type="submit" variant="secondary" size="sm" className="h-10" loading={busy === `${l.key}-add`} aria-label={`Add to ${l.label}`}>
                  <Plus aria-hidden />
                </Button>
              </form>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
