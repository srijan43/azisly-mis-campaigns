/* Campaign management rules: overview metrics, history rows, search, filters, sorting and the
   per-campaign breakdown of Mergo's results. Pure: no DOM.

   Only verified numbers are produced here:
   - Counts come from saved campaigns and from Mergo's own "Merge status" values, imported from its sheet.
   - SENT is what Mergo reported. It is not inbox delivery, and Mergo gives us no open or click data.
   - Test campaigns and test sheets never count in the overview. */
import { STATUS, displayName, liveExports, lastLiveExport } from './campaign.js';
import { normEmail } from './mergo.js';

/** The only success value seen from Mergo (docs/LIVE-TEST.md). Matched exactly; other values are shown, not counted. */
export const MERGO_SENT = 'SENT';
export const RESULT = { NONE: 'Not exported', WAITING: 'Not imported', PARTIAL: 'Partly imported', DONE: 'Imported' };

export const testExports = c => (c.exports || []).filter(e => e.kind === 'test');

/**
 * Is this a test campaign? An explicit choice (c.isTest true or false) always wins. Otherwise a campaign
 * that has only ever produced test sheets is a test. Returns { isTest, reason: 'marked' | 'auto' | null }.
 */
export function testInfo(c) {
  if (typeof c.isTest === 'boolean') return { isTest: c.isTest, reason: c.isTest ? 'marked' : null };
  const auto = testExports(c).length > 0 && !liveExports(c).length;
  return { isTest: auto, reason: auto ? 'auto' : null };
}

/**
 * One outcome per Mail ID across some exports, so a sheet downloaded twice never counts a person twice.
 * status: Mergo's text as written; '' when Mergo left it blank; null when no imported result has this Mail ID.
 * With several results for one Mail ID, SENT wins, then the latest import that has a status.
 */
export function mergoOutcomes(exportsList) {
  const out = new Map();
  for (const e of exportsList) for (const r of e.rows || []) out.set(normEmail(r['Email']), { status: null, date: '' });
  const imported = exportsList.filter(e => e.results).sort((a, b) => String(a.results.importedAt).localeCompare(String(b.results.importedAt)));
  for (const e of imported) for (const m of e.results.matched || []) {
    const cur = out.get(m.email);
    if (!cur || cur.status === MERGO_SENT || (cur.status && !m.mergeStatus)) continue;
    out.set(m.email, { status: m.mergeStatus, date: m.mergeDate });
  }
  return out;
}

/** Counts for a set of exports: { total, sent, statuses: [{ status, count }], blank, noResult }. They add up to total. */
export function statusBreakdown(exportsList) {
  const counts = new Map();
  let blank = 0, noResult = 0;
  const outcomes = mergoOutcomes(exportsList);
  for (const { status } of outcomes.values()) {
    if (status === null) noResult++;
    else if (!status) blank++;
    else counts.set(status, (counts.get(status) || 0) + 1);
  }
  const statuses = [...counts].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count || a.status.localeCompare(b.status));
  return { total: outcomes.size, sent: counts.get(MERGO_SENT) || 0, statuses, blank, noResult };
}

/** Result import status. A second download without results is ignored: only one copy should be sent. */
export function resultStatus(exportsList) {
  if (!exportsList.length) return RESULT.NONE;
  const withResults = exportsList.filter(e => e.results);
  if (!withResults.length) return RESULT.WAITING;
  const b = statusBreakdown(withResults);
  return b.blank || b.noResult ? RESULT.PARTIAL : RESULT.DONE;
}

/** Overview cards. Production campaigns only; tests is how many campaigns were left out. */
export function overview(campaigns) {
  const prod = campaigns.filter(c => !testInfo(c).isTest);
  const count = s => prod.filter(c => c.status === s).length;
  return {
    total: prod.length, draft: count(STATUS.DRAFT), ready: count(STATUS.READY), exported: count(STATUS.EXPORTED),
    sent: prod.reduce((n, c) => n + statusBreakdown(liveExports(c)).sent, 0),
    tests: campaigns.length - prod.length,
  };
}

const distinct = (list, k) => [...new Set(list.map(r => r[k]).filter(v => v !== '' && v != null))].sort((a, b) => String(a).localeCompare(String(b)));

/** The values one history table row shows. A test campaign's result status comes from all its sheets. */
export function historyRow(c) {
  const { isTest } = testInfo(c), recipients = c.recipients || [];
  return {
    id: c.id, name: displayName(c), subject: c.subject || '', createdAt: c.createdAt || '',
    courses: distinct(recipients, 'course'), years: distinct(recipients, 'passing_year'),
    recipients: recipients.length, status: c.status, isTest,
    result: resultStatus(isTest ? c.exports || [] : liveExports(c)),
  };
}

export const emptyHistoryFilters = () => ({ q: '', status: '', result: '', type: '' });

/** Every search word must appear in the name, subject, courses or years. Filters combine with AND. */
export function filterHistory(rows, { q = '', status = '', result = '', type = '' } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => {
    if (status && r.status !== status) return false;
    if (result && r.result !== result) return false;
    if (type && (type === 'test') !== r.isTest) return false;
    const text = [r.name, r.subject, ...r.courses, ...r.years].join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
}

const STATUS_ORDER = Object.values(STATUS), RESULT_ORDER = Object.values(RESULT);
const text = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
const COMPARE = {
  name: (a, b) => text(a.name, b.name),
  created: (a, b) => a.createdAt.localeCompare(b.createdAt),
  audience: (a, b) => text(a.courses.join(), b.courses.join()) || text(a.years.join(), b.years.join()),
  recipients: (a, b) => a.recipients - b.recipients,
  status: (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  result: (a, b) => RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result),
};
/** Sorted copy. Ties go newest first, whatever the direction. */
export function sortHistory(rows, { key = 'created', dir = 'desc' } = {}) {
  const cmp = COMPARE[key] || COMPARE.created, sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => sign * cmp(a, b) || b.createdAt.localeCompare(a.createdAt));
}

/** The recipient snapshot with each person's latest outcome from the recipient sheets (never from test sheets). */
export function recipientOutcomes(c) {
  const outcomes = mergoOutcomes(liveExports(c));
  const left = new Map((lastLiveExport(c)?.excluded || []).map(e => [normEmail(e.email), e.reason]));
  return (c.recipients || []).map(r => {
    const email = normEmail(r.email), o = outcomes.get(email);
    return { ...r, exported: !!o, leftOut: o ? '' : left.get(email) || '', status: o ? o.status : null };
  });
}

/** True when the content could differ from what the last test sheet was made for (moved back to Draft since). */
export function changedSinceTest(c) {
  const last = testExports(c).at(-1);
  if (!last || liveExports(c).length) return false;
  return c.status === STATUS.DRAFT || String(c.readyAt || '') > String(last.at);
}
