import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { pageFields, pageArgs, toPage } from '../shared/paging';
import { currentUserId } from '../shared/currentUser';
import { zPays, checkSplit, creditPart, paysText } from '../shared/payments';
import { stockLabel, payableLabel } from '../shared/labels';
import { addDays, dayStart, dayEnd } from '../shared/dates';
import { addToAverage, removeFromAverage } from './average';

// ---------- What requests must look like ----------

const NewEntry = z.object({
  productId: z.string(),
  qty: z.number().int().positive(),
  cost: z.number().int().positive(), // price per item paid to the supplier
  pays: zPays, // e.g. part cash now, part on credit
  supplierId: z.string().optional(), // needed when part is on credit
  due: z.coerce.date().optional(), // left out = today + supplier's terms
  ts: z.coerce.date().optional(),
  clientId: z.string().optional(),
});

const CorrectEntry = z.object({
  qty: z.number().int().positive().optional(),
  cost: z.number().int().positive().optional(),
  pays: zPays,
  note: z.string().trim().optional(),
});

const ListQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ...pageFields,
});

// ---------- Reading an entry the way the apps want it ----------

const withDetails = {
  product: { select: { code: true, name: true } },
  supplier: { select: { name: true, phone: true } },
  by: { select: { name: true } },
  payments: { select: { method: true, amount: true } },
  payable: { select: { number: true, status: true, due: true } },
} satisfies Prisma.StockEntryInclude;

type EntryRow = Prisma.StockEntryGetPayload<{ include: typeof withDetails }>;

function present(e: EntryRow) {
  const { by, payable, ...rest } = e;
  return {
    ...rest,
    label: stockLabel(e.number),
    total: e.qty * e.cost,
    byUserName: by.name,
    payable: payable ? { ...payable, label: payableLabel(payable.number) } : null,
  };
}

async function findEntry(id: string) {
  const e = await db.stockEntry.findUnique({ where: { id }, include: withDetails });
  if (!e) throw new AppError(404, 'NOT_FOUND', 'Stock entry not found');
  return e;
}

// ---------- Routes ----------

