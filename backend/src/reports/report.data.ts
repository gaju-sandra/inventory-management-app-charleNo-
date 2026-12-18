import type { PayMethod } from '@prisma/client';
import { db } from '../shared/db';
import { dayStart, todayKigali, daysUntil } from '../shared/dates';
import { METHODS, paysText } from '../shared/payments';
import { getShop } from '../settings/shop';
import { saleLabel, receivableLabel, payableLabel, stockLabel } from '../shared/labels';

// Everything the Reports screen and the Excel/PDF files need, for the last 7 or 30 days.
// Reversed sales are left out of every total.

const STATUS = { ok: 'Recorded', adjusted: 'Corrected', reversed: 'Reversed' };

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

// "2026-12-18" -> the day before, as text
const prevDay = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);

const kigaliTime = (d: Date) =>
  d.toLocaleTimeString('en-GB', { timeZone: 'Africa/Kigali', hour: '2-digit', minute: '2-digit' });

export async function reportData(days: 7 | 30) {
  const to = todayKigali();
  let from = to;
  for (let i = 1; i < days; i++) from = prevDay(from); // 7 days = today and the 6 days before

  const [shop, sales, products, categories, receivables, payables] = await Promise.all([
    getShop(),
    db.sale.findMany({
      where: { ts: { gte: dayStart(from) } },
      include: {
        product: { include: { category: true } },
        customer: { select: { name: true } },
        by: { select: { name: true } },
        payments: { select: { method: true, amount: true } },
      },
      orderBy: { ts: 'desc' },
    }),
    db.product.findMany({ include: { category: true }, orderBy: { code: 'asc' } }),
    db.category.findMany({ orderBy: { createdAt: 'asc' } }),
    db.receivable.findMany({
      include: { customer: true, sale: { include: { product: true } } },
      orderBy: { due: 'asc' },
    }),
    db.payable.findMany({
      include: { supplier: true, stockEntry: { include: { product: true } } },
      orderBy: { due: 'asc' },
    }),
  ]);

  const counted = sales.filter((s) => s.status !== 'reversed');
  const amountOf = (s: { qty: number; price: number }) => s.qty * s.price;
  const profitOf = (s: { qty: number; price: number; cost: number }) => s.qty * (s.price - s.cost);
  const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

  const amount = sum(counted, amountOf);
  const profit = sum(counted, profitOf);

  // Profit by category, most profitable first
  const byCategory = categories
    .map((c) => {
      const xs = counted.filter((s) => s.product.categoryId === c.id);
      return { category: c.name, items: sum(xs, (s) => s.qty), amount: sum(xs, amountOf), profit: sum(xs, profitOf) };
    })
    .sort((a, b) => b.profit - a.profit);

  // How customers paid: cash, Airtel, MTN, bank, credit
  const byMethod = METHODS.map((method: PayMethod) => {
    const a = sum(counted, (s) => sum(s.payments.filter((p) => p.method === method), (p) => p.amount));
    return { method, amount: a, share: pct(a, amount) };
  }).sort((a, b) => b.amount - a.amount);

  // One row per day, oldest first, including days with no sales
  const daily: { day: string; sales: number; items: number; amount: number; profit: number }[] = [];
  for (let d = from; d <= to; d = new Date(Date.parse(d + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)) {
    const xs = counted.filter((s) => todayKigali(s.ts) === d);
    daily.push({ day: d, sales: xs.length, items: sum(xs, (s) => s.qty), amount: sum(xs, amountOf), profit: sum(xs, profitOf) });
  }

  // Items sold, most profitable first
  const topItems = products
    .map((p) => {
      const xs = counted.filter((s) => s.productId === p.id);
      return {
        code: p.code, name: p.name, size: p.size, color: p.color,
        sold: sum(xs, (s) => s.qty), amount: sum(xs, amountOf), profit: sum(xs, profitOf),
      };
    })
    .filter((x) => x.sold > 0)
    .sort((a, b) => b.profit - a.profit);

  // What the stock on the shelves cost us (qty x average purchase price)
  const stockByCategory = categories
    .map((c) => {
      const xs = products.filter((p) => p.categoryId === c.id);
      return { category: c.name, qty: sum(xs, (p) => p.qty), value: sum(xs, (p) => p.qty * p.cost) };
    })
    .sort((a, b) => b.value - a.value);

  const openRec = receivables.filter((r) => r.status === 'open');
  const openPay = payables.filter((b) => b.status === 'open');

  return {
    shopName: shop.shopName,
    currency: shop.currency,
    days,
    from,
    to,
    totals: {
      amount,
      profit,
      margin: pct(profit, amount),
      sales: counted.length,
      items: sum(counted, (s) => s.qty),
      stockValue: sum(products, (p) => p.qty * p.cost),
      owedToSuppliers: sum(openPay, (b) => b.amount),
      owedByCustomers: sum(openRec, (r) => r.amount),
    },
    byCategory,
    byMethod,
    daily,
    topItems,
    stockByCategory,

    // Everything below (names starting with _) is only used by the Excel/PDF files
    _shop: shop,
    _sales: sales.map((s) => ({
      day: todayKigali(s.ts),
      time: kigaliTime(s.ts),
      label: saleLabel(s.number),
      name: s.product.name,
      size: s.product.size ?? '',
      color: s.product.color ?? '',
      qty: s.qty,
      price: s.price,
      amount: amountOf(s),
      profit: profitOf(s),
      payment: paysText(s.payments),
      customer: s.customer?.name ?? '',
      status: STATUS[s.status],
      by: s.by.name,
    })),
    _products: products,
    _receivables: receivables.map((r) => ({
      label: receivableLabel(r.number), who: r.customer.name, for: `${saleLabel(r.sale.number)} ${r.sale.product.name}`,
      amount: r.amount, due: todayKigali(r.due), open: r.status === 'open', status: dueText(r.status, r.due),
    })),
    _payables: payables.map((b) => ({
      label: payableLabel(b.number), who: b.supplier.name, for: `${stockLabel(b.stockEntry.number)} ${b.stockEntry.product.name}`,
      amount: b.amount, due: todayKigali(b.due), open: b.status === 'open', status: dueText(b.status, b.due),
    })),
  };
}

export type ReportData = Awaited<ReturnType<typeof reportData>>;

// "Due in 3 days", "Due today", "2 days late", "Paid", "Cancelled"
function dueText(status: string, due: Date) {
  if (status === 'paid') return 'Paid';
  if (status === 'cancelled') return 'Cancelled';
  const d = daysUntil(due);
  if (d === 0) return 'Due today';
  return d > 0 ? `Due in ${d} day${d === 1 ? '' : 's'}` : `${-d} day${d === -1 ? '' : 's'} late`;
}

// The summary as the apps get it from GET /reports/summary (without the long lists)
export function summaryOnly(r: ReportData) {
  const { _shop, _sales, _products, _receivables, _payables, ...summary } = r;
  return summary;
}
