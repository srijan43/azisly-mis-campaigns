/* Encrypts the Gmail refresh token for storage: AES-256-GCM. The key comes from the server's settings, so a
   copy of the database alone is useless. The mailbox is bound in: a token can't be moved to another one. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function encrypt(text, key, context) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(context));
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), data].map(p => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}
/** Throws when the key is wrong or the text was changed. */
export function decrypt(stored, key, context) {
  const [v, iv, tag, data] = String(stored).split('.');
  if (v !== 'v1') throw new Error('Unknown token format');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
  d.setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}
