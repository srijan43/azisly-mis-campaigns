/* Campaign management: overview cards, campaign history table and read-only campaign details.
   DOM only: every number comes from src/domain/history.js. Shows only counts from saved campaigns
   and Mergo's imported "Merge status" values; there are no delivery, open or click figures. */
import { $, esc, fmtN, plural, toast, ask, fmtTime } from './ui.js';
import { previewDoc, autoFit } from './frame.js';
import { exportsTable, resultCard } from './results.js';
import { paginate } from '../domain/audience.js';
import { listText } from '../domain/attachments.js';
import { STATUS, TYPE, displayName, isTestCampaign, liveExports, setCampaignType, methodName } from '../domain/campaign.js';
import { sanitizeHtml, htmlToText } from '../domain/sanitize.js';
import {
  RESULT, MERGO_SENT, overview, historyRow, emptyHistoryFilters, filterHistory, sortHistory,
  testExports, statusBreakdown, resultStatus, recipientOutcomes, changedSinceTest,
} from '../domain/history.js';

const REC_PAGE = 10;
const COLS = [['name', 'Campaign'], ['created', 'Created'], ['audience', 'Course and year'], ['recipients', 'Recipients'], ['status', 'Status'], ['result', 'Mergo results']];
const RESULT_CLS = { [RESULT.NONE]: '', [RESULT.WAITING]: 'a', [RESULT.PARTIAL]: 'a', [RESULT.DONE]: 'g' };
const dash = '<span class="muted">–</span>';
const statusBadge = s => `<span class="status ${esc(String(s).toLowerCase())}">${esc(s)}</span>`;
const resultBadge = r => `<span class="tag ${RESULT_CLS[r]}">${esc(r)}</span>`;
const testBadge = '<span class="tag a">Test</span>';
const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const few = (list, max = 3) => (list.length ? esc(list.slice(0, max).join(', ')) + (list.length > max ? ` <span class="muted" title="${esc(list.join(', '))}">+${list.length - max} more</span>` : '') : dash);

