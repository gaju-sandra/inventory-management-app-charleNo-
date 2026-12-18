import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { pageFields, pageArgs, toPage } from '../shared/paging';
import { zPhone } from '../shared/phone';
import { currentUserId } from '../shared/currentUser';

const NewSupplier = z.object({
  name: z.string().trim().min(2),
  phone: zPhone.optional(),
  termsDays: z.number().int().min(0).max(365).default(14), // days we get to pay
});
const EditSupplier = NewSupplier.partial();

export async function supplierRoutes(app: FastifyInstance) {
  // List, with what we still owe each one
  app.get('/suppliers', async (req) => {
    const query = z.object({ q: z.string().trim().optional(), ...pageFields }).parse(req.query);
    const { q } = query;
    const rows = await db.supplier.findMany({
      where: q
        ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] }
        : undefined,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...pageArgs(query),
      include: { payables: { where: { status: 'open' }, select: { amount: true } } },
    });
    return toPage(rows, query, ({ payables, ...s }) => ({
      ...s,
      weOwe: payables.reduce((sum, p) => sum + p.amount, 0),
    }));
  });

  app.post('/suppliers', async (req, reply) => {
    const body = NewSupplier.parse(req.body);
    // Entered once: refuse a second supplier with the same name
    const clash = await db.supplier.findFirst({ where: { name: { equals: body.name, mode: 'insensitive' } } });
    if (clash) throw new AppError(409, 'DUPLICATE', `Supplier "${clash.name}" already exists`);

    const item = await db.supplier.create({ data: body });
    return reply.status(201).send(item);
  });

  app.patch('/suppliers/:id', async (req) => {
    const { id } = req.params as { id: string };
    const changes = EditSupplier.parse(req.body);
    const before = await db.supplier.findUnique({ where: { id } });
    if (!before) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');

    const changed = (Object.keys(changes) as (keyof typeof changes)[]).filter(
      (k) => changes[k] !== undefined && changes[k] !== before[k],
    );
    if (changed.length === 0) return before;

    const userId = await currentUserId();
    return db.$transaction(async (tx) => {
      const s = await tx.supplier.update({ where: { id }, data: changes });
      await tx.activityLog.createMany({
        data: changed.map((k) => ({
          userId,
          record: `Supplier ${s.name}`,
          what: k,
          from: String(before[k] ?? ''),
          to: String(changes[k] ?? ''),
          type: 'edit',
        })),
      });
      return s;
    });
  });
}
