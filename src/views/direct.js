/* Direct Email tab of the Campaign builder: submit, consent, approval, test, sending and statuses.
   DOM only. The server decides everything; this page shows its answers. In Phase 1 every result comes
   from the fake sender, so every status is labelled Simulated. */
import { $, esc, fmtN, plural, toast, ask, fmtTime } from './ui.js';
import { paginate } from '../domain/audience.js';
import { STATUS, displayName, isDirect, isTestCampaign, liveExports, lockToDirect, releaseDirect } from '../domain/campaign.js';
import { CONSENT_SOURCES, KIND, MSG, RUN } from '../domain/direct.js';

const PAGE = 10;
const CLS = { Accepted: 'g', Replied: 'g', Failed: 'r', Bounced: 'r', Unknown: 'a', Unsubscribed: 'a' };
const simTag = on => (on ? ' <span class="tag a">Simulated</span>' : '');

export function mountDirect({ api, getCampaign, flush, commit, optouts }) {
  const S = { active: false, session: null, view: null, busy: false, timer: null, msgPage: 0, filter: '', shown: '', synced: '' };
  const now = () => new Date().toISOString();
  const show = (sel, on) => { $(sel).hidden = !on; };
  const error = m => { $('#deErr').textContent = m || ''; show('#deErr', !!m); };

  /** The browser's opt-out list as the server wants it. Throws when it can't be read, so nothing goes on without it. */
  const optOutList = async () => [...await optouts.emails()].map(email => ({ email, reason: 'Opt-out list' }));
  /** Sends opt-outs added since the last time, for example on the Mergo tab. */
  async function syncOptOuts() {
    const list = await optOutList(), key = list.map(o => o.email).sort().join();
    if (key === S.synced) return;
    await api.addOptOuts(list);
    S.synced = key;
  }

  /** Loads the session and the campaign's state on the server, then draws the tab. */
  async function load() {
    clearTimeout(S.timer);
    const c = getCampaign();
    if (!S.active || !c) return;
    if (S.shown !== c.id) { S.shown = c.id; S.view = null; S.msgPage = 0; S.filter = ''; $('#deConfirm').checked = false; }
    let session = null, view = null, down = false, problem = '';
    try {
      session = await api.session();
      if (session.user && isDirect(c)) { await syncOptOuts(); view = await api.view(c.id); }
    } catch (e) {
      if (e.status === 0) down = true;
      else if (e.status !== 404) problem = e.message;    // 404: locked here, but the server never got it
    }
    if (!S.active || getCampaign()?.id !== c.id) return;
    S.session = session; S.view = view;
    error(problem);
    draw(down);
    schedule();
  }
  /** Follows a run while it sends, and more slowly afterwards, because replies and bounces come later. */
  function schedule() {
    clearTimeout(S.timer);
    if (!S.active || !S.view?.runs.length) return;
    S.timer = setTimeout(() => (S.busy ? schedule() : load()), S.view.runs.some(r => r.status === RUN.SENDING) ? 700 : 4000);
  }
  /** One action at a time. work returns the new view, or nothing. */
  async function act(work, done) {
    if (S.busy) return;
    S.busy = true;
    try {
      const v = await work();
      if (v?.id && v.id === getCampaign()?.id) S.view = v;
      if (done) toast(done, 'ok');
    } catch (e) { toast(e.message || 'That did not work. Please try again.', 'err'); }
    finally { S.busy = false; await load(); }
  }

  /* ================= drawing ================= */
  function draw(down = false) {
    const c = getCampaign(), v = S.view, user = S.session?.user, set = S.session?.settings;
    show('#deDown', down);
    show('#deLogin', !down && !user);
    show('#deMain', !!user);
    if (!user) return;
    $('#deUser').textContent = user.email;
    show('#deMode', set.simulated);

    const direct = isDirect(c), mergo = liveExports(c).length > 0;
    show('#deMergo', mergo);
    show('#deNotReady', !mergo && !direct && c.status === STATUS.DRAFT);
    $('#deSubmit').disabled = mergo || c.status !== STATUS.READY || (direct && !!v);
    $('#deSubmit').textContent = direct && !v ? 'Submit again' : 'Use Direct Email';
    show('#deRelease', direct);
    $('#deSubmitNote').textContent = v ? `Submitted ${fmtTime(v.submittedAt)} with ${plural(v.recipients, 'recipient')}. Mergo is locked for this campaign.`
      : direct ? 'The server does not have this campaign yet.' : 'Locks this campaign to Direct Email, so it cannot also be exported for Mergo.';
    show('#deSteps', !!v);
    if (!v) return;
    const isTest = isTestCampaign(c);
    show('#deConsentCard', !isTest);
    show('#deApproveCard', !isTest);
    show('#deSendCard', !isTest);
    show('#deTestOnly', isTest);
    drawConsent(v);
    drawApproval(v);
    drawTest(v, set);
    drawSend(v, set);
    drawRuns(v);
  }

  function drawConsent(v) {
    const waiting = v.missingConsent.reduce((n, g) => n + g.count, 0);
    $('#deConsentState').innerHTML = waiting ? `<span class="tag a">${plural(waiting, 'recipient')} without consent</span>` : '<span class="tag g">No recipient is waiting for consent</span>';
    show('#deConsentForm', waiting > 0);
    const sel = $('#deCollege'), keep = sel.value;
    const options = `<option value="*">All colleges (${fmtN(waiting)})</option>${v.missingConsent.map(g => `<option value="=${esc(g.college)}">${esc(g.college || 'No College given')} (${fmtN(g.count)})</option>`).join('')}`;
    if (sel.dataset.options !== options) {
      sel.innerHTML = options; sel.dataset.options = options;
      if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
    }
  }

  function drawApproval(v) {
    const reasons = v.excluded.reduce((m, e) => m.set(e.reason, (m.get(e.reason) || 0) + 1), new Map());
    $('#deCounts').innerHTML = `<div class="stat g"><b id="deEligible">${fmtN(v.eligible)}</b><span>Will get the email</span></div>
      <div class="stat a"><b id="deExcluded">${fmtN(v.excluded.length)}</b><span>Left out</span></div><div class="stat"><b>${fmtN(v.recipients)}</b><span>Campaign recipients</span></div>`;
    const open = $('#deLeftOut details')?.open;
    $('#deLeftOut').innerHTML = v.excluded.length ? `<details class="excl"${open ? ' open' : ''}><summary>${plural(v.excluded.length, 'recipient')} left out: ${esc([...reasons].map(([k, n]) => `${k} ${n}`).join(' · '))}</summary>
      <div class="scroll"><table class="tbl small-tbl"><thead><tr><th>Name</th><th>Mail ID</th><th>Reason</th></tr></thead><tbody>${
        v.excluded.slice(0, 500).map(e => `<tr><td data-l="Name">${esc(e.name)}</td><td data-l="Mail ID">${esc(e.email)}</td><td data-l="Reason">${esc(e.reason)}</td></tr>`).join('')}</tbody></table></div></details>` : '';
    const ran = v.runs.some(r => r.kind === KIND.CAMPAIGN && r.current), ok = ran || v.approval?.valid;   // after the run, later opt-outs no longer matter here
    if ($('#deConfirm').dataset.hash !== v.approvalHash) { $('#deConfirm').checked = false; $('#deConfirm').dataset.hash = v.approvalHash; }   // other people than the ones confirmed
    $('#deConfirmText').textContent = `I approve this email for these ${plural(ran ? v.approval.count : v.eligible, 'recipient')}.`;
    $('#deConfirm').disabled = ok || !v.eligible;
    if (ok) $('#deConfirm').checked = true;
    $('#deApprove').disabled = ok || !v.eligible || !$('#deConfirm').checked;
    $('#deApproval').innerHTML = ok ? `<span class="tag g">Approved</span> ${esc(fmtTime(v.approval.at))} for ${plural(v.approval.count, 'recipient')}${ran ? '. The numbers above show who could get it now.' : ''}`
      : v.approval ? '<span class="tag a">Approval no longer valid</span> The recipients changed. Check them and approve again.' : '<span class="muted">Not approved yet.</span>';
  }

  function drawTest(v, set) {
    const n = set.testRecipients.length;
    $('#deTestList').innerHTML = n ? `<ul class="plain">${set.testRecipients.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`
      : '<p class="small muted">None yet. Set <code>DIRECT_TEST_RECIPIENTS</code> in the server\'s <code>.env</code> file (at most 3) and restart it.</p>';
    $('#deTest').disabled = !n || v.runs.some(r => r.status === RUN.SENDING);
    $('#deTest').textContent = set.simulated ? 'Simulate test' : 'Send test';
  }

  function drawSend(v, set) {
    const sel = $('#deScenario');
    if (!sel.options.length) sel.innerHTML = Object.entries(set.scenarios).map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('');
    show('#deScenarioRow', set.simulated);
    const ran = v.runs.some(r => r.kind === KIND.CAMPAIGN && r.current);
    $('#deSend').textContent = set.simulated ? 'Start simulation' : 'Send campaign';
    $('#deSend').disabled = ran || !v.approval?.valid || (!set.simulated && !set.productionSending);
    $('#deSendNote').textContent = ran ? 'Already started. A campaign runs once, so nobody gets the email twice.'
      : !v.approval?.valid ? 'Approve the recipients first.' : `Daily limit: ${fmtN(v.capLeft)} of ${fmtN(set.dailyCap)} left.${v.capLeft < v.eligible ? ' The rest waits for the next day.' : ''}`;
  }

  function drawRuns(v) {
    show('#deRunsCard', v.runs.length > 0);
    if (!v.runs.length) return;
    const [r, ...older] = v.runs;
    const title = x => `${x.kind === KIND.TEST ? 'Test' : 'Campaign'} · ${fmtTime(x.startedAt)}`;
    $('#deRunHead').innerHTML = `<div class="row between wrap"><span><b>${esc(title(r))}</b> <span class="tag ${r.status === RUN.COMPLETED ? 'g' : 'a'}" id="deRunStatus">${esc(r.status)}</span>${simTag(r.simulated)}</span>
      ${r.status === RUN.SENDING ? `<button class="btn red" type="button" data-de-stop="${esc(r.id)}">Stop sending</button>` : r.status === RUN.STOPPED && r.current ? `<button class="btn outline" type="button" data-de-resume="${esc(r.id)}">Resume</button>` : ''}</div>`;
    $('#deStatuses').innerHTML = Object.values(MSG).map(s => `<div class="stat ${CLS[s] || ''}"><b data-de-count="${s}">${fmtN(r.counts[s])}</b><span>${s}</span></div>`).join('');
    const list = r.messages.filter(m => !S.filter || m.status === S.filter), pg = paginate(list, S.msgPage, PAGE);
    S.msgPage = pg.page;
    $('#deFilter').value = S.filter;
    $('#deMessages').innerHTML = pg.rows.length ? `<thead><tr><th>Name and Mail ID</th><th>Status</th><th>Detail</th></tr></thead><tbody>${pg.rows.map(m => `<tr>
      <td data-l="Name">${esc(m.name)}<div class="muted small mail">${esc(m.email)}</div></td>
      <td data-l="Status"><span class="tag ${CLS[m.status] || ''}">${esc(m.status)}</span>${simTag(m.simulated)}</td>
      <td data-l="Detail">${m.detail ? esc(m.detail) : '<span class="muted">–</span>'}${m.status === MSG.UNKNOWN ? ` <button class="link" type="button" data-de-check="${esc(m.id)}">Check with provider</button>` : ''}<div class="muted small">${esc(fmtTime(m.updatedAt))}</div></td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="muted">No recipient has this status.</td></tr></tbody>';
    $('#dePager').innerHTML = pg.pages > 1 ? `<button class="btn outline" type="button" data-de-page="-1" ${pg.page ? '' : 'disabled'}>‹ Previous</button><span>Page ${pg.page + 1} of ${pg.pages}</span><button class="btn outline" type="button" data-de-page="1" ${pg.page < pg.pages - 1 ? '' : 'disabled'}>Next ›</button>` : '';
    const summary = x => Object.entries(x.counts).filter(([, n]) => n).map(([s, n]) => `${s} ${n}`).join(' · ');
    $('#deOlder').innerHTML = older.length ? `<h4>Earlier runs</h4><ul class="plain">${older.map(x => `<li>${esc(title(x))}: ${esc(x.status)} · ${esc(summary(x))}${simTag(x.simulated)}</li>`).join('')}</ul>` : '';
  }

  /* ================= actions ================= */
  $('#deRetry').addEventListener('click', load);
  $('#deLogin').addEventListener('submit', e => {
    e.preventDefault();
    const pw = $('#dePassword');
    act(async () => { try { await api.signIn($('#deEmail').value, pw.value); } finally { pw.value = ''; } });
  });
  $('#deLogin').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#deSignIn').click(); } });
  $('#deSignIn').addEventListener('click', () => $('#deLogin').dispatchEvent(new Event('submit', { cancelable: true })));
  $('#deSignOut').addEventListener('click', () => act(() => api.signOut()));

  $('#deSubmit').addEventListener('click', () => act(async () => {
    await flush();
    const c = getCampaign(), wasDirect = isDirect(c);
    if (!wasDirect && !(await ask('Use Direct Email for this campaign?', `"${displayName(c)}" will be locked to Direct Email and cannot be exported for Mergo unless you withdraw it. Nothing is sent yet.`, 'Use Direct Email'))) return null;
    const optOuts = await optOutList();
    const locked = lockToDirect(getCampaign(), now());
    await commit(locked);                                // lock here first, so Mergo is closed before the server has it
    try {
      return await api.submit(c.id, { type: c.type, name: c.name, subject: c.subject, bodyHtml: c.bodyHtml, fallbacks: c.fallbacks, recipients: c.recipients, mergoExported: liveExports(c).length > 0, optOuts });
    } catch (e) {
      if (!wasDirect && e.status >= 400 && e.status < 500) await commit(releaseDirect(getCampaign(), now()));   // surely not taken
      throw e;
    }
  }));
  $('#deRelease').addEventListener('click', () => act(async () => {
    const c = getCampaign();
    if (!(await ask('Withdraw from Direct Email?', 'The campaign goes back to Ready, and Mergo can be used again. Its approval is cleared. Results so far stay on the server.', 'Withdraw', { danger: true }))) return null;
    try { await api.release(c.id); } catch (e) { if (e.status !== 404) throw e; }
    await commit(releaseDirect(getCampaign(), now()));
    toast('Withdrawn. Mergo can be used again.');
    return null;
  }));

  $('#deSource').innerHTML = Object.entries(CONSENT_SOURCES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
  $('#deConsentSave').addEventListener('click', () => {
    const group = $('#deCollege').value;
    act(async () => {
      const v = await api.consent(getCampaign().id, {
        college: group === '*' ? null : group.slice(1), source: $('#deSource').value, sourceName: $('#deSourceName').value,
        evidence: $('#deEvidence').value, obtainedAt: $('#deDate').value, confirmed: $('#deAgreed').checked,
      });
      $('#deAgreed').checked = false;
      return v;
    }, '✔ Consent recorded');
  });
  $('#deWithdrawBtn').addEventListener('click', () => act(async () => {
    await api.withdrawConsent({ email: $('#deWithdrawMail').value });
    $('#deWithdrawMail').value = '';
    toast('✔ Consent withdrawn. This Candidate is left out from now on', 'ok');
  }));

  $('#deConfirm').addEventListener('change', () => S.view && drawApproval(S.view));
  $('#deApprove').addEventListener('click', () => {
    const v = S.view;
    act(async () => { await syncOptOuts(); return api.approve(v.id, { approvalHash: v.approvalHash, count: v.eligible, confirmed: $('#deConfirm').checked }); }, '✔ Approved');
  });
  const send = (kind, title, text, ok) => act(async () => {
    const id = S.view.id, requestId = crypto.randomUUID();
    if (!(await ask(title, text, ok))) return null;
    await syncOptOuts();
    S.msgPage = 0; S.filter = '';
    return api.send(id, { kind, requestId, scenario: kind === KIND.TEST ? 'accepted' : $('#deScenario').value });
  });
  $('#deTest').addEventListener('click', () => send(KIND.TEST, 'Simulate a test?', `The fake sender handles ${plural(S.session.settings.testRecipients.length, 'test recipient')}. No email leaves this computer.`, 'Simulate test'));
  $('#deSend').addEventListener('click', () => send(KIND.CAMPAIGN, 'Start the simulation?', `The fake sender handles ${plural(S.view.eligible, 'recipient')} and makes up the results. No email leaves this computer.`, 'Start simulation'));

  $('#deFilter').innerHTML = `<option value="">All statuses</option>${Object.values(MSG).map(s => `<option>${s}</option>`).join('')}`;
  $('#deFilter').addEventListener('change', e => { S.filter = e.target.value; S.msgPage = 0; drawRuns(S.view); });
  $('#deRunsCard').addEventListener('click', e => {
    const on = k => e.target.closest(`[data-de-${k}]`)?.getAttribute(`data-de-${k}`);
    const id = S.view?.id;
    if (on('stop')) act(() => api.stop(id, on('stop')), 'Stopped. Waiting recipients stay Pending');
    else if (on('resume')) act(() => api.resume(id, on('resume')));
    else if (on('check')) act(() => api.check(id, on('check')));
    else if (on('page')) { S.msgPage += Number(on('page')); drawRuns(S.view); }
  });

  $('#deOptOuts').addEventListener('toggle', () => { if ($('#deOptOuts').open) drawOptOuts(); });
  async function drawOptOuts() {
    let list = [];
    try { list = await api.optOuts(); } catch (e) { $('#deOptOutList').textContent = e.message; return; }
    $('#deOptOutList').innerHTML = list.length ? `<ul class="plain">${list.map(o => `<li>${esc(o.email)}${simTag(o.simulated)} <button class="link danger" type="button" data-mail="${esc(o.email)}" data-sim="${o.simulated}">Remove</button></li>`).join('')}</ul>` : '<p class="small muted">Nobody has opted out.</p>';
  }
  $('#deOptOutList').addEventListener('click', async e => {
    const b = e.target.closest('[data-mail]');
    if (!b || !(await ask('Remove from the Direct Email opt-out list?', `${b.dataset.mail} can get Direct Email again. If the address is also on the opt-out list of the Mergo tab, remove it there first, or it comes back.`, 'Remove', { danger: true }))) return;
    await act(async () => { await api.removeOptOut(b.dataset.mail, b.dataset.sim === 'true'); S.synced = ''; });
    drawOptOuts();
  });

  return {
    /** Called when the campaign or the open tab changed. */
    render(active) {
      S.active = active;
      if (active) return load();
      clearTimeout(S.timer);
      return undefined;
    },
  };
}
