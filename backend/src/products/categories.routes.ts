import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';

const SHAPES = ['tee', 'shirt', 'trousers', 'dress', 'skirt', 'jacket', 'shoes', 'bag', 'hat', 'other'] as const;

const NewCategory = z.object({
  name: z.string().trim().min(2),
  shape: z.enum(SHAPES).default('other'),
  codePrefix: z.string().trim().toUpperCase().regex(/^[A-Z]{2,3}$/, '2 or 3 letters').optional(),
});

export async function categoryRoutes(app: FastifyInstance) {
  app.get('/categories', async () => {
    const items = await db.category.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { products: true } } }, // how many items in each
    });
    return { items, nextCursor: null }; // a short list, always sent whole
  });

  app.post('/categories', async (req, reply) => {
    const body = NewCategory.parse(req.body);

    // No prefix given? Use the first 2 letters of the name: "Jackets" -> "JA"
    const codePrefix = body.codePrefix ?? body.name.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase();

    const clash = await db.category.findFirst({
      where: { OR: [{ name: { equals: body.name, mode: 'insensitive' } }, { codePrefix }] },
    });
    if (clash) throw new AppError(409, 'DUPLICATE', `"${clash.name}" (${clash.codePrefix}) already exists`);

    const item = await db.category.create({ data: { name: body.name, shape: body.shape, codePrefix } });
    return reply.status(201).send(item);
  });
}
