import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { todayKigali } from '../shared/dates';

// ---------- POST /sync: the phone sends what it did while offline ----------
//
// The phone keeps a queue of actions ("ops") while there is no signal. When it is back
// online it sends the whole queue, oldest first:
//
//   { ops: [ { clientId: "a1", type: "customer", payload: { name: "Moses" }, ts: "..." },
//            { clientId: "a2", type: "sale", payload: { customerId: "a1", ... }, ts: "..." } ] }
//
// Each op is replayed through the SAME route the web app uses (POST /sales, ...), so every
// rule (bargain floor, split payments, stock...) is checked in one place only.
// Each op is saved on its own: if one fails, the next ones still run.

// Which route each op type goes to. ":id" is filled from payload.id
const ROUTES = {
  sale: ['POST', '/sales'],
  'stock-entry': ['POST', '/stock-entries'],
  customer: ['POST', '/customers'],
  supplier: ['POST', '/suppliers'],
  'customer-update': ['PATCH', '/customers/:id'],
  'supplier-update': ['PATCH', '/suppliers/:id'],
  product: ['POST', '/products'],
  category: ['POST', '/categories'],
  reorder: ['POST', '/products/:id/reorder'],
  'sale-receipt': ['POST', '/sales/:id/receipt'],
  'receivable-pay': ['POST', '/receivables/:id/pay'],
  'receivable-remind': ['POST', '/receivables/:id/remind'],
  'cash-count': ['POST', '/cash-counts'],
} as const;

type OpType = keyof typeof ROUTES;

const SyncBody = z.object({
  ops: z
    .array(
      z.object({
        clientId: z.string().min(1),
        type: z.enum(Object.keys(ROUTES) as [OpType, ...OpType[]]),
        payload: z.record(z.string(), z.unknown()).default({}),
        ts: z.coerce.date().optional(), // when it happened on the phone
      }),
    )
    .min(1)
    .max(500),
});

// Fields that point to another record. Each may hold a server id OR the clientId
// of the offline op that created that record.
const REF_FIELDS = ['id', 'productId', 'customerId', 'supplierId', 'categoryId'] as const;

// clientId of an earlier op -> server id of the record it made.
// Sales, stock entries and cash counts sent straight to their route also keep a clientId.
async function serverId(ref: string): Promise<string> {
  const op = await db.syncOp.findUnique({ where: { clientId: ref } });
  if (op?.recordId) return op.recordId;
  const sale = await db.sale.findUnique({ where: { clientId: ref }, select: { id: true } });
  if (sale) return sale.id;
  const entry = await db.stockEntry.findUnique({ where: { clientId: ref }, select: { id: true } });
  if (entry) return entry.id;
  return ref; // not a clientId we know: it is (or should be) a server id already
}

// "Pay the credit on that sale": the phone may only know the sale (made offline),
// not the "customer owes" record the server opened for it.
async function receivableId(ref: string): Promise<string> {
  if (await db.receivable.findUnique({ where: { id: ref }, select: { id: true } })) return ref;
  const r = await db.receivable.findUnique({ where: { saleId: ref }, select: { id: true } });
  return r?.id ?? ref;
}

export async function syncRoutes(app: FastifyInstance) {
  app.post('/sync', async (req) => {
    const { ops } = SyncBody.parse(req.body);
    const results = [];

    for (const op of ops) {
      // 1. Already done? (the phone sent it before but lost the answer)
      const done = await db.syncOp.findUnique({ where: { clientId: op.clientId } });
      if (done) {
        results.push({ clientId: op.clientId, ok: true, record: done.result, repeated: true });
        continue;
      }

      // 2. Turn offline references into server ids
      const payload: Record<string, unknown> = { ...op.payload };
      for (const field of REF_FIELDS) {
        if (typeof payload[field] === 'string') payload[field] = await serverId(payload[field] as string);
      }
      if (op.type.startsWith('receivable-') && typeof payload.id === 'string') {
        payload.id = await receivableId(payload.id);
      }

      // 3. The time it really happened (never in the future)
      const ts = op.ts && op.ts < new Date() ? op.ts : new Date();
      if (op.type === 'sale' || op.type === 'stock-entry' || op.type === 'receivable-pay') {
        payload.ts ??= ts.toISOString();
      }
      if (op.type === 'cash-count') payload.day ??= todayKigali(ts);
      if (op.type === 'sale' || op.type === 'stock-entry' || op.type === 'cash-count') {
        payload.clientId = op.clientId; // their own routes also refuse a repeat
      }

      // 4. Send it through the normal route, as if the phone had called it directly
      const [method, path] = ROUTES[op.type];
      const { id, ...body } = payload;
      if (path.includes(':id') && typeof id !== 'string') {
        results.push({ clientId: op.clientId, ok: false, error: { code: 'VALIDATION', message: 'payload.id is required' } });
        continue;
      }
      const res = await app.inject({
        method,
        url: path.replace(':id', encodeURIComponent(String(id))),
        payload: body,
        // pass the phone's login along (used once login is built)
        headers: req.headers.authorization ? { authorization: req.headers.authorization } : {},
      });
      const answer = res.json();

      if (res.statusCode >= 400) {
        results.push({ clientId: op.clientId, ok: false, error: answer.error });
        continue;
      }

      // 5. Remember it, so a repeat gets the same answer and later ops can point to it
      const record = answer;
      const recordId = record.sale?.id ?? record.id ?? null; // a receipt answers { sale, message }
      await db.syncOp
        .create({ data: { clientId: op.clientId, type: op.type, recordId, result: record } })
        .catch(() => {}); // the same op arriving twice at the same moment: the first one is kept
      results.push({ clientId: op.clientId, ok: true, record });
    }

    return { results };
  });
}
