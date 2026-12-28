/* Gmail: sign-in, token storage, sending, errors, tracking and the database upgrade, against a stand-in for
   Google on this computer (google-stub.js). No real account, credential or email is used. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startGoogle } from './google-stub.js';
import { readyCampaign, payload, refused, INTERNAL, INTERNAL_INBOXES } from './direct-helpers.js';
import { readConfig } from '../server/config.js';
import { openSqlite } from '../server/db/sqlite.js';
import { createMailbox, SCOPES } from '../server/google/mailbox.js';
import { encrypt, decrypt } from '../server/google/crypto.js';
import { createGmailSender, wantsOut } from '../server/senders/gmail.js';
import { createService } from '../server/service.js';
import { createWorker } from '../server/worker.js';

const MIN = 60_000;
async function setup(t, { env = {}, connect = true, file = ':memory:' } = {}) {
  const g = await startGoogle(); t.after(g.stop);
  const time = { ms: Date.parse('2026-12-28T10:00:00.000Z') }, clock = () => new Date(time.ms);
  const config = readConfig({
    GOOGLE_CLIENT_ID: 'stub-client', GOOGLE_CLIENT_SECRET: 'stub-secret', GOOGLE_WORKSPACE_DOMAIN: 'azisly.internal', DIRECT_TOKEN_KEY: randomBytes(32).toString('base64url'),
    DIRECT_TEST_RECIPIENTS: INTERNAL_INBOXES.join(','), ...env,
  });
  const repo = openSqlite(file), user = { id: await repo.addUser({ email: 'admin@example.com', password: 'x', isAdmin: true, at: clock().toISOString() }) };
  const mailbox = createMailbox({ repo, config, clock, google: g.urls }), sender = createGmailSender({ mailbox, repo, clock });
  const service = createService({ repo, sender, mailbox, config, clock }), worker = createWorker({ repo, sender, config, clock, log: { error() {} } });
  let n = 0;
  const x = {
    g, repo, config, user, mailbox, sender, service, worker, time, clock,
    /** Goes through the sign-in like a browser. change can alter what comes back. */
    async connect(change = {}) {
      const { url, nonce } = await mailbox.begin(user, 'http://localhost:1/#builder');
      const back = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')).searchParams;
      return mailbox.finish({ state: back.get('state'), code: back.get('code'), nonce, ...change });
    },
    async submit(c = readyCampaign('c1', INTERNAL.slice(0, 4))) {
      const v = await service.submit(user, c.id, payload(c));
      return service.approve(user, c.id, { approvalHash: v.approvalHash, count: v.eligible, confirmed: true });
    },
    start: (kind = 'campaign', id = 'c1') => service.send(user, id, { kind, requestId: `r${++n}` }),
    run: async (id = 'c1') => (await service.view(id)).runs[0],
    async rounds(k = 8, step = 3000) { for (let i = 0; i < k; i++) { await worker.tick(); time.ms += step; } },
    /** A finished production run, with the test done before. */
    async sent(count = 4) {
      await repo.verifyMailbox(g.email, 'c1', user.id, clock().toISOString());
      await x.submit(readyCampaign('c1', INTERNAL.slice(0, count))); await x.start(); await x.rounds(count + 2);
      return x.run();
    },
  };
  if (connect) { await x.connect(); assert.ok((await mailbox.status()).connected); }
  return x;
}
const ON = { env: { DIRECT_PRODUCTION_SENDING: 'on' } };

test('sign-in: connects, stores the token only encrypted, and tells the page no secret', async t => {
  const x = await setup(t), box = await x.repo.getMailbox();
  assert.equal(box.email, 'campaigns@azisly.internal');
  assert.ok(!box.refreshToken.includes('stub-refresh'));
  assert.equal(decrypt(box.refreshToken, x.config.google.tokenKey, box.email), 'stub-refresh');
  const shown = JSON.stringify([await x.mailbox.status(), await x.service.settings()]);
  for (const secret of ['stub-refresh', 'stub-secret', 'at1', box.refreshToken, x.config.google.tokenKey.toString('base64url')]) assert.ok(!shown.includes(secret));
  const { url } = await x.mailbox.begin(x.user, 'http://localhost:1/'), q = new URL(url).searchParams;
  assert.deepEqual([q.get('access_type'), q.get('scope'), q.get('code_challenge_method'), q.get('redirect_uri')], ['offline', SCOPES.join(' '), 'S256', 'http://localhost:5190/api/google/callback']);
  assert.ok(!url.includes('stub-secret'));
});

