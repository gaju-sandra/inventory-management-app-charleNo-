import type { Prisma } from '@prisma/client';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { saleLabel, receivableLabel } from '../shared/labels';

// ---------- Reading a sale the way the apps want it ----------
// Used by the sale routes and by the receipts.

export const withDetails = {
  product: { select: { code: true, name: true, size: true, color: true } },
  customer: { select: { name: true, phone: true } },
  by: { select: { name: true } },
  payments: { select: { method: true, amount: true } },
  receivable: { select: { number: true, status: true, due: true } },
} satisfies Prisma.SaleInclude;

export type SaleRow = Prisma.SaleGetPayload<{ include: typeof withDetails }>;

export function present(s: SaleRow) {
  const { by, receivable, ...rest } = s;
  return {
    ...rest,
    label: saleLabel(s.number),
    amount: s.qty * s.price, // what the customer pays
    profit: (s.price - s.cost) * s.qty, // always computed, never typed
    bargain: s.price < s.listPrice,
    byUserName: by.name,
    receivable: receivable ? { ...receivable, label: receivableLabel(receivable.number) } : null,
  };
}

export async function findSale(id: string) {
  const s = await db.sale.findUnique({ where: { id }, include: withDetails });
  if (!s) throw new AppError(404, 'NOT_FOUND', 'Sale not found');
  return s;
}
