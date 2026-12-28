/* Server settings, read once from the environment (.env). Wrong values stop the server instead of being guessed. */
import { fileURLToPath } from 'node:url';
import { isMailId, normEmail } from '../src/domain/mergo.js';
import { MAX_TEST_RECIPIENTS } from '../src/domain/direct.js';

const ROOT = new URL('../', import.meta.url);

export function readConfig(env = process.env) {
  const int = (key, fallback, min, max) => {
    const raw = String(env[key] ?? '').trim();
    const n = raw === '' ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  const provider = String(env.DIRECT_PROVIDER ?? '').trim() || 'fake';
  if (provider !== 'fake') throw new Error(`DIRECT_PROVIDER "${provider}" is not available. Phase 1 only has the fake sender.`);
  const production = String(env.DIRECT_PRODUCTION_SENDING ?? '').trim().toLowerCase();
  if (!['', 'off'].includes(production)) throw new Error('DIRECT_PRODUCTION_SENDING must be off: production sending is not available in Phase 1.');

  const testRecipients = [...new Set(String(env.DIRECT_TEST_RECIPIENTS ?? '').split(/[\s,;]+/).map(normEmail).filter(Boolean))];
  if (testRecipients.length > MAX_TEST_RECIPIENTS) throw new Error(`DIRECT_TEST_RECIPIENTS may hold at most ${MAX_TEST_RECIPIENTS} addresses.`);
  if (testRecipients.some(e => !isMailId(e))) throw new Error('DIRECT_TEST_RECIPIENTS holds an invalid address.');

  return {
    provider,
    productionSending: false,
    testRecipients,
    port: int('DIRECT_PORT', 5190, 1, 65535),
    databaseFile: String(env.DIRECT_DATABASE ?? '').trim() || fileURLToPath(new URL('server/data/direct.sqlite', ROOT)),
    dailyCap: int('DIRECT_DAILY_CAP', 500, 1, 1500),
    batch: int('DIRECT_BATCH', 5, 1, 50),
    tickMs: int('DIRECT_TICK_MS', 500, 20, 60000),
    from: 'Azisly (simulated) <simulation@example.com>',
    sendTimeoutMs: 30_000,
    leaseMs: 120_000,                                    // longer than sendTimeoutMs, so a live send is never called lost
    retryMs: 2_000,
    maxAttempts: 3,
    sessionHours: 8,
  };
}
