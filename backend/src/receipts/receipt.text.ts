import type { SaleRow } from '../sales/sale.view';
import type { Shop } from '../settings/shop';
import { saleLabel, rwf } from '../shared/labels';
import { paysText } from '../shared/payments';

// The receipt as plain text, for SMS (an SMS cannot carry a design)
export function receiptText(s: SaleRow, shop: Shop) {
  const p = s.product;
  return [
    shop.shopName,
    `Receipt ${saleLabel(s.number)} · ${s.ts.toLocaleString('en-GB', { timeZone: 'Africa/Kigali' })}`,
    `${[p.name, p.size, p.color].filter(Boolean).join(' ')}: ${s.qty} x ${s.price.toLocaleString('en-US')} = ${rwf(s.qty * s.price)}`,
    ...(s.price < s.listPrice ? [`You saved ${rwf((s.listPrice - s.price) * s.qty)}`] : []),
    `Paid: ${paysText(s.payments)}`,
    `Served by ${s.by.name.split(' ')[0]}.`,
    ...(shop.receiptNote ? [shop.receiptNote] : []),
  ].join('\n');
}
