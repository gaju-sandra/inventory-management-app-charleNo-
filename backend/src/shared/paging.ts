import { z } from 'zod';

// Long lists are sent in pages.
// GET /sales?limit=50           -> the first 50, plus nextCursor
// GET /sales?limit=50&cursor=…  -> the next 50 (send back the nextCursor you got)
// nextCursor is null on the last page.

// Add these to any list query: z.object({ ...pageFields, q: ... })
export const pageFields = {
  limit: z.coerce.number().int().min(1).max(1000).default(200),
  cursor: z.string().optional(), // id of the last row already received
};

type PageQuery = { limit: number; cursor?: string };

// For findMany. We ask for one row more than needed: if it comes back, there is a next page.
export const pageArgs = (q: PageQuery) => ({
  take: q.limit + 1,
  ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
});

export function toPage<Row extends { id: string }, Out>(rows: Row[], q: PageQuery, present: (row: Row) => Out) {
  const page = rows.slice(0, q.limit);
  return {
    items: page.map(present),
    nextCursor: rows.length > q.limit ? page[page.length - 1].id : null,
  };
}
