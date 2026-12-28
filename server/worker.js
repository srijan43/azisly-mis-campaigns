/* Background sending. Each message is marked Sending in the database before the sender is called. If the
   server stops in between, the message becomes Unknown and is never sent again automatically. */
import { randomUUID } from 'node:crypto';
import { MSG, KIND, consentProblem } from '../src/domain/direct.js';
import { buildEmail } from './email/message.js';
import { sendingProblem } from './service.js';

const DAY_MS = 86_400_000;

export function createWorker({ repo, sender, config, clock = () => new Date(), log = console }) {
  const iso = (ms = 0) => new Date(clock().getTime() + ms).toISOString();
  let timer = null, busy = null;

  /** Consent, opt-outs and duplicates can change after the approval, so they are checked again for every email. */
  async function problem(m) {
    const gate = sendingProblem({ message: m, sender, config });
    if (gate) return gate;
    if ((await repo.suppressedEmails(m.simulated)).has(m.email)) return 'Opted out';
    if (m.kind === KIND.TEST) return '';
    if ((await repo.alreadySent(m.contentHash, m.campaignId, m.simulated)).has(m.email)) return 'Already got this email in another campaign';
    return consentProblem((await repo.consentsFor([m.email])).get(m.email), iso().slice(0, 10));
  }

  function withTimeout(promise) {
    let t;
    return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error('No answer in time')), config.sendTimeoutMs); })]).finally(() => clearTimeout(t));
  }

  async function handle(m) {
    const done = (to, extra) => repo.moveMessage(m.id, to, { source: 'worker', at: iso(), claim: m.claim, ...extra });
    let email, run;
    try {                                                // nothing has left yet: any error here is a sure failure
      const why = await problem(m);
      if (why) return await done(MSG.FAILED, { detail: `Not sent: ${why}` });
      run = await repo.getRun(m.runId);
      email = buildEmail({ content: run, recipient: m.recipient, to: m.email, from: config.from, key: m.id });
    } catch (e) {
      log.error('Direct Email: could not prepare a message', e.message);
      return done(MSG.FAILED, { detail: 'Not sent: the email could not be prepared' });
    }
    try {
      const r = await withTimeout(sender.send(email, { message: m, scenario: run.scenario }));
      await done(MSG.ACCEPTED, { providerId: r.providerId });
    } catch (e) {
      const detail = String(e.message || 'Unknown error').slice(0, 300);
      if (e.outcome === 'retry' && m.attempts < config.maxAttempts) await done(MSG.PENDING, { detail, notBefore: iso(config.retryMs * m.attempts) });
      else if (e.outcome === 'rejected' || e.outcome === 'retry') await done(MSG.FAILED, { detail });
      else await done(MSG.UNKNOWN, { detail });
    }
  }

  async function cycle() {
    for (const m of await repo.staleSending(iso(-config.leaseMs))) {
      await repo.moveMessage(m.id, MSG.UNKNOWN, { source: 'worker', at: iso(), claim: m.claim, detail: 'The server stopped while sending. This email may have left.' });
    }
    const messages = await repo.trackable(sender.name);
    if (messages.length) {
      const known = new Set(messages.map(m => m.id));
      for (const e of await sender.events(messages)) {
        if (known.has(e.messageId)) await repo.moveMessage(e.messageId, e.to, { source: 'provider', at: iso(), detail: e.detail, eventKey: e.key });
      }
    }
    for (let i = 0; i < config.batch; i++) {
      if (await repo.attemptsSince(iso(-DAY_MS), sender.simulated) >= config.dailyCap) break;
      const m = await repo.claimNext({ provider: sender.name, simulated: sender.simulated, claim: randomUUID(), at: iso() });
      if (!m) break;
      await handle(m);
    }
  }
  /** One round. Calls never overlap: a second call waits for the same round. */
  const tick = () => (busy ??= cycle().finally(() => { busy = null; }));

  return {
    tick,
    start() { timer ??= setInterval(() => tick().catch(e => log.error('Direct Email worker', e.message)), config.tickMs); },
    async stop() { clearInterval(timer); timer = null; await busy?.catch(() => {}); },
  };
}
