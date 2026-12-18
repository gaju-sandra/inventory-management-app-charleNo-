import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { Shop } from '../settings/shop';
import { textOn } from './colors';

export type Pdf = InstanceType<typeof PDFDocument>;

// The same font as the app: Plus Jakarta Sans
const fontFile = (weight: 400 | 600 | 800) =>
  path.join(
    path.dirname(require.resolve('@fontsource/plus-jakarta-sans/package.json')),
    `files/plus-jakarta-sans-latin-${weight}-normal.woff`,
  );

// Start a PDF with our fonts: 'regular', 'semi' and 'bold'
export function newPdf(options: PDFKit.PDFDocumentOptions) {
  const doc = new PDFDocument({ bufferPages: true, ...options });
  doc.registerFont('regular', fontFile(400));
  doc.registerFont('semi', fontFile(600));
  doc.registerFont('bold', fontFile(800));
  return doc.font('regular');
}

// Finish the PDF and get the file
export function finish(doc: Pdf): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

// The font has no emoji: leave them out instead of printing empty boxes
export const clean = (s: string) =>
  s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F]/gu, '').replace(/\s+/g, ' ').trim();

// The logo in a white square. No logo yet: the first letter of the shop name.
export function drawLogo(doc: Pdf, shop: Shop, x: number, y: number, size: number) {
  doc.roundedRect(x, y, size, size, size * 0.24);
  if (shop.logo) {
    const pad = size * 0.1;
    doc.fill('#FFFFFF');
    doc.image(shop.logo.data, x + pad, y + pad, { fit: [size - 2 * pad, size - 2 * pad], align: 'center', valign: 'center' });
    return;
  }
  const letter = clean(shop.shopName).charAt(0).toUpperCase();
  const onWhite = textOn(shop.color) === '#FFFFFF';
  doc.fill(onWhite ? '#FFFFFF' : '#15132B');
  doc.font('bold').fontSize(size * 0.55).fillColor(onWhite ? shop.color : '#FFFFFF')
    .text(letter, x, y + size * 0.15, { width: size, align: 'center', lineBreak: false });
}

// Coloured band at the top of the page: logo, shop name, address and phone.
// Returns the height of the band.
export function drawShopHeader(doc: Pdf, shop: Shop, margin: number): number {
  const width = doc.page.width;
  const logo = 46;
  const textX = margin + logo + 14;
  const textWidth = width - textX - margin;
  const name = clean(shop.shopName);
  const contact = [shop.address, shop.phone].filter(Boolean).map((s) => clean(s!)).join('  ·  ');

  const nameHeight = doc.font('bold').fontSize(18).heightOfString(name, { width: textWidth });
  const contactHeight = contact ? doc.font('regular').fontSize(9).heightOfString(contact, { width: textWidth }) + 2 : 0;
  const inside = Math.max(logo, nameHeight + contactHeight);
  const height = inside + 40;

  doc.rect(0, 0, width, height).fill(shop.color);
  drawLogo(doc, shop, margin, (height - logo) / 2, logo);

  const top = (height - nameHeight - contactHeight) / 2;
  doc.fillColor(textOn(shop.color)).font('bold').fontSize(18).text(name, textX, top, { width: textWidth });
  if (contact) doc.font('regular').fontSize(9).text(contact, textX, top + nameHeight + 2, { width: textWidth });
  return height;
}
