/* Direct Email server: approval, sending, duplicate prevention, recovery, tracking and storage.
   The "real" sender here is a stub in memory: it only shows that the gates hold for a non-simulated sender. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, readyCampaign, payload, refused, ALL, INTERNAL, INTERNAL_INBOXES, TEST_INBOXES } from './direct-helpers.js';
import { openSqlite } from '../server/db/sqlite.js';
import { createWorker } from '../server/worker.js';
import { SendError } from '../server/senders/errors.js';
import { sendingProblem } from '../server/service.js';

const at = '2026-12-28T10:00:00.000Z';
/** A sender that counts calls. send can be replaced. */
const stub = ({ simulated = true, name = 'fake', send } = {}) => {
  const s = { name, simulated, sent: [], async send(email, ctx) { s.sent.push(email.to); return send ? send(email, ctx) : { providerId: `p${s.sent.length}` }; }, async find() { return null; }, async events() { return s.news || []; } };
  return s;
};

test('whole flow: submit, approve, send; every result is marked simulated', async () => {
  const t = await setup(), c = readyCampaign();
  let v = await t.service.submit(t.user, c.id, payload(c));
  await assert.rejects(t.start(c.id), refused(409));      // not approved
  assert.equal(v.eligible, 10);
  v = await t.service.approve(t.user, c.id, { approvalHash: v.approvalHash, count: 10, confirmed: true });
  assert.ok(v.approval.valid);
  await t.start(c.id);
  const r = await t.settle(c.id);
  assert.equal(r.status, 'Completed');
  assert.equal(r.counts.Accepted, 10);
  assert.ok(r.simulated && r.messages.every(m => m.simulated));
  const m = await t.repo.getMessage(r.messages[0].id);
  assert.match(m.providerId, /^sim-/);
  const ev = await t.repo.listEvents(m.id);
  assert.deepEqual(ev.map(e => `${e.from}>${e.to}`), ['Pending>Sending', 'Sending>Accepted']);
  assert.ok(ev.every(e => e.simulated));
  assert.deepEqual((await t.repo.listAudit(c.id)).map(a => a.action), ['submit', 'approve', 'start campaign']);
});

test('mixed simulation reaches every status, and retries stop', async () => {
  const t = await setup(), c = readyCampaign();
  await t.approved(c);
  await t.start(c.id, 'campaign', 'mixed');
  assert.equal((await t.service.view(c.id)).runs[0].counts.Pending, 10);
  const r = await t.settle(c.id);
  assert.deepEqual(r.counts, { Pending: 0, Sending: 0, Accepted: 5, Failed: 1, Unknown: 1, Bounced: 1, Replied: 1, Unsubscribed: 1 });
  assert.equal(r.messages[6].attempts, 2);                // busy once, then accepted
  const v = await t.service.checkUnknown(t.user, c.id, r.messages.find(m => m.status === 'Unknown').id);
  assert.equal(v.runs[0].counts.Unknown, 0);
  assert.equal(v.runs[0].messages[2].attempts, 1);        // checked, not sent again
});

test('Sending is stored before the sender is called', async () => {
  let seen;
  const sender = stub({ send: async (e, { message }) => { seen = (await t.repo.getMessage(message.id)).status; return { providerId: 'p' }; } });
  const t = await setup({ sender }), c = readyCampaign('c1', ALL.slice(0, 1));
  await t.approved(c); await t.start(c.id); await t.settle(c.id);
  assert.equal(seen, 'Sending');
});

test('approval: needs the exact confirmed people, and falls when they or the content change', async () => {
  const t = await setup(), c = readyCampaign();
  const v = await t.service.submit(t.user, c.id, payload(c));
  const ok = { approvalHash: v.approvalHash, count: 10, confirmed: true };
  await assert.rejects(t.service.approve(t.user, c.id, { ...ok, confirmed: false }), refused(400));
  await assert.rejects(t.service.approve(t.user, c.id, { ...ok, count: 9 }), refused(409));
  await assert.rejects(t.service.approve(t.user, c.id, { ...ok, approvalHash: 'x' }), refused(409));
  await t.service.approve(t.user, c.id, ok);
  await t.service.addOptOuts(t.user, [{ email: c.recipients[0].email }]);
  assert.equal((await t.service.view(c.id)).approval.valid, false);
  await assert.rejects(t.start(c.id), refused(409));
  const again = await t.service.submit(t.user, c.id, payload(c, { subject: 'New subject {{Name}}' }));
  assert.equal(again.approval, null);
});

