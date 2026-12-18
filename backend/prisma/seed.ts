import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

const categories = [
  { name: 'T-shirts', shape: 'tee',      codePrefix: 'TS' },
  { name: 'Shirts',   shape: 'shirt',    codePrefix: 'SH' },
  { name: 'Trousers', shape: 'trousers', codePrefix: 'TR' },
  { name: 'Dresses',  shape: 'dress',    codePrefix: 'DR' },
{ name: 'Shoes',    shape: 'shoes',    codePrefix: 'SO' },
];

async function main() {
  await db.settings.upsert({ where: { id: 1 }, update: {}, create: { shopName: 'Umoja Wear' } });

  for (const c of categories) {
    // upsert = create it if missing, leave it alone if it exists
    await db.category.upsert({ where: { codePrefix: c.codePrefix }, update: {}, create: c });
  }
    // Stand-in owner until login is built. Real PIN comes in the login step.
  await db.user.upsert({
    where: { phone: '0788000001' },
    update: {},
    create: { name: 'Grace Uwase', phone: '0788000001', role: 'admin', title: 'Owner', pinHash: 'not-set' },
  });
  console.log(`Seeded ${categories.length} categories`);
}

main().finally(() => db.$disconnect());