import { z } from 'zod';

// Rwanda numbers: people type 0788 123 456, +250788123456, 250788123456...
// We always store 0788123456 (10 digits starting with 07).
export function cleanPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  const local = digits.startsWith('250') ? '0' + digits.slice(3) : digits;
  return /^07\d{8}$/.test(local) ? local : null;
}

// Use in any request check: phone: zPhone.optional()
export const zPhone = z.string().transform((v, ctx) => {
  const p = cleanPhone(v);
  if (!p) ctx.addIssue({ code: 'custom', message: 'Phone must look like 07XXXXXXXX' });
  return p ?? '';
});
