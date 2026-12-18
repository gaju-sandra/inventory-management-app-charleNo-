import ExcelJS from 'exceljs';
import type { ReportData } from './report.data';
import { reportTables, type Table } from './report.tables';
import { textOn } from '../design/colors';

// ---------- How the Excel file LOOKS. Change the design here. ----------
// One tab per table. Numbers stay real numbers, so you can add them up or filter them.

const argb = (hex: string) => ({ argb: 'FF' + hex.slice(1).toUpperCase() });
const fill = (hex: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: argb(hex) });

export async function reportExcel(r: ReportData): Promise<Buffer> {
  const shop = r._shop;
  const book = new ExcelJS.Workbook();
  book.creator = shop.shopName;
  const onColor = textOn(shop.color);

  // ----- First tab: the shop and the main numbers -----
  const first = book.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  first.getColumn(1).width = 14; // the logo
  first.getColumn(2).width = 34;
  first.getColumn(3).width = 22;
  const lines = [shop.shopName, 'Sales report', [shop.address, shop.phone].filter(Boolean).join('  ·  ')];
  lines.forEach((text, i) => {
    const row = first.getRow(i + 1);
    row.height = i === 0 ? 30 : 20;
    for (const c of [1, 2, 3]) row.getCell(c).fill = fill(shop.color);
    row.getCell(2).value = text;
    row.getCell(2).font = { bold: i === 0, size: i === 0 ? 18 : 11, color: argb(onColor) };
    row.getCell(2).alignment = { vertical: 'middle' };
  });
  if (shop.logo) {
    for (const i of [1, 2, 3]) first.getCell(i, 1).fill = fill('#FFFFFF');
    const size = logoSize(shop.logo.data, shop.logo.type, 84);
    const picture = book.addImage({ buffer: shop.logo.data as never, extension: shop.logo.type === 'image/png' ? 'png' : 'jpeg' });
    first.addImage(picture, { tl: { col: 0.08, row: 0.1 }, ext: size });
  }

  const t = r.totals;
  const cur = r.currency;
  const facts: [string, string | number, string?][] = [
    ['Period', `${r.from} to ${r.to}`],
    ['Made on', new Date().toLocaleString('en-GB', { timeZone: 'Africa/Kigali', dateStyle: 'medium', timeStyle: 'short' })],
    [`Sales (${cur})`, t.amount, '#,##0'],
    [`Profit (${cur})`, t.profit, '#,##0'],
    ['Profit as a share of sales', t.margin / 100, '0%'],
    ['Number of sales', t.sales, '#,##0'],
    ['Items sold', t.items, '#,##0'],
    [`Stock value at purchase price (${cur})`, t.stockValue, '#,##0'],
    [`Customers owe you (${cur})`, t.owedByCustomers, '#,##0'],
    [`You owe suppliers (${cur})`, t.owedToSuppliers, '#,##0'],
  ];
  facts.forEach(([label, value, format], i) => {
    const row = first.getRow(i + 5);
    row.height = 19;
    row.getCell(2).value = label;
    row.getCell(3).value = value;
    row.getCell(3).font = { bold: true };
    row.getCell(3).alignment = { horizontal: 'right' };
    if (format) row.getCell(3).numFmt = format;
    for (const c of [2, 3]) row.getCell(c).border = { bottom: { style: 'thin', color: argb('#E7E6F1') } };
  });
  first.getCell(16, 2).value = 'Reversed sales are left out of totals.';
  first.getCell(16, 2).font = { italic: true, color: argb('#5D5B76') };

  // ----- One tab per table -----
  const x = reportTables(r);
  const tables = [x.sales, x.daily, x.byCategory, x.byMethod, x.itemsSold, x.stock, x.owedToSuppliers(false), x.owedByCustomers(false)];
  for (const table of tables) addTable(book, table, shop.color, onColor);

  return Buffer.from(await book.xlsx.writeBuffer());
}

function addTable(book: ExcelJS.Workbook, table: Table, color: string, onColor: string) {
  const ws = book.addWorksheet(table.title, {
    views: [{ state: 'frozen', ySplit: 1 }], // titles stay visible when you scroll
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }, // A4
  });

  const head = ws.addRow(table.columns.map((c) => c.title));
  head.height = 22;
  head.eachCell((c) => {
    c.fill = fill(color);
    c.font = { bold: true, color: argb(onColor) };
    c.alignment = { vertical: 'middle', horizontal: table.columns[Number(c.col) - 1].kind ? 'right' : 'left' };
  });
  table.rows.forEach((cells, n) => {
    const row = ws.addRow(cells);
    if (n % 2) row.eachCell({ includeEmpty: true }, (c) => { c.fill = fill('#F5F5FB'); });
  });
  if (table.rows.length > 0) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: table.rows.length + 1, column: table.columns.length } };
  if (table.total) {
    const row = ws.addRow(table.total);
    row.font = { bold: true };
    row.eachCell({ includeEmpty: true }, (c) => { c.border = { top: { style: 'medium', color: argb(color) } }; });
  }

  // Number format, and columns wide enough for their text
  table.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.kind) col.numFmt = c.kind === 'percent' ? '0%' : '#,##0';
    const longest = Math.max(c.title.length + 3, ...table.rows.map((row) => String(row[i]).length + 2));
    col.width = Math.min(Math.max(longest, 9), 44);
  });
}

// Keep the logo's shape: the longest side becomes `max`
function logoSize(data: Buffer, type: string, max: number) {
  let w = 1;
  let h = 1;
  if (type === 'image/png') {
    w = data.readUInt32BE(16);
    h = data.readUInt32BE(20);
  } else {
    // JPG: walk the blocks until the one that holds the size
    for (let at = 2; at + 9 < data.length; at += 2 + data.readUInt16BE(at + 2)) {
      const mark = data[at + 1];
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
        h = data.readUInt16BE(at + 5);
        w = data.readUInt16BE(at + 7);
        break;
      }
    }
  }
  const k = max / Math.max(w, h);
  return { width: Math.round(w * k), height: Math.round(h * k) };
}
