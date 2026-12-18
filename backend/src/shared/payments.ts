import { z } from 'zod';
import type { PayMethod } from '@prisma/client';
import { AppError } from './errors';

// Fixed order, used everywhere so no method looks more important than another
export const METHODS = ['cash', 'airtel', 'mtn', 'bank', 'credit'] as const;

// One part of a payment: { method: 'cash', amount: 5000 }
export const zPays = z
  .array(z.object({ method: z.enum(METHODS), amount: z.number().int().positive() }))
  .min(1, 'Add at least one payment');

export type Pay = { method: PayMethod; amount: number };

// Split payments must add up exactly to the total.
// Two parts with the same method are merged: cash 2000 + cash 3000 = cash 5000.
export function checkSplit(pays: Pay[], total: number): Pay[] {
  const merged = new Map<PayMethod, number>();
  for (const p of pays) merged.set(p.method, (merged.get(p.method) ?? 0) + p.amount);

  const sum = [...merged.values()].reduce((a, b) => a + b, 0);
  if (sum !== total) {
    throw new AppError(422, 'SPLIT_MISMATCH', `Payments add up to ${sum}, but the total is ${total}`);
  }
  return METHODS.filter((m) => merged.has(m)).map((m) => ({ method: m, amount: merged.get(m)! }));
}

export const creditPart = (pays: Pay[]) => pays.find((p) => p.method === 'credit')?.amount ?? 0;

// "Cash 5,000 + MTN 3,000"
export const METHOD_NAMES: Record<PayMethod, string> = {
  cash: 'Cash', airtel: 'Airtel Money', mtn: 'MTN MoMo', bank: 'Bank', credit: 'On credit',
};
export const paysText = (pays: Pay[]) =>
  pays.map((p) => `${METHOD_NAMES[p.method]} ${p.amount.toLocaleString('en-US')}`).join(' + ');