test('sign-in: a foreign, repeated or expired answer from Google is refused', async t => {
  const x = await setup(t, { connect: false });
  assert.equal(await x.connect({ nonce: 'other-browser' }), null);
  assert.equal(await x.connect({ nonce: undefined }), null);
  assert.equal(await x.connect({ state: 'made-up' }), null);
  const { url, nonce } = await x.mailbox.begin(x.user, 'http://localhost:1/');
  const p = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')).searchParams, answer = { state: p.get('state'), code: p.get('code'), nonce };
  x.time.ms += 11 * MIN;
  assert.equal(await x.mailbox.finish(answer), null);
  assert.equal((await x.mailbox.status()).email, '');
  assert.ok(await x.connect());
  assert.equal(await x.mailbox.finish(answer), null);
});

test('sign-in: wrong domain, missing permission, cancelled, or no lasting token gives a clear error', async t => {
  const x = await setup(t, { connect: false }), why = async () => (await x.mailbox.status()).error;
  x.g.email = 'someone@other.internal'; await x.connect();
  assert.match(await why(), /mailbox of azisly\.internal/);
  assert.deepEqual(x.g.revoked, ['stub-refresh']);
  x.g.email = 'campaigns@azisly.internal'; x.g.scope = SCOPES[0]; await x.connect();
  assert.match(await why(), /Both Gmail permissions/);
  x.g.scope = null; x.g.dropRefresh = true; await x.connect();
  assert.match(await why(), /no lasting sign-in/);
  await x.connect({ error: 'access_denied' });
  assert.match(await why(), /cancelled/);
  assert.equal((await x.mailbox.status()).connected, false);
  await assert.rejects((await setup(t, { connect: false, env: { GOOGLE_CLIENT_SECRET: '' } })).mailbox.begin(x.user, ''), /GOOGLE_CLIENT_SECRET/);
});

test('token encryption: another key, another mailbox or a changed text fails', () => {
  const key = randomBytes(32), s = encrypt('secret', key, 'a@x.internal');
  assert.equal(decrypt(s, key, 'a@x.internal'), 'secret');
  assert.notEqual(s, encrypt('secret', key, 'a@x.internal'));
  assert.throws(() => decrypt(s, randomBytes(32), 'a@x.internal'));
  assert.throws(() => decrypt(s, key, 'b@x.internal'));
  assert.throws(() => decrypt(s.slice(0, -2) + (s.endsWith('AA') ? 'BB' : 'AA'), key, 'a@x.internal'));
});

