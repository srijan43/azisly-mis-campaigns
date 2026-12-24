/* Mergo tab of the Campaign builder: recipient confirmation, spreadsheet export, copy helpers,
   guided Mergo steps, test sheet, opt-out list and result import.
   This app never sends email and never claims delivery: Mergo sends, and its own
   "Merge status" values are shown exactly as written. */
import { $, esc, fmtN, plural, toast, ask, fmtTime } from './ui.js';
import {
  MERGO_HEADERS, LARGE_EXPORT, buildRecipientRows, verifyAgainstPreview, buildTestRows,
  readResultSheet, reconcileResults, bestExportFor, exportFileName,
} from '../domain/mergo.js';
import { canExport, recordExport, attachResults, lastLiveExport, STATUS } from '../domain/campaign.js';
import { htmlToText, sanitizeHtml } from '../domain/sanitize.js';

const excel = () => import('../services/excel.js');
const TEST_KEY = 'azislyCampaigns.testAddresses.v1';   // remembered in this browser only

/* ---------- clipboard ---------- */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    t.style.cssText = 'position:fixed;left:-9999px';
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove();
    return ok;
  }
}
async function copyRich(html, text) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    return true;
  } catch {
    const d = document.createElement('div');
    d.contentEditable = 'true';
    d.style.cssText = 'position:fixed;left:-9999px';
    d.innerHTML = html;                                  // html is already sanitised
    document.body.append(d);
    const r = document.createRange(); r.selectNodeContents(d);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const ok = document.execCommand('copy'); d.remove();
    return ok;
  }
}

