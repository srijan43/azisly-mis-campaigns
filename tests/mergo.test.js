import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  MERGO_HEADERS, RESERVED_HEADERS, buildRecipientRows, verifyAgainstPreview, buildTestRows, parseTestAddresses,
  readResultSheet, reconcileResults, bestExportFor, safeCell, isFormulaLike, exportFileName,
} from '../src/domain/mergo.js';
import {
  createCampaign, updateCampaign, applyTemplate, markReady, backToDraft, recordExport, attachResults,
  canExport, lastLiveExport, STATUS,
} from '../src/domain/campaign.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { mergoBuffer, readResultWorkbook, readWorkbook } from '../src/services/excel.js';
import { createLocalOptOutStore } from '../src/services/optouts/local.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const T = '2026-12-24T10:00:00.000Z', T2 = '2026-12-24T12:00:00.000Z';
const withBlank = [...ALL.filter(c => !c.college).slice(0, 2), ...ALL.filter(c => c.college).slice(0, 8)];
const ready = (cands = withBlank) => markReady(applyTemplate(updateCampaign(createCampaign({ id: 'c1', now: T, candidates: cands }), { name: 'Test campaign' }, T), TEMPLATES[0], T), T);
const rec = (kind, rows, id = kind + rows.length) => ({ id, kind, at: T2, file: 'f.xlsx', rows, excluded: [], neutralised: 0 });
function fakeStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }

test('recipient sheet uses exactly the Mergo headers and never the reserved columns', () => {
  const { rows } = buildRecipientRows(ready());
  assert.deepEqual(MERGO_HEADERS, ['Email', 'Name', 'Course', 'Passing Year', 'College']);
  assert.deepEqual(Object.keys(rows[0]), MERGO_HEADERS);
  for (const h of RESERVED_HEADERS) assert.ok(!(h in rows[0]));
});

test('rows hold the recipient values, with the College fallback applied', () => {
  const c = ready();
  const { rows, excluded } = buildRecipientRows(c);
  assert.equal(rows.length, 10);
  assert.deepEqual(excluded, []);
  const r0 = c.recipients[0];
  assert.deepEqual(rows[0], { 'Email': r0.email, 'Name': r0.name, 'Course': r0.course, 'Passing Year': String(r0.passing_year), 'College': 'your college' });
  assert.equal(rows[2]['College'], c.recipients[2].college);
  const noFb = { ...c, fallbacks: { College: '' } };
  assert.equal(buildRecipientRows(noFb).rows[0]['College'], '');
});

test('opted-out, duplicate and invalid recipients are excluded with a reason', () => {
  const c = ready();
  const dupe = { ...c.recipients[1], candidateId: 'dupe' };
  const samePhone = { ...c.recipients[3], candidateId: 'p', email: 'other.phone@example.com' };
  const bad = { ...c.recipients[4], candidateId: 'bad', email: 'not-an-email', phone: '9111111111' };
  const formula = { ...c.recipients[4], candidateId: 'f', email: '-x@example.com', phone: '9222222222' };
  const c2 = { ...c, recipients: [...c.recipients, dupe, samePhone, bad, formula] };
  const { rows, excluded } = buildRecipientRows(c2, new Set([c.recipients[0].email.toUpperCase()]));
  assert.equal(rows.length, 9);
  assert.deepEqual(excluded.map(e => e.reason), ['Opted out', 'Duplicate Mail ID', 'Duplicate phone', 'Invalid Mail ID', 'Mail ID starts with a formula character']);
  assert.ok(!rows.some(r => r['Email'] === c.recipients[0].email));
});

test('exported values match the preview for every recipient', () => {
  const c = ready();
  const v = verifyAgainstPreview(c, buildRecipientRows(c).rows);
  assert.equal(v.ok, true);
  assert.equal(v.checked, 10);
});

test('formula injection: dangerous cells are neutralised, and the check reports them honestly', () => {
  for (const s of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '\rx', '＝1']) assert.ok(isFormulaLike(s), JSON.stringify(s));
  for (const s of ['Asha', '2026', 'a=b', '']) assert.ok(!isFormulaLike(s), s);
  assert.equal(safeCell('=HYPERLINK("http://x.example","y")'), '\'=HYPERLINK("http://x.example","y")');
  const c = ready();
  const evil = { ...c, recipients: c.recipients.map((r, i) => (i === 2 ? { ...r, college: '=HYPERLINK("http://evil.example","Click")' } : r)) };
  const { rows, neutralised } = buildRecipientRows(evil);
  assert.equal(neutralised, 1);
  assert.equal(rows[2]['College'][0], "'");
  const v = verifyAgainstPreview(evil, rows);
  assert.deepEqual(v.mismatches.map(m => m.part), ['body'], 'the neutralised College differs from the preview and is reported');
});

