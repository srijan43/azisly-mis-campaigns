/* Candidates page: import Candidates from Excel, filter, search, page and select recipients,
   then hand the selection to the Campaign Builder. DOM only: rules live in src/domain. */
import { $, $$, esc, fmtN, plural, toast, fileProblem } from './ui.js';
import {
  emptyFilters, filterCandidates, sortCandidates, facets, paginate,
  selectIds, deselectIds, toggleId, selectAllFiltered, selectionState, pruneSelection, resolveRecipients,
} from '../domain/audience.js';
import { analyseImport } from '../domain/importer.js';
import { MAX_DEMO_RECIPIENTS } from '../domain/direct.js';
// SheetJS is large: load it only when a file is read or built.
const excel = () => import('../services/excel.js');
import { storageUsage } from '../services/storage.js';
import { saveAudienceHandoff, clearAudienceHandoff } from '../services/handoff.js';
import { FICTIONAL_CANDIDATES } from '../data/fictional-candidates.js';
import { SAMPLE_IMPORT_AOA } from '../data/sample-import.js';

const MS = {
  course: { el: '#msCourse', label: 'Course', key: 'courses', facet: 'courses', parse: v => v },
  year: { el: '#msYear', label: 'Passing Out Year', key: 'years', facet: 'years', parse: Number },
};

