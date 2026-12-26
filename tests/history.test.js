import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RESULT, testInfo, mergoOutcomes, statusBreakdown, resultStatus, overview, historyRow,
  filterHistory, sortHistory, recipientOutcomes, changedSinceTest,
} from '../src/domain/history.js';
import { createCampaign, updateCampaign, applyTemplate, markReady, backToDraft, recordExport, attachResults, setTestCampaign } from '../src/domain/campaign.js';
import { buildRecipientRows, buildTestRows, reconcileResults } from '../src/domain/mergo.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const at = h => `2026-12-24T${String(h).padStart(2, '0')}:00:00.000Z`;
const draft = (id, n = 4, name = id, h = 1) => applyTemplate(updateCampaign(createCampaign({ id, now: at(h), candidates: ALL.slice(0, n) }), { name }, at(h)), TEMPLATES[0], at(h));
const ready = (...a) => markReady(draft(...a), at(2));
const live = (c, id = 'L1', h = 3, opt = []) => { const { rows, excluded } = buildRecipientRows(c, opt); return recordExport(c, { id, kind: 'live', at: at(h), file: `${id}.xlsx`, rows, excluded }); };
const testSheet = (c, id = 'T1', h = 3) => recordExport(c, { id, kind: 'test', at: at(h), file: `${id}.xlsx`, rows: buildTestRows(c, 'qa1@example.org qa2@example.org').rows, excluded: [] });
/** statuses: one per exported row, in order; undefined leaves the row out of Mergo's file. */
function results(c, exportId, statuses, h = 5) {
  const ex = c.exports.find(e => e.id === exportId);
  const body = ex.rows.map((r, i) => ({ n: i + 2, cells: [r.Email, statuses[i]] })).filter(x => x.cells[1] !== undefined);
  return attachResults(c, exportId, { importedAt: at(h), file: 'r.xlsx', ...reconcileResults({ cols: { email: 0, status: 1, date: -1 }, body }, ex.rows) });
}

test('overview counts campaigns by status and recipients Mergo reported as SENT', () => {
  const o = overview([draft('a'), draft('b'), ready('c'), live(ready('d')), results(live(ready('e')), 'L1', ['SENT', 'SENT', 'SENT', 'SENT'])]);
  assert.deepEqual(o, { total: 5, draft: 2, ready: 1, exported: 2, sent: 4, tests: 0 });
  assert.deepEqual(overview([]), { total: 0, draft: 0, ready: 0, exported: 0, sent: 0, tests: 0 });
});

test('exporting alone never counts as SENT', () => assert.equal(overview([live(ready('a'))]).sent, 0));

test('only the exact value SENT is counted; other values are listed as written', () => {
  const c = results(live(ready('a')), 'L1', ['SENT', 'Sent', 'BOUNCED', '']);
  assert.equal(overview([c]).sent, 1);
  const b = statusBreakdown(c.exports);
  assert.deepEqual(b.statuses, [{ status: 'BOUNCED', count: 1 }, { status: 'SENT', count: 1 }, { status: 'Sent', count: 1 }].sort((x, y) => x.status.localeCompare(y.status)));
  assert.equal(b.blank, 1);
  assert.equal(b.statuses.reduce((n, s) => n + s.count, 0) + b.blank + b.noResult, b.total);
});

test('a campaign with only test sheets is a test and is left out of every number', () => {
  const c = results(testSheet(ready('live-test')), 'T1', ['SENT', 'SENT']);
  assert.deepEqual(testInfo(c), { isTest: true, reason: 'auto' });
  assert.deepEqual(overview([c]), { total: 0, draft: 0, ready: 0, exported: 0, sent: 0, tests: 1 });
  assert.equal(historyRow(c).result, RESULT.DONE);
});

test('test results in a production campaign never reach its SENT count or breakdown', () => {
  let c = live(testSheet(ready('a')), 'L1', 4);
  c = results(c, 'T1', ['SENT', 'SENT']);
  assert.equal(testInfo(c).isTest, false);
  assert.deepEqual(overview([c]), { total: 1, draft: 0, ready: 0, exported: 1, sent: 0, tests: 0 });
  assert.equal(historyRow(c).result, RESULT.WAITING);
  assert.ok(recipientOutcomes(c).every(r => r.exported && r.status === null));
});

test('an explicit choice wins over the automatic one, and never changes content or status', () => {
  const l = results(live(ready('a')), 'L1', ['SENT', 'SENT', 'SENT', 'SENT']);
  const t = setTestCampaign(l, true, at(9));
  assert.deepEqual(testInfo(t), { isTest: true, reason: 'marked' });
  assert.equal(overview([t]).sent, 0);
  assert.equal(overview([setTestCampaign(t, false, at(9))]).sent, 4);
  assert.equal(testInfo(setTestCampaign(testSheet(ready('b')), false, at(9))).isTest, false);
  assert.deepEqual({ ...t, isTest: undefined, updatedAt: 0 }, { ...l, isTest: undefined, updatedAt: 0 });
});

