import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { ReportData } from './report';

// The report as a list of tables ("sheets"). Excel gets one tab per sheet,
// the PDF gets one heading + table per sheet. Same numbers in both files.

type Cell = string | number;
type Sheet = { title: string; header: Cell[]; rows: Cell[][]; numberCols?: number[] };

const METHOD_NAMES: Record<string, string> = {
  cash: 'Cash', airtel: 'Airtel Money', mtn: 'MTN MoMo', bank: 'Bank', credit: 'On credit',
};

export function reportSheets(r: ReportData): Sheet[] {
  const cur = r.currency;
  const t = r.totals;
  return [
    {
      title: 'Summary',
      header: ['', ''],
      rows: [
        ['Shop', r.shopName],
        ['Period', `Last ${r.days} days, ${r.from} to ${r.to}`],
        ['Made on', new Date().toLocaleString('en-GB', { timeZone: 'Africa/Kigali' })],
        [`Sales (${cur})`, t.amount],
        [`Profit (${cur})`, t.profit],
        ['Margin', `${t.margin}%`],
        ['Number of sales', t.sales],
        ['Items sold', t.items],
        [`Stock value at purchase price (${cur})`, t.stockValue],
        [`Owed to suppliers (${cur})`, t.owedToSuppliers],
        [`Owed by customers (${cur})`, t.owedByCustomers],
        ['Profit = (sell price - purchase price) x quantity sold. Reversed sales are left out.', ''],
      ],
      numberCols: [1],
    },
    {
      title: 'Sales',
      header: ['Date', 'Time', 'Sale no.', 'Item', 'Size', 'Colour', 'Qty', `Unit price (${cur})`,
        `Amount (${cur})`, `Profit (${cur})`, 'Payment', 'Customer', 'Status', 'Recorded by'],
      rows: r._sales.map((s) => [s.day, s.time, s.label, s.name, s.size, s.color, s.qty, s.price,
        s.amount, s.profit, s.payment, s.customer, s.status, s.by]),
      numberCols: [6, 7, 8, 9],
    },
    {
      title: 'Daily totals',
      header: ['Date', 'Sales', 'Items sold', `Amount (${cur})`, `Profit (${cur})`],
      rows: r.daily.map((d) => [d.day, d.sales, d.items, d.amount, d.profit]),
      numberCols: [1, 2, 3, 4],
    },
    {
      title: 'By category',
      header: ['Category', 'Items sold', `Sales (${cur})`, `Profit (${cur})`],
      rows: r.byCategory.map((c) => [c.category, c.items, c.amount, c.profit]),
      numberCols: [1, 2, 3],
    },
    {
      title: 'By payment method',
      header: ['Method', `Amount (${cur})`, 'Share'],
      rows: r.byMethod.map((m) => [METHOD_NAMES[m.method], m.amount, `${m.share}%`]),
      numberCols: [1, 2],
    },
    {
      title: 'Items sold',
      header: ['Item', 'Size', 'Colour', 'Code', 'Sold', `Sales (${cur})`, `Profit (${cur})`],
      rows: r.topItems.map((x) => [x.name, x.size ?? '', x.color ?? '', x.code, x.sold, x.amount, x.profit]),
      numberCols: [4, 5, 6],
    },
    {
      title: 'Stock',
      header: ['Code', 'Item', 'Category', 'Size', 'Colour', 'Qty', 'Reorder at', 'Status',
        'Purchase price', 'Sell price', `Stock value (${cur})`],
      rows: r._products.map((p) => [p.code, p.name, p.category.name, p.size ?? '', p.color ?? '', p.qty,
        p.reorderLevel, p.qty === 0 ? 'Out of stock' : p.qty <= p.reorderLevel ? 'Low stock' : 'In stock',
        p.cost, p.sell, p.qty * p.cost]),
      numberCols: [5, 6, 8, 9, 10],
    },
    {
      title: 'Owed to suppliers',
      header: ['Bill', 'Supplier', 'For', `Amount (${cur})`, 'Due date', 'Status'],
      rows: r._payables.map((b) => [b.label, b.who, b.for, b.amount, b.due, b.status]),
      numberCols: [3],
    },
    {
      title: 'Owed by customers',
      header: ['Ref', 'Customer', 'For', `Amount (${cur})`, 'Due date', 'Status'],
      rows: r._receivables.map((x) => [x.label, x.who, x.for, x.amount, x.due, x.status]),
      numberCols: [3],
    },
  ];
}

// ---------- Excel ----------

export async function toExcel(r: ReportData): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'Ndeba';
  for (const s of reportSheets(r)) {
    const ws = book.addWorksheet(s.title);
    if (s.title !== 'Summary') {
      ws.addRow(s.header).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }]; // header stays visible when scrolling
    }
    for (const row of s.rows) ws.addRow(row);
    if (s.title === 'Summary') ws.getColumn(1).font = { bold: true };

    // Numbers as 12,500 and columns wide enough for their text
    ws.columns.forEach((col, i) => {
      if (s.numberCols?.includes(i)) col.numFmt = '#,##0';
      let width = 8;
      col.eachCell?.((c) => { width = Math.max(width, String(c.value ?? '').length + 2); });
      col.width = Math.min(width, 50);
    });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

// ---------- PDF ----------

export function toPdf(r: ReportData): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const show = (v: Cell, isNum: boolean) => (isNum && typeof v === 'number' ? v.toLocaleString('en-US') : String(v));

  doc.font('Helvetica-Bold').fontSize(18).text(`${r.shopName} · Report`);
  doc.font('Helvetica').fontSize(10).fillColor('#555')
    .text(`Last ${r.days} days, ${r.from} to ${r.to}. Reversed sales are left out of totals.`)
    .fillColor('black');

  for (const s of reportSheets(r)) {
    if (s.rows.length === 0) continue;
    if (doc.y > bottom() - 80) doc.addPage();
    doc.moveDown(1).font('Helvetica-Bold').fontSize(12).text(s.title, left);
    doc.moveDown(0.3);

    // Share the page width between columns by how long their text is
    const all = s.title === 'Summary' ? s.rows : [s.header, ...s.rows];
    const lens = s.header.map((_, i) =>
      Math.min(30, Math.max(4, ...all.map((row) => show(row[i] ?? '', true).length))));
    const total = lens.reduce((a, b) => a + b, 0);
    const widths = lens.map((l) => (l / total) * width);
    const fontSize = s.header.length > 10 ? 7 : 8;

    const drawRow = (row: Cell[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
      const h = Math.max(...row.map((v, i) => doc.heightOfString(show(v, true), { width: widths[i] - 4 }))) + 4;
      if (doc.y + h > bottom()) doc.addPage();
      const y = doc.y;
      let x = left;
      row.forEach((v, i) => {
        const isNum = !!s.numberCols?.includes(i);
        doc.text(show(v, isNum), x + 2, y + 2, { width: widths[i] - 4, align: isNum ? 'right' : 'left' });
        x += widths[i];
      });
      doc.y = y + h;
      doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.3).strokeColor('#ccc').stroke();
    };

    if (s.title !== 'Summary') drawRow(s.header, true);
    for (const row of s.rows) drawRow(row, false);
  }

  doc.end();
  return done;
}
