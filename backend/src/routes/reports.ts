import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { reportData, summaryOnly } from '../report';
import { toExcel, toPdf } from '../exports';

// ?days=7 or ?days=30 (default 7)
const Query = z.object({ days: z.enum(['7', '30']).default('7').transform((d) => Number(d) as 7 | 30) });

export async function reportRoutes(app: FastifyInstance) {
  app.get('/reports/summary', async (req) => {
    const { days } = Query.parse(req.query);
    return summaryOnly(await reportData(days));
  });

  // Download as Excel: one tab per table
  app.get('/reports/export.xlsx', async (req, reply) => {
    const { days } = Query.parse(req.query);
    const r = await reportData(days);
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="ndeba-report-${days}d-${r.to}.xlsx"`)
      .send(await toExcel(r));
  });

  // Download as PDF, to print or send
  app.get('/reports/export.pdf', async (req, reply) => {
    const { days } = Query.parse(req.query);
    const r = await reportData(days);
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="ndeba-report-${days}d-${r.to}.pdf"`)
      .send(await toPdf(r));
  });
}