test('opt-outs are checked again for every email, after the approval', async () => {
  const sender = stub(), t = await setup({ sender }), c = readyCampaign();
  await t.approved(c); await t.start(c.id);
  await t.service.addOptOuts(t.user, [{ email: c.recipients[1].email }]);
  const r = await t.settle(c.id);
  assert.equal(sender.sent.length, 9);
  assert.deepEqual([r.messages[1].status, r.messages[1].detail], ['Failed', 'Not sent: Opted out']);
});

test('duplicates: a second click, a second request and a second worker send nothing twice', async () => {
  const sender = stub(), t = await setup({ sender }), c = readyCampaign();
  await t.approved(c);
  const input = { kind: 'campaign', scenario: 'accepted', requestId: 'same' };
  await Promise.all([t.service.send(t.user, c.id, input), t.service.send(t.user, c.id, input)]);
  assert.equal((await t.service.view(c.id)).runs.length, 1);
  await assert.rejects(t.start(c.id), refused(409));
  const second = createWorker({ repo: t.repo, sender, config: t.config, clock: t.clock });
  await Promise.all([t.worker.tick(), second.tick(), t.worker.tick(), second.tick()]);
  await t.settle(c.id);
  assert.equal(sender.sent.length, 10);
  assert.equal(new Set(sender.sent).size, 10);
});

test('the same content in another campaign: allowed after the admin saw who gets it again', async () => {
  const sender = stub(), t = await setup({ sender });
  await t.approved(readyCampaign('a', ALL.slice(0, 5))); await t.start('a'); await t.settle('a');
  const c = readyCampaign('b', ALL.slice(3, 8));
  const v = await t.service.submit(t.user, 'b', payload(c));
  assert.equal(v.eligible, 5);
  assert.deepEqual(v.again.map(r => r.email), [ALL[3].email, ALL[4].email]);
  await t.service.approve(t.user, 'b', { approvalHash: v.approvalHash, count: 5, confirmed: true });
  await t.start('b');
  assert.equal((await t.settle('b')).counts.Accepted, 5);
  assert.equal(sender.sent.filter(e => e === ALL[3].email).length, 2);
  // An opt-out still wins over sending again.
  await t.service.addOptOuts(t.user, [{ email: ALL[3].email }]);
  assert.equal((await t.service.submit(t.user, 'f', payload(readyCampaign('f', ALL.slice(3, 5))))).eligible, 1);
  // Somebody got it after the approval: approve again.
  const g = await t.approved(readyCampaign('g', ALL.slice(10, 12)));
  await t.approved(readyCampaign('h', ALL.slice(10, 11))); await t.start('h'); await t.settle('h');
  assert.equal(g.approval.valid, true);
  await assert.rejects(t.start('g'), refused(409));
  // Both approved before either was sent, so nobody was told: the check before each email still stops the second one.
  await t.approved(readyCampaign('d', ALL.slice(20, 22))); await t.approved(readyCampaign('e', ALL.slice(20, 22)));
  await t.start('d'); await t.start('e');
  await t.settle('e');
  assert.equal(sender.sent.filter(e => e === ALL[20].email).length, 1);
});

test('a crash while sending gives Unknown, never a second email; a late answer still counts', async () => {
  let finish;
  const sender = stub({ send: () => new Promise(r => { finish = r; }) }), t = await setup({ sender }), c = readyCampaign('c1', ALL.slice(0, 1));
  await t.approved(c); await t.start(c.id);
  const hanging = t.worker.tick();
  while (!finish) await new Promise(r => setImmediate(r));
  const restarted = createWorker({ repo: t.repo, sender, config: t.config, clock: t.clock });
  await restarted.tick();
  assert.equal((await t.service.view(c.id)).runs[0].counts.Sending, 1);   // still inside its time
  t.advance(t.config.leaseMs + 1);
  await restarted.tick(); await restarted.tick();
  const r = (await t.service.view(c.id)).runs[0];
  assert.deepEqual([r.counts.Unknown, r.status, sender.sent.length], [1, 'Completed', 1]);
  finish({ providerId: 'late' }); await hanging;
  assert.equal((await t.service.view(c.id)).runs[0].counts.Accepted, 1);
  assert.equal(sender.sent.length, 1);
});

