import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db';
import { AppError } from '../errors';
import { currentUserId } from '../currentUser';
import { zPays, checkSplit, paysText } from '../payments';
import { receivableLabel, payableLabel, saleLabel, stockLabel } from '../labels';
import { daysUntil } from '../dates';
import { sendMessage, reminderText } from '../messages';

const StatusQuery = z.object({ status: z.enum(['open', 'paid', 'cancelled']).optional() });

// Paying back credit: cash, MoMo or bank, never "credit" again
const PayBody = z.object({
  pays: zPays.refine((ps) => ps.every((p) => p.method !== 'credit'), 'Cannot pay credit with credit'),
  ts: z.coerce.date().optional(), // when it was paid (the phone may send it later)
});

// A payment can't be in the future
const paidTime = (ts?: Date) => (ts && ts < new Date() ? ts : new Date());

export async function creditRoutes(app: FastifyInstance) {
  // ================= Customers who owe the shop =================

  app.get('/receivables', async (req) => {
    const { status } = StatusQuery.parse(req.query);
    const items = await db.receivable.findMany({
      where: { status },
      include: {
        customer: { select: { name: true, phone: true } },
        sale: { select: { number: true, qty: true, product: { select: { code: true, name: true } } } },
      },
      orderBy: { due: 'asc' }, // soonest first
    });
    return {
      items: items.map((r) => ({
        ...r,
        label: receivableLabel(r.number),
        saleLabel: saleLabel(r.sale.number),
        daysLeft: daysUntil(r.due),
      })),
    };
  });

  // The customer pays back
  app.post('/receivables/:id/pay', async (req) => {
    const { id } = req.params as { id: string };
    const r = await db.receivable.findUnique({ where: { id }, include: { customer: true } });
    if (!r) throw new AppError(404, 'NOT_FOUND', 'Not found');
    if (r.status !== 'open') throw new AppError(409, 'INVALID_STATE', `This is already ${r.status}`);
    const body = PayBody.parse(req.body);
    const pays = checkSplit(body.pays, r.amount);
    const ts = paidTime(body.ts);
    const userId = await currentUserId();

    return db.$transaction(async (tx) => {
      const paid = await tx.receivable.update({
        where: { id },
        data: { status: 'paid', paidAt: ts, payments: { create: pays.map((p) => ({ ...p, ts })) } },
      });
      await tx.activityLog.create({
        data: { userId, record: receivableLabel(r.number), what: 'paid', to: paysText(pays), type: 'payment', note: r.customer.name },
      });
      return { ...paid, label: receivableLabel(r.number) };
    });
  });

  // Send a reminder now (by hand)
  app.post('/receivables/:id/remind', async (req) => {
    const { id } = req.params as { id: string };
    const { via } = z.object({ via: z.enum(['sms', 'whatsapp']).default('sms') }).parse(req.body ?? {});
    const r = await db.receivable.findUnique({
      where: { id },
      include: { customer: true, sale: { include: { product: true } } },
    });
    if (!r) throw new AppError(404, 'NOT_FOUND', 'Not found');
    if (r.status !== 'open') throw new AppError(409, 'INVALID_STATE', `This is already ${r.status}`);
    if (!r.customer.phone) throw new AppError(422, 'NO_PHONE', `${r.customer.name} has no phone number`);

    const settings = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
    const text = reminderText({
      name: r.customer.name, shop: settings.shopName, amount: r.amount, item: r.sale.product.name, due: r.due,
    });
    await sendMessage(app.log, { via, to: r.customer.phone, text, kind: 'reminder' });

    const userId = await currentUserId();
    await db.$transaction([
      db.receivable.update({ where: { id }, data: { remindedAt: new Date() } }),
      db.activityLog.create({
        data: { userId, record: receivableLabel(r.number), what: 'reminded', to: `${via} ${r.customer.phone}`, type: 'reminder' },
      }),
    ]);
    return { message: text };
  });

  // ================= Suppliers the shop owes =================

  app.get('/payables', async (req) => {
    const { status } = StatusQuery.parse(req.query);
    const items = await db.payable.findMany({
      where: { status },
      include: {
        supplier: { select: { name: true, phone: true } },
        stockEntry: { select: { number: true, qty: true, product: { select: { code: true, name: true } } } },
      },
      orderBy: { due: 'asc' },
    });
    return {
      items: items.map((b) => ({
        ...b,
        label: payableLabel(b.number),
        stockLabel: stockLabel(b.stockEntry.number),
        daysLeft: daysUntil(b.due),
      })),
    };
  });

  // The shop pays a supplier bill
  app.post('/payables/:id/pay', async (req) => {
    const { id } = req.params as { id: string };
    const b = await db.payable.findUnique({ where: { id }, include: { supplier: true } });
    if (!b) throw new AppError(404, 'NOT_FOUND', 'Not found');
    if (b.status !== 'open') throw new AppError(409, 'INVALID_STATE', `This is already ${b.status}`);
    const body = PayBody.parse(req.body);
    const pays = checkSplit(body.pays, b.amount);
    const ts = paidTime(body.ts);
    const userId = await currentUserId();

    return db.$transaction(async (tx) => {
      const paid = await tx.payable.update({
        where: { id },
        data: { status: 'paid', paidAt: ts, payments: { create: pays.map((p) => ({ ...p, ts })) } },
      });
      await tx.activityLog.create({
        data: { userId, record: payableLabel(b.number), what: 'paid', to: paysText(pays), type: 'payment', note: b.supplier.name },
      });
      return { ...paid, label: payableLabel(b.number) };
    });
  });

  // ================= Reminders: what is due soon or late =================
  // Everything open that is due within `remindDays` (default 2) or already late.

  app.get('/reminders', async () => {
    const { remindDays } = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
    const [rec, pay] = await Promise.all([
      db.receivable.findMany({ where: { status: 'open' }, include: { customer: { select: { name: true, phone: true } } } }),
      db.payable.findMany({ where: { status: 'open' }, include: { supplier: { select: { name: true, phone: true } } } }),
    ]);
    const items = [
      ...rec.map((r) => ({
        kind: 'receivable' as const, id: r.id, label: receivableLabel(r.number), who: r.customer.name,
        phone: r.customer.phone, amount: r.amount, due: r.due, daysLeft: daysUntil(r.due), remindedAt: r.remindedAt,
      })),
      ...pay.map((b) => ({
        kind: 'payable' as const, id: b.id, label: payableLabel(b.number), who: b.supplier.name,
        phone: b.supplier.phone, amount: b.amount, due: b.due, daysLeft: daysUntil(b.due), remindedAt: null,
      })),
    ]
      .filter((x) => x.daysLeft <= remindDays)
      .sort((a, b) => a.daysLeft - b.daysLeft); // most late first
    return { remindDays, items };
  });
}
