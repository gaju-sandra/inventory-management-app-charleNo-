import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { dayStart, dayEnd } from '../shared/dates';
import { pageFields, pageArgs, toPage } from '../shared/paging';

const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-18');

const ListQuery = z.object({
  type: z.string().optional(), // sale, correct, reverse, stock, payment, edit, product, reminder, cash...
  q: z.string().trim().optional(), // search: "S-1004", "price", a name in the note
  from: zDay.optional(),
  to: zDay.optional(),
  ...pageFields,
});

// Read only: there is no route to change or delete the log.
export async function activityRoutes(app: FastifyInstance) {
  app.get('/activity', async (req) => {
    const q = ListQuery.parse(req.query);
    const has = { contains: q.q, mode: 'insensitive' as const };
    const rows = await db.activityLog.findMany({
      where: {
        type: q.type,
        ts: { gte: q.from ? dayStart(q.from) : undefined, lte: q.to ? dayEnd(q.to) : undefined },
        OR: q.q ? [{ record: has }, { what: has }, { note: has }, { to: has }] : undefined,
      },
      include: { who: { select: { name: true } } },
      orderBy: [{ ts: 'desc' }, { id: 'desc' }], // newest first
      ...pageArgs(q),
    });
    // No user = the system did it by itself (an automatic reminder)
    return toPage(rows, q, (a) => ({ ...a, who: a.who?.name ?? 'Ndeba (automatic)' }));
  });
}
