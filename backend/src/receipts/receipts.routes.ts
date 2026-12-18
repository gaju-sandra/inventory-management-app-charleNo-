import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../shared/db';
import { currentUserId } from '../shared/currentUser';
import { saleLabel } from '../shared/labels';
import { zPhone } from '../shared/phone';
import { sendMessage } from '../messages/messages';
import { findSale, present } from '../sales/sale.view';
import { getShop, slug } from '../settings/shop';
import { receiptText } from './receipt.text';
import { receiptPdf } from './receipt.pdf';

export async function receiptRoutes(app: FastifyInstance) {
  // The designed receipt: open it, print it, or share it on WhatsApp from the phone
  app.get('/sales/:id/receipt.pdf', async (req, reply) => {
    const { id } = req.params as { id: string };
    const [sale, shop] = await Promise.all([findSale(id), getShop()]);
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="${slug(shop.shopName)}-receipt-${saleLabel(sale.number)}.pdf"`)
      .send(await receiptPdf(sale, shop));
  });

  // The text receipt by SMS or WhatsApp (pretend-send for now: printed in the server window)
  app.post('/sales/:id/receipt', async (req) => {
    const { id } = req.params as { id: string };
    const { via, to } = z.object({ via: z.enum(['sms', 'whatsapp']), to: zPhone }).parse(req.body);
    const [sale, shop] = await Promise.all([findSale(id), getShop()]);
    const message = receiptText(sale, shop);
    await sendMessage(app.log, { via, to, text: message, kind: 'receipt' });

    const userId = await currentUserId();
    await db.$transaction([
      db.sale.update({ where: { id }, data: { receipt: { via, to, ts: new Date().toISOString() } } }),
      db.activityLog.create({
        data: { userId, record: saleLabel(sale.number), what: 'receipt sent', to: `${via} ${to}`, type: 'receipt' },
      }),
    ]);
    return { sale: present(await findSale(id)), message };
  });
}
