/* Campaign Builder (Phase 2 part): shows the recipients handed over from Audience.
   The editor itself (name, subject, body, variables, preview, drafts) arrives in Phase 3. */
import { $, esc, fmtN, plural } from './ui.js';
import { loadAudienceHandoff } from '../services/handoff.js';
import { resolveRecipients } from '../domain/audience.js';

const PREVIEW_ROWS = 10;

export function mountBuilder({ store, storage }) {
  async function render() {
    const box = $('#handoff');
    const h = loadAudienceHandoff(storage);
    if (!h || !h.candidateIds.length) {
      box.innerHTML = `<p class="sub">No recipients yet. On <a href="#audience">Audience</a>, select Candidates and click <b>Create Campaign</b>.</p>`;
      return;
    }
    const all = await store.listAll();
    const { recipients } = resolveRecipients(all, h.candidateIds);
    const missing = h.candidateIds.length - recipients.length;
    // Describe the recipients themselves (filters may have changed after they were picked)
    const uniq = (k, num) => [...new Set(recipients.map(c => c[k]))].sort(num ? (a, b) => a - b : undefined);
    const used = recipients.length ? [`Course: ${uniq('course').join(', ')}`, `Passing Out Year: ${uniq('passing_year', true).join(', ')}`] : [];
    box.innerHTML = `
      <div class="handoff-head">
        <div><b id="recipientCount">${fmtN(recipients.length)}</b> ${recipients.length === 1 ? 'recipient' : 'recipients'} from Audience
          ${used.length ? `<span class="muted">· ${esc(used.join(' · '))}</span>` : ''}</div>
        <a class="btn outline" href="#audience">Change recipients</a>
      </div>
      ${missing ? `<div class="notice info">${plural(missing, 'selected Candidate')} no longer exist in this browser and ${missing === 1 ? 'was' : 'were'} left out.</div>` : ''}
      ${recipients.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>Name</th><th>Mail ID</th><th>Course</th><th>Passing Out Year</th><th>College</th></tr></thead><tbody>${
        recipients.slice(0, PREVIEW_ROWS).map(c => `<tr><td data-l="Name">${esc(c.name)}</td><td data-l="Mail ID">${esc(c.email)}</td><td data-l="Course">${esc(c.course)}</td>
          <td data-l="Passing Out Year">${esc(c.passing_year)}</td><td data-l="College">${c.college ? esc(c.college) : '<span class="muted">–</span>'}</td></tr>`).join('')}
      </tbody></table></div>${recipients.length > PREVIEW_ROWS ? `<p class="muted small">Showing the first ${PREVIEW_ROWS} of ${fmtN(recipients.length)}.</p>` : ''}` : ''}`;
  }
  return { render };
}
