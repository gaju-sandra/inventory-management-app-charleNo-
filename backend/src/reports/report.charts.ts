import type { Pdf } from '../design/pdf';
import { INK, MUTE, LINE } from '../design/colors';

// Two simple charts for the report PDF. Each shows ONE kind of number in the shop's colour.

const num = (n: number) => n.toLocaleString('en-US');
const short = (n: number) => (n >= 1e6 ? `${n / 1e6}M` : n >= 1000 ? `${n / 1000}k` : String(n));
const dayName = (day: string) =>
  new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

// Round steps for the scale: 0, 20k, 40k, 60k
function scale(max: number) {
  const rough = Math.max(max, 3) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough && Number.isInteger(s)) ?? 10 * power;
  return { step, top: step * Math.max(1, Math.ceil(max / step)) };
}

type Box = { x: number; y: number; w: number; h: number; color: string };

// One column per day. Only the best day has its number written: the table has the rest.
export function dayColumns(doc: Pdf, days: { day: string; amount: number }[], b: Box) {
  const left = b.x + 34; // room for the scale
  const width = b.w - 34;
  const base = b.y + b.h - 18; // room for the dates
  const height = b.h - 34;
  const { step, top } = scale(Math.max(...days.map((d) => d.amount)));

  for (let v = 0; v <= top; v += step) {
    const y = base - (v / top) * height;
    doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.font('regular').fontSize(7.5).fillColor(MUTE).text(short(v), b.x, y - 5, { width: 28, align: 'right', lineBreak: false });
  }

  const slot = width / days.length;
  const bar = Math.min(24, slot - 2);
  const best = days.reduce((a, d) => (d.amount > a.amount ? d : a));
  const everyNth = Math.ceil(days.length / 8); // not more than 8 dates, or they run into each other
  days.forEach((d, i) => {
    const middle = left + slot * (i + 0.5);
    const h = (d.amount / top) * height;
    if (h > 0) {
      // Round at the top, flat on the line
      const r = Math.min(3, h, bar / 2);
      const x = middle - bar / 2;
      doc.moveTo(x, base).lineTo(x, base - h + r).quadraticCurveTo(x, base - h, x + r, base - h)
        .lineTo(x + bar - r, base - h).quadraticCurveTo(x + bar, base - h, x + bar, base - h + r).lineTo(x + bar, base)
        .fill(b.color);
    }
    if (d === best && d.amount > 0) {
      const x = Math.min(Math.max(middle - 35, left), left + width - 70);
      doc.font('semi').fontSize(8);
      const w = doc.widthOfString(num(d.amount)) + 6;
      doc.rect(x + 35 - w / 2, base - h - 14, w, 12).fill('#FFFFFF'); // so no grid line runs through the number
      doc.fillColor(INK).text(num(d.amount), x, base - h - 13, { width: 70, align: 'center', lineBreak: false });
    }
    if ((days.length - 1 - i) % everyNth === 0) {
      doc.font('regular').fontSize(7.5).fillColor(MUTE).text(dayName(d.day), middle - 25, base + 5, { width: 50, align: 'center', lineBreak: false });
    }
  });
}

// One bar per name, with its number at the end. Returns the height used.
export function nameBars(doc: Pdf, list: { name: string; value: number }[], b: Omit<Box, 'h'>): number {
  const rowHeight = 20;
  const nameWidth = 78;
  const numberWidth = 52;
  const room = b.w - nameWidth - numberWidth - 6;
  const max = Math.max(...list.map((x) => x.value), 1);
  list.forEach((x, i) => {
    const y = b.y + i * rowHeight;
    const w = (Math.max(x.value, 0) / max) * room;
    doc.font('regular').fontSize(8.5).fillColor(INK).text(x.name, b.x, y + 2, { width: nameWidth - 6, height: 12, ellipsis: true, lineBreak: false });
    if (w > 0) doc.roundedRect(b.x + nameWidth, y + 2, Math.max(w, 2), 10, Math.min(3, w / 2)).fill(b.color);
    doc.font('semi').fontSize(8.5).fillColor(INK).text(num(x.value), b.x + nameWidth + w + 6, y + 2, { width: numberWidth, lineBreak: false });
  });
  return list.length * rowHeight;
}
