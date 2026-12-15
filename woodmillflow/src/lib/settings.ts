import { z } from 'zod';

/**
 * Operational rules that the woodmill or IT may want to change without code changes.
 * All values are DEMONSTRATION DEFAULTS, not confirmed Sunseeker targets.
 */
export const settingsSchema = z.object({
  /** Turnaround used to propose a completion date when the requester did not ask for one. */
  defaultTurnaroundWorkingDays: z.number().int().min(0).max(30),
  /** Time of day (UK) used for completion dates given without a time. */
  endOfShift: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm'),
  /** Working days: 1 = Monday … 7 = Sunday. */
  workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  /** Extra non-working dates (YYYY-MM-DD), e.g. bank holidays and shutdowns. */
  nonWorkingDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(200),
  /** Whether an order that is On Hold can still count as overdue. */
  overdueIncludesOnHold: z.boolean()
});

export type AppSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = {
  defaultTurnaroundWorkingDays: 2,
  endOfShift: '16:00',
  workingDays: [1, 2, 3, 4, 5],
  nonWorkingDates: [],
  overdueIncludesOnHold: true
};

/** Merges stored values over the defaults, ignoring anything invalid. */
export function resolveSettings(stored: unknown): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) };
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}
