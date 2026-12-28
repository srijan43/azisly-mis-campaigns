/* Shared set-up for the Direct Email tests: an in-memory database, a clock that only moves when told, and
   fictional Candidates. No network, no files. */
import { openSqlite } from '../server/db/sqlite.js';
import { readConfig } from '../server/config.js';
import { createService } from '../server/service.js';
import { createWorker } from '../server/worker.js';
import { createFakeSender } from '../server/senders/fake.js';
import { createCampaign, updateCampaign, applyTemplate, markReady, liveExports } from '../src/domain/campaign.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

export { ALL };
export const TEST_INBOXES = ['test-inbox-a@example.com', 'test-inbox-b@example.com', 'test-inbox-c@example.com'];
/** .internal is reserved for private use, so these can never receive email either, but a real sender accepts them. */
export const INTERNAL = ALL.map(c => ({ ...c, email: c.email.replace('example.com', 'mail.internal') }));
export const INTERNAL_INBOXES = ['inbox-a@test.internal', 'inbox-b@test.internal', 'inbox-c@test.internal'];

export function readyCampaign(id = 'c1', people = ALL.slice(0, 10), type = 'Production') {
  const t = '2026-12-28T09:00:00.000Z';
  return markReady(applyTemplate(updateCampaign(createCampaign({ id, now: t, candidates: people, type }), { name: `Campaign ${id}` }, t), TEMPLATES[0], t), t);
}
export const payload = (c, extra = {}) => ({
  type: c.type, name: c.name, subject: c.subject, bodyHtml: c.bodyHtml, fallbacks: c.fallbacks, recipients: c.recipients,
  mergoExported: liveExports(c).length > 0, optOuts: [], ...extra,
});

/** sender, config and repo can be replaced. */
export async function setup({ sender = createFakeSender(), config = {}, repo = openSqlite(':memory:') } = {}) {
  const time = { ms: Date.parse('2026-12-28T10:00:00.000Z') };
  const clock = () => new Date(time.ms);
  const cfg = { ...readConfig({ DIRECT_PROVIDER: 'fake', DIRECT_TEST_RECIPIENTS: TEST_INBOXES.join(',') }), batch: 50, ...config };
  const user = { id: await repo.addUser({ email: 'admin@example.com', password: 'x', isAdmin: true, at: clock().toISOString() }) };
  const service = createService({ repo, sender, config: cfg, clock });
  const quiet = { error() {} };
  const worker = createWorker({ repo, sender, config: cfg, clock, log: quiet });
  let n = 0;
  const t = {
    repo, sender, config: cfg, user, service, worker, clock, time,
    advance: ms => { time.ms += ms; },
    /** Submits and approves. */
    async approved(c = readyCampaign()) {
      const v = await service.submit(user, c.id, payload(c));
      return service.approve(user, c.id, { approvalHash: v.approvalHash, count: v.eligible, confirmed: true });
    },
    start: (id, kind = 'campaign', scenario = 'accepted') => service.send(user, id, { kind, scenario, requestId: `r${++n}` }),
    /** Runs the worker until nothing changes, letting retries come due. */
    async settle(id) {
      for (let i = 0; i < 6; i++) { await worker.tick(); time.ms += 5000; }
      return (await service.view(id)).runs[0];
    },
  };
  return t;
}
export const refused = status => e => e.status === status;
