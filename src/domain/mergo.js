/* Mergo adapter rules: build the recipient sheet, check it against the preview, build a test
   sheet, and reconcile Mergo's result sheet. Pure: no DOM, no SheetJS (rows in, rows out).

   Verified Mergo facts used here (docs/MERGO.md):
   - Mergo merges {{Header}} from the sheet's header row; tags are case- and space-sensitive.
   - Mergo writes "Merge status" and "Merge date" into the sheet; we never export those columns.
   - There is no documented API, so results only come back as the sheet the admin downloads. */
import { valueFor, renderText, renderHtml } from './personalise.js';

export const MERGO_HEADERS = ['Email', 'Name', 'Course', 'Passing Year', 'College'];
export const RESERVED_HEADERS = ['Merge status', 'Merge date'];
export const MAX_TEST_ADDRESSES = 3;
export const LARGE_EXPORT = 500;   // above this, warn about Gmail/Mergo daily quotas

const EMAIL_RX = /^[a-z0-9._%+'-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/;
// A cell starting with one of these can run as a formula in Excel or Google Sheets (OWASP CSV injection).
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;

export const normEmail = e => String(e ?? '').trim().toLowerCase();
/** A Mail ID that can be emailed: strict, lowercase. */
export const isMailId = e => EMAIL_RX.test(String(e ?? ''));
export const isFormulaLike = v => FORMULA_START.test(String(v ?? ''));
/** Neutralises a text cell that a spreadsheet could run as a formula, by putting ' in front. */
export const safeCell = v => (isFormulaLike(v) ? `'${v}` : String(v ?? ''));

/** A sheet row (headers as keys) for one recipient, with fallbacks applied like the preview. */
function rowFor(r, fallbacks) {
  const v = tag => valueFor(r, tag, fallbacks).value;
  return { 'Email': normEmail(r.email), 'Name': v('Name'), 'Course': v('Course'), 'Passing Year': v('Passing Year'), 'College': v('College') };
}

/** Text cells made safe; returns the row and how many cells were changed. */
function protect(row) {
  let changed = 0;
  const out = { ...row };
  for (const h of ['Name', 'Course', 'Passing Year', 'College']) {
    if (isFormulaLike(out[h])) { out[h] = safeCell(out[h]); changed++; }
  }
  return { row: out, changed };
}

/**
 * The live recipient sheet for a campaign.
 * optOuts: Set or array of opted-out emails.
 * Returns { rows, excluded: [{ email, name, reason }], neutralised } where rows use MERGO_HEADERS.
 */
export function buildRecipientRows(campaign, optOuts = []) {
  const opted = new Set([...optOuts].map(normEmail));
  const seenEmail = new Set(), seenPhone = new Set();
  const rows = [], excluded = [];
  let neutralised = 0;
  for (const r of campaign.recipients) {
    const email = normEmail(r.email), phone = String(r.phone ?? '').trim();
    const skip = reason => excluded.push({ email, name: r.name, reason });
    if (!EMAIL_RX.test(email)) { skip('Invalid Mail ID'); continue; }
    if (isFormulaLike(email)) { skip('Mail ID starts with a formula character'); continue; }
    if (opted.has(email)) { skip('Opted out'); continue; }
    if (seenEmail.has(email)) { skip('Duplicate Mail ID'); continue; }
    if (phone && seenPhone.has(phone)) { skip('Duplicate phone'); continue; }
    seenEmail.add(email); if (phone) seenPhone.add(phone);
    const p = protect(rowFor(r, campaign.fallbacks));
    neutralised += p.changed;
    rows.push(p.row);
  }
  return { rows, excluded, neutralised };
}

/** Turns a sheet row back into the values Mergo will merge (no fallbacks: Mergo only has the sheet). */
const asMerged = row => ({ name: row['Name'], course: row['Course'], passing_year: row['Passing Year'], college: row['College'] });

/**
 * Checks that what Mergo will send from these rows equals the app's preview, for every row:
 * the subject and body merged from the sheet values are compared with the preview render.
 * Returns { ok, checked, mismatches: [{ email, part: 'subject' | 'body' }] }.
 */
export function verifyAgainstPreview(campaign, rows) {
  const byEmail = new Map(campaign.recipients.map(r => [normEmail(r.email), r]));
  const mismatches = [];
  let checked = 0;
  for (const row of rows) {
    const r = byEmail.get(row['Email']);
    if (!r) { mismatches.push({ email: row['Email'], part: 'recipient' }); continue; }
    checked++;
    const m = asMerged(row);
    if (renderText(campaign.subject, r, campaign.fallbacks).text !== renderText(campaign.subject, m).text) mismatches.push({ email: row['Email'], part: 'subject' });
    if (renderHtml(campaign.bodyHtml, r, campaign.fallbacks).html !== renderHtml(campaign.bodyHtml, m).html) mismatches.push({ email: row['Email'], part: 'body' });
  }
  return { ok: mismatches.length === 0, checked, mismatches };
}

/**
 * Parses up to 3 test addresses (comma, semicolon, space or newline separated).
 * Returns { emails } or { error }.
 */
export function parseTestAddresses(text) {
  const list = String(text ?? '').split(/[\s,;]+/).map(normEmail).filter(Boolean);
  const uniq = [...new Set(list)];
  if (!uniq.length) return { error: 'Enter at least one test address.' };
  if (uniq.length > MAX_TEST_ADDRESSES) return { error: `Use at most ${MAX_TEST_ADDRESSES} test addresses (you entered ${uniq.length}).` };
  const bad = uniq.filter(e => !EMAIL_RX.test(e) || isFormulaLike(e));
  if (bad.length) return { error: `Not a valid email address: ${bad.join(', ')}` };
  return { emails: uniq };
}

/**
 * The test sheet: one row per test address. Each test address receives the email exactly as one
 * real recipient would (recipient 1, 2, 3 in order), so personalisation can be checked.
 * No Candidate address is ever included, and an opted-out address is refused. Returns { rows, samples: [{ email, as }] } or { error }.
 */
export function buildTestRows(campaign, testText, optOuts = []) {
  const p = parseTestAddresses(testText);
  if (p.error) return p;
  const opted = new Set([...optOuts].map(normEmail)), blocked = p.emails.filter(e => opted.has(e));
  if (blocked.length) return { error: `On the opt-out list: ${blocked.join(', ')}` };
  if (!campaign.recipients.length) return { error: 'The campaign has no recipients to base the test on.' };
  const rows = [], samples = [];
  p.emails.forEach((email, i) => {
    const r = campaign.recipients[i % campaign.recipients.length];
    rows.push({ ...protect(rowFor(r, campaign.fallbacks)).row, 'Email': email });
    samples.push({ email, as: r.name });
  });
  return { rows, samples };
}

/* ---------------- Result sheet ---------------- */

const hnorm = h => String(h ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const EMAIL_HEADERS = ['email', 'email address', 'e-mail', 'mail id'];

/**
 * Finds the header row and the Email, Merge status and Merge date columns in a sheet (rows as arrays
 * of displayed text). Returns { header, cols: { email, status, date }, body: [{ n, cells }] } or { error }.
 */
export function readResultSheet(aoa, startRow = 0) {
  const blank = r => !r || r.every(v => String(v ?? '').trim() === '');
  const h = (aoa || []).findIndex(r => !blank(r));
  if (h < 0) return { error: 'This file is empty.' };
  const head = aoa[h].map(hnorm);
  const email = head.findIndex(x => EMAIL_HEADERS.includes(x));
  const status = head.indexOf('merge status'), date = head.indexOf('merge date');
  if (email < 0) return { error: 'No "Email" column found in the first row.' };
  if (status < 0) return { error: 'No "Merge status" column found. Run Mergo on the sheet first, then download it again (File → Download → Microsoft Excel).' };
  const body = [];
  for (let i = h + 1; i < aoa.length; i++) if (!blank(aoa[i])) body.push({ n: startRow + i + 1, cells: aoa[i] });
  return { cols: { email, status, date }, body };
}

/**
 * Reconciles a result sheet with the rows of one export.
 * Values of Merge status and Merge date are kept exactly as Mergo wrote them; nothing is
 * interpreted as "sent". Returns {
 *   matched: [{ email, mergeStatus, mergeDate, n }],
 *   missing: [email],                 exported but absent from the result sheet
 *   unmatched: [{ email, n, mergeStatus }],  in the sheet but not in this export
 *   duplicates: [{ email, n, mergeStatus }], repeated rows (after the first)
 *   statusCounts: { [value]: count }, blank statuses counted under ''
 * } */
export function reconcileResults(sheet, exportRows) {
  const exported = new Set(exportRows.map(r => normEmail(r['Email'])));
  const seen = new Set();
  const matched = [], unmatched = [], duplicates = [];
  for (const { n, cells } of sheet.body) {
    const email = normEmail(cells[sheet.cols.email]);
    const mergeStatus = String(cells[sheet.cols.status] ?? '').trim();
    const mergeDate = sheet.cols.date >= 0 ? String(cells[sheet.cols.date] ?? '').trim() : '';
    if (!exported.has(email)) { unmatched.push({ email, n, mergeStatus }); continue; }
    if (seen.has(email)) { duplicates.push({ email, n, mergeStatus }); continue; }
    seen.add(email);
    matched.push({ email, mergeStatus, mergeDate, n });
  }
  const missing = [...exported].filter(e => !seen.has(e));
  const counts = new Map();                              // a Map, so a status like "__proto__" is counted too
  for (const m of matched) counts.set(m.mergeStatus, (counts.get(m.mergeStatus) || 0) + 1);
  const statusCounts = Object.fromEntries(counts);
  return { matched, missing, unmatched, duplicates, statusCounts };
}

/** The export (live or test) whose rows share the most Mail IDs with the result sheet. */
export function bestExportFor(sheet, exportsList) {
  const emails = new Set(sheet.body.map(({ cells }) => normEmail(cells[sheet.cols.email])));
  let best = null, score = 0;
  for (const ex of exportsList || []) {
    const s = ex.rows.filter(r => emails.has(normEmail(r['Email']))).length;
    if (s > score || (s === score && s > 0 && ex.at > best.at)) { best = ex; score = s; }
  }
  return best;
}

/** A safe file name for the export. */
export const exportFileName = (name, kind, at) => {
  const base = String(name || 'campaign').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'campaign';
  return `${kind === 'test' ? 'TEST_' : ''}${base}_mergo_${String(at).slice(0, 10)}.xlsx`;
};
