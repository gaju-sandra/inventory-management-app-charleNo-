import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { pageFields, pageArgs, toPage } from '../shared/paging';
import { zPhone } from '../shared/phone';
import { currentUserId } from '../shared/currentUser';

const NewCustomer = z.object({
  name: z.string().trim().min(2),
  phone: zPhone.optional(), // needed later to send receipts and reminders
});
const EditCustomer = NewCustomer.partial();

export async function customerRoutes(app: FastifyInstance) {
  // List, with what each customer still owes the shop
  app.get('/customers', async (req) => {
    const query = z.object({ q: z.string().trim().optional(), ...pageFields }).parse(req.query);
    const { q } = query;
    const rows = await db.customer.findMany({
      where: q
        ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] }
        : undefined,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...pageArgs(query),
      include: { receivables: { where: { status: 'open' }, select: { amount: true } } },
    });
    return toPage(rows, query, ({ receivables, ...c }) => ({
      ...c,
      owes: receivables.reduce((sum, r) => sum + r.amount, 0),
    }));
  });

  app.post('/customers', async (req, reply) => {
    const body = NewCustomer.parse(req.body);
    // Same phone = same person: refuse a duplicate
    if (body.phone) {
      const clash = await db.customer.findFirst({ where: { phone: body.phone } });
      if (clash) throw new AppError(409, 'DUPLICATE', `${clash.name} already has ${body.phone}`);
    }
    const item = await db.customer.create({ data: body });
    return reply.status(201).send(item);
  });

  app.patch('/customers/:id', async (req) => {
    const { id } = req.params as { id: string };
    const changes = EditCustomer.parse(req.body);
    const before = await db.customer.findUnique({ where: { id } });
    if (!before) throw new AppError(404, 'NOT_FOUND', 'Customer not found');

    const changed = (Object.keys(changes) as (keyof typeof changes)[]).filter(
      (k) => changes[k] !== undefined && changes[k] !== before[k],
    );
    if (changed.length === 0) return before;

    const userId = await currentUserId();
    return db.$transaction(async (tx) => {
      const c = await tx.customer.update({ where: { id }, data: changes });
      await tx.activityLog.createMany({
        data: changed.map((k) => ({
          userId,
          record: `Customer ${c.name}`,
          what: k,
          from: String(before[k] ?? ''),
          to: String(changes[k] ?? ''),
          type: 'edit',
        })),
      });
      return c;
    });
  });
}
