/* Local accounts for development. Supabase Auth can replace this file later: the rest of the server only
   uses the user { id, email, isAdmin }, which matches is_admin() in the MIS. */
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const sha = v => createHash('sha256').update(v).digest('hex');
const COOKIE = 'azisly_direct';
const MAX_FAILS = 5, BLOCK_MS = 15 * 60_000;             // the same limits as the MIS login

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}
async function passwordMatches(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
const NOBODY = await hashPassword(randomBytes(16).toString('hex'));   // checked for unknown emails, so timing tells nothing

export function createAuth({ repo, config, clock }) {
  const fails = new Map();                               // email -> { n, until }
  const token = req => (/(?:^|;\s*)azisly_direct=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '') || [])[1];
  const cookie = (value, seconds) => `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;

  return {
    /** The signed-in user, or null. */
    async user(req) { const t = token(req); return t ? repo.sessionUser(sha(t), clock().toISOString()) : null; },
    /** Returns { cookie } or { status, error }. */
    async login(rawEmail, password) {
      const email = String(rawEmail ?? '').trim().toLowerCase().slice(0, 254), now = clock().getTime();
      for (const [k, v] of fails) if (v.until <= now) fails.delete(k);
      const f = fails.get(email);
      if (f && f.n >= MAX_FAILS) return { status: 429, error: 'Too many wrong passwords. Try again in 15 minutes.' };
      const u = await repo.userByEmail(email);
      const ok = await passwordMatches(String(password ?? '').slice(0, 200), u?.password || NOBODY);
      if (!u || !ok) {
        fails.set(email, { n: (fails.get(email)?.n || 0) + 1, until: now + BLOCK_MS });
        return { status: 401, error: 'Wrong email or password.' };
      }
      if (!u.isAdmin) return { status: 403, error: 'Only admins can use Direct Email.' };
      fails.delete(email);
      const t = randomBytes(32).toString('hex'), seconds = config.sessionHours * 3600;
      await repo.addSession(sha(t), u.id, new Date(now + seconds * 1000).toISOString(), clock().toISOString());
      return { cookie: cookie(t, seconds) };
    },
    async logout(req) { const t = token(req); if (t) await repo.removeSession(sha(t)); return cookie('', 0); },
  };
}