test('sender errors: unclear ones and timeouts become Unknown, sure ones Failed, busy ones end after 3 tries', async () => {
  const errors = { 0: () => { throw new Error('socket closed'); }, 1: () => { throw new SendError('rejected', 'no'); }, 2: () => { throw new SendError('retry', 'busy'); }, 3: () => new Promise(() => {}) };
  const sender = stub({ send: (e, { message }) => errors[message.seq]() }), t = await setup({ sender, config: { sendTimeoutMs: 20 } }), c = readyCampaign('c1', ALL.slice(0, 4));
  await t.approved(c); await t.start(c.id);
  const r = await t.settle(c.id);
  assert.deepEqual(r.messages.map(m => [m.status, m.attempts]), [['Unknown', 1], ['Failed', 1], ['Failed', 3], ['Unknown', 1]]);
});

test('test runs: only the authorised recipients, never a Candidate, and no approval needed', async () => {
  const sender = stub(), t = await setup({ sender }), c = readyCampaign('t1', ALL.slice(0, 5), 'Test');
  await t.service.submit(t.user, c.id, payload(c));
  await t.start(c.id, 'test'); await t.settle(c.id);
  assert.deepEqual(sender.sent, TEST_INBOXES);
  await assert.rejects(t.start(c.id, 'campaign'), refused(409));
  await assert.rejects(t.service.approve(t.user, c.id, { confirmed: true }), refused(409));
  await t.service.addOptOuts(t.user, [{ email: TEST_INBOXES[0] }]);
  await assert.rejects(t.start(c.id, 'test'), refused(409));
});

test('production gate: a real sender only reaches authorised test recipients', async () => {
  const sender = stub({ simulated: false, name: 'real' }), t = await setup({ sender, config: { testRecipients: INTERNAL_INBOXES } }), c = readyCampaign('c1', INTERNAL.slice(0, 10));
  await t.approved(c);
  await assert.rejects(t.start(c.id), refused(403));
  assert.equal(sender.sent.length, 0);
  await t.start(c.id, 'test'); await t.settle(c.id);
  assert.deepEqual(sender.sent, INTERNAL_INBOXES);
  const m = { kind: 'campaign', simulated: false, email: 'x@example.com' };
  assert.equal(sendingProblem({ message: m, sender, config: t.config }), 'Production sending is off');
  assert.ok(sendingProblem({ message: m, sender, config: { ...t.config, productionSending: 'true' } }));
  assert.ok(sendingProblem({ message: { ...m, kind: 'test' }, sender, config: t.config }));
  assert.ok(sendingProblem({ message: { ...m, simulated: true }, sender, config: { ...t.config, productionSending: true } }));
});

test('a simulated run is never picked up by a real sender', async () => {
  const t = await setup(), c = readyCampaign();
  await t.approved(c); await t.start(c.id);
  const real = stub({ simulated: false, name: 'real' });
  await createWorker({ repo: t.repo, sender: real, config: { ...t.config, productionSending: true }, clock: t.clock }).tick();
  assert.equal(real.sent.length, 0);
  assert.equal((await t.service.view(c.id)).runs[0].counts.Pending, 10);
});

test('stop keeps waiting emails back, resume continues, and the daily limit holds', async () => {
  const sender = stub(), t = await setup({ sender, config: { batch: 2, dailyCap: 6 } }), c = readyCampaign();
  await t.approved(c); const { id } = (await t.start(c.id)).runs[0];
  await t.worker.tick();
  await t.service.setRunning(t.user, c.id, id, false);
  await t.worker.tick(); await t.worker.tick();
  assert.equal(sender.sent.length, 2);
  await assert.rejects(t.service.setRunning(t.user, c.id, id, false), refused(409));
  await t.service.setRunning(t.user, c.id, id, true);
  assert.equal((await t.settle(c.id)).counts.Pending, 4);
  assert.equal((await t.service.view(c.id)).capLeft, 0);
  t.advance(86_400_000);
  assert.equal((await t.settle(c.id)).counts.Accepted, 10);
});

test('Mergo and Direct Email: the server refuses an exported campaign and gives one back only when safe', async () => {
  const t = await setup(), c = readyCampaign();
  await assert.rejects(t.service.submit(t.user, c.id, payload(c, { mergoExported: true })), refused(409));
  await assert.rejects(t.service.submit(t.user, c.id, payload(c, { mergoExported: undefined })), refused(409));
  await t.approved(c); const run = (await t.start(c.id)).runs[0];
  await assert.rejects(t.service.release(t.user, c.id), refused(409));          // sending
  await assert.rejects(t.service.submit(t.user, c.id, payload(c)), refused(409));
  await t.service.setRunning(t.user, c.id, run.id, false);
  await t.service.release(t.user, c.id);                                          // simulated: nobody got an email
  await assert.rejects(t.service.view(c.id), refused(404));
  await assert.rejects(t.service.setRunning(t.user, c.id, run.id, true), refused(404));
  await t.worker.tick();
  assert.equal((await t.repo.listMessages(run.id)).filter(m => m.status !== 'Pending').length, 0);
});

