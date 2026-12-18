import { db } from '../shared/db';

// The shop's details and logo, used at the top of receipts and reports
export async function getShop() {
  const [settings, logo] = await Promise.all([
    db.settings.findUniqueOrThrow({ where: { id: 1 } }),
    db.logo.findUnique({ where: { id: 1 } }),
  ]);
  return { ...settings, logo: logo ? { type: logo.type, data: Buffer.from(logo.data) } : null };
}

export type Shop = Awaited<ReturnType<typeof getShop>>;

// "Umoja Wear" -> "umoja-wear", for file names
export const slug = (s: string) =>
  s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shop';
