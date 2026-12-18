// The shop is in Kigali: UTC+2 all year (no summer time).
// A "shop day" like 2026-12-18 runs from 00:00 to 23:59 Kigali time.
const KIGALI = '+02:00';

export const dayStart = (day: string) => new Date(`${day}T00:00:00${KIGALI}`);
export const dayEnd = (day: string) => new Date(`${day}T23:59:59.999${KIGALI}`);

// Today's date in Kigali as YYYY-MM-DD
export function todayKigali(now = new Date()): string {
  return new Date(now.getTime() + 2 * 3600_000).toISOString().slice(0, 10);
}

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);

// Whole days from today (Kigali) until a date: 0 = today, 1 = tomorrow, -2 = two days late
export function daysUntil(d: Date, now = new Date()): number {
  const a = Date.parse(todayKigali(d) + 'T00:00:00Z');
  const b = Date.parse(todayKigali(now) + 'T00:00:00Z');
  return Math.round((a - b) / 86_400_000);
}
