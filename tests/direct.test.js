/* Direct Email rules: sending method lock, consent, eligibility, statuses, email building, settings. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ALL, readyCampaign } from './direct-helpers.js';
import {
  lockToDirect, releaseDirect, isDirect, recordExport, backToDraft, setCampaignType, canExport, canExportLive, methodName, updateCampaign, migrateCampaign,
} from '../src/domain/campaign.js';
import { buildRecipientRows } from '../src/domain/mergo.js';
import { MSG, canMove, checkConsentInput, consentProblem, eligibility, statusCounts } from '../src/domain/direct.js';
import { renderHtml, renderText } from '../src/domain/personalise.js';
import { createLocalCampaignStore } from '../src/services/campaigns/local.js';
import { buildEmail } from '../server/email/message.js';
import { readConfig } from '../server/config.js';
import { createFakeSender } from '../server/senders/fake.js';

const NOW = '2026-12-28T10:00:00.000Z', TODAY = '2026-12-28';
const live = c => recordExport(c, { id: 'e1', kind: 'live', at: NOW, file: 'x.xlsx', rows: buildRecipientRows(c).rows, excluded: [] });
const granted = { status: 'Granted', obtainedAt: '2026-11-01' };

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

test('consent input: evidence, date and confirmation are required', () => {
  const good = { source: 'placement', sourceName: 'Placement Cell', evidence: 'Letter 12', obtainedAt: '2026-11-01', confirmed: true };
  assert.deepEqual(checkConsentInput(good, TODAY).value, { source: 'placement', sourceName: 'Placement Cell', evidence: 'Letter 12', obtainedAt: '2026-11-01' });
  for (const [k, v] of [['source', 'friend'], ['source', '__proto__'], ['sourceName', ''], ['evidence', ' '], ['obtainedAt', ''], ['obtainedAt', '2026-02-31'], ['obtainedAt', '2026-12-29'], ['confirmed', false], ['confirmed', 'yes']]) {
    assert.ok(checkConsentInput({ ...good, [k]: v }, TODAY).error, `${k}=${v}`);
  }
  assert.ok(checkConsentInput(null, TODAY).error);
  assert.ok(checkConsentInput({ ...good, source: 'candidate', sourceName: '' }, TODAY).value);
});

test('consent record: missing, withdrawn and future ones do not allow an email', () => {
  assert.equal(consentProblem(granted, TODAY), '');
  assert.equal(consentProblem(null, TODAY), 'No consent recorded');
  assert.equal(consentProblem({ ...granted, status: 'Withdrawn' }, TODAY), 'Consent withdrawn');
  assert.ok(consentProblem({ ...granted, obtainedAt: '2027-01-01' }, TODAY));
});

test('eligibility gives one reason for everybody left out', () => {
  const p = ALL.slice(0, 7).map(c => ({ ...c }));
  p[1].email = 'not-an-email';
  p[2].email = p[0].email.toUpperCase();
  p[3].phone = p[0].phone;
  const consents = new Map(p.map(r => [r.email, granted]));
  consents.delete(p[6].email);
  const { eligible, excluded } = eligibility(p, { consents, suppressed: new Set([p[4].email]), alreadySent: new Set([p[5].email]), today: TODAY });
  assert.deepEqual(eligible.map(r => r.email), [p[0].email]);
  assert.deepEqual(excluded.map(e => e.reason), ['Invalid Mail ID', 'Duplicate Mail ID', 'Duplicate phone', 'Opted out', 'Already got this email in another campaign', 'No consent recorded']);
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

test('the email equals the preview, and Candidate values cannot add markup or headers', () => {
  const c = readyCampaign(), r = { ...c.recipients[0], college: '' };
  const m = buildEmail({ content: c, recipient: r, to: r.email, from: 'Azisly <a@example.com>', key: 'k1' });
  assert.equal(m.subject, renderText(c.subject, r, c.fallbacks).text);
  assert.equal(m.html, renderHtml(c.bodyHtml, r, c.fallbacks).html);
  assert.ok(m.text.includes('your college') && !m.text.includes('{{') && !/<[a-z]/i.test(m.text));
  assert.deepEqual(m.headers, {});
  const evil = buildEmail({ content: c, recipient: { ...r, name: 'A\r\nBcc: x@example.com', college: '<script>1</script>' }, to: r.email, from: 'a@example.com', key: 'k' });
  assert.ok(!/[\r\n]/.test(evil.subject));
  assert.ok(!evil.html.includes('<script'));
  assert.throws(() => buildEmail({ content: { ...c, subject: '{{Phone}}' }, recipient: r, to: r.email, from: 'a', key: 'k' }), /Unsupported variable/);
  assert.equal(buildEmail({ content: c, recipient: r, to: r.email, from: 'a', key: 'k', unsubscribeUrl: 'https://example.com/u' }).headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

test('settings: production sending and real providers cannot be turned on; at most 3 test recipients', () => {
  const d = readConfig({});
  assert.deepEqual([d.provider, d.productionSending, d.testRecipients.length], ['fake', false, 0]);
  assert.throws(() => readConfig({ DIRECT_PRODUCTION_SENDING: 'on' }), /must be off/);
  assert.throws(() => readConfig({ DIRECT_PROVIDER: 'gmail' }), /not available/);
  assert.equal(readConfig({ DIRECT_TEST_RECIPIENTS: 'a@example.com, B@example.com\nc@example.com a@example.com' }).testRecipients.length, 3);
  assert.throws(() => readConfig({ DIRECT_TEST_RECIPIENTS: 'a@example.com,b@example.com,c@example.com,d@example.com' }), /at most 3/);
  assert.throws(() => readConfig({ DIRECT_TEST_RECIPIENTS: 'nope' }), /invalid/);
  assert.throws(() => readConfig({ DIRECT_DAILY_CAP: '0' }), /DIRECT_DAILY_CAP/);
});

test('the server has no code that can contact another computer', () => {
  const files = readdirSync(new URL('../server/', import.meta.url), { recursive: true }).filter(f => f.endsWith('.js'));
  assert.ok(files.length >= 10);
  for (const f of files) {
    const s = readFileSync(new URL(`../server/${f.replaceAll('\\', '/')}`, import.meta.url), 'utf8');
    assert.ok(!/\bfetch\s*\(|from '(node:)?(https?|http2|net|tls|dgram|dns|child_process)'|nodemailer|googleapis/.test(s), f);
  }
  assert.equal(createFakeSender().simulated, true);
});
