/* Server settings, read once from the environment (.env). Wrong values stop the server instead of being guessed. */
import { fileURLToPath } from 'node:url';
import { isMailId, normEmail } from '../src/domain/mergo.js';
import { MAX_TEST_RECIPIENTS, isExampleAddress } from '../src/domain/direct.js';

const ROOT = new URL('../', import.meta.url);

export function readConfig(env = process.env) {
  const text = key => String(env[key] ?? '').trim();
  const int = (key, fallback, min, max) => {
    const n = text(key) === '' ? fallback : Number(text(key));
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  const provider = text('DIRECT_PROVIDER') || 'gmail', gmail = provider === 'gmail';
  if (!['gmail', 'fake'].includes(provider)) throw new Error('DIRECT_PROVIDER must be gmail, or fake for automated tests.');
  const production = text('DIRECT_PRODUCTION_SENDING').toLowerCase() || 'off';
  if (!['on', 'off'].includes(production)) throw new Error('DIRECT_PRODUCTION_SENDING must be on or off.');
  if (production === 'on' && !gmail) throw new Error('DIRECT_PRODUCTION_SENDING must be off with the fake sender.');

  const testRecipients = [...new Set(text('DIRECT_TEST_RECIPIENTS').split(/[\s,;]+/).map(normEmail).filter(Boolean))];
  if (testRecipients.length > MAX_TEST_RECIPIENTS) throw new Error(`DIRECT_TEST_RECIPIENTS may hold at most ${MAX_TEST_RECIPIENTS} addresses.`);
  if (testRecipients.some(e => !isMailId(e))) throw new Error('DIRECT_TEST_RECIPIENTS holds an invalid address.');
  if (gmail && testRecipients.some(isExampleAddress)) throw new Error('DIRECT_TEST_RECIPIENTS holds example addresses. Use real ones whose owners agreed, or leave it empty.');

  const key = text('DIRECT_TOKEN_KEY');
  if (key && !/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('DIRECT_TOKEN_KEY is not valid. Run: npm run gmail:setup');
  const domain = text('GOOGLE_WORKSPACE_DOMAIN').toLowerCase();
  if (domain && (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || ['gmail.com', 'googlemail.com'].includes(domain))) throw new Error('GOOGLE_WORKSPACE_DOMAIN must be your own Workspace domain, for example your-company.com.');
  const fromName = text('DIRECT_FROM_NAME') || 'Azisly';
  const port = int('DIRECT_PORT', 5190, 1, 65535), perMinute = int('DIRECT_PER_MINUTE', 20, 1, 30);

  return {
    provider, port, testRecipients, fromName,
    productionSending: production === 'on',
    databaseFile: text('DIRECT_DATABASE') || fileURLToPath(new URL('server/data/direct.sqlite', ROOT)),
    dailyCap: int('DIRECT_DAILY_CAP', gmail ? 200 : 500, 1, 1500),
    // Gmail: one email per round, evenly spread. Fake: quick rounds.
    batch: gmail ? 1 : int('DIRECT_BATCH', 5, 1, 50),
    tickMs: gmail ? Math.ceil(60_000 / perMinute) : int('DIRECT_TICK_MS', 500, 20, 60000),
    google: {
      clientId: text('GOOGLE_CLIENT_ID'), clientSecret: text('GOOGLE_CLIENT_SECRET'), domain,
      tokenKey: key ? Buffer.from(key, 'base64url') : null, redirectUri: `http://localhost:${port}/api/google/callback`,
    },
    sendTimeoutMs: 60_000,                               // longer than two calls to Google (token, then send)
    leaseMs: 180_000,                                    // longer than sendTimeoutMs, so a live send is never called lost
    retryMs: 2_000,
    maxAttempts: 3,
    sessionHours: 8,
  };
}
