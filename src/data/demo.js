/* The founder demonstration workspace (docs/DEMO.md). Pure data, built with the app's own rules.

   - Candidates are the 50 fictional ones. The Production campaigns were never sent, so they have no results.
   - The Test campaign holds the VERIFIED result of the live Mergo test of 24 December 2026
     (docs/LIVE-TEST.md): 3 rows, Merge status SENT, no Merge date. The three real inboxes are replaced by
     placeholder addresses. No other result is included, because none exists. */
import { FICTIONAL_CANDIDATES as ALL } from './fictional-candidates.js';
import { TEMPLATES } from '../domain/templates.js';
import { TYPE, createCampaign, updateCampaign, applyTemplate, markReady, recordExport, attachResults } from '../domain/campaign.js';
import { MERGO_HEADERS, buildRecipientRows, buildTestRows, readResultSheet, reconcileResults } from '../domain/mergo.js';

export const DEMO_OPT_OUT = { email: 'parth.bose.31@example.com', reason: 'Demo: replied "unsubscribe"' };
export const LIVE_TEST_INBOXES = ['test-inbox-a@example.com', 'test-inbox-b@example.com', 'test-inbox-c@example.com'];
const LIVE_TEST_NAMES = ['Aarav Sharma', 'Kabir Iyer', 'Ananya Joshi'];
const FICTIONAL_NOTE = 'Demo campaign with fictional Candidates. It was never sent, so there are no Mergo results.';

function build(id, name, template, candidates, day, { filters = null, type = TYPE.PRODUCTION, note = FICTIONAL_NOTE } = {}) {
  const now = `${day}T05:00:00.000Z`;
  const c = createCampaign({ id, now, candidates, filters, type });
  return { ...applyTemplate(updateCampaign(c, { name }, now), TEMPLATES[template], now), note };
}
const pick = (courses, years) => ({ list: ALL.filter(c => courses.includes(c.course) && years.includes(c.passing_year)), filters: { courses, years, q: '' } });

/** The result sheet Mergo produced in the live test, as rows, with placeholder addresses. */
export function liveTestResultAoa() {
  const c = build('demo-live-test', 'x', 0, LIVE_TEST_NAMES.map(n => ALL.find(x => x.name === n)), '2026-12-24', { type: TYPE.TEST });
  const { rows } = buildTestRows(c, LIVE_TEST_INBOXES.join('\n'));
  return [[...MERGO_HEADERS, 'Merge status'], ...rows.map(r => [...MERGO_HEADERS.map(h => r[h]), 'SENT'])];
}

/** { candidates, campaigns, optOut } */
export function demoWorkspace() {
  const tech = pick(['BTech', 'MTech', 'Dual Tech'], [2025, 2026]), biz = pick(['MBA', 'PGDM'], [2025, 2026]), ug = pick(['BBA', 'BCA'], [2025, 2026]);

  let exported = markReady(build('demo-exported', 'Tech graduates: programme introduction', 0, tech.list, '2026-12-18', { filters: tech.filters }), '2026-12-18T05:20:00.000Z');
  const live = buildRecipientRows(exported, [DEMO_OPT_OUT.email]);
  exported = recordExport(exported, { id: 'demo-exported-1', kind: 'live', at: '2026-12-18T05:30:00.000Z', file: 'Tech_graduates_programme_introduction_mergo_2026-12-18.xlsx',
    rows: live.rows, excluded: live.excluded.map(e => ({ email: e.email, reason: e.reason })), neutralised: live.neutralised });

  const ready = markReady(build('demo-ready', 'MBA and PGDM: career opportunities', 1, biz.list, '2026-12-21', { filters: biz.filters }), '2026-12-21T05:25:00.000Z');
  const draft = build('demo-draft', 'BBA and BCA: programme invitation', 2, ug.list, '2026-12-22', { filters: ug.filters });

  let test = markReady(build('demo-live-test', 'Mergo live test (24 Dec 2026)', 0, LIVE_TEST_NAMES.map(n => ALL.find(x => x.name === n)), '2026-12-24', {
    type: TYPE.TEST,
    note: 'Verified live test of 24 December 2026. All 3 emails arrived: 2 in Primary and 1 in Spam. Mergo reported SENT for all 3, so SENT does not mean inbox. The real test inboxes are replaced by placeholder addresses; times are approximate.',
  }), '2026-12-24T05:10:00.000Z');
  const { rows, samples } = buildTestRows(test, LIVE_TEST_INBOXES.join('\n'));
  test = recordExport(test, { id: 'demo-live-test-1', kind: 'test', at: '2026-12-24T08:30:00.000Z', file: 'TEST_Mergo_live_test.xlsx', rows, excluded: [], neutralised: 0, samples });
  const aoa = liveTestResultAoa();
  test = attachResults(test, 'demo-live-test-1', { importedAt: '2026-12-24T15:00:00.000Z', file: 'Mergo_live_test_result_redacted.xlsx', ...reconcileResults(readResultSheet(aoa), rows) });

  return { candidates: ALL, campaigns: [exported, ready, draft, test], optOut: DEMO_OPT_OUT };
}
