import type { FastifyBaseLogger } from 'fastify';

// Pretend-send for now: the message is printed in the server window.
// Later this is the one place to plug in a real SMS / WhatsApp provider.
export async function sendMessage(
  log: FastifyBaseLogger,
  msg: { via: 'sms' | 'whatsapp'; to: string; text: string; kind: string },
) {
  log.info(msg, `${msg.kind.toUpperCase()} (not really sent yet)`);
}

export function reminderText(o: { name: string; shop: string; amount: number; item: string; due: Date }) {
  const due = o.due.toLocaleDateString('en-GB', { timeZone: 'Africa/Kigali', day: 'numeric', month: 'short' });
  return (
    `Hello ${o.name.split(' ')[0]}, this is ${o.shop}. ` +
    `A friendly reminder: RWF ${o.amount.toLocaleString('en-US')} for ${o.item} is due on ${due}. Murakoze!`
  );
}
