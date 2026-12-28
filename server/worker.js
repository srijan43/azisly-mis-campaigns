/* Background sending. Each message is marked Sending in the database before the sender is called. If the
   server stops in between, the message becomes Unknown and is never sent again automatically. */
import { randomUUID } from 'node:crypto';
import { MSG, KIND } from '../src/domain/direct.js';
import { buildEmail } from './email/message.js';
import { sendingProblem, demoList } from './service.js';

const DAY_MS = 86_400_000, NEWS_DAYS = 180;

export function createWorker({ repo, sender, config, clock = () => new Date(), log = console }) {
  const iso = (ms = 0) => new Date(clock().getTime() + ms).toISOString();
  let timer = null, busy = null;

  /** Opt-outs and duplicates can change after the approval, so they are checked again for every email. */
  async function problem(m, run) {
    const gate = sendingProblem({ message: m, sender, config, demo: await demoList({ repo, config }) });
    if (gate) return gate;
    if ((await repo.suppressedEmails(m.simulated)).has(m.email)) return 'Opted out';
    if (m.kind === KIND.TEST || run.again.includes(m.email)) return '';   // again: approved as a second time
    return (await repo.alreadySent(m.contentHash, m.campaignId, m.simulated)).has(m.email) ? 'Already got this email in another campaign' : '';
  }

  function withTimeout(promise) {
    let t;
    return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error('No answer in time')), config.sendTimeoutMs); })]).finally(() => clearTimeout(t));
  }

  async function handle(m) {
    const done = (to, extra) => repo.moveMessage(m.id, to, { source: 'worker', at: iso(), claim: m.claim, ...extra });
    let email, run;
    try {                                                // nothing has left yet: any error here is a sure failure
      run = await repo.getRun(m.runId);
      const why = await problem(m, run);
      if (why) return await done(MSG.FAILED, { detail: `Not sent: ${why}` });
      email = buildEmail({ content: run, recipient: m.recipient, to: m.email, fromName: config.fromName, mailbox: run.account || 'simulation@example.com', key: m.id, attachments: await repo.listAttachments(m.campaignId, { data: true }) });
    } catch (e) {
      log.error('Direct Email: could not prepare a message', e.message);
      return done(MSG.FAILED, { detail: 'Not sent: the email could not be prepared' });
    }
    try {
      const r = await withTimeout(sender.send(email, { message: m, scenario: run.scenario }));
      await done(MSG.ACCEPTED, { providerId: r.providerId, threadId: r.threadId });
    } catch (e) {
      const detail = String(e.message || 'Unknown error').slice(0, 300);
      if (e.outcome === 'later') await done(MSG.PENDING, { detail, notBefore: new Date(e.until ?? clock().getTime()).toISOString(), refund: true });
      else if (e.outcome === 'retry' && m.attempts < config.maxAttempts) await done(MSG.PENDING, { detail, notBefore: iso(config.retryMs * m.attempts) });
      else if (e.outcome === 'rejected' || e.outcome === 'retry') await done(MSG.FAILED, { detail });
      else await done(MSG.UNKNOWN, { detail });
    }
  }

  /** Bounces, replies and unsubscribes. */
  async function news(account) {
    const messages = await repo.trackable(sender.name, account, iso(-NEWS_DAYS * DAY_MS));
    if (!messages.length) return;
    const known = new Set(messages.map(m => m.id));
    for (const e of await sender.events(messages)) {
      if (known.has(e.messageId)) await repo.moveMessage(e.messageId, e.to, { source: 'provider', at: iso(), detail: e.detail, eventKey: e.key, providerId: e.providerId, threadId: e.threadId, badAddress: e.badAddress });
    }
    await sender.confirmEvents?.();
  }

  async function cycle() {
    for (const m of await repo.staleSending(iso(-config.leaseMs))) {
      await repo.moveMessage(m.id, MSG.UNKNOWN, { source: 'worker', at: iso(), claim: m.claim, detail: 'The server stopped while sending. This email may have left.' });
    }
    const { connected, canSend, account } = await sender.state?.() ?? { connected: true, canSend: true, account: '' };
    if (connected) await news(account).catch(e => log.error('Direct Email: could not read replies and bounces', e.message));   // must not stop sending
    if (!canSend) return;
    for (let i = 0; i < config.batch; i++) {
      if (await repo.attemptsSince(iso(-DAY_MS), sender.simulated) >= config.dailyCap) break;
      const m = await repo.claimNext({ provider: sender.name, account, simulated: sender.simulated, claim: randomUUID(), at: iso() });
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