test('the .xlsx file stores every cell as text, never as a formula', () => {
  const c = ready();
  const evil = { ...c, recipients: c.recipients.map((r, i) => (i === 0 ? { ...r, college: '=1+1' } : r)) };
  const { rows } = buildRecipientRows(evil);
  const wb = XLSX.read(mergoBuffer(rows, MERGO_HEADERS), { type: 'array' });
  const ws = wb.Sheets.Recipients;
  for (const [addr, cell] of Object.entries(ws)) {
    if (addr[0] === '!') continue;
    assert.equal(cell.t, 's', addr);
    assert.equal(cell.f, undefined, addr);
  }
  const { aoa } = readWorkbook(mergoBuffer(rows, MERGO_HEADERS));
  assert.deepEqual(aoa[0], MERGO_HEADERS);
  assert.deepEqual(aoa[1], MERGO_HEADERS.map(h => rows[0][h]));
  assert.equal(aoa[1][4], "'=1+1");
  assert.equal(typeof aoa[1][3], 'string', 'Passing Year stays text');
});

test('test sheet: at most 3 authorised addresses, each receiving a real recipient\'s version', () => {
  const c = ready();
  const t = buildTestRows(c, 'one@example.org, Two@Example.org\nthree@example.org');
  assert.deepEqual(t.rows.map(r => r['Email']), ['one@example.org', 'two@example.org', 'three@example.org']);
  assert.deepEqual(t.samples.map(s => s.as), c.recipients.slice(0, 3).map(r => r.name));
  assert.equal(t.rows[0]['Name'], c.recipients[0].name);
  assert.ok(!t.rows.some(r => c.recipients.some(x => x.email === r['Email'])), 'no Candidate address in the test sheet');
  assert.match(buildTestRows(c, 'a@x.org b@x.org c@x.org d@x.org').error, /at most 3/);
  assert.match(buildTestRows(c, '').error, /at least one/);
  assert.match(buildTestRows(c, 'nope').error, /Not a valid/);
  assert.deepEqual(parseTestAddresses('a@x.org; a@x.org').emails, ['a@x.org']);
  assert.match(buildTestRows({ ...c, recipients: [] }, 'a@x.org').error, /no recipients/);
});

test('result sheet: needs Email and Merge status columns', () => {
  assert.match(readResultSheet([]).error, /empty/);
  assert.match(readResultSheet([['Name', 'Merge status']]).error, /No "Email" column/);
  assert.match(readResultSheet([['Email', 'Name']]).error, /No "Merge status" column/);
  const ok = readResultSheet([[], ['Email', 'Name', 'Merge status', 'Merge date'], ['a@x.org', 'A', 'X', 'Y']]);
  assert.deepEqual(ok.cols, { email: 0, status: 2, date: 3 });
  assert.equal(ok.body[0].n, 3);
});

test('reconcile keeps Merge status and Merge date exactly as written, and flags problems', () => {
  const exportRows = ['a@x.org', 'b@x.org', 'c@x.org', 'd@x.org'].map(e => ({ 'Email': e }));
  // Arbitrary values on purpose: the app must not interpret them.
  const sheet = readResultSheet([
    ['Email', 'Name', 'Course', 'Passing Year', 'College', 'Merge status', 'Merge date'],
    ['A@X.org', 'A', '', '', '', 'Value One', '24/12/2026 10:15:00'],
    ['b@x.org', 'B', '', '', '', '  Value Two ', 'any text'],
    ['b@x.org', 'B', '', '', '', 'Value One', ''],
    ['c@x.org', 'C', '', '', '', '', ''],
    ['zz@x.org', 'Z', '', '', '', 'Value One', ''],
  ]);
  const r = reconcileResults(sheet, exportRows);
  assert.deepEqual(r.matched.map(m => [m.email, m.mergeStatus, m.mergeDate]), [['a@x.org', 'Value One', '24/12/2026 10:15:00'], ['b@x.org', 'Value Two', 'any text'], ['c@x.org', '', '']]);
  assert.deepEqual(r.duplicates.map(d => d.email), ['b@x.org']);
  assert.deepEqual(r.unmatched.map(d => d.email), ['zz@x.org']);
  assert.deepEqual(r.missing, ['d@x.org']);
  assert.deepEqual(r.statusCounts, { 'Value One': 1, 'Value Two': 1, '': 1 });
});

test('result workbook is read as displayed text', () => {
  const ws = XLSX.utils.aoa_to_sheet([['Email', 'Merge status', 'Merge date'], ['a@x.org', 'Status text', 46380.4271]]);
  ws.C2.z = 'dd/mm/yyyy hh:mm';
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['notes']]), 'Other');
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const { aoa } = readResultWorkbook(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  assert.equal(aoa[1][1], 'Status text');
  assert.match(aoa[1][2], /^\d\d\/\d\d\/\d{4} \d\d:\d\d$/, 'date kept as displayed, not a serial number');
  assert.match(readResultWorkbook(new ArrayBuffer(0)).error, /empty/);
});

