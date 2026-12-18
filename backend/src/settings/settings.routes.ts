import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { AppError } from '../shared/errors';
import { currentUserId } from '../shared/currentUser';
import { zPhone } from '../shared/phone';
import { checkLogo } from './logo';

// Send only what you want to change
const EditSettings = z.object({
  // how the shop works
  currency: z.string().trim().regex(/^[A-Z]{3}$/, '3 capital letters, like RWF').optional(),
  float: z.number().int().min(0).optional(), // cash left in the till each morning
  remindDays: z.number().int().min(0).max(60).optional(),
  autoSms: z.boolean().optional(),
  // how receipts and reports look (null = leave it off)
  shopName: z.string().trim().min(2).max(60).optional(),
  address: z.string().trim().min(2).max(120).nullable().optional(),
  phone: zPhone.nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour like #4B3BE0').optional(),
  receiptNote: z.string().trim().max(160).nullable().optional(),
}).strict(); // a misspelled name is refused instead of silently ignored

async function readSettings() {
  const [s, logo] = await Promise.all([
    db.settings.findUniqueOrThrow({ where: { id: 1 } }),
    db.logo.findUnique({ where: { id: 1 }, select: { id: true } }),
  ]);
  return { ...s, hasLogo: logo !== null };
}

export async function settingsRoutes(app: FastifyInstance) {
  app.get('/settings', readSettings);

  // Every changed setting is written to the activity log
  app.patch('/settings', async (req) => {
    const changes = EditSettings.parse(req.body);
    const before = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
    const changed = (Object.keys(changes) as (keyof typeof changes)[]).filter(
      (k) => changes[k] !== undefined && changes[k] !== before[k],
    );
    if (changed.length > 0) {
      const userId = await currentUserId();
      await db.$transaction([
        db.settings.update({ where: { id: 1 }, data: changes }),
        db.activityLog.createMany({
          data: changed.map((k) => ({
            userId, record: 'Settings', what: k, from: String(before[k] ?? ''), to: String(changes[k] ?? ''), type: 'settings',
          })),
        }),
      ]);
    }
    return readSettings();
  });

  // ----- Logo: the picture itself is the request body (PNG or JPG, at most 1 MB) -----
  app.addContentTypeParser(['image/png', 'image/jpeg'], { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_req, body, done) =>
    done(null, body),
  );

  app.put('/settings/logo', async (req) => {
    if (!Buffer.isBuffer(req.body)) throw new AppError(400, 'VALIDATION', 'Send the logo as a PNG or JPG picture');
    const type = checkLogo(req.body);
    const data = new Uint8Array(req.body);
    await saveLogo('changed', () => db.logo.upsert({ where: { id: 1 }, update: { type, data }, create: { id: 1, type, data } }));
    return readSettings();
  });

  app.get('/settings/logo', async (_req, reply) => {
    const logo = await db.logo.findUnique({ where: { id: 1 } });
    if (!logo) throw new AppError(404, 'NOT_FOUND', 'No logo yet');
    return reply.header('Content-Type', logo.type).send(Buffer.from(logo.data));
  });

  // Back to the first letter of the shop name
  app.delete('/settings/logo', async () => {
    await saveLogo('removed', () => db.logo.deleteMany({ where: { id: 1 } }));
    return readSettings();
  });
}

async function saveLogo(to: string, write: () => ReturnType<typeof db.logo.deleteMany> | ReturnType<typeof db.logo.upsert>) {
  const userId = await currentUserId();
  await db.$transaction([
    write(),
    db.activityLog.create({ data: { userId, record: 'Settings', what: 'logo', to, type: 'settings' } }),
  ]);
}
