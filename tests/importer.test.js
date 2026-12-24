import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { analyseImport, readSheetRows, toCandidate, MAX_ROWS } from '../src/domain/importer.js';
import { readWorkbook, workbookBuffer, templateBuffer } from '../src/services/excel.js';
import { candidateProblems } from '../src/domain/candidate.js';
import { COLUMNS } from '../src/domain/mis-rules.js';
import { SAMPLE_IMPORT_AOA } from '../src/data/sample-import.js';
import { FICTIONAL_CANDIDATES } from '../src/data/fictional-candidates.js';

const HEAD = COLUMNS;
let n = 0;
const opts = () => ({ currentYear: 2026, newId: () => `id-${++n}`, now: '2026-12-24T10:00:00.000Z' });
const viaExcel = aoa => readWorkbook(workbookBuffer(aoa));

test('mis-rules.js is an unchanged copy of the official MIS rules.js', t => {
  const official = new URL('../../azisly-mis/frontend/src/rules.js', import.meta.url);
  if (!existsSync(official)) return t.skip('official MIS not found next to this project');
  const h = f => createHash('sha256').update(readFileSync(f)).digest('hex');
  assert.equal(h(new URL('../src/domain/mis-rules.js', import.meta.url)), h(official));
});

test('sample sheet with the fictional Candidates loaded: 6 imported, 6 need fix, 2 duplicates', () => {
  const { aoa, startRow } = viaExcel(SAMPLE_IMPORT_AOA);
  const r = analyseImport(aoa, FICTIONAL_CANDIDATES, { ...opts(), startRow });
  assert.deepEqual({ ...r.summary, autoFixed: undefined }, { total: 14, imported: 6, fix: 6, dup: 2, autoFixed: undefined });
  assert.equal(r.candidates.length, 6);
  assert.ok(r.summary.autoFixed >= 8, `autoFixed ${r.summary.autoFixed}`);
});

test('sample sheet into an empty store: 7 imported, 6 need fix, 1 duplicate', () => {
  const r = analyseImport(viaExcel(SAMPLE_IMPORT_AOA).aoa, [], opts());
  assert.deepEqual([r.summary.imported, r.summary.fix, r.summary.dup], [7, 6, 1]);
});

test('MIS cleaning rules fix messy values on import', () => {
  const r = analyseImport(viaExcel(SAMPLE_IMPORT_AOA).aoa, [], opts());
  const byEmail = Object.fromEntries(r.candidates.map(c => [c.email, c]));
  assert.deepEqual(
    (({ name, phone, course, passing_year }) => ({ name, phone, course, passing_year }))(byEmail['rahul.verma@example.com']),
    { name: 'Rahul Verma', phone: '9000000101', course: 'BTech', passing_year: 2026 });
  assert.equal(byEmail['priya.nair@example.com'].name, 'Priya Nair');
  assert.equal(byEmail['priya.nair@example.com'].phone, '9000000102');
  assert.equal(byEmail['priya.nair@example.com'].facebook, '', 'invalid Facebook link is left blank');
  assert.equal(byEmail['sameer.khan@example.com'].passing_year, 2026, '"Joined 2023" + BBA 3 years');
  assert.equal(byEmail['sameer.khan@example.com'].phone, '9000000103', 'numeric phone cell');
  assert.equal(byEmail['tanvi.rao@example.com'].course, 'BSc');
  assert.equal(byEmail['neel.patel@example.com'].course, 'Dual Tech');
  for (const c of r.candidates) assert.deepEqual(candidateProblems(c), [], c.email);
});

test('rows that cannot be fixed are flagged with the MIS reason and not imported', () => {
  const r = analyseImport(viaExcel(SAMPLE_IMPORT_AOA).aoa, [], opts());
  const fix = Object.fromEntries(r.rows.filter(x => x.status === 'fix').map(x => [x.n, x.reason]));
  assert.match(fix[8], /Name has numbers/);
  assert.match(fix[9], /Phone must start with 6, 7, 8 or 9/);
  assert.match(fix[10], /Course is missing/);
  assert.match(fix[11], /Mail ID must look like/);
  assert.match(fix[12], /Course not recognised/);
  assert.match(fix[15], /Start year must be before end year/);
  assert.ok(!r.candidates.some(c => ['kiran.das@example.com', 'leela.iyer@example.com'].includes(c.email)));
});

test('duplicates: same Mail ID earlier in the file, same phone already stored', () => {
  const r = analyseImport(viaExcel(SAMPLE_IMPORT_AOA).aoa, FICTIONAL_CANDIDATES, opts());
  const dup = Object.fromEntries(r.rows.filter(x => x.status === 'dup').map(x => [x.n, x.reason]));
  assert.equal(dup[13], 'Same Mail ID as row 2');
  assert.equal(dup[14], 'Phone already in database');
});

test('re-importing the same file imports nothing new', () => {
  const first = analyseImport(viaExcel(SAMPLE_IMPORT_AOA).aoa, [], opts());
  const again = analyseImport(viaExcel(SAMPLE_IMPORT_AOA).aoa, first.candidates, opts());
  assert.equal(again.summary.imported, 0);
  assert.equal(again.summary.dup, 8);
});

test('header row may come after blank rows, in any case and with extra columns', () => {
  const aoa = [[], ['', ''], ['notes', 'NAME', 'phone', 'mail id', 'COURSE', 'Passing Out Year'], ['x', 'Diya Rao', '9000000301', 'diya.rao@example.com', 'BCA', '2026']];
  const r = analyseImport(viaExcel(aoa).aoa, [], opts());
  assert.equal(r.summary.imported, 1);
  assert.equal(r.rows[0].n, 4, 'Excel row number');
  assert.equal(r.candidates[0].college, '');
});

test('validation errors for empty files, wrong files and missing columns', () => {
  assert.match(readWorkbook(new ArrayBuffer(0)).error, /empty/);
  assert.match(readWorkbook(new TextEncoder().encode('not a workbook').buffer).error ?? 'parsed', /could not be opened|parsed/);
  assert.match(readSheetRows([]).error, /empty/);
  assert.match(readSheetRows([['Foo', 'Bar']]).error, /doesn't look like the Azisly candidate template/);
  assert.match(readSheetRows([['Name', 'Phone', 'Mail ID']]).error, /Missing mandatory columns: Course, Passing Out Year/);
  assert.match(readSheetRows([HEAD]).error, /only has the column names/);
  const big = [HEAD, ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => ['A B', String(9000000000 + i)])];
  assert.match(readSheetRows(big).error, /at most/);
});

test('the template opens as a valid, empty MIS template', () => {
  const { aoa } = readWorkbook(templateBuffer());
  assert.deepEqual(aoa[0], HEAD);
  assert.match(readSheetRows(aoa).error, /only has the column names/);
});

test('toCandidate produces the MIS candidate columns', () => {
  const c = toCandidate({ 'Name': 'Ira Bose', 'Phone': '9000000401', 'Mail ID': 'ira.bose@example.com', 'Course': 'MA', 'Passing Out Year': '2026' }, { id: 'x', now: 't' });
  assert.deepEqual(c, { id: 'x', name: 'Ira Bose', phone: '9000000401', email: 'ira.bose@example.com', course: 'MA', passing_year: 2026, linkedin: '', facebook: '', college: '', created_at: 't' });
});
