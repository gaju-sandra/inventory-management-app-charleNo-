import type { SaleRow } from '../sales/sale.view';
import type { Shop } from '../settings/shop';
import { saleLabel } from '../shared/labels';
import { METHOD_NAMES } from '../shared/payments';
import { newPdf, finish, clean, drawShopHeader, type Pdf } from '../design/pdf';
import { INK, MUTE, LINE, SOFT, RED } from '../design/colors';

// ---------- How the receipt LOOKS. Change the design here. ----------

const WIDTH = 340; // narrow, like a paper receipt: easy to read on a phone
const MARGIN = 24;
const INNER = WIDTH - 2 * MARGIN;

const num = (n: number) => n.toLocaleString('en-US');
const date = (d: Date) =>
  d.toLocaleDateString('en-GB', { timeZone: 'Africa/Kigali', day: 'numeric', month: 'short', year: 'numeric' });
const time = (d: Date) =>
  d.toLocaleTimeString('en-GB', { timeZone: 'Africa/Kigali', hour: '2-digit', minute: '2-digit' });

export async function receiptPdf(sale: SaleRow, shop: Shop): Promise<Buffer> {
  // Draw once on a very tall page to learn how long the receipt is, then on a page of that size
  const draft = newPdf({ size: [WIDTH, 3000], margin: 0 });
  const height = draw(draft, sale, shop);
  await finish(draft);

  const doc = newPdf({ size: [WIDTH, height], margin: 0, info: { Title: `Receipt ${saleLabel(sale.number)}`, Author: shop.shopName } });
  draw(doc, sale, shop);
  return finish(doc);
}

// Draws the receipt from top to bottom and returns where it ends
function draw(doc: Pdf, s: SaleRow, shop: Shop): number {
  let y = drawShopHeader(doc, shop, MARGIN) + 20;

  // A line with text on the left and a number on the right
  const row = (left: string, right: string, o: { font?: string; size?: number; color?: string } = {}) => {
    doc.font(o.font ?? 'regular').fontSize(o.size ?? 10).fillColor(o.color ?? INK);
    const rightWidth = doc.widthOfString(right) + 2;
    const leftWidth = INNER - rightWidth - 12;
    const text = clean(left);
    const h = doc.heightOfString(text, { width: leftWidth });
    doc.text(text, MARGIN, y, { width: leftWidth });
    doc.text(right, MARGIN + INNER - rightWidth, y, { width: rightWidth, align: 'right', lineBreak: false });
    y += h + 5;
  };
  const line = () => {
    y += 5;
    doc.moveTo(MARGIN, y).lineTo(MARGIN + INNER, y).lineWidth(1).strokeColor(LINE).stroke();
    y += 12;
  };
  const box = (text: string, color: string) => {
    doc.font('semi').fontSize(10);
    const h = doc.heightOfString(text, { width: INNER - 24 }) + 18;
    doc.roundedRect(MARGIN, y, INNER, h, 8).fill(SOFT);
    doc.fillColor(color).text(text, MARGIN + 12, y + 9, { width: INNER - 24 });
    y += h + 12;
  };

  // Receipt number and time
  row('Receipt', saleLabel(s.number), { font: 'bold', size: 15 });
  row(date(s.ts), time(s.ts), { color: MUTE });
  if (s.customer) row('Customer', clean(s.customer.name), { color: MUTE });
  if (s.status === 'reversed') {
    y += 6;
    box('CANCELLED. This sale was reversed.', RED);
  }
  line();

  // What was bought
  const full = s.qty * s.listPrice;
  const total = s.qty * s.price;
  const saved = full - total;
  const p = s.product;
  row(p.name, num(saved > 0 ? full : total), { font: 'semi', size: 11 });
  row([p.size && `Size ${p.size}`, p.color, p.code].filter(Boolean).join('  ·  '), '', { size: 9, color: MUTE });
  row(`${s.qty} × ${num(saved > 0 ? s.listPrice : s.price)}`, '', { size: 9, color: MUTE });
  if (saved > 0) row('Discount', `−${num(saved)}`);
  line();

  // Total
  row('Total', `${shop.currency} ${num(total)}`, { font: 'bold', size: 17 });
  y += 3;

  // How it was paid
  const paid = s.payments.filter((x) => x.method !== 'credit');
  for (const x of paid) row(METHOD_NAMES[x.method], num(x.amount), { color: MUTE });
  const credit = s.payments.find((x) => x.method === 'credit');
  if (credit) {
    row(METHOD_NAMES.credit, num(credit.amount), { color: MUTE });
    if (s.receivable?.status === 'open') {
      y += 6;
      box(`Still to pay: ${shop.currency} ${num(credit.amount)} by ${date(s.receivable.due)}`, INK);
    } else if (s.receivable?.status === 'paid') {
      y += 6;
      box('The credit on this sale has been paid. Thank you.', INK);
    }
  }
  line();

  // Bottom
  const centre = (text: string, font: string, size: number, color: string) => {
    doc.font(font).fontSize(size).fillColor(color);
    const h = doc.heightOfString(text, { width: INNER });
    doc.text(text, MARGIN, y, { width: INNER, align: 'center' });
    y += h + 4;
  };
  const note = clean(shop.receiptNote ?? '');
  if (note) centre(note, 'semi', 11, INK);
  centre(`Served by ${clean(s.by.name.split(' ')[0])}`, 'regular', 9, MUTE);
  return y + 18;
}
