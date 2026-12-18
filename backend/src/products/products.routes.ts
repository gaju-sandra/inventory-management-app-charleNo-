import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { pageFields, pageArgs, toPage } from '../shared/paging';
import { currentUserId } from '../shared/currentUser';

// ---------- Helpers ----------

// Staff may type "ts101", "TS 101" or "ts-101": all mean TS-101
function cleanCode(input: string): string | null {
  const m = input.trim().toUpperCase().replace(/[\s_]/g, '').match(/^([A-Z]+)-?(\d+)$/);
  return m ? `${m[1]}-${m[2]}` : null;
}

// Next free code in a category: TS-101, TS-102, ...
async function nextCode(codePrefix: string): Promise<string> {
  const existing = await db.product.findMany({
    where: { code: { startsWith: `${codePrefix}-` } },
    select: { code: true },
  });
  const numbers = existing.map((p) => Number(p.code.split('-')[1]) || 0);
  return `${codePrefix}-${Math.max(100, ...numbers) + 1}`;
}

// Suggested lowest bargain price: about 15% below the selling price,
// rounded to 500, never below cost + 100
function suggestMin(cost: number, sell: number): number {
  return Math.min(sell, Math.max(cost + 100, Math.round((sell * 0.85) / 500) * 500));
}

// low: true = time to order more
const withLow = <P extends { qty: number; reorderLevel: number }>(p: P) => ({ ...p, low: p.qty <= p.reorderLevel });

// ---------- What requests must look like ----------

const money = z.number().int().min(0);

const NewProduct = z.object({
  name: z.string().trim().min(2),
  categoryId: z.string(),
  size: z.string().trim().optional(),
  color: z.string().trim().optional(),
  cost: money,
  sell: money,
  min: money.optional(), // left out -> we suggest one
  qty: z.number().int().min(0).default(0),
  reorderLevel: z.number().int().min(0).default(3),
});

const EditProduct = NewProduct.omit({ categoryId: true, qty: true })
  .partial()
  .extend({ note: z.string().trim().optional() }); // why it was changed

const ListQuery = z.object({
  q: z.string().trim().optional(), // search name or code
  categoryId: z.string().optional(),
  low: z.enum(['true', 'false']).optional(), // only items at or below reorder level
  ...pageFields,
});

// ---------- Routes ----------

export async function productRoutes(app: FastifyInstance) {
  app.get('/products', async (req) => {
    const query = ListQuery.parse(req.query);
    const { q, categoryId, low } = query;
    const rows = await db.product.findMany({
      where: {
        categoryId,
        qty: low === 'true' ? { lte: db.product.fields.reorderLevel } : undefined,
        OR: q
          ? [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }]
          : undefined,
      },
      include: { category: { select: { name: true, shape: true } } },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      ...pageArgs(query),
    });
    return toPage(rows, query, withLow);
  });

  // The code a new item in this category will get, shown on the "New item" form
  app.get('/products/next-code', async (req) => {
    const { categoryId } = z.object({ categoryId: z.string() }).parse(req.query);
    const category = await db.category.findUnique({ where: { id: categoryId } });
    if (!category) throw new AppError(404, 'NOT_FOUND', 'Category not found');
    return { code: await nextCode(category.codePrefix) };
  });

  app.get('/products/:id', async (req) => {
    const { id } = req.params as { id: string };
    const item = await db.product.findUnique({ where: { id }, include: { category: { select: { name: true, shape: true } } } });
    if (!item) throw new AppError(404, 'NOT_FOUND', 'Item not found');
    return withLow(item);
  });

  // Staff type a code on the phone
  app.get('/products/by-code/:code', async (req) => {
    const { code } = req.params as { code: string };
    const clean = cleanCode(code);
    const item = clean
      ? await db.product.findUnique({ where: { code: clean }, include: { category: true } })
      : null;
    if (!item) throw new AppError(404, 'NOT_FOUND', `No item with code "${code}"`);
    return item;
  });

  app.post('/products', async (req, reply) => {
    const body = NewProduct.parse(req.body);

    const category = await db.category.findUnique({ where: { id: body.categoryId } });
    if (!category) throw new AppError(404, 'NOT_FOUND', 'Category not found');

    const min = body.min ?? suggestMin(body.cost, body.sell);
    if (body.sell < body.cost) throw new AppError(422, 'SELL_BELOW_COST', 'Selling price is below cost');
    if (min > body.sell) throw new AppError(422, 'MIN_ABOVE_SELL', 'Lowest bargain price is above the selling price');

    const code = await nextCode(category.codePrefix);
    const userId = await currentUserId();

    // Both writes succeed together or not at all
    const item = await db.$transaction(async (tx) => {
      const p = await tx.product.create({ data: { ...body, min, code } });
      await tx.activityLog.create({
        data: { userId, record: p.code, what: 'created', to: `${p.name} · sell ${p.sell}`, type: 'product' },
      });
      return p;
    });
    return reply.status(201).send(item);
  });

  // Edit name, prices, etc. Every changed field is written to the activity log.
  app.patch('/products/:id', async (req) => {
    const { id } = req.params as { id: string };
    const { note, ...changes } = EditProduct.parse(req.body);

    const before = await db.product.findUnique({ where: { id } });
    if (!before) throw new AppError(404, 'NOT_FOUND', 'Product not found');

    const after = { ...before, ...changes };
    if (after.sell < after.cost) throw new AppError(422, 'SELL_BELOW_COST', 'Selling price is below cost');
    if (after.min > after.sell) throw new AppError(422, 'MIN_ABOVE_SELL', 'Lowest bargain price is above the selling price');

    // Only fields whose value really changed
    const changed = (Object.keys(changes) as (keyof typeof changes)[]).filter(
      (k) => changes[k] !== undefined && changes[k] !== before[k],
    );
    if (changed.length === 0) return before;

    const userId = await currentUserId();
    return db.$transaction(async (tx) => {
      const p = await tx.product.update({ where: { id }, data: changes });
      await tx.activityLog.createMany({
        data: changed.map((k) => ({
          userId,
          record: p.code,
          what: k,
          from: String(before[k] ?? ''),
          to: String(changes[k] ?? ''),
          type: 'edit',
          note,
        })),
      });
      return p;
    });
  });
}