test('after a real send the campaign cannot go to Mergo, be replaced or be sent again', async () => {
  const sender = stub({ simulated: false, name: 'real' }), t = await setup({ sender, config: { productionSending: true } }), c = readyCampaign('c1', INTERNAL.slice(0, 10));
  await t.approved(c);
  await assert.rejects(t.start(c.id), refused(403));      // no confirmed real test yet
  await t.repo.saveMailbox({ email: 'm@azisly.internal', refreshToken: 'x' }, t.user.id, at); await t.repo.verifyMailbox('m@azisly.internal', c.id, t.user.id, at);
  await t.start(c.id); await t.settle(c.id);
  assert.equal(sender.sent.length, 10);
  await assert.rejects(t.service.release(t.user, c.id), refused(409));
  await assert.rejects(t.service.submit(t.user, c.id, payload(c)), refused(409));
  await assert.rejects(t.start(c.id), refused(409));
  assert.equal(sender.sent.length, 10);
});

test('an unsubscribe suppresses the person; a simulated one never affects real sending', async () => {
  const t = await setup(), c = readyCampaign();
  await t.approved(c); await t.start(c.id, 'campaign', 'mixed');
  const r = await t.settle(c.id), email = r.messages.find(m => m.status === 'Unsubscribed').email;
  assert.ok((await t.repo.suppressedEmails(true)).has(email));
  assert.equal((await t.repo.suppressedEmails(false)).has(email), false);
  await t.service.removeOptOut(t.user, email, true);
  assert.equal((await t.repo.suppressedEmails(true)).size, 0);
});

test('provider news: counted once, unknown messages ignored', async () => {
  const sender = stub(), t = await setup({ sender }), c = readyCampaign('c1', ALL.slice(0, 1));
  await t.approved(c); await t.start(c.id);
  const { id } = (await t.settle(c.id)).messages[0];
  sender.news = [{ messageId: id, key: 'k1', to: 'Replied' }, { messageId: id, key: 'k1', to: 'Unsubscribed' }, { messageId: 'other', key: 'k2', to: 'Bounced' }, { messageId: id, key: 'k3', to: 'Pending' }];
  await t.worker.tick(); await t.worker.tick();
  assert.equal((await t.service.view(c.id)).runs[0].counts.Replied, 1);
  assert.equal((await t.repo.listEvents(id)).length, 3);
});

test('submit runs the whole checklist again and cleans the content', async () => {
  const t = await setup(), c = readyCampaign();
  const bad = (extra, status) => assert.rejects(t.service.submit(t.user, c.id, payload(c, extra)), refused(status), JSON.stringify(extra).slice(0, 60));
  await bad({ subject: '' }, 422);
  await bad({ bodyHtml: '<p>{{Phone}}</p>' }, 422);
  await bad({ recipients: [] }, 422);
  await bad({ recipients: [c.recipients[0], c.recipients[0]] }, 422);
  await bad({ recipients: [null] }, 400);
  await bad({ recipients: Array(5001).fill(c.recipients[0]) }, 400);
  await bad({ type: 'Other' }, 400);
  await bad({ optOuts: undefined }, 400);
  await assert.rejects(t.service.submit(t.user, '../x', payload(c)), refused(400));
  await t.service.submit(t.user, c.id, payload(c, { bodyHtml: '<p onclick="x()">Hi {{Name}}<script>1</script></p>' }));
  assert.equal((await t.repo.getCampaign(c.id)).bodyHtml, '<p>Hi {{Name}}</p>');
});

test('storage: everything survives a restart, and history cannot be rewritten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'direct-')), file = join(dir, 'sub', 'test.sqlite');
  try {
    const t = await setup({ repo: openSqlite(file) }), c = readyCampaign();
    await t.approved(c); await t.start(c.id); await t.settle(c.id);
    await t.repo.close();
    const again = openSqlite(file);
    const [run] = await again.listRuns(c.id);
    assert.equal((await again.listMessages(run.id)).filter(m => m.status === 'Accepted').length, 10);
    await again.close();
    const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(file);
    for (const sql of ['delete from events', "update events set to_status = 'Failed'", 'delete from audit']) assert.throws(() => db.exec(sql), /append-only/);
    assert.throws(() => db.exec("update messages set status = 'Delivered'"), /CHECK/);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