test('real test: only the authorised recipients get a personalised email; ids and times are stored', async t => {
  const x = await setup(t);
  await x.submit(); await x.start('test'); await x.rounds();
  assert.deepEqual(x.g.sent.map(m => m.to), INTERNAL_INBOXES);
  const r = await x.run();
  assert.deepEqual([r.status, r.simulated, r.account, r.counts.Accepted], ['Completed', false, 'campaigns@azisly.internal', 3]);
  assert.deepEqual(r.messages.map(m => m.providerId), ['gm1', 'gm2', 'gm3']);
  assert.ok(r.messages.every(m => !m.simulated && m.acceptedAt));
  assert.equal((await x.repo.getMessage(r.messages[0].id)).threadId, 'th1');
  const { raw } = x.g.sent[0], html = Buffer.from(/text\/html[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(raw)[1], 'base64').toString();
  assert.ok(html.includes(INTERNAL[0].name) && html.includes('Unsubscribe') && !html.includes('{{'));
  assert.match(raw, /^From: "Azisly" <campaigns@azisly\.internal>\r\n/);
  assert.match(raw, new RegExp(`List-Unsubscribe: <mailto:campaigns@azisly.internal\\?subject=unsubscribe%20${r.messages[0].id}>`));
});

test('production needs the setting and a confirmed real test, and then sends once each', async t => {
  const off = await setup(t); await off.submit();
  await assert.rejects(off.start(), refused(403));
  const x = await setup(t, ON); await x.submit();
  await assert.rejects(x.start(), /confirm that it arrived/);
  await x.start('test'); const { id } = await x.run();
  await assert.rejects(x.service.verifyTest(x.user, 'c1', id), refused(409));   // not finished
  await x.rounds(); await x.service.verifyTest(x.user, 'c1', id);
  assert.ok((await x.mailbox.status()).verifiedAt);
  await x.start(); await x.rounds();
  assert.deepEqual(x.g.sent.slice(3).map(m => m.to), INTERNAL.slice(0, 4).map(c => c.email));
  await assert.rejects(x.start(), refused(409));
  await assert.rejects(x.service.release(x.user, 'c1'), refused(409));
  await x.connect();                                       // the same mailbox again: still verified
  assert.ok((await x.mailbox.status()).verifiedAt);
});

test('demo list: with production off, only selected Candidates on the list are emailed', async t => {
  const demo = [INTERNAL[1].email, INTERNAL[2].email, INTERNAL[3].email, INTERNAL[20].email];   // the last one is not in the campaign
  const x = await setup(t, { env: { DIRECT_DEMO_RECIPIENTS: demo.join(', ').toUpperCase() } });
  await x.repo.addSuppressions([{ email: demo[2], reason: 'Unsubscribed' }], x.user.id, x.clock().toISOString());
  const v = await x.submit(readyCampaign('c1', INTERNAL.slice(0, 6)));
  assert.equal(v.eligible, 2);
  assert.deepEqual(v.excluded.map(e => e.reason), ['Not on the demo list', 'Opted out', 'Not on the demo list', 'Not on the demo list']);
  await assert.rejects(x.start(), /confirm that it arrived/);
  await x.repo.verifyMailbox(x.g.email, 'c1', x.user.id, x.clock().toISOString());
  await x.start(); await x.rounds();
  assert.deepEqual(x.g.sent.map(m => m.to), demo.slice(0, 2));
});

test('demo list: it also limits production sending, and is checked again before every email', async t => {
  const x = await setup(t, { env: { DIRECT_PRODUCTION_SENDING: 'on', DIRECT_DEMO_RECIPIENTS: `${INTERNAL[0].email},${INTERNAL[1].email}` } });
  await x.repo.verifyMailbox(x.g.email, 'c1', x.user.id, x.clock().toISOString());
  assert.equal((await x.submit()).eligible, 2);
  await x.start(); await x.worker.tick(); x.time.ms += 3000;
  x.config.demoRecipients = [INTERNAL[0].email];           // taken off the list while sending
  await x.rounds(3);
  assert.deepEqual(x.g.sent.map(m => m.to), [INTERNAL[0].email]);
  assert.equal((await x.run()).messages[1].detail, 'Not sent: Not on the demo list');
  x.config.demoRecipients = [];
  assert.equal((await x.service.view('c1')).approval.valid, false);   // more people than were approved
});

test('demo list: filled from an upload, at most 20, only while production sending is off', async t => {
  const x = await setup(t), mails = INTERNAL.slice(0, 25).map(c => c.email), s = x.service;
  await x.repo.verifyMailbox(x.g.email, 'c1', x.user.id, x.clock().toISOString());
  const v = await x.submit();
  assert.equal(v.eligible, 4);
  await assert.rejects(x.start(), refused(403));           // no list yet
  await assert.rejects(s.addDemo(x.user, mails.slice(0, 21)), /at most 20/);
  assert.deepEqual(await x.repo.demoEmails(), []);         // all or nothing
  for (const bad of [null, ['nobody'], ['a@example.com'], ['=1+1@x.internal']]) await assert.rejects(s.addDemo(x.user, bad), refused(400));
  await s.addDemo(x.user, [mails[1].toUpperCase(), mails[1], mails[9]]);
  const set = await s.addDemo(x.user, [mails[1]]);         // the same file again
  assert.deepEqual([[...set.demoRecipients].sort(), set.demoUploaded], [[mails[1], mails[9]].sort(), 2]);
  await assert.rejects(x.start(), refused(409));           // fewer people than approved
  const w = await s.view('c1');
  await s.approve(x.user, 'c1', { approvalHash: w.approvalHash, count: 1, confirmed: true });
  await x.start();
  await assert.rejects(s.clearDemo(x.user), /still sending/);
  await x.rounds();
  assert.deepEqual(x.g.sent.map(m => m.to), [mails[1]]);
  assert.deepEqual((await s.clearDemo(x.user)).demoRecipients, []);
  const on = await setup(t, ON);
  await assert.rejects(on.service.addDemo(on.user, [mails[0]]), refused(409));
});

test('demo list: wrong, example or too many addresses stop the server', () => {
  const read = v => () => readConfig({ DIRECT_DEMO_RECIPIENTS: v });
  assert.deepEqual(readConfig({}).demoRecipients, []);
  assert.throws(read('nobody'), /DIRECT_DEMO_RECIPIENTS holds an invalid/);
  assert.throws(read('a@example.com'), /example addresses/);
  assert.throws(read(Array.from({ length: 21 }, (_, i) => `p${i}@x.internal`).join()), /at most 20/);
});

test('a test with a failed email cannot be confirmed', async t => {
  const x = await setup(t); await x.submit();
  x.g.onSend = (m, n) => (n === 2 ? { error: [400, 'invalidArgument', 'Invalid To header'] } : {});
  await x.start('test'); await x.rounds();
  await assert.rejects(x.service.verifyTest(x.user, 'c1', (await x.run()).id), refused(409));
});

test('example addresses are never emailed for real', async t => {
  const x = await setup(t, ON), people = [{ ...INTERNAL[0], email: 'person@example.com' }, INTERNAL[1]];
  const v = await x.submit(readyCampaign('c1', people));
  assert.deepEqual([v.eligible, v.excluded[0].reason], [1, 'Example address, cannot receive email']);
});

test('a lost answer becomes Unknown, is found in the Sent folder, and is never sent twice', async t => {
  const x = await setup(t);
  await x.submit(); x.g.onSend = (m, n) => ({ lostAnswer: n === 1 });
  await x.start('test'); await x.rounds(5); await x.rounds(2, MIN);
  const m = (await x.run()).messages[0];
  assert.deepEqual((await x.repo.listEvents(m.id)).map(e => e.to), ['Sending', 'Unknown', 'Accepted']);
  assert.deepEqual([m.status, m.providerId, m.detail], ['Accepted', 'gm1', 'Found in the Sent folder']);
  assert.equal(x.g.sent.length, 3);
});

test('a server error is Unknown and stays so when the email is not in the Sent folder', async t => {
  const x = await setup(t);
  await x.submit(); let failed = 0; x.g.onSend = () => (failed++ ? {} : { error: [500, 'backendError'] });
  await x.start('test'); await x.rounds(5); await x.rounds(3, MIN);
  const r = await x.run();
  assert.deepEqual(r.messages.map(m => m.status), ['Unknown', 'Accepted', 'Accepted']);
  assert.equal(x.g.sent.length, 2);
  assert.equal((await x.service.checkUnknown(x.user, 'c1', r.messages[0].id)).runs[0].counts.Unknown, 1);
});

test("Gmail's sending limit pauses everything until the given time, without losing or failing anybody", async t => {
  const x = await setup(t), until = new Date(x.time.ms + 60 * MIN).toISOString();
  await x.submit(); let limited = true; x.g.onSend = () => (limited ? { error: [429, 'rateLimitExceeded', `User-rate limit exceeded.  Retry after ${until} (Mail sending)`] } : {});
  await x.start('test'); await x.rounds(5);
  assert.equal(x.g.calls.filter(c => c.endsWith('/messages/send')).length, 1);
  const s = await x.service.settings();
  assert.equal(s.pausedUntil, until);
  assert.match(s.pauseReason, /sending limit/);
  assert.deepEqual((await x.run()).messages.map(m => [m.status, m.attempts]), Array(3).fill(['Pending', 0]));
  assert.equal((await x.service.view('c1')).capLeft, 200);
  limited = false; x.time.ms += 60 * MIN; await x.rounds(5);
  assert.equal((await x.run()).counts.Accepted, 3);
});

test('an expired access token is renewed; a sign-in ended by Google stops sending and asks to connect again', async t => {
  const x = await setup(t);
  await x.submit(); await x.start('test'); await x.worker.tick();
  x.g.tokens++;                                            // the current access token is no longer valid
  x.time.ms += 3000; await x.rounds(1);                    // renewed on the way, nothing is lost
  assert.equal(x.g.sent.length, 2);
  x.g.tokens++; x.g.refreshError = 'invalid_grant';
  await x.rounds(4);
  let s = await x.mailbox.status();
  assert.deepEqual([s.connected, s.email], [false, 'campaigns@azisly.internal']);
  assert.match(s.error, /Connect the mailbox again/);
  assert.equal((await x.run()).counts.Pending, 1);
  x.g.refreshError = ''; await x.connect(); await x.rounds(3);
  s = await x.mailbox.status();
  assert.deepEqual([s.connected, s.error, x.g.sent.length], [true, '', 3]);
  assert.equal(new Set(x.g.sent.map(m => m.to)).size, 3);
});

test('tracking: bounces, replies and unsubscribes reach the right person, once', async t => {
  const x = await setup(t, ON); let r = await x.sent(7);
  const { g } = x, [a, b, c, d, e, f, h] = g.sent;
  g.bounce(a);
  g.receive({ from: `Someone <${b.to}>`, threadOf: b, snippet: 'Yes, tell me more. On Mon, 28 Dec 2026 Azisly wrote: reply with "unsubscribe"' });
  g.receive({ from: c.to, threadOf: c, snippet: 'Please unsubscribe me On Mon, 28 Dec 2026 Azisly wrote: Hi' });
  g.receive({ from: 'other-address@x.internal', subject: `unsubscribe ${r.messages[3].id}` });
  g.receive({ from: e.to, threadOf: e, snippet: 'I am away', headers: { 'Auto-Submitted': 'auto-replied' } });
  g.bounce(f, { action: 'delayed', status: '4.4.1' });
  g.receive({ from: 'stranger@x.internal', subject: 'unsubscribe', snippet: 'unsubscribe' });
  g.receive({ from: h.to, subject: 'A new mail', snippet: 'Unsubscribe' });
  await x.rounds(3, MIN);
  r = await x.run();
  assert.deepEqual(r.messages.map(m => m.status), ['Bounced', 'Replied', 'Unsubscribed', 'Unsubscribed', 'Accepted', 'Accepted', 'Unsubscribed']);
  assert.equal(r.messages[0].detail, 'Bounced (5.1.1)');
  assert.ok(!JSON.stringify(r).includes('tell me more'));  // the text of a reply is not kept
  const out = await x.repo.suppressedEmails(false);
  assert.deepEqual([out.get(a.to), out.has(b.to), out.has(c.to), out.has(d.to), out.has(h.to), out.size], ['Bounced', false, true, true, true, 4]);
  const before = g.calls.length; await x.rounds(3, MIN);
  assert.equal(g.calls.slice(before).filter(p => /messages\/in/.test(p)).length, 0);   // read once
  g.receive({ from: b.to, threadOf: b, snippet: 'stop' }); await x.rounds(2, MIN);
  assert.equal((await x.run()).messages[1].status, 'Unsubscribed');
  // They are left out of the next campaign.
  const v = await x.service.submit(x.user, 'c2', payload(readyCampaign('c2', INTERNAL.slice(0, 7))));
  assert.deepEqual([v.excluded.filter(p => p.reason === 'Opted out').length, v.excluded.filter(p => p.reason === 'Address bounced before').length], [4, 1]);
});

test('a policy bounce is shown but does not block the address', async t => {
  const x = await setup(t, ON); await x.sent(1);
  x.g.bounce(x.g.sent[0], { status: '5.7.1' }); await x.rounds(2, MIN);
  assert.equal((await x.run()).messages[0].status, 'Bounced');
  assert.equal((await x.repo.suppressedEmails(false)).size, 0);
});

test('unsubscribe words are found only in what the person wrote', () => {
  for (const [s, b] of [['unsubscribe', ''], ['Re: x', 'UNSUBSCRIBE'], ['Re: x', 'pls opt out'], ['Re: x', 'Stop.'], ['Re: x', 'please stop emailing me'], ['Re: x', 'remove me']]) assert.ok(wantsOut(s, b), b);
  for (const [s, b] of [['Re: x', 'YES'], ['Re: x', 'I will not stop learning'], ['Re: x', 'Thanks! On Mon, Dec 28, 2026 at 10:00 Azisly <a@b.c> wrote: unsubscribe'], ['Re: x', '']]) assert.ok(!wantsOut(s, b), b);
});

test('mailbox changes: no switching or disconnecting while sending; another mailbox never continues a run', async t => {
  const x = await setup(t);
  await x.submit(); await x.start('test'); await x.worker.tick();
  await assert.rejects(x.mailbox.disconnect(x.user), /still sending/);
  x.g.email = 'second@azisly.internal'; await x.connect();
  assert.equal((await x.mailbox.status()).email, 'campaigns@azisly.internal');
  await x.service.setRunning(x.user, 'c1', (await x.run()).id, false);
  await x.connect();
  assert.equal((await x.mailbox.status()).email, 'second@azisly.internal');
  assert.equal((await x.service.view('c1')).approval.valid, false);   // approved for the other mailbox
  await x.service.setRunning(x.user, 'c1', (await x.run()).id, true); await x.rounds(4);
  assert.equal(x.g.sent.length, 1);
  await x.service.setRunning(x.user, 'c1', (await x.run()).id, false);
  await x.mailbox.disconnect(x.user);
  assert.deepEqual([await x.repo.getMailbox(), x.g.revoked.length], [null, 1]);
  await assert.rejects(x.start('test'), refused(409));
});

test('the daily limit holds for real emails', async t => {
  const x = await setup(t, { env: { DIRECT_PRODUCTION_SENDING: 'on', DIRECT_DAILY_CAP: '2' } }), r = await x.sent(4);
  assert.deepEqual([x.g.sent.length, r.counts.Pending], [2, 2]);
});

test('a Phase 1 database is upgraded: accounts and history stay, a withdrawn consent becomes an opt-out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'direct-up-')), file = join(dir, 'old.sqlite');
  try {
    const db = new DatabaseSync(file);
    db.exec(readFileSync(new URL('../server/db/schema.sql', import.meta.url), 'utf8'));
    db.exec(`insert into users values ('u', 'a@example.com', 'x', 1, 't');
      insert into consents (email, status, source, obtained_at, recorded_by, recorded_at) values ('p@example.com', 'Granted', 'college', 't', 'u', 't'), ('p@example.com', 'Withdrawn', 'candidate', 't', 'u', 't'), ('q@example.com', 'Granted', 'college', 't', 'u', 't')`);
    db.close();
    for (let i = 0; i < 2; i++) {                          // opening again changes nothing
      const repo = openSqlite(file);
      assert.deepEqual([...await repo.suppressedEmails(false)], [['p@example.com', 'Consent withdrawn']]);
      assert.ok((await repo.userByEmail('a@example.com')).isAdmin);
      await repo.close();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('gmail:setup copies the credentials without showing them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'direct-env-')), env = join(dir, '.env'), json = join(dir, 'client.json');
  const go = (...a) => { const r = spawnSync(process.execPath, [fileURLToPath(new URL('../server/setup-gmail.js', import.meta.url)), ...a], { env: { ...process.env, DIRECT_ENV_FILE: env }, encoding: 'utf8' }); return r.stdout + r.stderr; };
  try {
    writeFileSync(env, 'DIRECT_FROM_NAME=Azisly\nGOOGLE_CLIENT_ID=\nGOOGLE_CLIENT_SECRET=\n');
    writeFileSync(json, JSON.stringify({ web: { client_id: 'id-1.apps', client_secret: 'very-$&-secret'.replace('$&', 'x'), redirect_uris: [] } }));
    const out = go(json), text = readFileSync(env, 'utf8');
    assert.match(text, /^GOOGLE_CLIENT_SECRET=very-x-secret$/m);
    assert.match(text, /^DIRECT_FROM_NAME=Azisly$/m);
    const key = /^DIRECT_TOKEN_KEY=([\w-]{43})$/m.exec(text)[1];
    assert.ok(!out.includes('very-x-secret') && !out.includes(key));
    assert.match(out, /http:\/\/localhost:5190\/api\/google\/callback/);
    go();
    assert.ok(readFileSync(env, 'utf8').includes(key));    // an existing key is kept
    writeFileSync(json, JSON.stringify({ installed: {} }));
    assert.match(go(json), /Web application/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('attachments go through the upload address, and a refused size is a sure failure', async t => {
  const x = await setup(t, ON), c = readyCampaign('c1', INTERNAL.slice(0, 2)), pdf = Buffer.from('%PDF-1.4 fictional brochure');
  const v = await x.service.submit(x.user, 'c1', payload(c, { attachments: [{ name: 'Brochure.pdf', data: pdf.toString('base64') }] }));
  await x.repo.verifyMailbox(x.g.email, 'c1', x.user.id, x.clock().toISOString());
  await x.service.approve(x.user, 'c1', { approvalHash: v.approvalHash, count: 2, confirmed: true });
  x.g.onSend = m => (m.to === INTERNAL[1].email ? { error: [413, 'uploadTooLarge', 'Too large'] } : {});
  await x.start(); await x.rounds(5);
  const run = await x.run();
  assert.deepEqual(run.messages.map(m => m.status), ['Accepted', 'Failed']);
  assert.ok(x.g.calls.includes('POST /upload/messages/send'));
  assert.ok(x.g.sent[0].upload && x.g.sent[0].raw.includes('filename="Brochure.pdf"') && x.g.sent[0].raw.includes(pdf.toString('base64')));
  assert.ok(x.g.sent[0].headers.some(h => h.name === 'X-Azisly-Message'));
});
