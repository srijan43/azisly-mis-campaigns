/* Export history and Mergo result cards, shared by the Mergo tab and campaign details.
   Mergo's values are shown exactly as written. */
import { esc, fmtN, plural, fmtTime } from './ui.js';

/** Table of downloaded sheets, newest first. '' when there are none. */
export function exportsTable(list, id) {
  const ex = (list || []).slice().reverse();
  return ex.length ? `<div class="scroll"><table class="tbl small-tbl" id="${id}"><thead><tr><th>Downloaded</th><th>Type</th><th>Rows</th><th>File</th><th>Mergo results</th></tr></thead><tbody>${
      ex.map(e => `<tr><td data-l="Downloaded">${esc(fmtTime(e.at))}</td><td data-l="Type"><span class="tag ${e.kind === 'test' ? 'a' : 'g'}">${e.kind === 'test' ? 'Test' : 'Recipients'}</span></td>
        <td data-l="Rows">${fmtN(e.rows.length)}</td><td data-l="File" class="file">${esc(e.file)}</td><td data-l="Mergo results">${e.results ? `Imported ${esc(fmtTime(e.results.importedAt))}` : '<span class="muted">Not imported</span>'}</td></tr>`).join('')}</tbody></table></div>` : '';
}

/** One export's imported results: matched rows, status counts, flags and the rows themselves. */
export function resultCard(e) {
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
      r.matched.slice(0, 500).map(m => `<tr><td data-l="Mail ID">${esc(m.email)}</td><td data-l="Merge status">${esc(m.mergeStatus) || '<span class="muted">–</span>'}</td><td data-l="Merge date">${esc(m.mergeDate) || '<span class="muted">–</span>'}</td></tr>`).join('')}</tbody></table></div>${r.matched.length > 500 ? `<p class="small muted">The first 500 of ${fmtN(r.matched.length)} rows are listed. The counts above cover all rows.</p>` : ''}</details>
    <p class="small muted">This app shows Mergo's values as they are and never marks a campaign as sent by itself.</p>
  </div>`;
}
