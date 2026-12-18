import Fastify from 'fastify';
import { ZodError } from 'zod';
import { db } from './db';
import { AppError } from './errors';
import { categoryRoutes } from './routes/categories';
import { productRoutes } from './routes/products';
import { supplierRoutes } from './routes/suppliers';
import { customerRoutes } from './routes/customers';
import { saleRoutes } from './routes/sales';
import { stockRoutes } from './routes/stock';
import { creditRoutes } from './routes/credit';
import { cashRoutes } from './routes/cash';
import { reportRoutes } from './routes/reports';
import { syncRoutes } from './routes/sync';
import { startAutoRemind } from './autoRemind';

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

const port = Number(process.env.PORT ?? 4000);
app
  .listen({ port, host: '0.0.0.0' })
  .then(() => startAutoRemind(app.log))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
