import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCampaign, updateCampaign, applyTemplate, removeRecipient, restoreRecipients, validateCampaign,
  markReady, backToDraft, isLocked, snapshotRecipient, STATUS, DEFAULT_FALLBACKS, displayName,
} from '../src/domain/campaign.js';
import { TEMPLATES, templateById } from '../src/domain/templates.js';
import { analyseContent, renderText } from '../src/domain/personalise.js';
import { createLocalCampaignStore } from '../src/services/campaigns/local.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const T = '2026-12-24T10:00:00.000Z', T2 = '2026-12-24T11:00:00.000Z';
const fresh = (cands = ALL.slice(0, 10)) => createCampaign({ id: 'c1', now: T, candidates: cands, filters: { courses: ['BTech'], years: [2026], q: '' } });
const complete = () => applyTemplate(updateCampaign(fresh(), { name: 'December outreach' }, T), TEMPLATES[0], T);
const item = (v, id) => v.items.find(i => i.id === id);
function fakeStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

test('a new campaign is a Draft with a recipient snapshot and the filters used', () => {
  const c = fresh();
  assert.equal(c.status, STATUS.DRAFT);
  assert.equal(c.recipients.length, 10);
  assert.deepEqual(Object.keys(c.recipients[0]).sort(), ['candidateId', 'college', 'course', 'email', 'name', 'passing_year', 'phone']);
  assert.deepEqual(c.audience.filters, { courses: ['BTech'], years: [2026], q: '' });
  assert.deepEqual(c.fallbacks, DEFAULT_FALLBACKS);
  assert.equal(displayName(c), 'Untitled campaign');
});

test('duplicate recipients are dropped at creation (same Mail ID or phone)', () => {
  const a = ALL[0];
  const c = fresh([a, { ...a, id: 'x1', phone: '9111111111' }, { ...ALL[1], id: 'x2', phone: a.phone, email: 'other@example.com' }, ALL[1]]);
  assert.deepEqual(c.recipients.map(r => r.candidateId), [a.id, ALL[1].id]);
});

test('the snapshot does not change when the Candidate changes', () => {
  const cand = { ...ALL[0] };
  const c = fresh([cand]);
  cand.name = 'Changed';
  cand.college = 'Changed';
  assert.equal(c.recipients[0].name, ALL[0].name);
  assert.deepEqual(snapshotRecipient({ ...ALL[0], email: ' X@Example.com ' }).email, 'x@example.com');
});

test('remove and restore recipients without creating duplicates', () => {
  let c = fresh();
  const id = c.recipients[3].candidateId;
  c = removeRecipient(c, id, T2);
  assert.equal(c.recipients.length, 9);
  assert.equal(c.removed.length, 1);
  assert.equal(c.updatedAt, T2);
  assert.equal(removeRecipient(c, 'nope', T2), c, 'unknown id: unchanged');
  c = restoreRecipients(c, T2);
  assert.equal(c.recipients.length, 10);
  assert.equal(c.removed.length, 0);
  const dup = { ...c, removed: [c.recipients[0]] };
  assert.equal(restoreRecipients(dup, T2).recipients.length, 10, 'an already-present recipient is not added twice');
});

test('templates load as copies; editing the campaign leaves the template unchanged', () => {
  const before = JSON.stringify(TEMPLATES);
  let c = applyTemplate(fresh(), templateById('career-opportunity'), T);
  assert.equal(c.templateId, 'career-opportunity');
  assert.equal(c.subject, TEMPLATES[1].subject);
  c = updateCampaign(c, { subject: c.subject + ' (edited)', bodyHtml: c.bodyHtml + '<p>Extra line</p>' }, T2);
  assert.match(c.subject, /\(edited\)$/);
  assert.match(c.bodyHtml, /Extra line/);
  assert.equal(JSON.stringify(TEMPLATES), before);
});

test('all three starter templates use only supported variables and pass the checklist', () => {
  assert.deepEqual(TEMPLATES.map(t => t.name), ['Programme introduction', 'Career opportunity', 'Programme invitation']);
  for (const t of TEMPLATES) assert.doesNotMatch(`${t.subject} ${t.bodyHtml}`, /limited|reserved|your (place|seat|spot)|last chance|hurry|only \d+/i, `${t.name} makes no scarcity claim`);
  for (const t of TEMPLATES) {
    const a = analyseContent(t);
    assert.deepEqual(a.unsupported, [], t.id);
    assert.deepEqual(a.split, [], t.id);
    assert.deepEqual(a.syntax, [], t.id);
    assert.ok(a.used.has('Name'), t.id);
    const c = applyTemplate(updateCampaign(fresh(), { name: 'x' }, T), t, T);
    const v = validateCampaign(c);
    assert.equal(v.errors, 0, `${t.id}: ${JSON.stringify(v.items.filter(i => i.level === 'error'))}`);
  }
});

test('body is sanitised on every update', () => {
  const c = updateCampaign(fresh(), { bodyHtml: '<p onclick="x()">Hi {{Name}}<script>alert(1)</script><img src=x onerror=alert(1)></p>' }, T);
  assert.equal(c.bodyHtml, '<p>Hi {{Name}}</p>');
  assert.equal(updateCampaign(fresh(), { subject: 'Line1\nLine2' }, T).subject, 'Line1 Line2');
});