export function mountMergo({ getCampaign, commit, optouts, storage, onOptOuts = () => {} }) {
  const S = { optOut: new Set(), build: null };

  async function refreshOptOuts() { S.optOut = await optouts.emails(); onOptOuts(S.optOut); }

  /* ---------- step 1: confirm ---------- */
  function renderSummary() {
    const c = getCampaign();
    const ok = canExport(c);
    $('#mgNotReady').hidden = ok;
    S.build = buildRecipientRows(c, S.optOut);
    const { rows, excluded, neutralised } = S.build;
    const v = verifyAgainstPreview(c, rows);
    const reasons = excluded.reduce((m, e) => ({ ...m, [e.reason]: (m[e.reason] || 0) + 1 }), {});
    $('#mgSummary').innerHTML = `
      <div class="stats">
        <div class="stat g"><b id="mgRows">${fmtN(rows.length)}</b><span>Will be exported</span></div>
        <div class="stat a"><b id="mgExcluded">${fmtN(excluded.length)}</b><span>Left out</span></div>
        <div class="stat"><b>${fmtN(c.recipients.length)}</b><span>Campaign recipients</span></div>
      </div>
      <ul class="checks">
        <li class="${v.ok ? 'ok' : 'warn'}" id="mgVerify">${v.ok
          ? `✓ Spreadsheet values match the preview for all ${plural(v.checked, 'recipient')} (subject and body checked as Mergo would merge them).`
          : `! ${plural(v.mismatches.length, 'difference')} from the preview: ${esc(v.mismatches.slice(0, 5).map(m => `${m.email} (${m.part})`).join(', '))}${neutralised ? '. Cells starting with = + - or @ were made safe with a leading apostrophe.' : ''}`}</li>
        ${neutralised ? `<li class="warn">! ${plural(neutralised, 'cell')} started with a formula character (= + - @) and ${neutralised === 1 ? 'was' : 'were'} neutralised against spreadsheet formula injection.</li>` : ''}
        ${rows.length > LARGE_EXPORT ? `<li class="warn">! ${fmtN(rows.length)} rows. Mergo sends up to 2,000 emails a day depending on your Google account, Mergo plan and quota, and its free plan is reported to allow 30 emails per campaign. Check your quota before sending.</li>` : ''}
        ${c.fallbacks?.College ? `<li class="ok">✓ Empty College cells hold the fallback "${esc(c.fallbacks.College)}", as in the preview.</li>` : ''}
      </ul>
      ${excluded.length ? `<details class="excl" open><summary>${plural(excluded.length, 'recipient')} left out: ${esc(Object.entries(reasons).map(([k, n]) => `${k} ${n}`).join(' · '))}</summary>
        <div class="scroll"><table class="tbl"><thead><tr><th>Name</th><th>Mail ID</th><th>Reason</th></tr></thead><tbody>${
          excluded.map(e => `<tr><td data-l="Name">${esc(e.name)}</td><td data-l="Mail ID">${esc(e.email)}</td><td data-l="Reason">${esc(e.reason)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
    $('#mgConfirmText').textContent = `I confirm these ${plural(rows.length, 'recipient')} may receive this email.`;
    $('#mgConfirm').disabled = !ok || !rows.length;
    if (!ok) $('#mgConfirm').checked = false;
    renderDownload();
  }

  /* ---------- step 2: download ---------- */
  function renderDownload() {
    const c = getCampaign(), last = lastLiveExport(c);
    const btn = $('#mgDownload');
    btn.disabled = !canExport(c) || !$('#mgConfirm').checked || !S.build?.rows.length;
    btn.textContent = last ? 'Download again…' : 'Download spreadsheet (.xlsx)';
    btn.className = `btn ${last ? 'outline' : 'primary'}`;
    $('#mgDownloadNote').textContent = last ? `Already exported ${fmtTime(last.at)} (${plural(last.rows.length, 'row')}).` : 'Downloading marks the campaign Exported. It does not send anything.';
    const ex = (c.exports || []).slice().reverse();
    $('#mgExports').innerHTML = ex.length ? `<div class="scroll"><table class="tbl small-tbl" id="mgExportTable"><thead><tr><th>Downloaded</th><th>Type</th><th>Rows</th><th>File</th><th>Mergo results</th></tr></thead><tbody>${
      ex.map(e => `<tr><td data-l="Downloaded">${esc(fmtTime(e.at))}</td><td data-l="Type"><span class="tag ${e.kind === 'test' ? 'a' : 'g'}">${e.kind === 'test' ? 'Test' : 'Recipients'}</span></td>
        <td data-l="Rows">${fmtN(e.rows.length)}</td><td data-l="File" class="file">${esc(e.file)}</td><td data-l="Mergo results">${e.results ? `Imported ${esc(fmtTime(e.results.importedAt))}` : '<span class="muted">Not imported</span>'}</td></tr>`).join('')}</tbody></table></div>` : '';
  }
  $('#mgConfirm').addEventListener('change', renderDownload);

  $('#mgDownload').addEventListener('click', async () => {
    let c = getCampaign();
    if (!canExport(c) || !$('#mgConfirm').checked) return;
    const last = lastLiveExport(c);
    if (last && !(await ask('Download the recipient spreadsheet again?',
      `This campaign was already exported ${fmtTime(last.at)}. If both files are sent with Mergo, recipients get the email twice. Download again only to replace a lost file, and send only one copy.`,
      'Download again', { danger: true }))) return;
    await refreshOptOuts();
    const { rows, excluded, neutralised } = buildRecipientRows(c, S.optOut);
    if (!rows.length) { toast('Nobody left to export', 'err'); return; }
    const at = new Date().toISOString();
    const file = exportFileName(c.name, 'live', at);
    const x = await excel();
    x.saveFile(file, x.mergoBuffer(rows, MERGO_HEADERS));
    c = recordExport(c, { id: crypto.randomUUID(), kind: 'live', at, file, rows, excluded: excluded.map(e => ({ email: e.email, reason: e.reason })), neutralised });
    await commit(c);
    $('#mgConfirm').checked = false;
    toast(`✔ ${file} downloaded. Campaign marked Exported (not sent).`, 'ok');
  });

  /* ---------- step 4: copy ---------- */
  $('#mgCopySubject').addEventListener('click', async () => {
    const c = getCampaign();
    if (!c.subject.trim()) return toast('The subject is empty', 'err');
    toast((await copyText(c.subject)) ? '✔ Subject copied with its {{variables}}' : 'Copy failed. Select the subject on the Content tab and copy it', 'ok');
  });
  $('#mgCopyBody').addEventListener('click', async () => {
    const c = getCampaign();
    const html = sanitizeHtml(c.bodyHtml), text = htmlToText(html);
    if (!text) return toast('The body is empty', 'err');
    toast((await copyRich(html, text)) ? '✔ Formatted body copied. Paste it into the Gmail draft' : 'Copy failed. Select the body on the Content tab and copy it', 'ok');
  });

  /* ---------- test sheet ---------- */
  const testAddr = $('#mgTestAddr');
  try { testAddr.value = storage.getItem(TEST_KEY) || ''; } catch { /* storage blocked */ }
  function renderTest() {
    const c = getCampaign();
    $('#mgTestDownload').disabled = !canExport(c);
    const tests = (c.exports || []).filter(e => e.kind === 'test');
    const last = tests.at(-1);
    $('#mgTestInfo').innerHTML = last ? `<p class="small muted" id="mgTestLast">Last test sheet ${esc(fmtTime(last.at))}: ${esc((last.samples || []).map(s => `${s.email} gets ${s.as}'s version`).join('; '))}.</p>` : '';
  }
  $('#mgTestDownload').addEventListener('click', async () => {
    let c = getCampaign();
    if (!canExport(c)) return;
    const t = buildTestRows(c, testAddr.value);
    $('#mgTestErr').textContent = t.error || '';
    if (t.error) return;
    try { storage.setItem(TEST_KEY, t.rows.map(r => r['Email']).join(', ')); } catch { /* storage blocked */ }
    const at = new Date().toISOString();
    const file = exportFileName(c.name, 'test', at);
    const x = await excel();
    x.saveFile(file, x.mergoBuffer(t.rows, MERGO_HEADERS, 'Test'));
    c = recordExport(c, { id: crypto.randomUUID(), kind: 'test', at, file, rows: t.rows, excluded: [], neutralised: 0, samples: t.samples });
    await commit(c);
    toast(`✔ ${file} downloaded with ${plural(t.rows.length, 'test address', 'test addresses')}`, 'ok');
  });

  /* ---------- results ---------- */
  const resIn = $('#mgResultIn'), resDrop = $('#mgResultDrop');
  const resErr = m => { $('#mgResultErr').textContent = m || ''; $('#mgResultErr').hidden = !m; };
  async function importResults(name, buffer) {
    resErr('');
    let c = getCampaign();
    if (!(c.exports || []).length) return resErr('Export this campaign (or a test sheet) first. Results are matched against an export.');
    if (!/\.xlsx$/i.test(name)) return resErr('Upload the .xlsx file downloaded from Google Sheets (File → Download → Microsoft Excel).');
    const x = await excel();
    const wb = x.readResultWorkbook(buffer);
    if (wb.error) return resErr(wb.error);
    const sheet = readResultSheet(wb.aoa, wb.startRow);
    if (sheet.error) return resErr(sheet.error);
    const ex = bestExportFor(sheet, c.exports);
    if (!ex) return resErr('None of the Mail IDs in this file belong to this campaign\'s exports. Check that you uploaded the right sheet.');
    const r = reconcileResults(sheet, ex.rows);
    c = attachResults(c, ex.id, { importedAt: new Date().toISOString(), file: name, ...r });
    await commit(c);
    toast(`✔ Results imported for the ${ex.kind === 'test' ? 'test' : 'recipient'} sheet of ${fmtTime(ex.at)}`, 'ok');
  }
  resIn.addEventListener('change', async () => { const f = resIn.files[0]; if (f) await importResults(f.name, await f.arrayBuffer()); resIn.value = ''; });
  resDrop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); resIn.click(); } });
  ['dragenter', 'dragover'].forEach(t => resDrop.addEventListener(t, e => { e.preventDefault(); resDrop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => resDrop.addEventListener(t, e => { e.preventDefault(); resDrop.classList.remove('over'); }));
  resDrop.addEventListener('drop', async e => { const f = e.dataTransfer.files[0]; if (f) await importResults(f.name, await f.arrayBuffer()); });

  function renderResults() {
    const c = getCampaign();
    const withRes = (c.exports || []).filter(e => e.results).slice().reverse();
    $('#mgResults').innerHTML = withRes.map(e => {
      const r = e.results;
      const counts = Object.entries(r.statusCounts).sort((a, b) => b[1] - a[1]);
      const flag = (list, label, cls) => list.length ? `<details class="excl"><summary><span class="tag ${cls}">${plural(list.length, label)}</span></summary><ul class="plain">${list.slice(0, 200).map(x => `<li>${esc(typeof x === 'string' ? x : `${x.email || '(no Mail ID)'} · row ${x.n}${x.mergeStatus ? ` · "${x.mergeStatus}"` : ''}`)}</li>`).join('')}</ul></details>` : '';
      return `<div class="result" data-result="${esc(e.id)}">
        <div class="row between wrap"><b>${e.kind === 'test' ? 'Test sheet' : 'Recipient sheet'} of ${esc(fmtTime(e.at))}</b><span class="small muted">${esc(r.file)} · imported ${esc(fmtTime(r.importedAt))}</span></div>
        <p class="small">Matched <b class="mgMatched">${fmtN(r.matched.length)}</b> of ${fmtN(e.rows.length)} exported rows by Mail ID.</p>
        <table class="tbl small-tbl keep"><thead><tr><th>Merge status (exactly as written by Mergo)</th><th>Rows</th></tr></thead><tbody>${
          counts.map(([k, n]) => `<tr><td>${k ? esc(k) : '<span class="muted">(empty: Mergo wrote nothing in this row)</span>'}</td><td>${fmtN(n)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">No matched rows</td></tr>'}</tbody></table>
        <div class="flags">${flag(r.missing, 'exported row missing from the file', 'a')}${flag(r.unmatched, 'row not in this export', 'r')}${flag(r.duplicates, 'duplicate row', 'r')}</div>
        <details class="excl"><summary>Rows with Merge status and Merge date</summary><div class="scroll"><table class="tbl small-tbl"><thead><tr><th>Mail ID</th><th>Merge status</th><th>Merge date</th></tr></thead><tbody>${
          r.matched.slice(0, 500).map(m => `<tr><td data-l="Mail ID">${esc(m.email)}</td><td data-l="Merge status">${esc(m.mergeStatus) || '<span class="muted">–</span>'}</td><td data-l="Merge date">${esc(m.mergeDate) || '<span class="muted">–</span>'}</td></tr>`).join('')}</tbody></table></div></details>
        <p class="small muted">This app shows Mergo's values as they are and never marks a campaign as sent by itself.</p>
      </div>`;
    }).join('');
  }

  /* ---------- opt-outs ---------- */
  async function renderOptOuts() {
    const list = await optouts.list();
    $('#ooList').innerHTML = list.length ? `<div class="scroll"><table class="tbl small-tbl" id="ooTable"><thead><tr><th>Mail ID</th><th>Reason</th><th>Added</th><th></th></tr></thead><tbody>${
      list.map(o => `<tr><td data-l="Mail ID">${esc(o.email)}</td><td data-l="Reason">${esc(o.reason) || '<span class="muted">–</span>'}</td><td data-l="Added">${esc(fmtTime(o.at))}</td>
        <td class="actions"><button class="link danger" type="button" data-oo-rm="${esc(o.email)}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="small muted">Nobody has opted out yet.</p>';
  }
  $('#ooAddBtn').addEventListener('click', async () => {
    const emails = $('#ooAdd').value.split(/[\s,;]+/).filter(Boolean);
    if (!emails.length) { $('#ooErr').textContent = 'Enter at least one email address.'; return; }
    const { added, skipped } = await optouts.add(emails, $('#ooReason').value.trim());
    $('#ooErr').textContent = skipped.length ? skipped.map(s => `${s.email}: ${s.reason}`).join('; ') : '';
    $('#ooAdd').value = '';
    await refreshOptOuts();
    await renderOptOuts();
    renderSummary();
    if (added.length) toast(`✔ ${plural(added.length, 'address', 'addresses')} added to the opt-out list`, 'ok');
  });
  $('#ooList').addEventListener('click', async e => {
    const b = e.target.closest('[data-oo-rm]');
    if (!b || !(await ask('Remove from the opt-out list?', `${b.dataset.ooRm} will be included in future exports again.`, 'Remove', { danger: true }))) return;
    await optouts.remove(b.dataset.ooRm);
    await refreshOptOuts();
    await renderOptOuts();
    renderSummary();
  });

  async function render() {
    await refreshOptOuts();
    renderSummary();
    renderTest();
    renderResults();
    await renderOptOuts();
  }
  return { render };
}

export { STATUS };
