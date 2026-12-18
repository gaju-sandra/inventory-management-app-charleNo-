import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../db';
import { AppError } from '../errors';
import { currentUserId } from '../currentUser';
import { zPays, checkSplit, creditPart, paysText, type Pay } from '../payments';
import { saleLabel, receivableLabel, rwf } from '../labels';
import { addDays, dayStart, dayEnd } from '../dates';
import { zPhone } from '../phone';

// ---------- What requests must look like ----------

const NewSale = z.object({
  productId: z.string(),
  qty: z.number().int().positive(),
  price: z.number().int().positive().optional(), // left out = normal price
  pays: zPays,
  customerId: z.string().optional(), // needed when part is on credit
  due: z.coerce.date().optional(), // when the customer promised to pay
  ts: z.coerce.date().optional(), // time of sale (the phone may send it later)
  clientId: z.string().optional(), // from the phone, so a retry is not saved twice
});

const CorrectSale = z.object({
  qty: z.number().int().positive().optional(),
  price: z.number().int().positive().optional(),
  pays: zPays,
  customerId: z.string().optional(),
  due: z.coerce.date().optional(),
  note: z.string().trim().optional(),
});

const ListQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // shop day, YYYY-MM-DD
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(['ok', 'adjusted', 'reversed']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

// ---------- Reading a sale the way the apps want it ----------

const withDetails = {
  product: { select: { code: true, name: true, size: true, color: true } },
  customer: { select: { name: true, phone: true } },
  by: { select: { name: true } },
  payments: { select: { method: true, amount: true } },
  receivable: { select: { number: true, status: true, due: true } },
} satisfies Prisma.SaleInclude;

type SaleRow = Prisma.SaleGetPayload<{ include: typeof withDetails }>;

function present(s: SaleRow) {
  const { by, receivable, ...rest } = s;
  return {
    ...rest,
    label: saleLabel(s.number),
    amount: s.qty * s.price, // what the customer pays
    profit: (s.price - s.cost) * s.qty, // always computed, never typed
    bargain: s.price < s.listPrice,
    byUserName: by.name,
    receivable: receivable ? { ...receivable, label: receivableLabel(receivable.number) } : null,
  };
}

async function findSale(id: string) {
  const s = await db.sale.findUnique({ where: { id }, include: withDetails });
  if (!s) throw new AppError(404, 'NOT_FOUND', 'Sale not found');
  return s;
}

// The price rules, used by "new sale" and "correct sale"
function checkPrice(price: number, product: { min: number; code: string }) {
  if (price < product.min) {
    throw new AppError(422, 'BELOW_MIN', `${product.code} cannot be sold below ${rwf(product.min)}`);
  }
}

async function checkCustomer(pays: Pay[], customerId?: string) {
  if (creditPart(pays) > 0 && !customerId) {
    throw new AppError(400, 'VALIDATION', 'A sale on credit needs a customer');
  }
  if (customerId && !(await db.customer.findUnique({ where: { id: customerId } }))) {
    throw new AppError(404, 'NOT_FOUND', 'Customer not found');
  }
}

// ---------- Routes ----------

export async function saleRoutes(app: FastifyInstance) {
  app.get('/sales', async (req) => {
    const q = ListQuery.parse(req.query);
    const items = await db.sale.findMany({
      where: {
        status: q.status,
        ts: { gte: q.from ? dayStart(q.from) : undefined, lte: q.to ? dayEnd(q.to) : undefined },
      },
      include: withDetails,
      orderBy: { ts: 'desc' },
      take: q.limit,
    });
    return { items: items.map(present) };
  });

  app.get('/sales/:id', async (req) => {
    const { id } = req.params as { id: string };
    return present(await findSale(id));
  });

  // ----- Sell -----
  app.post('/sales', async (req, reply) => {
    const body = NewSale.parse(req.body);

    // Same clientId again = the phone retried. Give back the first sale, save nothing new.
    if (body.clientId) {
      const seen = await db.sale.findUnique({ where: { clientId: body.clientId }, include: withDetails });
      if (seen) return reply.status(200).send(present(seen));
    }

    const product = await db.product.findUnique({ where: { id: body.productId } });
    if (!product) throw new AppError(404, 'NOT_FOUND', 'Item not found');

    const price = body.price ?? product.sell;
    checkPrice(price, product);
    const pays = checkSplit(body.pays, body.qty * price);
    await checkCustomer(pays, body.customerId);

    const ts = body.ts && body.ts < new Date() ? body.ts : new Date(); // no sales in the future
    const credit = creditPart(pays);
    const userId = await currentUserId();

    const sale = await db.$transaction(async (tx) => {
      // Take the items out of stock, but only if there are enough.
      // Doing the check inside the update means two phones can't sell the last item twice.
      const taken = await tx.product.updateMany({
        where: { id: product.id, qty: { gte: body.qty } },
        data: { qty: { decrement: body.qty } },
      });
      if (taken.count === 0) {
        throw new AppError(422, 'INSUFFICIENT_STOCK', `Only ${product.qty} of ${product.code} in stock`);
      }

      const s = await tx.sale.create({
        data: {
          ts,
          productId: product.id,
          qty: body.qty,
          price,
          listPrice: product.sell,
          cost: product.cost,
          customerId: body.customerId,
          byUserId: userId,
          clientId: body.clientId,
          payments: { create: pays.map((p) => ({ ...p, ts })) },
        },
      });

      // Part on credit: the customer now owes the shop
      if (credit > 0) {
        await tx.receivable.create({
          data: {
            saleId: s.id,
            customerId: body.customerId!,
            amount: credit,
            due: body.due ?? addDays(ts, 7),
          },
        });
      }

      await tx.activityLog.create({
        data: {
          userId,
          record: saleLabel(s.number),
          what: 'sold',
          to: `${body.qty} × ${product.code} at ${price} · ${paysText(pays)}`,
          type: 'sale',
          note: price < product.sell ? `Bargain: list price ${product.sell}` : undefined,
        },
      });
      return s;
    });

    return reply.status(201).send(present(await findSale(sale.id)));
  });

  // ----- Correct a mistake (the original is kept in `orig`) -----
  app.post('/sales/:id/correct', async (req) => {
    const { id } = req.params as { id: string };
    const body = CorrectSale.parse(req.body);
    const before = await findSale(id);
    if (before.status === 'reversed') throw new AppError(409, 'INVALID_STATE', 'This sale was reversed');
    if (before.receivable?.status === 'paid') {
      throw new AppError(409, 'INVALID_STATE', 'The customer already paid the credit on this sale');
    }

    const product = await db.product.findUniqueOrThrow({ where: { id: before.productId } });
    const qty = body.qty ?? before.qty;
    const price = body.price ?? before.price;
    checkPrice(price, product);
    const pays = checkSplit(body.pays, qty * price);
    const customerId = body.customerId ?? before.customerId ?? undefined;
    await checkCustomer(pays, customerId);
    const credit = creditPart(pays);
    const extra = qty - before.qty; // more sold -> take more from stock
    const userId = await currentUserId();

    await db.$transaction(async (tx) => {
      if (extra > 0) {
        const taken = await tx.product.updateMany({
          where: { id: product.id, qty: { gte: extra } },
          data: { qty: { decrement: extra } },
        });
        if (taken.count === 0) {
          throw new AppError(422, 'INSUFFICIENT_STOCK', `Only ${product.qty} of ${product.code} in stock`);
        }
      } else if (extra < 0) {
        await tx.product.update({ where: { id: product.id }, data: { qty: { increment: -extra } } });
      }

      // Replace the payment parts. The old ones stay readable in `orig`.
      await tx.payment.deleteMany({ where: { saleId: id } });
      await tx.sale.update({
        where: { id },
        data: {
          qty,
          price,
          customerId,
          status: 'adjusted',
          // keep the very first version only
          orig: before.orig ?? {
            qty: before.qty,
            price: before.price,
            customerId: before.customerId,
            pays: before.payments,
          },
          payments: { create: pays.map((p) => ({ ...p, ts: before.ts })) },
        },
      });

      // Bring the "customer owes" record in line with the new credit part
      if (before.receivable && credit === 0) {
        await tx.receivable.update({ where: { saleId: id }, data: { status: 'cancelled' } });
      } else if (credit > 0) {
        await tx.receivable.upsert({
          where: { saleId: id },
          update: { amount: credit, customerId: customerId!, status: 'open', due: body.due ?? before.receivable?.due },
          create: { saleId: id, customerId: customerId!, amount: credit, due: body.due ?? addDays(before.ts, 7) },
        });
      }

      const changes: [string, string, string][] = [];
      if (qty !== before.qty) changes.push(['qty', String(before.qty), String(qty)]);
      if (price !== before.price) changes.push(['price', String(before.price), String(price)]);
      const oldPays = paysText(before.payments);
      if (paysText(pays) !== oldPays) changes.push(['payment', oldPays, paysText(pays)]);
      await tx.activityLog.createMany({
        data: changes.map(([what, from, to]) => ({
          userId, record: saleLabel(before.number), what, from, to, type: 'correct', note: body.note,
        })),
      });
    });

    return present(await findSale(id));
  });

  // ----- Reverse (cancel) a sale: items go back to stock, it leaves the totals -----
  app.post('/sales/:id/reverse', async (req) => {
    const { id } = req.params as { id: string };
    const { note } = z.object({ note: z.string().trim().optional() }).parse(req.body ?? {});
    const s = await findSale(id);
    if (s.status === 'reversed') throw new AppError(409, 'INVALID_STATE', 'Already reversed');
    const userId = await currentUserId();

    await db.$transaction(async (tx) => {
      await tx.sale.update({ where: { id }, data: { status: 'reversed' } });
      await tx.product.update({ where: { id: s.productId }, data: { qty: { increment: s.qty } } });
      if (s.receivable?.status === 'open') {
        await tx.receivable.update({ where: { saleId: id }, data: { status: 'cancelled' } });
      }
      await tx.activityLog.create({
        data: { userId, record: saleLabel(s.number), what: 'status', from: s.status, to: 'reversed', type: 'reverse', note },
      });
    });
    return present(await findSale(id));
  });

  // ----- Receipt by SMS or WhatsApp (pretend-send for now: printed in the server window) -----
  app.post('/sales/:id/receipt', async (req) => {
    const { id } = req.params as { id: string };
    const { via, to } = z.object({ via: z.enum(['sms', 'whatsapp']), to: zPhone }).parse(req.body);
    const s = await findSale(id);
    const settings = await db.settings.findUnique({ where: { id: 1 } });

    const p = s.product;
    const lines = [
      settings?.shopName ?? 'Ndeba',
      `Receipt ${saleLabel(s.number)} · ${s.ts.toLocaleString('en-GB', { timeZone: 'Africa/Kigali' })}`,
      `${[p.name, p.size, p.color].filter(Boolean).join(' ')}: ${s.qty} x ${s.price.toLocaleString('en-US')} = ${rwf(s.qty * s.price)}`,
      ...(s.price < s.listPrice ? [`You saved ${rwf((s.listPrice - s.price) * s.qty)}`] : []),
      `Paid: ${paysText(s.payments)}`,
      `Served by ${s.by.name.split(' ')[0]}. Thank you!`,
    ];
    const message = lines.join('\n');
    app.log.info({ via, to, message }, 'RECEIPT (not really sent yet)');

    await db.sale.update({ where: { id }, data: { receipt: { via, to, ts: new Date().toISOString() } } });
    return { sale: present(await findSale(id)), message };
  });
}
