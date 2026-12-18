import type { ReportData } from './report.data';
import { reportTables, type Cell, type Column, type Table } from './report.tables';
import { dayColumns, nameBars } from './report.charts';
import { METHOD_NAMES } from '../shared/payments';
import { newPdf, finish, clean, drawShopHeader } from '../design/pdf';
import { INK, MUTE, LINE, SOFT, textOn, visibleOnWhite } from '../design/colors';

// ---------- How the report PDF LOOKS. Change the design here. ----------

const MARGIN = 36;
const FOOT = 40; // kept free at the bottom of every page

const num = (n: number) => n.toLocaleString('en-US');
const longDate = (day: string) =>
  new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const show = (v: Cell, c: Column) =>
  typeof v !== 'number' ? clean(v) : c.kind === 'percent' ? `${Math.round(v * 100)}%` : num(v);

export function reportPdf(r: ReportData): Promise<Buffer> {
  const shop = r._shop;
  const t = r.totals;
  const tables = reportTables(r);
  const doc = newPdf({ size: 'A4', margin: 0, info: { Title: `${shop.shopName} report`, Author: shop.shopName } });
  const width = doc.page.width - 2 * MARGIN;
  const bottom = doc.page.height - FOOT;
  const barColor = visibleOnWhite(shop.color);

  let y = drawShopHeader(doc, shop, MARGIN) + 22;

  const newPage = () => { doc.addPage(); y = MARGIN; };
  const need = (h: number) => { if (y + h > bottom) newPage(); };
  const heading = (text: string, x = MARGIN, w = width) =>
    doc.font('bold').fontSize(11.5).fillColor(INK).text(text, x, y, { width: w, lineBreak: false });

  // ----- Title -----
  doc.font('bold').fontSize(17).fillColor(INK).text('Sales report', MARGIN, y, { lineBreak: false });
  y += 25;
  doc.font('regular').fontSize(9.5).fillColor(MUTE)
    .text(`Last ${r.days} days: ${longDate(r.from)} to ${longDate(r.to)}. Reversed sales are left out of totals.`, MARGIN, y, { width });
  y += 26;

  // ----- The main numbers, in boxes -----
  const boxes: [string, string, string][] = [
    [`Sales (${r.currency})`, num(t.amount), `${num(t.sales)} sale${t.sales === 1 ? '' : 's'}, ${num(t.items)} item${t.items === 1 ? '' : 's'}`],
    [`Profit (${r.currency})`, num(t.profit), `${t.margin}% of sales`],
    [`Stock value (${r.currency})`, num(t.stockValue), 'at purchase price'],
    [`Customers owe you (${r.currency})`, num(t.owedByCustomers), `You owe suppliers ${num(t.owedToSuppliers)}`],
  ];
  const gap = 10;
  const boxWidth = (width - gap * (boxes.length - 1)) / boxes.length;
  boxes.forEach(([label, value, small], i) => {
    const x = MARGIN + i * (boxWidth + gap);
    const inner = boxWidth - 20;
    doc.roundedRect(x, y, boxWidth, 66, 9).fill(SOFT);
    doc.font('regular').fontSize(7.5).fillColor(MUTE).text(label, x + 10, y + 10, { width: inner, lineBreak: false });
    let size = 16; // long numbers get a smaller size so they stay inside the box
    while (size > 8 && doc.font('bold').fontSize(size).widthOfString(value) > inner) size -= 0.5;
    doc.fillColor(INK).text(value, x + 10, y + 23, { width: inner, lineBreak: false });
    doc.font('regular').fontSize(7.5).fillColor(MUTE).text(small, x + 10, y + 48, { width: inner, lineBreak: false });
  });
  y += 88;

  // ----- Charts -----
  if (t.sales > 0) {
    heading(`Sales per day (${r.currency})`);
    y += 18;
    dayColumns(doc, r.daily, { x: MARGIN, y, w: width, h: 150, color: barColor });
    y += 170;

    const half = (width - 28) / 2;
    const right = MARGIN + half + 28;
    const categories = r.byCategory.filter((c) => c.items > 0).slice(0, 8);
    need(18 + Math.max(categories.length, r.byMethod.length) * 20 + 14);
    heading(`Profit by category (${r.currency})`, MARGIN, half);
    heading(`How customers paid (${r.currency})`, right, half);
    y += 20;
    const h1 = nameBars(doc, categories.map((c) => ({ name: clean(c.category), value: c.profit })), { x: MARGIN, y, w: half, color: barColor });
    const h2 = nameBars(doc, r.byMethod.map((m) => ({ name: METHOD_NAMES[m.method], value: m.amount })), { x: right, y, w: half, color: barColor });
    y += Math.max(h1, h2) + 16;
  } else {
    doc.roundedRect(MARGIN, y, width, 44, 9).fill(SOFT);
    doc.font('semi').fontSize(10).fillColor(MUTE).text('No sales in this period yet.', MARGIN, y + 15, { width, align: 'center' });
    y += 64;
  }

  // ----- Tables -----
  const drawTable = (table: Table) => {
    if (table.rows.length === 0) return;
    const keep = table.columns.map((_, i) => i).filter((i) => !table.columns[i].excelOnly);
    const shares = keep.reduce((a, i) => a + (table.columns[i].wide ?? 1), 0);
    const widths = keep.map((i) => ((table.columns[i].wide ?? 1) / shares) * width);

    const rowHeight = (cells: string[], font: string) => {
      doc.font(font).fontSize(8);
      return Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i] - 10 }))) + 9;
    };
    const drawRow = (cells: string[], font: string, color: string, fill?: string) => {
      const h = rowHeight(cells, font);
      if (fill) doc.rect(MARGIN, y, width, h).fill(fill);
      let x = MARGIN;
      cells.forEach((c, i) => {
        doc.font(font).fontSize(8).fillColor(color)
          .text(c, x + 5, y + 4.5, { width: widths[i] - 10, align: table.columns[keep[i]].kind ? 'right' : 'left' });
        x += widths[i];
      });
      y += h;
    };
    const titles = keep.map((i) => table.columns[i].title);
    const header = () => drawRow(titles, 'semi', textOn(shop.color), shop.color);
    const text = (row: Cell[]) => keep.map((i) => show(row[i], table.columns[i]));

    need(90); // never leave a title alone at the bottom of a page
    heading(table.title);
    y += 19;
    header();
    table.rows.forEach((row, n) => {
      const cells = text(row);
      if (y + rowHeight(cells, 'regular') > bottom) { newPage(); header(); } // titles again on the next page
      drawRow(cells, 'regular', INK, n % 2 ? SOFT : undefined);
    });
    if (table.total) {
      if (y + 24 > bottom) { newPage(); header(); }
      doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(1).strokeColor(LINE).stroke();
      drawRow(text(table.total), 'bold', INK);
    }
    y += 22;
  };

  drawTable(tables.itemsSold);
  drawTable(tables.byCategory);
  drawTable(tables.daily);
  drawTable(tables.owedByCustomers(true));
  drawTable(tables.owedToSuppliers(true));
  drawTable(tables.stock);
  drawTable(tables.sales);

  // ----- Page numbers, added last because only now we know how many pages there are -----
  const pages = doc.bufferedPageRange().count;
  const made = new Date().toLocaleString('en-GB', { timeZone: 'Africa/Kigali', dateStyle: 'medium', timeStyle: 'short' });
  for (let i = 0; i < pages; i++) {
    doc.switchToPage(i);
    const fy = doc.page.height - 26;
    doc.font('regular').fontSize(7.5).fillColor(MUTE).text(`${clean(shop.shopName)} · Made on ${made}`, MARGIN, fy, { lineBreak: false });
    doc.text(`Page ${i + 1} of ${pages}`, MARGIN, fy, { width, align: 'right', lineBreak: false });
  }
  return finish(doc);
}
