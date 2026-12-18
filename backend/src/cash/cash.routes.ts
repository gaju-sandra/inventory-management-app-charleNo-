import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { pageFields, pageArgs, toPage } from '../shared/paging';
import { currentUserId } from '../shared/currentUser';
import { cashLabel, rwf } from '../shared/labels';
import { todayKigali } from '../shared/dates';
import { expectedCash, DENOMINATIONS } from './till';

const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-18');

// { "5000": 3, "1000": 4 } = three 5,000 notes and four 1,000 notes
const zNotes = z
  .record(z.string(), z.number().int().min(0))
  .refine((n) => Object.keys(n).every((k) => DENOMINATIONS.includes(Number(k) as never)), {
    message: `Notes and coins must be one of ${DENOMINATIONS.join(', ')}`,
  });

const NewCount = z
  .object({
    notes: zNotes.default({}),
    counted: z.number().int().min(0).optional(), // only used when no notes are given
    note: z.string().trim().optional(), // why the till is short or over
    day: zDay.optional(), // left out = today
    clientId: z.string().optional(),
  })
  .refine((b) => Object.values(b.notes).some((n) => n > 0) || b.counted !== undefined, {
    message: 'Enter how many of each note and coin you counted',
    path: ['notes'],
  });

const ListQuery = z.object({
  from: zDay.optional(),
  to: zDay.optional(),
  ...pageFields,
});

const withDetails = { by: { select: { name: true } } } satisfies Prisma.CashCountInclude;
type CountRow = Prisma.CashCountGetPayload<{ include: typeof withDetails }>;

function present(k: CountRow) {
  const { by, ...rest } = k;
  return {
    ...rest,
    day: k.day.toISOString().slice(0, 10), // stored as a date: show 2026-12-18, not a full time
    label: cashLabel(k.number),
    byUserName: by.name,
  };
}

// "short RWF 500", "over RWF 1,000", "balanced"
const diffText = (diff: number) =>
  diff === 0 ? 'balanced' : `${diff < 0 ? 'short' : 'over'} ${rwf(Math.abs(diff))}`;

export async function cashRoutes(app: FastifyInstance) {
  // What should be in the till (before counting). Shown on the "Count the cash" screen.
  app.get('/cash-counts/expected', async (req) => {
    const { day } = z.object({ day: zDay.optional() }).parse(req.query);
    return expectedCash(day ?? todayKigali());
  });

  app.get('/cash-counts', async (req) => {
    const q = ListQuery.parse(req.query);
    const rows = await db.cashCount.findMany({
      where: {
        day: {
          gte: q.from ? new Date(q.from) : undefined,
          lte: q.to ? new Date(q.to) : undefined,
        },
      },
      include: withDetails,
      orderBy: [{ ts: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    });
    return toPage(rows, q, present);
  });

  // ----- Count the cash at the end of the day -----
  app.post('/cash-counts', async (req, reply) => {
    const body = NewCount.parse(req.body);

    // Same clientId again = the phone retried. Give back the first count.
    if (body.clientId) {
      const seen = await db.cashCount.findUnique({ where: { clientId: body.clientId }, include: withDetails });
      if (seen) return reply.status(200).send(present(seen));
    }

    const today = todayKigali();
    const day = body.day ?? today;
    if (day > today) throw new AppError(400, 'VALIDATION', 'You cannot count a day that has not happened yet');

    // Add up the notes: 3 x 5000 + 4 x 1000 = 19,000. The notes win over a typed total.
    const notes = Object.fromEntries(Object.entries(body.notes).filter(([, n]) => n > 0));
    const fromNotes = Object.entries(notes).reduce((sum, [value, n]) => sum + Number(value) * n, 0);
    const counted = Object.keys(notes).length > 0 ? fromNotes : body.counted!;

    // The server works out what was expected. The phone's own number is never trusted.
    const exp = await expectedCash(day);
    const diff = counted - exp.expected;
    if (diff !== 0 && !body.note) {
      throw new AppError(422, 'NOTE_REQUIRED', `The till is ${diffText(diff)}. Add a note explaining the difference.`);
    }

    const userId = await currentUserId();
    const k = await db.$transaction(async (tx) => {
      const k = await tx.cashCount.create({
        data: {
          day: new Date(day),
          byUserId: userId,
          float: exp.float,
          expected: exp.expected,
          counted,
          diff,
          note: body.note || undefined,
          notes,
          clientId: body.clientId,
        },
        include: withDetails,
      });
      await tx.activityLog.create({
        data: {
          userId,
          record: cashLabel(k.number),
          what: 'till counted',
          from: `${rwf(exp.expected)} expected`,
          to: `${rwf(counted)} (${diffText(diff)})`,
          type: 'cash',
          note: body.note || undefined,
        },
      });
      return k;
    });

    return reply.status(201).send(present(k));
  });
}
