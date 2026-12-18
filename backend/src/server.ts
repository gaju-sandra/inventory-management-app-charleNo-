import Fastify from 'fastify';
import { ZodError } from 'zod';
import { db } from './shared/db';
import { AppError } from './shared/errors';
import { categoryRoutes } from './products/categories.routes';
import { productRoutes } from './products/products.routes';
import { supplierRoutes } from './contacts/suppliers.routes';
import { customerRoutes } from './contacts/customers.routes';
import { saleRoutes } from './sales/sales.routes';
import { stockRoutes } from './stock/stock.routes';
import { creditRoutes } from './credit/credit.routes';
import { cashRoutes } from './cash/cash.routes';
import { reportRoutes } from './reports/reports.routes';
import { syncRoutes } from './sync/sync.routes';
import { settingsRoutes } from './settings/settings.routes';
import { activityRoutes } from './activity/activity.routes';
import { receiptRoutes } from './receipts/receipts.routes';
import { startAutoRemind } from './credit/autoRemind';

const app = Fastify({ logger: true });

// Turn every error into { error: { code, message } }
app.setErrorHandler((err, _req, reply) => {
  if (err instanceof AppError) {
    return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
  }
  if (err instanceof ZodError) {
    const message = err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return reply.status(400).send({ error: { code: 'VALIDATION', message } });
  }
  const e = err as { statusCode?: number; code?: string; message?: string };
  if (e.statusCode && e.statusCode < 500) {
    return reply.status(e.statusCode).send({ error: { code: e.code ?? 'BAD_REQUEST', message: e.message } });
  }
  app.log.error(err);
  return reply.status(500).send({ error: { code: 'SERVER', message: 'Something went wrong' } });
});

app.get('/health', async () => {
  await db.$queryRaw`SELECT 1`;
  return { ok: true };
});

app.register(categoryRoutes);
app.register(productRoutes);
app.register(supplierRoutes);
app.register(customerRoutes);
app.register(saleRoutes);
app.register(stockRoutes);
app.register(creditRoutes);
app.register(cashRoutes);
app.register(reportRoutes);
app.register(syncRoutes);
app.register(settingsRoutes);
app.register(activityRoutes);
app.register(receiptRoutes);

const port = Number(process.env.PORT ?? 4000);
app
  .listen({ port, host: '0.0.0.0' })
  .then(() => startAutoRemind(app.log))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
