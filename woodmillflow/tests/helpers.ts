import { createPgliteDatabase, createPostgresDatabase, type Database } from '@/server/db';
import { migrate } from '@/server/schema';
import { seedIfEmpty } from '@/server/seed';
import { getUserIdByClock } from '@/server/orders';
import { getSignedInUser } from '@/server/org';
import type { OrderInput } from '@/lib/validation';
import { orderSchema } from '@/lib/validation';
import { randomBytes } from 'node:crypto';

/** Fresh in-memory PostgreSQL (PGlite), or a real server when TEST_DATABASE_URL is set. */
export async function freshDatabase(): Promise<Database> {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? await createPostgresDatabase(url) : await createPgliteDatabase();
  if (url) {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
  }
  await migrate(db);
  await seedIfEmpty(db);
  return db;
}

export const key = () => randomBytes(16).toString('hex');

export function sampleOrder(overrides: Partial<OrderInput> = {}): OrderInput {
  return {
    clockNumber: '123456',
    employeeName: 'Alex Taylor',
    shedId: 2, // Shed 2 (fictional seed)
    departmentId: 1, // Interior Joinery
    productionLineId: 1, // Manhattan 68
    hullReference: '',
    dateRequired: '',
    timeRequired: '',
    requestedPriority: 'normal',
    urgentReason: '',
    notes: 'Please confirm the dimensions before cutting.',
    items: [
      {
        materialCategory: 'plywood', materialDescription: 'Birch plywood', thicknessMm: '18', lengthMm: '800',
        widthMm: '400', quantity: '3', grainDirection: 'lengthways', cuttingRequirements: ['straight_cut'],
        cuttingOther: '', drawingReference: '', notes: ''
      },
      {
        materialCategory: 'mdf', materialDescription: 'Moisture-resistant MDF', thicknessMm: '12', lengthMm: '600',
        widthMm: '250', quantity: '2', grainDirection: 'not_applicable', cuttingRequirements: ['straight_cut', 'drilling'],
        cuttingOther: '', drawingReference: 'DRG-TEST-1', notes: 'Two 8 mm holes'
      }
    ],
    ...overrides
  };
}

export function parseOrder(input: OrderInput) {
  return orderSchema().parse(input);
}

/** A UK calendar date a number of days from today. */
export function daysFromToday(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Signs in as a fictional demo identity, exactly as the API does (role and areas from the database). */
export async function as(db: Database, clock: string) {
  const id = await getUserIdByClock(db, clock);
  const user = await getSignedInUser(db, id);
  if (!user) throw new Error(`No demo identity with clock number ${clock}`);
  return user;
}

export const CLOCK = {
  alex: '123456', // employee, Shed 2, Interior Joinery, Interiors Team A
  priya: '318842', // employee, Shed 1, Systems Fit-Out, Systems Team
  operator: '900101',
  jamie: '700201', // team leader for Shed 2
  rowan: '700202', // team leader for Deck & Superstructure
  casey: '700203', // team leader for Systems Team
  dana: '800301', // manager: Shed 1, Shed 3, Prototype Workshop
  ellis: '800302', // manager: all areas
  robin: '950001' // administrator
};