export function mountAudience({ store, storage, demoList, onCreateCampaign }) {
  const S = { all: [], filters: emptyFilters(), page: 0, sel: new Set(), open: null, busy: false };

  /* ---------- data ---------- */
  async function reload() {
    S.all = sortCandidates(await store.listAll());
    S.sel = pruneSelection(S.sel, S.all);
    render();
  }
  const matching = () => filterCandidates(S.all, S.filters);

  /* ---------- import ---------- */
  function importError(msg) {
    const e = $('#importErr');
    e.textContent = msg; e.hidden = !msg;
  }

  async function importFile(f) {
    const problem = fileProblem(f);
    if (problem) importError(problem);
    else await importBuffer(f.name, await f.arrayBuffer());
    fileIn.value = '';
  }

  async function importBuffer(name, buffer) {
    if (S.busy) return;
    importError('');
    if (!/\.xlsx$/i.test(name)) return importError('Only .xlsx files are accepted. In Excel use File → Save As → "Excel Workbook (.xlsx)".');
    S.busy = true;
    try {
      const { readWorkbook } = await excel();
      const wb = readWorkbook(buffer);
      if (wb.error) return importError(`${wb.error} Download the template, copy your data into it and try again.`);
      const result = analyseImport(wb.aoa, S.all, { startRow: wb.startRow, currentYear: new Date().getFullYear() });
      if (result.error) return importError(result.error);
      const { added, rejected } = await store.addMany(result.candidates);
      // The store is the last check (like the database in the MIS): anything it refuses becomes a duplicate.
      if (rejected.length) {
        const refused = new Map(rejected.map(r => [r.record.id, r.reason]));
        const byEmail = new Map(result.candidates.map(c => [c.email, c.id]));
        for (const r of result.rows) {
          const id = r.status === 'imported' && byEmail.get(r.row['Mail ID']);
          if (id && refused.has(id)) { r.status = 'dup'; r.reason = refused.get(id); }
        }
      }
      const summary = { ...result.summary, imported: added.length, dup: result.rows.filter(r => r.status === 'dup').length };
      renderSummary(name, summary, result.rows);
      await reload();
      fillDemoList(result.rows);
      toast(added.length ? `✔ ${plural(added.length, 'Candidate')} imported` : 'No new Candidates imported', added.length ? 'ok' : '');
    } catch (err) {
      console.warn(err);
      importError(err.message || 'The import failed.');
    } finally {
      S.busy = false;
      $('#fileIn').value = '';
    }
  }

  /** Direct Email may reach the people of an uploaded file during a demo. Rows uploaded before count too. */
  function fillDemoList(rows) {
    const stored = new Set(S.all.map(c => c.email));
    const { found, added } = demoList.add(rows.filter(r => r.status !== 'fix').map(r => r.row['Mail ID']).filter(e => stored.has(e)));
    $('#demoNote').hidden = !found;
    $('#demoNote').className = `notice ${added ? 'info' : 'warn'}`;
    $('#demoNote').innerHTML = added ? `<b>Demo list.</b> ${plural(found, 'Mail ID')} from this file will be added when you open Direct Email. Selected Candidates on that list get real emails, so upload only people who agreed.`
      : `<b>Not added to the demo list.</b> It holds at most ${MAX_DEMO_RECIPIENTS} addresses. Upload a smaller file, or clear the list on the Direct Email tab and upload again.`;
  }

  function renderSummary(name, s, rows) {
    $('#summaryTitle').textContent = `Import summary · ${name}`;
    $('#stTotal').textContent = fmtN(s.total);
    $('#stImported').textContent = fmtN(s.imported);
    $('#stFix').textContent = fmtN(s.fix);
    $('#stDup').textContent = fmtN(s.dup);
    $('#stFixed').textContent = fmtN(s.autoFixed);
    const issues = rows.filter(r => r.status !== 'imported');
    $('#issuesWrap').hidden = !issues.length;
    $('#issuesTable').innerHTML = issues.length ? `<thead><tr><th>Row</th><th>Name</th><th>Mail ID</th><th>Status</th><th>Reason</th></tr></thead><tbody>${
      issues.map(r => `<tr><td data-l="Row">${r.n}</td><td data-l="Name">${esc(r.raw['Name'])}</td><td data-l="Mail ID">${esc(r.raw['Mail ID'])}</td>
        <td data-l="Status"><span class="tag ${r.status === 'fix' ? 'r' : 'a'}">${r.status === 'fix' ? 'Needs fix' : 'Duplicate'}</span></td>
        <td data-l="Reason">${esc(r.reason)}</td></tr>`).join('')}</tbody>` : '';
    $('#summary').hidden = false;
  }

  const fileIn = $('#fileIn'), drop = $('#drop');
  fileIn.addEventListener('change', async () => { const f = fileIn.files[0]; if (f) importFile(f); });
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } });
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', async e => { const f = e.dataTransfer.files[0]; if (f) importFile(f); });
  $('#tplBtn').addEventListener('click', async () => { const x = await excel(); x.saveFile('Azisly_candidate_template.xlsx', x.templateBuffer()); });
  $('#sampleBtn').addEventListener('click', async () => importBuffer('sample-fictional-candidates.xlsx', (await excel()).workbookBuffer(SAMPLE_IMPORT_AOA)));
  $('#summaryClose').addEventListener('click', () => { $('#summary').hidden = true; });
  $('#seedBtn').addEventListener('click', async () => {
    try {
      const { added } = await store.addMany(FICTIONAL_CANDIDATES);
      await reload();
      toast(added.length ? `✔ ${plural(added.length, 'fictional Candidate')} added` : 'The fictional Candidates are already loaded', added.length ? 'ok' : '');
    } catch (err) { toast(err.message, 'err'); }
  });

  /* ---------- filters ---------- */
  function renderMs() {
    const fc = facets(S.all, S.filters);
    for (const [id, m] of Object.entries(MS)) {
      const chosen = S.filters[m.key];
      const val = !chosen.length ? 'All' : chosen.length === 1 ? String(chosen[0]) : `${chosen.length} selected`;
      const open = S.open === id;
      const focused = document.activeElement?.closest?.(m.el) ? document.activeElement.value : null;
      $(m.el).innerHTML = `<button class="ms-btn${chosen.length ? ' on' : ''}" type="button" data-ms="${id}" aria-expanded="${open}" aria-haspopup="true">
          <span class="ms-l">${m.label}</span><span class="ms-v">${esc(val)}</span><span class="caret" aria-hidden="true"></span></button>
        <div class="ms-panel" ${open ? '' : 'hidden'} role="group" aria-label="${m.label}">
          ${fc[m.facet].length ? fc[m.facet].map(o => `<label class="${o.count ? '' : 'zero'}"><input type="checkbox" data-ms-opt="${id}" value="${esc(o.value)}" ${chosen.map(String).includes(String(o.value)) ? 'checked' : ''}>
            <span>${esc(o.value)}</span><span class="n">${fmtN(o.count)}</span></label>`).join('') : '<p class="muted small">No Candidates yet</p>'}
          ${chosen.length ? `<button class="link" type="button" data-ms-clear="${id}">Clear ${m.label}</button>` : ''}
        </div>`;
      if (focused != null) $(`${m.el} input[value="${CSS.escape(String(focused))}"]`)?.focus();
    }
  }

  function setFilters(next) {
    S.filters = { ...S.filters, ...next };
    S.page = 0;
    render();
  }

  $('#candCard').addEventListener('click', e => {
    const b = e.target.closest('[data-ms]');
    if (b) { S.open = S.open === b.dataset.ms ? null : b.dataset.ms; renderMs(); return; }
    const c = e.target.closest('[data-ms-clear]');
    if (c) { setFilters({ [MS[c.dataset.msClear].key]: [] }); return; }
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      const [id, v] = [chip.dataset.chip, chip.dataset.v];
      const m = MS[id];
      setFilters({ [m.key]: S.filters[m.key].filter(x => String(x) !== v) });
    }
  });
  $('#candCard').addEventListener('change', e => {
    const o = e.target.closest('[data-ms-opt]');
    if (o) {
      const m = MS[o.dataset.msOpt], v = m.parse(o.value);
      const cur = S.filters[m.key].filter(x => String(x) !== String(v));
      setFilters({ [m.key]: o.checked ? [...cur, v] : cur });
      return;
    }
    const row = e.target.closest('[data-pick]');
    if (row) { S.sel = toggleId(S.sel, row.dataset.pick); renderSelection(); return; }
    if (e.target.id === 'pickPage') {
      const ids = pageRows().map(c => c.id);
      S.sel = e.target.checked ? selectIds(S.sel, ids) : deselectIds(S.sel, ids);
      renderSelection();
    }
  });
  document.addEventListener('click', e => {
    // isConnected: a click inside a menu re-renders it, leaving e.target detached; that is not an outside click
    if (S.open && e.target.isConnected && !e.target.closest('.ms')) { S.open = null; renderMs(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.open) { const id = S.open; S.open = null; renderMs(); $(`[data-ms="${id}"]`)?.focus(); }
  });
  let searchTimer;
  $('#search').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => setFilters({ q: e.target.value }), 150);
  });
  $('#resetFilters').addEventListener('click', () => { $('#search').value = ''; S.open = null; setFilters(emptyFilters()); });

  /* ---------- selection ---------- */
  $('#selectAllBtn').addEventListener('click', () => { S.sel = selectAllFiltered(S.sel, S.all, S.filters); renderSelection(); });
  $('#clearSel').addEventListener('click', () => { S.sel = new Set(); renderSelection(); });
  $('#pageNotice').addEventListener('click', e => {
    if (e.target.closest('[data-select-matching]')) { S.sel = selectAllFiltered(S.sel, S.all, S.filters); renderSelection(); }
    if (e.target.closest('[data-clear-sel]')) { S.sel = new Set(); renderSelection(); }
  });
  $('#createBtn').addEventListener('click', () => {
    const { recipients, skipped } = resolveRecipients(S.all, S.sel);
    if (!recipients.length) return;
    try { saveAudienceHandoff(storage, { candidateIds: recipients.map(c => c.id), filters: S.filters }); }
    catch { toast('Browser storage is full. Delete some campaigns or Candidates and try again.', 'err'); return; }
    if (skipped.length) toast(`${plural(skipped.length, 'duplicate recipient')} left out`);
    onCreateCampaign();
  });

  /* ---------- table ---------- */
  let current = null;
  const pageRows = () => current?.rows || [];

  function renderTable() {
    const list = matching();
    current = paginate(list, S.page);
    S.page = current.page;
    const rows = current.rows;
    $('#candTable').innerHTML = rows.length ? `<thead><tr>
        <th class="pick"><input type="checkbox" id="pickPage" aria-label="Select all Candidates on this page"></th>
        <th>Name</th><th>Mail ID</th><th>Phone</th><th>Course</th><th>Passing Out Year</th><th>College</th></tr></thead><tbody>${
      rows.map(c => `<tr data-id="${esc(c.id)}">
        <td class="pick"><input type="checkbox" data-pick="${esc(c.id)}" aria-label="Select ${esc(c.name)}"></td>
        <td data-l="Name">${esc(c.name)}</td><td data-l="Mail ID">${esc(c.email)}</td><td data-l="Phone">${esc(c.phone)}</td>
        <td data-l="Course">${esc(c.course)}</td><td data-l="Passing Out Year">${esc(c.passing_year)}</td>
        <td data-l="College">${c.college ? esc(c.college) : '<span class="muted">–</span>'}</td></tr>`).join('')}</tbody>` : '';
    const empty = $('#candEmpty');
    empty.hidden = !!rows.length;
    empty.innerHTML = S.all.length
      ? '<p>No Candidates match these filters.</p><button class="btn outline" type="button" data-reset>Reset filters</button>'
      : '<p><b>No Candidates yet.</b> Import an .xlsx file above, try the sample file, or load the 50 fictional Candidates.</p>';
    empty.querySelector('[data-reset]')?.addEventListener('click', () => $('#resetFilters').click());
    $('#pager').innerHTML = current.pages > 1 ? `<button class="btn outline" data-pg="-1" type="button" ${current.page ? '' : 'disabled'}>‹ Previous</button>
      <span>Page ${current.page + 1} of ${current.pages} · ${fmtN(current.from)}–${fmtN(current.to)} of ${fmtN(current.total)}</span>
      <button class="btn outline" data-pg="1" type="button" ${current.page < current.pages - 1 ? '' : 'disabled'}>Next ›</button>` : '';
  }
  $('#pager').addEventListener('click', e => {
    const b = e.target.closest('[data-pg]');
    if (b) { S.page += Number(b.dataset.pg); renderTable(); renderSelection(); $('#candCard').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  });

  function renderSelection() {
    const list = matching(), ids = pageRows().map(c => c.id);
    $$('[data-pick]').forEach(cb => { cb.checked = S.sel.has(cb.dataset.pick); cb.closest('tr').classList.toggle('sel', cb.checked); });
    const head = $('#pickPage');
    if (head) { const st = selectionState(S.sel, ids); head.checked = st === 'all'; head.indeterminate = st === 'some'; }
    const outside = [...S.sel].length - list.filter(c => S.sel.has(c.id)).length;
    $('#matchCount').textContent = fmtN(list.length);
    $('#totalCount').textContent = list.length !== S.all.length ? `of ${fmtN(S.all.length)}` : '';
    $('#selCount').textContent = fmtN(S.sel.size) + (outside ? ` (${fmtN(outside)} outside these filters)` : '');
    const allMatchingSelected = list.length > 0 && list.every(c => S.sel.has(c.id));
    $('#selectAllBtn').disabled = !list.length || allMatchingSelected;
    $('#selectAllBtn').textContent = `Select all ${fmtN(list.length)} matching`;
    $('#clearSel').disabled = !S.sel.size;
    $('#createBtn').disabled = !S.sel.size;
    $('#createBtn').textContent = S.sel.size ? `Create Campaign (${fmtN(S.sel.size)})` : 'Create Campaign';
    const n = $('#pageNotice');
    const pageAll = ids.length && selectionState(S.sel, ids) === 'all';
    if (allMatchingSelected && list.length > ids.length) {
      n.innerHTML = `All ${fmtN(list.length)} matching Candidates are selected, across ${plural(current.pages, 'page')}. <button class="link" type="button" data-clear-sel>Clear selection</button>`;
      n.hidden = false;
    } else if (pageAll && list.length > ids.length) {
      n.innerHTML = `All ${fmtN(ids.length)} Candidates on this page are selected. <button class="link" type="button" data-select-matching>Select all ${fmtN(list.length)} matching Candidates</button>`;
      n.hidden = false;
    } else n.hidden = true;
  }

  function renderChips() {
    const chips = [];
    for (const [id, m] of Object.entries(MS)) for (const v of S.filters[m.key])
      chips.push(`<button class="chip" type="button" data-chip="${id}" data-v="${esc(v)}" aria-label="Remove ${m.label} ${esc(v)}">${m.label}: ${esc(v)} <span aria-hidden="true">×</span></button>`);
    if (S.filters.q.trim()) chips.push(`<span class="chip plain">Search: “${esc(S.filters.q.trim())}”</span>`);
    $('#chips').innerHTML = chips.join('');
    $('#resetFilters').disabled = !chips.length;
  }

  function renderUsage() {
    const { percent } = storageUsage(storage);
    const u = $('#usage');
    u.textContent = `Browser storage: ${percent}% used${percent >= 80 ? '. Delete campaigns or clear Candidates before importing more.' : ''}`;
    u.className = percent >= 80 ? 'tag a' : 'muted';
  }

  function render() { renderMs(); renderChips(); renderTable(); renderSelection(); renderUsage(); }

  /* ---------- clear all ---------- */
  $('#clearAllBtn').addEventListener('click', () => $('#confirmDlg').showModal());
  $('#dlgNo').addEventListener('click', () => $('#confirmDlg').close());
  $('#dlgYes').addEventListener('click', async () => {
    await store.clear();
    demoList.clear();
    clearAudienceHandoff(storage);
    S.sel = new Set();
    $('#confirmDlg').close();
    $('#summary').hidden = true;
    await reload();
    toast('All Candidates cleared from this browser');
  });

  return { reload };
}
