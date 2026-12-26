/* Campaign types and migration, storage safety, opt-out enforcement and the demo workspace. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TYPE, STATUS, createCampaign, updateCampaign, applyTemplate, markReady, recordExport, migrateCampaign, setCampaignType, canExport, canExportLive } from '../src/domain/campaign.js';
import { buildTestRows, buildRecipientRows, readResultSheet, reconcileResults, bestExportFor } from '../src/domain/mergo.js';
import { overview } from '../src/domain/history.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { createLocalCampaignStore, CAMPAIGNS_KEY } from '../src/services/campaigns/local.js';
import { createLocalCandidateStore, STORAGE_KEY } from '../src/services/candidates/local.js';
import { createLocalOptOutStore, OPTOUT_KEY } from '../src/services/optouts/local.js';
import { storageUsage, STORAGE_LIMIT } from '../src/services/storage.js';
import { readWorkbook, readResultWorkbook } from '../src/services/excel.js';
import { analyseImport } from '../src/domain/importer.js';
import { demoWorkspace, LIVE_TEST_INBOXES, DEMO_OPT_OUT } from '../src/data/demo.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const T = '2026-12-24T10:00:00.000Z';
function fakeStorage(quota = Infinity) {
  const m = new Map();
  return {
    get length() { return m.size; }, key: i => [...m.keys()][i],
    getItem: k => (m.has(k) ? m.get(k) : null), removeItem: k => { m.delete(k); },
    setItem: (k, v) => {
      let n = String(v).length; for (const [a, b] of m) if (a !== k) n += b.length;
      if (n > quota) { const e = new Error('exceeded the quota'); e.name = 'QuotaExceededError'; throw e; }
      m.set(k, String(v));
    },
  };
}
const ready = (id = 'c', type) => markReady(applyTemplate(updateCampaign(createCampaign({ id, now: T, candidates: ALL.slice(0, 4), type }), { name: id }, T), TEMPLATES[0], T), T);
const exp = (c, kind) => recordExport(c, { id: kind, kind, at: T, file: 'f.xlsx', rows: buildRecipientRows(c).rows, excluded: [] });
const old = (c, extra = {}) => { const { type, ...rest } = c; return { ...rest, ...extra }; };

test('new campaigns have an explicit type, Production by default', () => {
  assert.equal(createCampaign({ id: 'a', now: T }).type, TYPE.PRODUCTION);
  assert.equal(createCampaign({ id: 'a', now: T, type: TYPE.TEST }).type, TYPE.TEST);
  assert.throws(() => setCampaignType(ready(), 'Other', T), /Unknown campaign type/);
});

test('a Test campaign can make test sheets but never the recipient spreadsheet', () => {
  const c = ready('t', TYPE.TEST);
  assert.equal(canExport(c), true);
  assert.equal(canExportLive(c), false);
  assert.throws(() => exp(c, 'live'), /only make test spreadsheets/);
  assert.equal(exp(c, 'test').status, STATUS.READY);
  assert.equal(exp(setCampaignType(c, TYPE.PRODUCTION, T), 'live').status, STATUS.EXPORTED);
});

test('migration: type from the earlier choice, else from the kind of sheets made', () => {
  const type = c => migrateCampaign(c).type;
  assert.equal(type(old(ready())), TYPE.PRODUCTION);
  assert.equal(type(old(exp(ready(), 'test'))), TYPE.TEST);
  assert.equal(type(old(exp(exp(ready(), 'test'), 'live'))), TYPE.PRODUCTION);
  assert.equal(type(old(exp(ready(), 'live'), { isTest: true })), TYPE.TEST);
  assert.equal(type(old(exp(ready(), 'test'), { isTest: false })), TYPE.PRODUCTION);
});

test('migration through the store keeps every other field, and is saved with the next save', async () => {
  const s = fakeStorage(), before = [old(exp(ready('a'), 'live')), old(exp(ready('b'), 'test'), { isTest: false }), old(ready('c'), { extra: { kept: 1 } })];
  s.setItem(CAMPAIGNS_KEY, JSON.stringify(before));
  const store = createLocalCampaignStore(s);
  for (const b of before) {
    const { type, ...after } = await store.get(b.id), { isTest, ...rest } = b;
    assert.ok(Object.values(TYPE).includes(type));
    assert.deepEqual(after, rest);
  }
  assert.equal(s.getItem(CAMPAIGNS_KEY), JSON.stringify(before), 'reading does not write');
  await store.save(await store.get('c'));
  const saved = JSON.parse(s.getItem(CAMPAIGNS_KEY));
  assert.equal(saved.length, 3);
  assert.ok(saved.every(c => c.type && !('isTest' in c)));
});

test('unreadable data is kept aside, never overwritten', async () => {
  const s = fakeStorage();
  s.setItem(CAMPAIGNS_KEY, '[{"id":"lost"');
  s.setItem(STORAGE_KEY, '{"not":"a list"}');
  await createLocalCampaignStore(s).save(ready('new'));
  await createLocalCandidateStore(s).addMany(ALL.slice(0, 1));
  assert.equal(s.getItem(`${CAMPAIGNS_KEY}.unreadable`), '[{"id":"lost"');
  assert.equal(s.getItem(`${STORAGE_KEY}.unreadable`), '{"not":"a list"}');
  assert.equal((await createLocalCampaignStore(s).list()).length, 1);
});

test('an unreadable opt-out list stops exports instead of reading as empty', async () => {
  const s = fakeStorage(), o = createLocalOptOutStore(s);
  assert.equal((await o.emails()).size, 0);
  s.setItem(OPTOUT_KEY, '[{"email":');
  await assert.rejects(o.emails(), /exports are blocked/);
  await o.add(['a@example.com']);
  assert.deepEqual([...await o.emails()], ['a@example.com']);
});

test('full storage: a clear error, and the saved data stays as it was', async () => {
  const s = fakeStorage(6000), store = createLocalCampaignStore(s);
  await store.save(ready('a'));
  const before = s.getItem(CAMPAIGNS_KEY);
  await assert.rejects(async () => { for (let i = 0; i < 9; i++) await store.save(ready(`x${i}`)); }, /Browser storage is full/);
  assert.ok(s.getItem(CAMPAIGNS_KEY).includes(before.slice(1, -1)));
  await assert.rejects(createLocalOptOutStore(s).add(Array.from({ length: 200 }, (_, i) => `p${i}@example.com`)), /opt-out list was not saved/);
});

test('storage usage', () => {
  const s = fakeStorage();
  s.setItem('k', 'a'.repeat(STORAGE_LIMIT / 2));
  assert.equal(storageUsage(s).percent, 50);
});

test('an opted-out address is refused in a test sheet too', () => {
  assert.match(buildTestRows(ready(), 'qa1@example.org QA2@example.org', ['qa2@example.org']).error, /opt-out list: qa2@example.org/);
  assert.equal(buildTestRows(ready(), 'qa1@example.org', ['qa2@example.org']).rows.length, 1);
});

test('demo workspace: only fictional people, no invented results', () => {
  const d = demoWorkspace();
  const emails = JSON.stringify(d).match(/[\w.+-]+@[\w.-]+\.[a-z]+/gi);
  assert.ok(emails.length > 50 && emails.every(e => e.endsWith('@example.com')));
  const prod = d.campaigns.filter(c => c.type === TYPE.PRODUCTION);
  assert.ok(prod.every(c => c.exports.every(e => !e.results) && /never sent/.test(c.note)));
  assert.deepEqual(overview(d.campaigns), { total: 3, draft: 1, ready: 1, exported: 1, sent: 0, tests: 1 });
  assert.deepEqual(prod.find(c => c.status === STATUS.EXPORTED).exports[0].excluded, [{ email: DEMO_OPT_OUT.email, reason: 'Opted out' }]);
});

test('demo workspace: the live test matches docs/LIVE-TEST.md', () => {
  const t = demoWorkspace().campaigns.find(c => c.type === TYPE.TEST), e = t.exports[0];
  assert.deepEqual(e.rows.map(r => [r.Email, r.Name, r.Course, r['Passing Year'], r.College]), [
    [LIVE_TEST_INBOXES[0], 'Aarav Sharma', 'BTech', '2025', 'Northfield Institute of Technology'],
    [LIVE_TEST_INBOXES[1], 'Kabir Iyer', 'PGDM', '2026', 'your college'],
    [LIVE_TEST_INBOXES[2], 'Ananya Joshi', 'MBA', '2025', 'Lakeview College of Commerce'],
  ]);
  assert.deepEqual(e.results.statusCounts, { SENT: 3 });
  assert.ok(e.results.matched.every(m => m.mergeDate === ''));
  assert.match(t.note, /1 in Spam/);
});

test('demo files give the outcomes the demo script states', () => {
  const file = f => { const b = readFileSync(new URL(`../demo/${f}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const up = readWorkbook(file('Demo_candidates_upload.xlsx'));
  const { summary } = analyseImport(up.aoa, ALL, { startRow: up.startRow, currentYear: 2026 });
  assert.deepEqual([summary.total, summary.imported, summary.fix, summary.dup], [14, 6, 6, 2]);
  const t = demoWorkspace().campaigns.find(c => c.type === TYPE.TEST);
  const wb = readResultWorkbook(file('Mergo_live_test_result_redacted.xlsx')), sheet = readResultSheet(wb.aoa, wb.startRow);
  assert.equal(bestExportFor(sheet, t.exports).id, 'demo-live-test-1');
  assert.deepEqual(reconcileResults(sheet, t.exports[0].rows).statusCounts, { SENT: 3 });
});
