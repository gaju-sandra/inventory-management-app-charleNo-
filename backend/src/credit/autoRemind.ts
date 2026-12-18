import type { FastifyBaseLogger } from 'fastify';
import { db } from '../shared/db';
import { daysUntil } from '../shared/dates';
import { receivableLabel } from '../shared/labels';
import { sendMessage, reminderText } from '../messages/messages';

// If "automatic SMS" is on in Settings, text each customer once
// when their credit comes within `remindDays` of the due date.
export async function autoRemind(log: FastifyBaseLogger) {
  const settings = await db.settings.findUnique({ where: { id: 1 } });
  if (!settings?.autoSms) return;

  const open = await db.receivable.findMany({
    where: { status: 'open', autoRemindedAt: null },
    include: { customer: true, sale: { include: { product: true } } },
  });
  for (const r of open) {
    if (daysUntil(r.due) > settings.remindDays || !r.customer.phone) continue;
    const text = reminderText({
      name: r.customer.name, shop: settings.shopName, amount: r.amount, item: r.sale.product.name, due: r.due,
    });
    await sendMessage(log, { via: 'sms', to: r.customer.phone, text, kind: 'auto-reminder' });
    await db.$transaction([
      db.receivable.update({ where: { id: r.id }, data: { autoRemindedAt: new Date() } }),
      // userId empty = done by the system, not a person
      db.activityLog.create({
        data: { record: receivableLabel(r.number), what: 'reminded', to: `sms ${r.customer.phone}`, type: 'reminder', note: 'automatic' },
      }),
    ]);
  }
}

// Check once when the server starts, then every hour
export function startAutoRemind(log: FastifyBaseLogger) {
  const run = () => autoRemind(log).catch((err) => log.error(err, 'auto reminder failed'));
  run();
  setInterval(run, 60 * 60 * 1000);
}
