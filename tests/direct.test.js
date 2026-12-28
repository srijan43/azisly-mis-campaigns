/* Direct Email rules: sending method lock, eligibility, statuses, email building, settings. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ALL, readyCampaign } from './direct-helpers.js';
import {
  lockToDirect, releaseDirect, isDirect, recordExport, backToDraft, setCampaignType, canExport, canExportLive, methodName, updateCampaign, migrateCampaign,
} from '../src/domain/campaign.js';
import { buildRecipientRows } from '../src/domain/mergo.js';
import { MSG, canMove, eligibility, isExampleAddress, statusCounts } from '../src/domain/direct.js';
import { renderHtml, renderText } from '../src/domain/personalise.js';
import { createLocalCampaignStore } from '../src/services/campaigns/local.js';
import { buildEmail } from '../server/email/message.js';
import { toMime } from '../server/email/mime.js';
import { GOOGLE } from '../server/google/mailbox.js';
import { readConfig } from '../server/config.js';
import { createFakeSender } from '../server/senders/fake.js';

const NOW = '2026-12-28T10:00:00.000Z';
const live = c => recordExport(c, { id: 'e1', kind: 'live', at: NOW, file: 'x.xlsx', rows: buildRecipientRows(c).rows, excluded: [] });

test('a campaign uses Mergo or Direct Email, never both', () => {
  const ready = readyCampaign();
  assert.equal(methodName(ready), 'Not chosen yet');
  const d = lockToDirect(ready, NOW);
  assert.ok(isDirect(d));
  assert.equal(methodName(d), 'Direct Email');
  assert.equal(canExport(d), false);
  assert.equal(canExportLive(d), false);
  assert.throws(() => live(d), /Direct Email/);
  assert.throws(() => recordExport(d, { id: 't', kind: 'test', at: NOW, rows: [] }), /Direct Email/);
  const exported = live(ready);
  assert.equal(methodName(exported), 'Mergo');
  assert.throws(() => lockToDirect(exported, NOW), /already downloaded for Mergo/);
});

test('a campaign in Direct Email is locked until withdrawn; then Mergo works again', () => {
  const d = lockToDirect(readyCampaign(), NOW);
  assert.throws(() => backToDraft(d, NOW), /Direct Email/);
  assert.throws(() => setCampaignType(d, 'Test', NOW), /Direct Email/);
  assert.throws(() => updateCampaign(d, { name: 'x' }, NOW));
  const back = releaseDirect(d, NOW);
  assert.equal('channel' in back, false);
  assert.equal(live(back).status, 'Exported');
  assert.equal(backToDraft(back, NOW).status, 'Draft');
});

test('only a Ready campaign can use Direct Email, and older campaigns need no change', () => {
  const draft = backToDraft(readyCampaign(), NOW);
  assert.throws(() => lockToDirect(draft, NOW), /Ready/);
  assert.equal(migrateCampaign(draft), draft);
  assert.equal(isDirect(draft), false);
});

test('the store refuses an old copy that would use both methods', async () => {
  const m = new Map(), storage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const store = createLocalCampaignStore(storage), ready = readyCampaign();
  await store.save(lockToDirect(ready, NOW));
  await assert.rejects(store.save(live(ready)), /other sending method/);
  await store.save(ready);                                // withdrawn
  await store.save(live(ready));
  await assert.rejects(store.save(lockToDirect(ready, NOW)), /other sending method/);
});

test('eligibility gives one reason for everybody left out', () => {
  const p = ALL.slice(0, 8).map(c => ({ ...c, email: c.email.replace('example.com', 'mail.internal') }));
  p[1].email = 'not-an-email';
  p[2].email = p[0].email.toUpperCase();
  p[3].phone = p[0].phone;
  p[7].email = 'someone@example.com';
  const rules = { suppressed: new Map([[p[4].email, 'Opt-out list'], [p[6].email, 'Bounced']]), alreadySent: new Set([p[5].email]) };
  const { eligible, excluded } = eligibility(p, { ...rules, real: true });
  assert.deepEqual(eligible.map(r => r.email), [p[0].email]);
  assert.deepEqual(excluded.map(e => e.reason), ['Invalid Mail ID', 'Duplicate Mail ID', 'Duplicate phone', 'Opted out', 'Already got this email in another campaign', 'Address bounced before', 'Example address, cannot receive email']);
  assert.equal(eligibility(p, rules).eligible.length, 2);  // the fake sender may use example addresses
  for (const e of ['a@example.com', 'a@x.example.org', 'a@b.test', 'a@b.invalid']) assert.ok(isExampleAddress(e), e);
  for (const e of ['a@example.co', 'a@myexample.com', 'a@azisly.ai', 'a@example.com.in']) assert.ok(!isExampleAddress(e), e);
});

test('statuses: Unknown and finished emails can never be sent again', () => {
  for (const from of Object.values(MSG)) {
    assert.equal(canMove(from, MSG.SENDING), from === MSG.PENDING, `${from} to Sending`);
    assert.equal(canMove(from, MSG.PENDING), from === MSG.SENDING, `${from} to Pending`);
  }
  for (const to of [MSG.BOUNCED, MSG.REPLIED, MSG.UNSUBSCRIBED]) assert.ok(canMove(MSG.ACCEPTED, to));
  assert.equal(canMove('nonsense', MSG.SENDING), false);
  const n = statusCounts([{ status: 'Accepted' }, { status: 'Accepted' }, { status: 'Failed' }]);
  assert.deepEqual([Object.keys(n).length, n.Accepted, n.Failed, n.Pending], [8, 2, 1, 0]);
});

const build = (c, r, extra = {}) => buildEmail({ content: c, recipient: r, to: r.email, fromName: 'Azisly', mailbox: 'team@azisly.internal', key: 'k1', ...extra });

test('the email equals the preview plus an Unsubscribe link, and Candidate values cannot add markup or headers', () => {
  const c = readyCampaign(), r = { ...c.recipients[0], college: '' }, m = build(c, r);
  assert.equal(m.subject, renderText(c.subject, r, c.fallbacks).text);
  assert.ok(m.html.startsWith(renderHtml(c.bodyHtml, r, c.fallbacks).html));
  assert.ok(m.html.endsWith('<a href="mailto:team@azisly.internal?subject=unsubscribe%20k1">Unsubscribe</a></p>'));
  assert.ok(m.text.includes('your college') && !m.text.includes('{{') && !/<[a-z]/i.test(m.text));
  assert.deepEqual(m.headers, { 'List-Unsubscribe': '<mailto:team@azisly.internal?subject=unsubscribe%20k1>' });
  const evil = build(c, { ...r, name: 'A\r\nBcc: x@example.com', college: '<script>1</script>' });
  assert.ok(!/[\r\n]/.test(evil.subject));
  assert.ok(!evil.html.includes('<script'));
  assert.throws(() => build({ ...c, subject: '{{Phone}}' }, r), /Unsupported variable/);
});

test('MIME: UTF-8 subject, name and body arrive unchanged, and lines stay short', () => {
  const c = readyCampaign(), long = 'नमस्ते 🎓 '.repeat(12).trim();
  const mail = build({ ...c, subject: long, bodyHtml: '<p>Hi {{Name}} – ₹ 🎓</p>' }, c.recipients[0], { fromName: 'आज़िस्ली' }), raw = toMime(mail);
  const decode = v => v.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => Buffer.from(b, 'base64').toString());
  const head = raw.slice(0, raw.indexOf('\r\n\r\n')), get = k => decode(new RegExp(`^${k}: ((?:.|\\r\\n )*)`, 'm').exec(head)[1]);
  assert.equal(get('Subject'), long);
  assert.equal(get('From'), 'आज़िस्ली <team@azisly.internal>');
  assert.equal(get('X-Azisly-Message'), 'k1');
  const bodies = [...raw.matchAll(/base64\r\n\r\n([\s\S]*?)\r\n--/g)].map(m => Buffer.from(m[1], 'base64').toString());
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every(b => b.includes('– ₹ 🎓')));
  assert.ok(raw.split('\r\n').every(l => l.length <= 200 && !l.includes('\n')) && /^[\x00-\x7f]*$/.test(raw));
  assert.throws(() => toMime({ ...mail, to: 'a@b.internal\r\nBcc: c@d.internal' }), /Invalid To/);
});

test('settings: production sending is off unless turned on; tests need real addresses; at most 3', () => {
  const d = readConfig({});
  assert.deepEqual([d.provider, d.productionSending, d.testRecipients.length, d.batch, d.tickMs, d.dailyCap], ['gmail', false, 0, 1, 3000, 200]);
  assert.equal(readConfig({ DIRECT_PRODUCTION_SENDING: 'on' }).productionSending, true);
  assert.throws(() => readConfig({ DIRECT_PRODUCTION_SENDING: 'true' }), /on or off/);
  assert.throws(() => readConfig({ DIRECT_PRODUCTION_SENDING: 'on', DIRECT_PROVIDER: 'fake' }), /must be off/);
  assert.throws(() => readConfig({ DIRECT_PROVIDER: 'other' }), /gmail/);
  assert.equal(readConfig({ DIRECT_TEST_RECIPIENTS: 'a@x.internal, B@x.internal\nc@x.internal a@x.internal' }).testRecipients.length, 3);
  assert.throws(() => readConfig({ DIRECT_TEST_RECIPIENTS: 'a@x.internal,b@x.internal,c@x.internal,d@x.internal' }), /at most 3/);
  assert.throws(() => readConfig({ DIRECT_TEST_RECIPIENTS: 'a@example.com' }), /example addresses/);
  assert.throws(() => readConfig({ DIRECT_TEST_RECIPIENTS: 'nope' }), /invalid/);
  assert.throws(() => readConfig({ DIRECT_DAILY_CAP: '0' }), /DIRECT_DAILY_CAP/);
  assert.throws(() => readConfig({ DIRECT_PER_MINUTE: '60' }), /DIRECT_PER_MINUTE/);
  assert.throws(() => readConfig({ GOOGLE_WORKSPACE_DOMAIN: 'gmail.com' }), /Workspace domain/);
  assert.throws(() => readConfig({ DIRECT_TOKEN_KEY: 'short' }), /gmail:setup/);
});

test('only mailbox.js can contact another computer, and only Google', () => {
  const files = readdirSync(new URL('../server/', import.meta.url), { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.js'));
  assert.ok(files.length >= 15);
  for (const f of files) {
    const s = readFileSync(new URL(`../server/${f}`, import.meta.url), 'utf8');
    assert.ok(!/from '(node:)?(https?|http2|net|tls|dgram|dns|child_process)'|nodemailer/.test(s), f);
    if (f !== 'google/mailbox.js') assert.ok(!/\bfetch\s*\(|https:\/\//.test(s), f);
  }
  assert.ok(Object.values(GOOGLE).every(u => /^https:\/\/(accounts\.google|oauth2\.googleapis|gmail\.googleapis)\.com\//.test(u)));
  assert.equal(createFakeSender().simulated, true);
});