test('live-test shape: only a Merge status column, "SENT", and ~1000 blank rows from Google Sheets', () => {
  // Mirrors the real Mergo result sheet from the Phase 4 live test, with fictional addresses.
  const head = ['Email', 'Name', 'Course', 'Passing Year', 'College', 'Merge status'];
  const sent = [['t1@example.org', 'A', 'BTech', '2025', 'X', 'SENT'], ['t2@example.org', 'B', 'PGDM', '2026', 'your college', 'SENT'], ['t3@example.org', 'C', 'MBA', '2025', 'Y', 'SENT']];
  const blanks = Array.from({ length: 997 }, () => ['', '', '', '', '', '']);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...sent, ...blanks]), 'Mergo live test');
  const { aoa, startRow } = readResultWorkbook(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  const sheet = readResultSheet(aoa, startRow);
  assert.equal(sheet.error, undefined);
  const r = reconcileResults(sheet, sent.map(x => ({ Email: x[0] })));
  assert.equal(r.matched.length, 3);
  assert.deepEqual(r.matched.map(m => [m.mergeStatus, m.mergeDate]), [['SENT', ''], ['SENT', ''], ['SENT', '']]);
  assert.deepEqual([r.missing.length, r.unmatched.length, r.duplicates.length], [0, 0, 0]);
  assert.deepEqual(r.statusCounts, { SENT: 3 });
});

test('bestExportFor picks the export the result sheet belongs to', () => {
  const live = rec('live', [{ 'Email': 'a@x.org' }, { 'Email': 'b@x.org' }]);
  const testEx = rec('test', [{ 'Email': 't1@x.org' }]);
  const sheet = readResultSheet([['Email', 'Merge status'], ['t1@x.org', 'x']]);
  assert.equal(bestExportFor(sheet, [live, testEx]).id, testEx.id);
  assert.equal(bestExportFor(readResultSheet([['Email', 'Merge status'], ['b@x.org', 'x']]), [live, testEx]).id, live.id);
  assert.equal(bestExportFor(readResultSheet([['Email', 'Merge status'], ['q@x.org', 'x']]), [live, testEx]), null);
});

test('only Ready campaigns export; a live export locks the campaign as Exported', () => {
  const draft = createCampaign({ id: 'd', now: T, candidates: ALL.slice(0, 2) });
  assert.equal(canExport(draft), false);
  assert.throws(() => recordExport(draft, rec('live', [])), /Only a Ready campaign/);
  const c = ready();
  const t = recordExport(c, rec('test', [{ 'Email': 't@x.org' }]));
  assert.equal(t.status, STATUS.READY, 'a test export does not change the status');
  const e = recordExport(t, rec('live', buildRecipientRows(c).rows));
  assert.equal(e.status, STATUS.EXPORTED);
  assert.equal(e.exportedAt, T2);
  assert.equal(lastLiveExport(e).rows.length, 10);
  assert.throws(() => backToDraft(e, T2), /Only a Ready/);
  assert.throws(() => updateCampaign(e, { name: 'x' }, T2), /Move it back to Draft/);
  const again = recordExport(e, rec('live', buildRecipientRows(c).rows, 'second'));
  assert.equal(again.exports.filter(x => x.kind === 'live').length, 2, 'every export is recorded');
  assert.equal(again.exportedAt, T2, 'first export time kept');
});

test('attaching results never changes the status to Sent', () => {
  const e = recordExport(ready(), rec('live', [{ 'Email': 'a@x.org' }], 'L1'));
  const r = attachResults(e, 'L1', { importedAt: T2, file: 'r.xlsx', matched: [], missing: [], unmatched: [], duplicates: [], statusCounts: {} });
  assert.equal(r.status, STATUS.EXPORTED);
  assert.ok(!Object.values(STATUS).includes('Sent'));
  assert.equal(r.exports[0].results.file, 'r.xlsx');
  assert.throws(() => attachResults(e, 'nope', { importedAt: T2 }), /does not belong/);
});

test('opt-out list persists, normalises and rejects invalid addresses', async () => {
  const storage = fakeStorage();
  const a = createLocalOptOutStore(storage);
  const r = await a.add([' Asha@Example.com ', 'asha@example.com', 'bad', ''], 'Replied unsubscribe', T);
  assert.deepEqual(r.added.map(x => x.email), ['asha@example.com']);
  assert.deepEqual(r.skipped.map(x => x.reason), ['Already on the list', 'Not a valid email address']);
  const b = createLocalOptOutStore(storage);
  assert.deepEqual([...(await b.emails())], ['asha@example.com']);
  assert.equal((await b.list())[0].reason, 'Replied unsubscribe');
  await b.remove('ASHA@example.com');
  assert.equal((await b.emails()).size, 0);
});

test('export file names are safe', () => {
  assert.equal(exportFileName('Dec <outreach> / 2026', 'live', T), 'Dec_outreach_2026_mergo_2026-12-24.xlsx');
  assert.equal(exportFileName('', 'test', T), 'TEST_campaign_mergo_2026-12-24.xlsx');
});
