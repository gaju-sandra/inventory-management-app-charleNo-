import { db } from './db';

// STAND-IN until login is built (last step).
// For now every action is done by the first owner (admin) in the database.
export async function currentUserId(): Promise<string> {
  const owner = await db.user.findFirst({ where: { role: 'admin' }, orderBy: { createdAt: 'asc' } });
  if (!owner) throw new Error('No owner user. Run: npm run db:seed');
  return owner.id;
}