test('a recipient in two downloads counts once; SENT is kept over later values and blanks', () => {
  let c = live(live(ready('a')), 'L2', 4);
  c = results(c, 'L1', ['SENT', 'SENT', 'X', 'X'], 5);
  c = results(c, 'L2', ['SENT', 'ERROR', 'Y', ''], 6);
  assert.deepEqual([...mergoOutcomes(c.exports).values()].map(o => o.status), ['SENT', 'SENT', 'Y', 'X']);
  assert.equal(overview([c]).sent, 2);
  assert.equal(statusBreakdown(c.exports).total, 4);
});

test('result import status', () => {
  const c = live(ready('a'));
  assert.equal(resultStatus([]), RESULT.NONE);
  assert.equal(resultStatus(c.exports), RESULT.WAITING);
  assert.equal(resultStatus(results(c, 'L1', ['SENT', 'SENT', 'SENT']).exports), RESULT.PARTIAL);
  assert.equal(resultStatus(results(c, 'L1', ['SENT', 'SENT', 'SENT', '']).exports), RESULT.PARTIAL);
  assert.equal(resultStatus(results(c, 'L1', ['SENT', 'OTHER', 'SENT', 'SENT']).exports), RESULT.DONE);
  assert.equal(resultStatus(results(live(c, 'L2', 4), 'L2', ['SENT', 'SENT', 'SENT', 'SENT']).exports), RESULT.DONE);
});

test('history row lists distinct courses and years and the snapshot size', () => {
  const r = historyRow(draft('a', 20, 'My campaign'));
  assert.equal(r.name, 'My campaign');
  assert.equal(r.recipients, 20);
  assert.deepEqual(r.courses, [...new Set(ALL.slice(0, 20).map(c => c.course))].sort());
  assert.deepEqual(r.years, [...new Set(ALL.slice(0, 20).map(c => c.passing_year))].sort());
  assert.equal(historyRow({ id: 'old', status: 'Draft' }).name, 'Untitled campaign');
});

const R = (id, o) => ({ id, name: id, subject: '', createdAt: at(1), courses: [], years: [], recipients: 0, status: 'Draft', isTest: false, result: RESULT.NONE, ...o });
const LIST = [
  R('Beta', { createdAt: at(1), courses: ['BTech'], years: [2025], recipients: 9, status: 'Exported', result: RESULT.DONE }),
  R('alpha', { createdAt: at(3), courses: ['MBA'], years: [2026], recipients: 10, subject: 'Careers' }),
  R('Gamma', { createdAt: at(2), courses: ['BTech', 'MBA'], years: [2026], recipients: 2, status: 'Ready', isTest: true }),
];
const ids = l => l.map(r => r.id).join();

test('search needs every word, across name, subject, course and year; filters combine', () => {
  assert.equal(ids(filterHistory(LIST, { q: ' btech  2026' })), 'Gamma');
  assert.equal(ids(filterHistory(LIST, { q: 'CAREERS' })), 'alpha');
  assert.equal(ids(filterHistory(LIST, { status: 'Exported' })), 'Beta');
  assert.equal(ids(filterHistory(LIST, { result: RESULT.NONE, type: 'production' })), 'alpha');
  assert.equal(ids(filterHistory(LIST, { type: 'test' })), 'Gamma');
  assert.equal(filterHistory(LIST, { q: 'mba', status: 'Exported' }).length, 0);
  assert.equal(filterHistory(LIST).length, 3);
});

test('sorting by every column, without changing the input', () => {
  const s = (key, dir) => ids(sortHistory(LIST, { key, dir }));
  assert.equal(ids(sortHistory(LIST)), 'alpha,Gamma,Beta');
  assert.equal(s('created', 'asc'), 'Beta,Gamma,alpha');
  assert.equal(s('name', 'asc'), 'alpha,Beta,Gamma');
  assert.equal(s('recipients', 'desc'), 'alpha,Beta,Gamma');
  assert.equal(s('status', 'asc'), 'alpha,Gamma,Beta');
  assert.equal(s('result', 'desc'), 'Beta,alpha,Gamma');
  assert.equal(s('audience', 'asc'), 'Beta,Gamma,alpha');
  assert.equal(ids(LIST), 'Beta,alpha,Gamma');
});

test('recipient snapshot shows who was left out of the export and why', () => {
  const base = ready('a');
  const c = results(live(base, 'L1', 3, [base.recipients[0].email]), 'L1', ['SENT', '']);
  const o = recipientOutcomes(c);
  assert.deepEqual(o.map(r => [r.exported, r.leftOut, r.status]), [[false, 'Opted out', null], [true, '', 'SENT'], [true, '', ''], [true, '', null]]);
});

test('content changed since the last test sheet is detected', () => {
  const t = testSheet(ready('a'));
  assert.equal(changedSinceTest(t), false);
  assert.equal(changedSinceTest(backToDraft(t, at(4))), true);
  assert.equal(changedSinceTest(markReady(backToDraft(t, at(4)), at(5))), true);
  assert.equal(changedSinceTest(draft('b')), false);
});
