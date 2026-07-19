import { randomUUID, randomBytes } from 'node:crypto';

export function newOrderId() {
  return randomUUID();
}

/** Public, non-sequential order reference shown to the customer. */
export function newOrderReference() {
  // Unambiguous alphabet (no 0/O/1/I)
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += alphabet[bytes[i] % alphabet.length];
  return `SF-${out.slice(0, 4)}${out.slice(4)}`;
}

/** Random token used for public order status lookup. */
export function newPublicToken() {
  return randomBytes(24).toString('hex');
}

export function newLeaseToken() {
  return randomBytes(24).toString('hex');
}