export function mountHistory({ campaigns, navigate, loadDemo }) {
  const S = { rows: [], filters: emptyHistoryFilters(), sort: { key: 'created', dir: 'desc' }, page: 0, c: null, recPage: 0 };
  const frame = $('#hvFrame');
  autoFit(frame, 160);

  async function render(id) {
    const list = await campaigns.list();
    if (id) {
      const c = list.find(x => x.id === id);
      if (c) { showDetails(c); window.scrollTo(0, 0); return; }
      toast('That campaign was not found in this browser', 'err');
      navigate('history', true);
      return;
    }
    S.c = null;
    $('#hView').hidden = true;
    $('#hList').hidden = false;
    renderOverview(overview(list));
    S.rows = list.map(historyRow);
    renderTable();
  }

  /* ================= overview ================= */
  function renderOverview(o) {
    const card = (id, n, label, note, cls = '') => `<div class="stat ${cls}"><b id="${id}">${fmtN(n)}</b><span>${label}</span><small>${note}</small></div>`;
    $('#hCards').innerHTML =
      card('ovTotal', o.total, 'Total campaigns', o.ready ? `Includes ${fmtN(o.ready)} Ready` : 'Draft, Ready and Exported')
      + card('ovDraft', o.draft, 'Draft campaigns', 'Still being edited')
      + card('ovExported', o.exported, 'Exported campaigns', 'Spreadsheet downloaded', 'n')
      + card('ovSent', o.sent, `Recipients reported as ${MERGO_SENT} by Mergo`, 'From imported results; not inbox delivery', 'g');
    $('#hTests').textContent = o.tests ? `${plural(o.tests, 'test campaign')} and all test sheets are left out of these numbers.` : 'Test campaigns and test sheets are left out of these numbers.';
  }

  /* ================= table ================= */
  const fill = (sel, any, opts) => { $(sel).innerHTML = `<option value="">${any}</option>${opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}`; };
  fill('#hStatus', 'All statuses', Object.values(STATUS).map(v => [v, v]));
  fill('#hResult', 'All results', Object.values(RESULT).map(v => [v, v]));
  fill('#hType', 'Production and test', [['production', 'Production only'], ['test', 'Test only']]);
  $('#hSort').innerHTML = [
    ['created:desc', 'Newest first'], ['created:asc', 'Oldest first'], ['name:asc', 'Name A–Z'], ['name:desc', 'Name Z–A'],
    ['recipients:desc', 'Most recipients'], ['recipients:asc', 'Fewest recipients'], ['audience:asc', 'Course A–Z'], ['audience:desc', 'Course Z–A'],
    ['status:asc', 'Status: Draft first'], ['status:desc', 'Status: Exported first'], ['result:asc', 'Results: not exported first'], ['result:desc', 'Results: imported first'],
  ].map(([v, l]) => `<option value="${v}">${l}</option>`).join('');

  function renderTable() {
    const list = sortHistory(filterHistory(S.rows, S.filters), S.sort);
    const pg = paginate(list, S.page);
    S.page = pg.page;
    $('#hSort').value = `${S.sort.key}:${S.sort.dir}`;
    $('#hReset').disabled = !Object.values(S.filters).some(Boolean);
    $('#hCount').textContent = list.length === S.rows.length ? plural(list.length, 'campaign') : `${fmtN(list.length)} of ${plural(S.rows.length, 'campaign')}`;
    $('#hTable').innerHTML = pg.rows.length ? `<thead><tr>${COLS.map(([k, l]) => {
      const on = S.sort.key === k;
      return `<th aria-sort="${on ? (S.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button class="sort" type="button" data-sort="${k}">${l}<span aria-hidden="true">${on ? (S.sort.dir === 'asc' ? '↑' : '↓') : ''}</span></button></th>`;
    }).join('')}<th><span class="sr">Action</span></th></tr></thead><tbody>${pg.rows.map(r => `<tr data-id="${esc(r.id)}">
        <td data-l="Campaign"><b class="cn">${esc(r.name)}</b> ${r.isTest ? testBadge : ''}</td>
        <td data-l="Created" class="nw">${esc(fmtDate(r.createdAt))}</td>
        <td data-l="Course and year">${few(r.courses)}<div class="muted small">${few(r.years, 4)}</div></td>
        <td data-l="Recipients">${fmtN(r.recipients)}</td>
        <td data-l="Status">${statusBadge(r.status)}</td>
        <td data-l="Mergo results">${resultBadge(r.result)}</td>
        <td class="actions"><a class="btn outline" href="#history/${encodeURIComponent(r.id)}" aria-label="View campaign ${esc(r.name)}">View<span>campaign</span></a></td></tr>`).join('')}</tbody>` : '';
    $('#hEmpty').hidden = !!pg.rows.length;
    $('#hEmpty').innerHTML = S.rows.length ? '<p>No campaigns match this search and these filters.</p>'
      : '<p><b>No campaigns yet.</b> Select Candidates on the <a href="#candidates">Candidates</a> page and click Create Campaign.</p><button class="btn outline" id="hDemo" type="button">Load the demo workspace</button><p class="small">Fictional Candidates and campaigns, plus the verified live-test result.</p>';
    $('#hPager').innerHTML = pager(pg, 'hp');
  }
  const pager = (pg, attr) => (pg.pages > 1 ? `<button class="btn outline" type="button" data-${attr}="-1" ${pg.page ? '' : 'disabled'}>‹ Previous</button>
    <span>Page ${pg.page + 1} of ${pg.pages} · ${fmtN(pg.from)}–${fmtN(pg.to)} of ${fmtN(pg.total)}</span>
    <button class="btn outline" type="button" data-${attr}="1" ${pg.page < pg.pages - 1 ? '' : 'disabled'}>Next ›</button>` : '');

  const FIELDS = { '#hSearch': 'q', '#hStatus': 'status', '#hResult': 'result', '#hType': 'type' };
  for (const [sel, key] of Object.entries(FIELDS)) $(sel).addEventListener('input', e => { S.filters[key] = e.target.value; S.page = 0; renderTable(); });
  $('#hSort').addEventListener('change', e => { const [key, dir] = e.target.value.split(':'); S.sort = { key, dir }; S.page = 0; renderTable(); });
  $('#hReset').addEventListener('click', () => { S.filters = emptyHistoryFilters(); for (const sel of Object.keys(FIELDS)) $(sel).value = ''; S.page = 0; renderTable(); });
  $('#hList').addEventListener('click', async e => {
    if (e.target.id === 'hDemo') {
      e.target.disabled = true;
      try { await loadDemo(); toast('✔ Demo workspace loaded', 'ok'); } catch (err) { toast(err.message, 'err'); }
      render(null);
      return;
    }
    const s = e.target.closest('[data-sort]'), p = e.target.closest('[data-hp]');
    if (s) {
      const key = s.dataset.sort, first = ['created', 'recipients'].includes(key) ? 'desc' : 'asc';
      S.sort = { key, dir: S.sort.key === key ? (S.sort.dir === 'asc' ? 'desc' : 'asc') : first };
      S.page = 0; renderTable();
      $(`[data-sort="${key}"]`)?.focus();
    } else if (p) { S.page += Number(p.dataset.hp); renderTable(); }
  });

  /* ================= details ================= */
  function showDetails(c) {
    S.c = c; S.recPage = 0;
    $('#hList').hidden = true;
    $('#hView').hidden = false;
    const isTest = isTestCampaign(c), row = historyRow(c), live = liveExports(c), tests = testExports(c);
    $('#hvName').textContent = displayName(c);
    $('#hvBadges').innerHTML = `${statusBadge(c.status)} ${isTest ? testBadge : ''}`;
    $('#hvOpen').href = `#builder/${encodeURIComponent(c.id)}`;
    $('#hvOpen').textContent = c.status === STATUS.DRAFT ? 'Edit in builder' : 'Open in builder';
    $('#hvType').textContent = isTest ? 'Change to Production' : 'Change to Test';
    $('#hvTestNote').hidden = !isTest;
    $('#hvTestNote').innerHTML = '<b>Test campaign.</b> Left out of the overview numbers. It can only make test spreadsheets.';
    $('#hvNote').textContent = c.note || '';
    $('#hvNote').hidden = !c.note;

    // Content, as written: variables stay visible.
    $('#hvSubject').textContent = c.subject || '(no subject)';
    const html = sanitizeHtml(c.bodyHtml);
    frame.srcdoc = previewDoc(htmlToText(html) ? html : '<p class="empty">The email body is empty.</p>');
    $('#hvContentNote').textContent = changedSinceTest(c)
      ? 'This campaign went back to Draft after its last test sheet, so the content may differ from what was tested.'
      : c.status === STATUS.EXPORTED ? 'Locked since export: this is the content the spreadsheet was made for.' : 'Current content. It is locked when the campaign is exported.';

    $('#hvFacts').innerHTML = [
      ['Campaign type', esc(c.type)], ['Sending method', esc(methodName(c))], ['Created', esc(fmtTime(c.createdAt))], ...(c.readyAt ? [['Marked Ready', esc(fmtTime(c.readyAt))]] : []), ...(c.exportedAt ? [['First exported', esc(fmtTime(c.exportedAt))]] : []),
      ['Last change', esc(fmtTime(c.updatedAt))], ['Course', few(row.courses, 14)], ['Passing Out Year', few(row.years, 20)], ['Recipients', fmtN(row.recipients)], ...(c.attachments?.length ? [['Attachments', esc(listText(c.attachments))]] : []),
      ['If College is empty', c.fallbacks?.College ? `"${esc(c.fallbacks.College)}"` : '<span class="muted">left blank</span>'],
    ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

    // Status breakdown: recipient sheets only.
    const b = statusBreakdown(live);
    $('#hvResultBadge').innerHTML = resultBadge(resultStatus(live));
    $('#hvBreakdown').innerHTML = live.length ? `<table class="tbl small-tbl keep"><thead><tr><th>Merge status</th><th>Recipients</th></tr></thead><tbody>${
      b.statuses.map(s => `<tr><td>${esc(s.status)}</td><td>${fmtN(s.count)}</td></tr>`).join('')}${
      b.blank ? `<tr><td class="muted">Left empty by Mergo</td><td>${fmtN(b.blank)}</td></tr>` : ''}${
      b.noResult ? `<tr><td class="muted">No result imported</td><td>${fmtN(b.noResult)}</td></tr>` : ''}</tbody><tfoot><tr><td>Exported recipients</td><td id="hvExportedN">${fmtN(b.total)}</td></tr></tfoot></table>
      <p class="small muted">Each Mail ID counts once, even if the spreadsheet was downloaded again. ${MERGO_SENT} is what Mergo reported. It does not confirm that the email reached the inbox.</p>`
      : '<p class="small muted">Nothing to show yet: the recipient spreadsheet has not been downloaded.</p>';

    renderRecipients();
    $('#hvExports').innerHTML = exportsTable(live, 'hvExportTable') || '<p class="small muted">The recipient spreadsheet has not been downloaded.</p>';
    const cards = list => list.filter(e => e.results).slice().reverse().map(resultCard).join('');
    $('#hvResults').innerHTML = cards(live) || `<p class="small muted">${live.length ? 'No Mergo results imported yet. Import them on the Mergo tab in the builder.' : 'Results appear here after the spreadsheet is exported, sent with Mergo and imported back.'}</p>`;
    $('#hvTests').hidden = !tests.length;
    $('#hvTestExports').innerHTML = exportsTable(tests, 'hvTestTable');
    $('#hvTestResults').innerHTML = cards(tests) || '<p class="small muted">No results imported for the test sheets.</p>';
  }

  function renderRecipients() {
    const c = S.c, hasLive = liveExports(c).length > 0;
    const pg = paginate(recipientOutcomes(c), S.recPage, REC_PAGE);
    S.recPage = pg.page;
    const outcome = r => (r.leftOut ? `<span class="muted">Left out: ${esc(r.leftOut)}</span>` : !r.exported ? dash
      : r.status ? esc(r.status) : `<span class="muted">${r.status === '' ? 'Left empty by Mergo' : 'No result imported'}</span>`);
    $('#hvRecN').textContent = plural(pg.total, 'recipient');
    $('#hvRecTable').innerHTML = pg.rows.length ? `<thead><tr><th>Name</th><th>Mail ID</th><th>Course</th><th>Passing Out Year</th><th>College</th>${hasLive ? '<th>Merge status</th>' : ''}</tr></thead><tbody>${
      pg.rows.map(r => `<tr><td data-l="Name">${esc(r.name)}</td><td data-l="Mail ID">${esc(r.email)}</td><td data-l="Course">${esc(r.course)}</td><td data-l="Passing Out Year">${esc(r.passing_year)}</td>
        <td data-l="College">${r.college ? esc(r.college) : dash}</td>${hasLive ? `<td data-l="Merge status">${outcome(r)}</td>` : ''}</tr>`).join('')}</tbody>` : '';
    $('#hvRecPager').innerHTML = pager(pg, 'hr');
  }
  $('#hvRecPager').addEventListener('click', e => { const p = e.target.closest('[data-hr]'); if (p) { S.recPage += Number(p.dataset.hr); renderRecipients(); } });

  $('#hvType').addEventListener('click', async () => {
    const toTest = !isTestCampaign(S.c), id = S.c.id, type = toTest ? TYPE.TEST : TYPE.PRODUCTION;
    if (!(await ask(`Change to a ${type} campaign?`,
      toTest ? 'It leaves the overview numbers and can only make test spreadsheets. Its content, recipients and results do not change.'
        : 'It is included in the overview numbers and can download its recipient spreadsheet. Test sheets and their results still never count.', `Change to ${type}`))) return;
    try {
      const c = await campaigns.get(id);
      if (!c) return;
      const saved = await campaigns.save(setCampaignType(c, type, new Date().toISOString()));
      if (S.c?.id === id) showDetails(saved);
      toast(`This is now a ${type} campaign`, 'ok');
    } catch (err) { toast(err.message, 'err'); }
  });

  return { render };
}
