import { db } from '../shared/db';
import { dayStart, dayEnd } from '../shared/dates';

// Notes and coins a person can count in the till (RWF)
export const DENOMINATIONS = [5000, 2000, 1000, 500, 100, 50, 20, 10] as const;

// How much cash SHOULD be in the till at the end of a shop day:
//
//   float (left in the till each morning)
// + cash from sales that day
// + cash from customers paying back credit that day
// - cash paid for stock that day
// - cash paid on supplier bills that day
//
// Only the CASH part of each payment counts: MoMo and bank money never touches the till.
// Reversed sales and reversed stock entries are left out.
export async function expectedCash(day: string) {
  const ts = { gte: dayStart(day), lte: dayEnd(day) };

  // Add up the cash payments that match a filter
  const cashSum = async (where: object) => {
    const r = await db.payment.aggregate({ where: { method: 'cash', ts, ...where }, _sum: { amount: true } });
    return r._sum.amount ?? 0;
  };

  const [settings, sales, received, stockPaid, billsPaid, mobile] = await Promise.all([
    db.settings.findUniqueOrThrow({ where: { id: 1 } }),
    cashSum({ sale: { status: { not: 'reversed' } } }),
    cashSum({ receivableId: { not: null } }),
    cashSum({ stockEntry: { status: { not: 'reversed' } } }),
    cashSum({ payableId: { not: null } }),
    // MoMo and bank from sales, shown next to the till so the owner can check their phones too
    db.payment.groupBy({
      by: ['method'],
      where: { ts, method: { in: ['airtel', 'mtn', 'bank'] }, sale: { status: { not: 'reversed' } } },
      _sum: { amount: true },
    }),
  ]);

  const float = settings.float;
  const out = stockPaid + billsPaid;
  return {
    day,
    float,
    cashSales: sales,
    cashReceived: received,
    cashOut: out,
    expected: float + sales + received - out,
    mobile: {
      airtel: mobile.find((m) => m.method === 'airtel')?._sum.amount ?? 0,
      mtn: mobile.find((m) => m.method === 'mtn')?._sum.amount ?? 0,
      bank: mobile.find((m) => m.method === 'bank')?._sum.amount ?? 0,
    },
  };
}