export async function stockRoutes(app: FastifyInstance) {
  app.get('/stock-entries', async (req) => {
    const q = ListQuery.parse(req.query);
    const rows = await db.stockEntry.findMany({
      where: { ts: { gte: q.from ? dayStart(q.from) : undefined, lte: q.to ? dayEnd(q.to) : undefined } },
      include: withDetails,
      orderBy: [{ ts: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    });
    return toPage(rows, q, present);
  });

  app.get('/stock-entries/:id', async (req) => {
    const { id } = req.params as { id: string };
    return present(await findEntry(id));
  });

  // ----- Receive stock from a supplier -----
  app.post('/stock-entries', async (req, reply) => {
    const body = NewEntry.parse(req.body);

    if (body.clientId) {
      const seen = await db.stockEntry.findUnique({ where: { clientId: body.clientId }, include: withDetails });
      if (seen) return reply.status(200).send(present(seen));
    }

    const product = await db.product.findUnique({ where: { id: body.productId } });
    if (!product) throw new AppError(404, 'NOT_FOUND', 'Item not found');
    const supplier = body.supplierId ? await db.supplier.findUnique({ where: { id: body.supplierId } }) : null;
    if (body.supplierId && !supplier) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');

    const pays = checkSplit(body.pays, body.qty * body.cost);
    const credit = creditPart(pays);
    if (credit > 0 && !supplier) throw new AppError(400, 'VALIDATION', 'Buying on credit needs a supplier');

    const ts = body.ts && body.ts < new Date() ? body.ts : new Date();
    const userId = await currentUserId();

    const entry = await db.$transaction(async (tx) => {
      // Read again inside the transaction so the average uses the latest numbers
      const p = await tx.product.findUniqueOrThrow({ where: { id: product.id } });
      const newCost = addToAverage(p.qty, p.cost, body.qty, body.cost);
      await tx.product.update({
        where: { id: p.id },
        data: { qty: { increment: body.qty }, cost: newCost, orderedAt: null }, // order arrived
      });

      const e = await tx.stockEntry.create({
        data: {
          ts,
          productId: p.id,
          qty: body.qty,
          cost: body.cost,
          supplierId: supplier?.id,
          byUserId: userId,
          clientId: body.clientId,
          payments: { create: pays.map((x) => ({ ...x, ts })) },
        },
      });

      // Part on credit: the shop now owes the supplier
      if (credit > 0) {
        await tx.payable.create({
          data: {
            stockEntryId: e.id,
            supplierId: supplier!.id,
            amount: credit,
            due: body.due ?? addDays(ts, supplier!.termsDays),
          },
        });
      }

      await tx.activityLog.create({
        data: {
          userId,
          record: stockLabel(e.number),
          what: 'received',
          to: `${body.qty} × ${p.code} at ${body.cost} · ${paysText(pays)}`,
          type: 'stock',
          note: newCost !== p.cost ? `Average cost ${p.cost} → ${newCost}` : undefined,
        },
      });
      return e;
    });

    return reply.status(201).send(present(await findEntry(entry.id)));
  });

  // ----- Correct a delivery (wrong qty or price) -----
  app.post('/stock-entries/:id/correct', async (req) => {
    const { id } = req.params as { id: string };
    const body = CorrectEntry.parse(req.body);
    const before = await findEntry(id);
    if (before.status === 'reversed') throw new AppError(409, 'INVALID_STATE', 'This entry was reversed');
    if (before.payable?.status === 'paid') {
      throw new AppError(409, 'INVALID_STATE', 'This supplier bill is already paid');
    }

    const qty = body.qty ?? before.qty;
    const cost = body.cost ?? before.cost;
    const pays = checkSplit(body.pays, qty * cost);
    const credit = creditPart(pays);
    if (credit > 0 && !before.supplierId) throw new AppError(400, 'VALIDATION', 'Buying on credit needs a supplier');
    const userId = await currentUserId();

    await db.$transaction(async (tx) => {
      // Undo the old delivery, then apply the corrected one
      const p = await tx.product.findUniqueOrThrow({ where: { id: before.productId } });
      if (p.qty - before.qty + qty < 0) {
        throw new AppError(422, 'INSUFFICIENT_STOCK', `Some of these items were already sold`);
      }
      const undone = removeFromAverage(p.qty, p.cost, before.qty, before.cost);
      const newCost = addToAverage(p.qty - before.qty, undone, qty, cost);
      await tx.product.update({ where: { id: p.id }, data: { qty: p.qty - before.qty + qty, cost: newCost } });

      await tx.payment.deleteMany({ where: { stockEntryId: id } });
      await tx.stockEntry.update({
        where: { id },
        data: {
          qty,
          cost,
          status: 'adjusted',
          orig: before.orig ?? { qty: before.qty, cost: before.cost, pays: before.payments },
          payments: { create: pays.map((x) => ({ ...x, ts: before.ts })) },
        },
      });

      if (before.payable && credit === 0) {
        await tx.payable.update({ where: { stockEntryId: id }, data: { status: 'cancelled' } });
      } else if (credit > 0) {
        const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: before.supplierId! } });
        await tx.payable.upsert({
          where: { stockEntryId: id },
          update: { amount: credit, status: 'open' },
          create: { stockEntryId: id, supplierId: supplier.id, amount: credit, due: addDays(before.ts, supplier.termsDays) },
        });
      }

      const changes: [string, string, string][] = [];
      if (qty !== before.qty) changes.push(['qty', String(before.qty), String(qty)]);
      if (cost !== before.cost) changes.push(['cost', String(before.cost), String(cost)]);
      if (paysText(pays) !== paysText(before.payments)) changes.push(['payment', paysText(before.payments), paysText(pays)]);
      await tx.activityLog.createMany({
        data: changes.map(([what, from, to]) => ({
          userId, record: stockLabel(before.number), what, from, to, type: 'correct', note: body.note,
        })),
      });
    });

    return present(await findEntry(id));
  });

  // ----- Reverse a delivery: items leave stock, bill is cancelled -----
  app.post('/stock-entries/:id/reverse', async (req) => {
    const { id } = req.params as { id: string };
    const { note } = z.object({ note: z.string().trim().optional() }).parse(req.body ?? {});
    const e = await findEntry(id);
    if (e.status === 'reversed') throw new AppError(409, 'INVALID_STATE', 'Already reversed');
    if (e.payable?.status === 'paid') throw new AppError(409, 'INVALID_STATE', 'This supplier bill is already paid');
    const userId = await currentUserId();

    await db.$transaction(async (tx) => {
      const p = await tx.product.findUniqueOrThrow({ where: { id: e.productId } });
      if (p.qty < e.qty) {
        throw new AppError(422, 'INSUFFICIENT_STOCK', `Only ${p.qty} left: some of these items were already sold`);
      }
      await tx.product.update({
        where: { id: p.id },
        data: { qty: p.qty - e.qty, cost: removeFromAverage(p.qty, p.cost, e.qty, e.cost) },
      });
      await tx.stockEntry.update({ where: { id }, data: { status: 'reversed' } });
      if (e.payable?.status === 'open') {
        await tx.payable.update({ where: { stockEntryId: id }, data: { status: 'cancelled' } });
      }
      await tx.activityLog.create({
        data: { userId, record: stockLabel(e.number), what: 'status', from: e.status, to: 'reversed', type: 'reverse', note },
      });
    });
    return present(await findEntry(id));
  });

  // ----- Mark an item as re-ordered from the supplier -----
  app.post('/products/:id/reorder', async (req) => {
    const { id } = req.params as { id: string };
    const p = await db.product.findUnique({ where: { id } });
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Item not found');
    const { qty } = z
      .object({ qty: z.number().int().positive().default(Math.max(p.reorderLevel * 2 - p.qty, 1)) })
      .parse(req.body ?? {});
    const userId = await currentUserId();

    const [updated] = await db.$transaction([
      db.product.update({ where: { id }, data: { orderedAt: new Date() } }),
      db.activityLog.create({ data: { userId, record: p.code, what: 'reorder', to: `${qty} ordered`, type: 'stock' } }),
    ]);
    return { ...updated, orderedQty: qty };
  });
}
