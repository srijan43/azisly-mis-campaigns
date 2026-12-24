/* Excel import: from sheet rows to Candidate records, using the official MIS cleaning rules
   (mis-rules.js, an unchanged copy of azisly-mis/frontend/src/rules.js).
   Pure: no DOM, no storage. The same steps as the MIS upload:
     1. first non-blank row = column names; all 5 mandatory columns must be there
     2. clean every row (cleanRow); rows that can't be fixed are "Needs fix" and are not imported
     3. duplicates (same phone OR same Mail ID) against stored Candidates and earlier rows of the file
   Error texts follow the MIS wording. */
import { COLUMNS, MANDATORY, cleanRow, mapHeaders, createDupIndex } from './mis-rules.js';

export const MAX_ROWS = 20000;

const FIELD = { 'Name': 'name', 'Phone': 'phone', 'Mail ID': 'email', 'Course': 'course',
  'Passing Out Year': 'passing_year', 'LinkedIn Profile': 'linkedin', 'Facebook Profile': 'facebook', 'College': 'college' };

const blank = r => !r || r.every(v => String(v ?? '').trim() === '');

/**
 * aoa: rows as arrays (SheetJS sheet_to_json with header: 1). startRow: 0-based sheet row of aoa[0].
 * Returns { error } or { idx, body: [{ n, cells }] } where n is the Excel row number.
 */
export function readSheetRows(aoa, startRow = 0) {
  const h = (aoa || []).findIndex(r => !blank(r));
  if (h < 0) return { error: 'This file is empty – it has no column names and no data.' };
  const { idx, missing } = mapHeaders(aoa[h]);
  if (missing.length === MANDATORY.length)
    return { error: `This doesn't look like the Azisly candidate template. The first row must have the column names: ${COLUMNS.join(', ')}.` };
  if (missing.length)
    return { error: `Missing mandatory column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Add ${missing.length > 1 ? 'them' : 'it'} to the first row and upload again.` };
  const body = [];
  for (let i = h + 1; i < aoa.length; i++) if (!blank(aoa[i])) body.push({ n: startRow + i + 1, cells: aoa[i] });
  if (!body.length) return { error: 'The file only has the column names. Add Candidate rows below them and upload again.' };
  if (body.length > MAX_ROWS) return { error: `This file has ${body.length} rows. The prototype imports at most ${MAX_ROWS} rows per file.` };
  return { idx, body };
}

/** A cleaned MIS row ({ 'Name': ..., 'Phone': ... }) as a Candidate record (MIS candidates columns). */
export function toCandidate(row, { id, now }) {
  const c = { id };
  for (const col of COLUMNS) c[FIELD[col]] = row[col] || '';
  c.passing_year = Number(c.passing_year);
  c.created_at = now;
  return c;
}

/**
 * Cleans and checks one sheet.
 * existing: Candidate records already stored (for duplicate checks).
 * opts: { startRow, currentYear, newId: () => string, now: ISO string }
 * Returns { error } or {
 *   rows: [{ n, raw, row, errors, notes, changed, status: 'imported' | 'fix' | 'dup', reason }],
 *   candidates: Candidate[] to store,
 *   summary: { total, imported, fix, dup, autoFixed } }
 */
export function analyseImport(aoa, existing, opts = {}) {
  const read = readSheetRows(aoa, opts.startRow || 0);
  if (read.error) return read;
  const { idx, body } = read;
  const now = opts.now || new Date().toISOString();
  const newId = opts.newId || (() => crypto.randomUUID());
  const dup = createDupIndex((existing || []).map(c => c.phone), (existing || []).map(c => c.email));

  const rows = [], candidates = [];
  let autoFixed = 0;
  for (const { n, cells } of body) {
    const raw = Object.fromEntries(COLUMNS.map(c => [c, c in idx ? cells[idx[c]] : '']));
    const out = cleanRow(raw, { currentYear: opts.currentYear });
    const r = { n, raw, row: out.row, errors: out.errors, notes: out.notes, changed: out.changed };
    if (!out.ok) {
      r.status = 'fix';
      r.reason = Object.values(out.errors).join('; ');
    } else {
      const d = dup.check(out.row);
      if (d) { r.status = 'dup'; r.reason = d; }
      else {
        dup.add(out.row, n);
        r.status = 'imported';
        autoFixed += Object.keys(out.changed).length;
        candidates.push(toCandidate(out.row, { id: newId(), now }));
      }
    }
    rows.push(r);
  }
  const count = s => rows.filter(r => r.status === s).length;
  return { rows, candidates, summary: { total: rows.length, imported: count('imported'), fix: count('fix'), dup: count('dup'), autoFixed } };
}
