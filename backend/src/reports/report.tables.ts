import type { ReportData } from './report.data';
import { METHOD_NAMES } from '../shared/payments';

// ---------- WHAT is in each table of the report ----------
// Excel and PDF both use these tables, so their numbers can never differ.
// How they look is decided in report.pdf.ts and report.excel.ts.

export type Cell = string | number;
export type Column = {
  title: string;
  kind?: 'number' | 'percent'; // left out = text
  wide?: number; // share of the page width in the PDF
  excelOnly?: boolean; // too much detail for the printed page
};
export type Table = { title: string; columns: Column[]; rows: Cell[][]; total?: Cell[] };

export function reportTables(r: ReportData) {
  const cur = r.currency;
  const t = r.totals;

  const byCategory: Table = {
    title: 'By category',
    columns: [
      { title: 'Category', wide: 3 },
      { title: 'Items sold', kind: 'number' },
      { title: `Sales (${cur})`, kind: 'number', wide: 1.5 },
      { title: `Profit (${cur})`, kind: 'number', wide: 1.5 },
    ],
    rows: r.byCategory.map((c) => [c.category, c.items, c.amount, c.profit]),
    total: ['Total', t.items, t.amount, t.profit],
  };

  const byMethod: Table = {
    title: 'How customers paid',
    columns: [{ title: 'Method', wide: 3 }, { title: `Amount (${cur})`, kind: 'number', wide: 1.5 }, { title: 'Share', kind: 'percent' }],
    rows: r.byMethod.map((m) => [METHOD_NAMES[m.method], m.amount, m.share / 100]),
  };

  const itemsSold: Table = {
    title: 'Items sold',
    columns: [
      { title: 'Code', wide: 1.1 },
      { title: 'Item', wide: 3 },
      { title: 'Size' },
      { title: 'Colour', wide: 1.2 },
      { title: 'Sold', kind: 'number' },
      { title: `Sales (${cur})`, kind: 'number', wide: 1.5 },
      { title: `Profit (${cur})`, kind: 'number', wide: 1.5 },
    ],
    rows: r.topItems.map((x) => [x.code, x.name, x.size ?? '', x.color ?? '', x.sold, x.amount, x.profit]),
    total: ['Total', '', '', '', t.items, t.amount, t.profit],
  };

  const daily: Table = {
    title: 'Daily totals',
    columns: [
      { title: 'Date', wide: 2 },
      { title: 'Sales', kind: 'number' },
      { title: 'Items sold', kind: 'number' },
      { title: `Amount (${cur})`, kind: 'number', wide: 1.5 },
      { title: `Profit (${cur})`, kind: 'number', wide: 1.5 },
    ],
    rows: r.daily.map((d) => [d.day, d.sales, d.items, d.amount, d.profit]),
    total: ['Total', t.sales, t.items, t.amount, t.profit],
  };

  const stock: Table = {
    title: 'Stock',
    columns: [
      { title: 'Code', wide: 1.1 },
      { title: 'Item', wide: 2.6 },
      { title: 'Category', excelOnly: true },
      { title: 'Size' },
      { title: 'Colour', wide: 1.2 },
      { title: 'In stock', kind: 'number' },
      { title: 'Reorder at', kind: 'number', excelOnly: true },
      { title: 'Status', wide: 1.4 },
      { title: `Purchase price (${cur})`, kind: 'number', excelOnly: true },
      { title: `Sell price (${cur})`, kind: 'number', excelOnly: true },
      { title: `Value (${cur})`, kind: 'number', wide: 1.4 },
    ],
    rows: r._products.map((p) => [
      p.code, p.name, p.category.name, p.size ?? '', p.color ?? '', p.qty, p.reorderLevel,
      p.qty === 0 ? 'Out of stock' : p.qty <= p.reorderLevel ? 'Low stock' : 'In stock',
      p.cost, p.sell, p.qty * p.cost,
    ]),
    total: ['Total', '', '', '', '', r._products.reduce((a, p) => a + p.qty, 0), '', '', '', '', t.stockValue],
  };

  // Owed lists. `onlyOpen` leaves out what is already paid or cancelled.
  const owed = (title: string, who: string, rows: ReportData['_payables'], onlyOpen: boolean): Table => ({
    title,
    columns: [
      { title: 'No.', wide: 0.8 },
      { title: who, wide: 2 },
      { title: 'For', wide: 2.6 },
      { title: 'Due date', wide: 1.2 },
      { title: 'Status', wide: 1.4 },
      { title: `Amount (${cur})`, kind: 'number', wide: 1.4 },
    ],
    rows: rows.filter((x) => x.open || !onlyOpen).map((x) => [x.label, x.who, x.for, x.due, x.status, x.amount]),
  });
  const owedByCustomers = (onlyOpen: boolean) => owed('Owed by customers', 'Customer', r._receivables, onlyOpen);
  const owedToSuppliers = (onlyOpen: boolean) => owed('Owed to suppliers', 'Supplier', r._payables, onlyOpen);

  const sales: Table = {
    title: 'All sales',
    columns: [
      { title: 'Date', wide: 1.5 },
      { title: 'Time', wide: 0.9 },
      { title: 'Sale', wide: 1.1 },
      { title: 'Item', wide: 2.4 },
      { title: 'Size', excelOnly: true },
      { title: 'Colour', excelOnly: true },
      { title: 'Qty', kind: 'number', wide: 0.7 },
      { title: `Unit price (${cur})`, kind: 'number', excelOnly: true },
      { title: `Amount (${cur})`, kind: 'number', wide: 1.3 },
      { title: `Profit (${cur})`, kind: 'number', wide: 1.3 },
      { title: 'Payment', wide: 2.6 },
      { title: 'Customer', excelOnly: true },
      { title: 'Status', wide: 1.4 },
      { title: 'Recorded by', excelOnly: true },
    ],
    rows: r._sales.map((s) => [
      s.day, s.time, s.label, s.name, s.size, s.color, s.qty, s.price, s.amount, s.profit, s.payment, s.customer, s.status, s.by,
    ]),
    total: ['Total', '', '', '', '', '', t.items, '', t.amount, t.profit, 'Reversed left out', '', '', ''],
  };

  return { byCategory, byMethod, itemsSold, daily, stock, owedByCustomers, owedToSuppliers, sales };
}