test('checklist: an empty campaign has errors and cannot be Ready', () => {
  const v = validateCampaign(fresh());
  assert.equal(v.ready, false);
  for (const id of ['name', 'subject', 'body']) assert.equal(item(v, id).level, 'error', id);
  assert.throws(() => markReady(fresh(), T), /Fix \d+ checklist error/);
});

test('checklist: a complete campaign is ready', () => {
  const v = validateCampaign(complete());
  assert.equal(v.errors, 0);
  assert.equal(v.ready, true);
});

test('checklist: unsupported, broken and split variables are errors', () => {
  const c = updateCampaign(complete(), { subject: 'Hi {{name}}', bodyHtml: '<p>{{Name}} {Course} {{<b>College</b>}} {{Passing Year}</p>' }, T2);
  const v = validateCampaign(c);
  assert.match(item(v, 'variables').detail, /\{\{name\}\} is not supported \(did you mean \{\{Name\}\}\?\)/);
  assert.equal(item(v, 'syntax').level, 'error');
  assert.match(item(v, 'syntax').detail, /single braces/);
  assert.match(item(v, 'syntax').detail, /unmatched braces/);
  assert.match(item(v, 'syntax').detail, /\{\{College\}\} has formatting inside it/);
  assert.equal(v.ready, false);
});

test('checklist: missing College is a warning without fallback, ok with fallback', () => {
  const withBlank = ALL.filter(c => !c.college).slice(0, 2).concat(ALL.filter(c => c.college).slice(0, 3));
  let c = applyTemplate(updateCampaign(fresh(withBlank), { name: 'x' }, T), TEMPLATES[0], T);
  let v = validateCampaign(c);
  assert.equal(item(v, 'optional-College').level, 'ok');
  assert.match(item(v, 'optional-College').detail, /2 recipients will see "your college"/);
  c = updateCampaign(c, { fallbacks: { College: '' } }, T2);
  v = validateCampaign(c);
  assert.equal(item(v, 'optional-College').level, 'warn');
  assert.equal(v.ready, true, 'a warning does not block Ready');
  const r = renderText('at {{College}}.', c.recipients[0], c.fallbacks);
  assert.equal(r.text, 'at .');
});

test('checklist: missing required values, invalid Mail IDs and duplicates are errors', () => {
  const c = complete();
  const broken = { ...c, recipients: [...c.recipients.slice(0, 2), { ...c.recipients[2], name: '' }, { ...c.recipients[3], email: 'NOT-AN-EMAIL' }, { ...c.recipients[4], candidateId: 'z' }, { ...c.recipients[4] }] };
  const v = validateCampaign(broken);
  assert.match(item(v, 'required').detail, /1 recipient has no Name/);
  assert.equal(item(v, 'mailids').level, 'error');
  assert.equal(item(v, 'duplicates').level, 'error');
});

test('checklist: no recipients, no variables, long subject', () => {
  const c = { ...complete(), recipients: [] };
  assert.equal(item(validateCampaign(c), 'recipients').level, 'error');
  const plain = updateCampaign(complete(), { subject: 'Hello', bodyHtml: '<p>Same for everyone</p>' }, T2);
  assert.equal(item(validateCampaign(plain), 'personalised').level, 'warn');
  assert.equal(item(validateCampaign(updateCampaign(complete(), { subject: 'x'.repeat(100) }, T2)), 'subject').level, 'warn');
  assert.equal(item(validateCampaign(updateCampaign(complete(), { subject: 'x'.repeat(151) }, T2)), 'subject').level, 'error');
});

test('Ready locks the campaign; Back to Draft unlocks it', () => {
  const r = markReady(complete(), T2);
  assert.equal(r.status, STATUS.READY);
  assert.equal(r.readyAt, T2);
  assert.ok(isLocked(r));
  assert.throws(() => updateCampaign(r, { name: 'x' }, T2), /Move it back to Draft/);
  assert.throws(() => removeRecipient(r, r.recipients[0].candidateId, T2), /Move it back to Draft/);
  assert.throws(() => markReady(r, T2), /Only a Draft/);
  const d = backToDraft(r, T2);
  assert.equal(d.status, STATUS.DRAFT);
  assert.equal(d.readyAt, null);
  assert.throws(() => backToDraft(d, T2), /Only a Ready/);
});

test('campaign store: drafts persist across instances, newest first, and keep their snapshot', async () => {
  const storage = fakeStorage();
  const s1 = createLocalCampaignStore(storage);
  const a = complete();
  const b = { ...fresh(ALL.slice(20, 25)), id: 'c2', updatedAt: T2 };
  await s1.save(a);
  await s1.save(b);
  const s2 = createLocalCampaignStore(storage);
  assert.deepEqual((await s2.list()).map(c => c.id), ['c2', 'c1']);
  const got = await s2.get('c1');
  assert.deepEqual(got, JSON.parse(JSON.stringify(a)));
  assert.equal(got.recipients.length, 10);
  await s2.save({ ...got, name: 'Renamed', updatedAt: '2026-12-25T00:00:00.000Z' });
  assert.equal((await s2.list())[0].name, 'Renamed');
  assert.equal((await s2.list()).length, 2, 'save replaces by id');
  await s2.remove('c2');
  assert.equal(await s2.get('c2'), null);
  await assert.rejects(s2.save({}), /needs an id/);
  storage.setItem('azislyCampaigns.campaigns.v1', 'broken');
  assert.deepEqual(await s2.list(), []);
});
