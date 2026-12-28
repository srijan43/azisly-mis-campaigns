/* Direct Email tab of the Campaign builder: Gmail mailbox, submit, approval, test, sending and
   statuses. DOM only. The server decides everything; this page shows its answers. Results of the fake sender
   (automated tests) are always labelled Simulated. */
import { $, esc, fmtN, plural, toast, ask, fmtTime } from './ui.js';
import { paginate } from '../domain/audience.js';
import { STATUS, displayName, isDirect, isTestCampaign, liveExports, lockToDirect, releaseDirect } from '../domain/campaign.js';
import { KIND, MSG, RUN } from '../domain/direct.js';
import { listText } from '../domain/attachments.js';
import { toBase64 } from '../services/files.js';

const PAGE = 10;
const CLS = { Accepted: 'g', Replied: 'g', Failed: 'r', Bounced: 'r', Unknown: 'a', Unsubscribed: 'a' };
const simTag = on => (on ? ' <span class="tag a">Simulated</span>' : '');

export function mountDirect({ api, demoList, files, getCampaign, flush, commit, optouts, onOptOuts }) {
  const S = { active: false, session: null, view: null, busy: false, timer: null, msgPage: 0, filter: '', shown: '', synced: '', demoTried: '', demoError: '' };
  const now = () => new Date().toISOString();
  const show = (sel, on) => { $(sel).hidden = !on; };
  const error = m => { $('#deErr').textContent = m || ''; show('#deErr', !!m); };

  /** The browser's opt-out list as the server wants it. Throws when it can't be read, so nothing goes on without it. */
  const optOutList = async () => [...await optouts.emails()].map(email => ({ email, reason: 'Opt-out list' }));
  /** The attached files with their bytes. Throws when one is missing, so an email never goes out without it. */
  async function readAttachments(c) {
    const out = [];
    for (const f of c.attachments || []) {
      const bytes = await files.get(f.id).catch(() => null);
      if (!bytes) throw new Error(`${f.name} can't be read in this browser. Move the campaign back to Draft and attach the file again.`);
      out.push({ name: f.name, data: await toBase64(bytes) });
    }
    return out;
  }
  /** Both ways: opt-outs added here go to the server, and unsubscribes found by the server come here, so Mergo skips them too. */
  async function syncOptOuts() {
    const have = await optouts.emails(), fresh = (await api.optOuts()).filter(o => !o.simulated && !have.has(o.email));
    for (const o of fresh) await optouts.add([o.email], o.reason || 'Direct Email');
    if (fresh.length) onOptOuts();
    const list = await optOutList(), key = list.map(o => o.email).sort().join();
    if (key === S.synced) return;
    await api.addOptOuts(list);
    S.synced = key;
  }

  /** Mail IDs of uploaded spreadsheets go to the server's demo list. Production sending does not use it. */
  async function syncDemo(session) {
    const list = demoList.list(), key = list.join();
    if (!list.length || session.settings.simulated || key === S.demoTried) return;
    S.demoTried = key; S.demoError = '';
    if (session.settings.productionSending) return demoList.clear();
    try {
      session.settings = await api.addDemo(list);
      demoList.clear(); S.demoTried = '';
      toast(`✔ Demo list: ${plural(session.settings.demoRecipients.length, 'address', 'addresses')}`, 'ok');
    } catch (e) {
      if (e.status === 0) { S.demoTried = ''; throw e; }
      S.demoError = e.message;                           // kept waiting: added after the list is cleared
    }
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
      if (session.user) await syncDemo(session);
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
    drawMode(set);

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
    show('#deApproveCard', !isTest);
    show('#deSendCard', !isTest);
    show('#deTestOnly', isTest);
    drawApproval(v, set);
    drawTest(v, set);
    drawSend(v, set);
    drawRuns(v);
  }

  function drawMode(set) {
    const b = set.mailbox;
    const demoOpen = $('#deMode details')?.open;
    show('#deMode', set.simulated || !set.productionSending || !!set.demoRecipients.length || !!set.pausedUntil);
    $('#deMode').innerHTML = set.simulated ? '<b>Simulation only.</b> A fake sender makes up every result. No email leaves this computer.'
      : set.pausedUntil ? `<b>Sending is paused until ${esc(fmtTime(set.pausedUntil))}.</b> ${esc(set.pauseReason)} It continues by itself.`
        : set.demoRecipients.length ? `<b>Demo sending.</b> A campaign emails only the selected Candidates who are on the demo list (${plural(set.demoRecipients.length, 'address', 'addresses')}). Everyone else is left out.
          <details class="excl"${demoOpen ? ' open' : ''}><summary>Show the demo list</summary><ul class="plain">${set.demoRecipients.map(e => `<li>${esc(e)}</li>`).join('')}</ul></details>${set.demoUploaded ? '<button class="link" type="button" data-de-demo-clear>Clear the uploaded addresses</button>' : ''}`
          : '<b>Production sending is off.</b> Real emails go only to the authorised test recipients. For a demo, upload an .xlsx file on the Candidates page: its Mail IDs form the demo list.';
    if (S.demoError) $('#deMode').insertAdjacentHTML('beforeend', `<p class="small"><b>${esc(S.demoError)}</b></p>`);
    show('#deMailbox', !!b);
    if (!b) return;
    $('#deBoxBadge').innerHTML = b.connected ? '<span class="tag g">Connected</span>' : `<span class="tag a">${b.email ? 'Sign in again' : 'Not connected'}</span>`;
    $('#deBoxText').textContent = b.missing.length ? `Not set up yet. Missing in the server's .env file: ${b.missing.join(', ')}. See docs/GMAIL-SETUP.md.`
      : b.connected ? `Emails are sent from ${b.email}. Connected ${fmtTime(b.connectedAt)}.` : `Connect a mailbox of ${b.domain}. It should be one used only for campaigns: this app reads it to find bounces, replies and unsubscribes.`;
    $('#deBoxErr').textContent = b.error; show('#deBoxErr', !!b.error);
    show('#deConnect', !b.connected); $('#deConnect').disabled = b.missing.length > 0;
    show('#deDisconnect', !!b.email);
  }

  /** The campaign run of this version, simulated ones apart from real ones. */
  const campaignRun = (v, set) => v.runs.find(r => r.kind === KIND.CAMPAIGN && r.current && r.simulated === set.simulated);

  function drawApproval(v, set) {
    const reasons = v.excluded.reduce((m, e) => m.set(e.reason, (m.get(e.reason) || 0) + 1), new Map());
    $('#deCounts').innerHTML = `<div class="stat g"><b id="deEligible">${fmtN(v.eligible)}</b><span>Will get the email</span></div>
      <div class="stat a"><b id="deExcluded">${fmtN(v.excluded.length)}</b><span>Left out</span></div><div class="stat"><b>${fmtN(v.recipients)}</b><span>Campaign recipients</span></div>`;
    const open = $('#deLeftOut details')?.open;
    $('#deLeftOut').innerHTML = v.excluded.length ? `<details class="excl"${open ? ' open' : ''}><summary>${plural(v.excluded.length, 'recipient')} left out: ${esc([...reasons].map(([k, n]) => `${k} ${n}`).join(' · '))}</summary>
      <div class="scroll"><table class="tbl small-tbl"><thead><tr><th>Name</th><th>Mail ID</th><th>Reason</th></tr></thead><tbody>${
        v.excluded.slice(0, 500).map(e => `<tr><td data-l="Name">${esc(e.name)}</td><td data-l="Mail ID">${esc(e.email)}</td><td data-l="Reason">${esc(e.reason)}</td></tr>`).join('')}</tbody></table></div></details>` : '';
    show('#deFiles', v.attachments.length > 0);
    $('#deFiles').innerHTML = v.attachments.length ? `<b>Attached to every email:</b> ${esc(listText(v.attachments))}` : '';
    const started = !!campaignRun(v, set);
    show('#deAgain', v.again.length > 0 && !started);
    $('#deAgain').innerHTML = v.again.length ? `<b>${plural(v.again.length, 'Candidate')} already got this same email in another campaign</b> and will get it again: ${esc(v.again.slice(0, 10).map(r => r.name).join(', '))}${v.again.length > 10 ? ` and ${v.again.length - 10} more` : ''}.` : '';
    const ran = started && !!v.approval, ok = ran || v.approval?.valid;   // after the run, later opt-outs no longer matter here
    if ($('#deConfirm').dataset.hash !== v.approvalHash) { $('#deConfirm').checked = false; $('#deConfirm').dataset.hash = v.approvalHash; }   // other people than the ones confirmed
    $('#deConfirmText').textContent = `I confirm that Azisly may email these ${plural(ran ? v.approval.count : v.eligible, 'Candidate')}, and I approve this email.`;
    $('#deConfirm').disabled = ok || !v.eligible;
    if (ok) $('#deConfirm').checked = true;
    $('#deApprove').disabled = ok || !v.eligible || !$('#deConfirm').checked;
    $('#deApproval').innerHTML = ok ? `<span class="tag g">Approved</span> ${esc(fmtTime(v.approval.at))} for ${plural(v.approval.count, 'recipient')}${ran ? '. The numbers above show who could get it now.' : ''}`
      : v.approval ? '<span class="tag a">Approval no longer valid</span> The recipients, or who already got this email, changed. Check and approve again.' : '<span class="muted">Not approved yet.</span>';
  }

  function drawTest(v, set) {
    const n = set.testRecipients.length;
    $('#deTestList').innerHTML = n ? `<ul class="plain">${set.testRecipients.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`
      : '<p class="small muted">None yet. Set <code>DIRECT_TEST_RECIPIENTS</code> in the server\'s <code>.env</code> file (at most 3) and restart it.</p>';
    const ready = set.simulated || set.mailbox.connected;
    $('#deTest').disabled = !n || !ready || v.runs.some(r => r.status === RUN.SENDING);
    $('#deTest').textContent = set.simulated ? 'Simulate test' : 'Send test';
    // Real tests: an admin confirms that they arrived. Production sending needs it.
    const run = v.runs.find(r => r.kind === KIND.TEST && !r.simulated && r.account === set.mailbox?.email && r.status === RUN.COMPLETED);
    show('#deVerify', !set.simulated && (!!run || !!set.mailbox.verifiedAt));
    if (!set.simulated) {
      const done = set.mailbox.verifiedAt;
      $('#deVerifyText').innerHTML = done ? `<span class="tag g">Verified</span> Test emails arrived, confirmed ${esc(fmtTime(done))}.` : 'Open the test inboxes and check the text, the sender and the Unsubscribe link. Look in Spam too.';
      show('#deVerifyBtn', !done);
      $('#deVerifyBtn').dataset.run = run?.id || '';
    }
  }

  function drawSend(v, set) {
    const sel = $('#deScenario');
    if (!sel.options.length) sel.innerHTML = Object.entries(set.scenarios).map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('');
    show('#deScenarioRow', set.simulated);
    const ran = !!campaignRun(v, set);
    $('#deSend').textContent = set.simulated ? 'Start simulation' : 'Send campaign';
    const blocked = set.simulated ? '' : !set.mailbox.connected ? 'Connect the Gmail mailbox first.' : !set.productionSending && !set.demoRecipients.length ? 'Production sending is off on the server.' : !set.mailbox.verifiedAt ? 'Send a real test and confirm that it arrived first.' : '';
    $('#deSend').disabled = ran || !!blocked || !v.approval?.valid;
    $('#deSendNote').textContent = ran ? 'Already started. A campaign runs once. To send this email again, create a new campaign on the Candidates page.'
      : blocked || (!v.approval?.valid ? 'Approve the recipients first.' : `Daily limit: ${fmtN(v.capLeft)} of ${fmtN(set.dailyCap)} left.${v.capLeft < v.eligible ? ' The rest waits for the next day.' : ''}`);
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
      <td data-l="Detail">${m.detail ? esc(m.detail) : '<span class="muted">–</span>'}${m.status === MSG.UNKNOWN ? ` <button class="link" type="button" data-de-check="${esc(m.id)}">Check with provider</button>` : ''}<div class="muted small">${esc(fmtTime(m.updatedAt))}</div>${m.providerId && !m.simulated ? `<div class="muted small mail">Gmail ID ${esc(m.providerId)}</div>` : ''}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="muted">No recipient has this status.</td></tr></tbody>';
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
    const optOuts = await optOutList(), attachments = await readAttachments(getCampaign());
    const locked = lockToDirect(getCampaign(), now());
    await commit(locked);                                // lock here first, so Mergo is closed before the server has it
    try {
      return await api.submit(c.id, { type: c.type, name: c.name, subject: c.subject, bodyHtml: c.bodyHtml, fallbacks: c.fallbacks, recipients: c.recipients, attachments, mergoExported: liveExports(c).length > 0, optOuts });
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

  $('#deConfirm').addEventListener('change', () => S.view && drawApproval(S.view, S.session.settings));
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
  $('#deTest').addEventListener('click', () => {
    const { simulated, testRecipients: t, mailbox } = S.session.settings;
    if (simulated) send(KIND.TEST, 'Simulate a test?', `The fake sender handles ${plural(t.length, 'test recipient')}. No email leaves this computer.`, 'Simulate test');
    else send(KIND.TEST, 'Send a real test?', `${plural(t.length, 'real email')} will be sent from ${mailbox.email} to ${t.join(', ')}. No Candidate gets one.`, 'Send test');
  });
  $('#deSend').addEventListener('click', () => {
    const { simulated, mailbox } = S.session.settings, n = S.view.eligible, { again, attachments: a } = S.view;
    const extra = `${a.length ? ` Each has ${plural(a.length, 'file')} attached: ${a.map(f => f.name).join(', ')}.` : ''}${again.length ? ` ${plural(again.length, 'Candidate')} already got this same email before.` : ''}`;
    if (simulated) send(KIND.CAMPAIGN, 'Start the simulation?', `The fake sender handles ${plural(n, 'recipient')} and makes up the results. No email leaves this computer.`, 'Start simulation');
    else send(KIND.CAMPAIGN, 'Send this campaign?', `${plural(n, 'real email')} will be sent from ${mailbox.email}.${extra} Emails that were sent can't be taken back.`, `Send ${plural(n, 'email')}`);
  });
  $('#deVerifyBtn').addEventListener('click', () => act(() => api.verify(S.view.id, $('#deVerifyBtn').dataset.run), '✔ Test confirmed'));

  $('#deConnect').addEventListener('click', () => act(async () => { location.assign((await api.connect(getCampaign().id)).url); }));
  $('#deDisconnect').addEventListener('click', () => act(async () => {
    if (await ask('Disconnect the Gmail mailbox?', 'Nothing more can be sent, and replies, bounces and unsubscribes are no longer read. The test must be confirmed again after connecting.', 'Disconnect', { danger: true })) await api.disconnect();
  }));

  $('#deMode').addEventListener('click', e => {
    if (!e.target.closest('[data-de-demo-clear]')) return;
    act(async () => {
      if (!(await ask('Clear the demo list?', 'Campaigns can no longer reach the people from uploaded files. Candidates and campaigns stay.', 'Clear', { danger: true }))) return;
      await api.clearDemo();
      S.demoTried = '';
    });
  });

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

  $('#deOptOutAdd').addEventListener('click', () => act(async () => {
    const { added, skipped } = await optouts.add([$('#deOptOutMail').value], 'Asked not to be emailed');
    if (!added.length) throw new Error(skipped[0]?.reason || 'Enter a Mail ID.');
    $('#deOptOutMail').value = '';
    onOptOuts();
    if ($('#deOptOuts').open) { await syncOptOuts(); drawOptOuts(); }
  }, '✔ Added to the opt-out list'));
  $('#deOptOuts').addEventListener('toggle', () => { if ($('#deOptOuts').open) drawOptOuts(); });
  async function drawOptOuts() {
    let list = [];
    try { list = await api.optOuts(); } catch (e) { $('#deOptOutList').textContent = e.message; return; }
    $('#deOptOutList').innerHTML = list.length ? `<ul class="plain">${list.map(o => `<li>${esc(o.email)}${simTag(o.simulated)} <span class="muted">${esc(o.reason)}</span> <button class="link danger" type="button" data-mail="${esc(o.email)}" data-sim="${o.simulated}">Remove</button></li>`).join('')}</ul>` : '<p class="small muted">Nobody has opted out.</p>';
  }
  $('#deOptOutList').addEventListener('click', async e => {
    const b = e.target.closest('[data-mail]');
    if (!b || !(await ask('Remove from the opt-out list?', `${b.dataset.mail} can be emailed again, by Direct Email and Mergo. Do this only if this person asked for it.`, 'Remove', { danger: true }))) return;
    await act(async () => { const sim = b.dataset.sim === 'true'; await api.removeOptOut(b.dataset.mail, sim); if (!sim) { await optouts.remove(b.dataset.mail); onOptOuts(); } S.synced = ''; });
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
