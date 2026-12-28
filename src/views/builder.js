/* Campaign builder: campaign list, editor (name, subject, rich-text body, variables,
   templates), recipients, review checklist and a live personalised preview.
   DOM only: rules live in src/domain, storage in src/services. */
import { $, $$, esc, fmtN, plural, toast, ask, fmtTime } from './ui.js';
import { loadAudienceHandoff, clearAudienceHandoff } from '../services/handoff.js';
import {
  createCampaign, updateCampaign, applyTemplate, removeRecipient, restoreRecipients, validateCampaign,
  markReady, backToDraft, isLocked, displayName, isTestCampaign, isDirect, setCampaignType, liveExports, setSignature, hasSignature, addAttachment, removeAttachment, STATUS, TYPE, LIMITS,
} from '../domain/campaign.js';
import { TEMPLATES, templateById } from '../domain/templates.js';
import { VARIABLES, token, renderText, renderHtml } from '../domain/personalise.js';
import { sanitizeHtml, safeHref, htmlToText } from '../domain/sanitize.js';
import { ACCEPT, ATTACH, HEAD_BYTES, checkFile, cleanName, fmtSize, listText, totalSize } from '../domain/attachments.js';
import { mountMergo } from './mergo.js';
import { mountDirect } from './direct.js';
import { previewDoc, autoFit } from './frame.js';

const REC_PAGE = 10;
const now = () => new Date().toISOString();

export function mountBuilder({ store, campaigns, optouts, storage, navigate, directApi, demoList, files, signatures }) {
  const S = { c: null, tab: 'content', pv: 0, recPage: 0, recQ: '', lastField: 'body', range: null, dirty: false, saveTimer: null, pvTimer: null };
  const body = $('#cBody'), subject = $('#cSubject'), name = $('#cName'), fb = $('#fbCollege');
  // Saves a changed campaign at once, then redraws. If saving fails, the old campaign stays and the error is thrown.
  async function commit(c) {
    await campaigns.save(c);
    clearTimeout(S.saveTimer);
    S.c = c; S.dirty = false;
    $('#cSaved').textContent = `Saved ${fmtTime(c.updatedAt)}`;
    renderAll();
  }
  const tryCommit = async c => { try { await commit(c); return true; } catch (err) { toast(err.message, 'err'); return false; } };
  const mergo = mountMergo({
    getCampaign: () => S.c,
    commit,
    optouts, storage,
    onOptOuts: set => { S.optOut = set; if (S.c) renderPreview(); },
  });
  const direct = mountDirect({ api: directApi, demoList, files, getCampaign: () => S.c, flush, commit, optouts, onOptOuts: () => { if (S.c) mergo.render(); } });

  /* ================= routing ================= */
  /** tab: opens this tab, for example after the Google sign-in. */
  async function render(param, tab) {
    await flush();
    const h = loadAudienceHandoff(storage);
    if (h && h.candidateIds.length) {                    // "Create Campaign" on the Candidates page: start a new draft
      clearAudienceHandoff(storage);
      const all = await store.listAll();
      const byId = new Map(all.map(c => [c.id, c]));
      const picked = h.candidateIds.map(id => byId.get(id)).filter(Boolean);
      if (picked.length) {
        const c = createCampaign({ id: crypto.randomUUID(), now: now(), candidates: picked, filters: h.filters });
        try { await campaigns.save(c); }
        catch (err) { toast(err.message, 'err'); await showList(); return; }
        toast(`✔ New campaign with ${plural(c.recipients.length, 'recipient')}`, 'ok');
        navigate(`builder/${c.id}`, true);
        return;
      }
    }
    if (param) {
      await open(param);
      if (tab && S.c) $(`.tabs [data-tab="${CSS.escape(tab)}"]`)?.click();
    }
    else await showList();
  }

  async function showList() {
    S.c = null;
    direct.render(false);
    $('#bEdit').hidden = true;
    $('#bList').hidden = false;
    const list = await campaigns.list();
    $('#campEmpty').hidden = !!list.length;
    $('#campTable').innerHTML = list.length ? `<thead><tr><th>Campaign</th><th>Status</th><th>Recipients</th><th>Template</th><th>Last saved</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${
      list.map(c => `<tr>
        <td data-l="Campaign"><a href="#builder/${esc(c.id)}" class="strong">${esc(displayName(c))}</a>${isTestCampaign(c) ? ' <span class="tag a">Test</span>' : ''}<div class="muted small">${esc(c.subject || 'No subject yet')}</div></td>
        <td data-l="Status"><span class="status ${esc(String(c.status).toLowerCase())}">${esc(c.status)}</span></td>
        <td data-l="Recipients">${fmtN(c.recipients.length)}</td>
        <td data-l="Template">${esc(templateById(c.templateId)?.name || '–')}</td>
        <td data-l="Last saved" class="nw">${esc(fmtTime(c.updatedAt))}</td>
        <td class="actions"><a class="btn outline" href="#builder/${esc(c.id)}">${c.status === STATUS.DRAFT ? 'Edit' : 'Open'}</a>
          <button class="link danger" type="button" data-del="${esc(c.id)}">Delete</button></td></tr>`).join('')}</tbody>` : '';
  }
  $('#campTable').addEventListener('click', async e => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const c = await campaigns.get(b.dataset.del);
    if (c && isDirect(c)) { toast('This campaign is in Direct Email. Open it and withdraw it there first.', 'err'); return; }
    if (!c || !(await ask('Delete this campaign?', `"${displayName(c)}" will be removed from this browser. This can't be undone.`, 'Delete campaign', { danger: true }))) return;
    await campaigns.remove(c.id);
    files.remove((c.attachments || []).map(f => f.id)).catch(() => {});   // only frees space
    toast('Campaign deleted');
    showList();
  });

  async function open(id) {
    const c = await campaigns.get(id);
    if (!c) { toast('That campaign was not found in this browser', 'err'); navigate('builder', true); return; }
    S.c = c; S.pv = 0; S.recPage = 0; S.recQ = ''; S.range = null; S.dirty = false;
    $('#bList').hidden = true;
    $('#bEdit').hidden = false;
    name.value = c.name;
    subject.value = c.subject;
    body.innerHTML = sanitizeHtml(c.bodyHtml);
    fb.value = c.fallbacks?.College ?? '';
    $('#rcSearch').value = '';
    $('#atErr').textContent = '';
    $('#cSaved').textContent = `Saved ${fmtTime(c.updatedAt)}`;
    renderAll();
  }

  /** Another tab changed the saved data: take over its version instead of overwriting it. */
  async function sync() {
    if (!S.c) { await showList(); return; }
    const c = await campaigns.get(S.c.id);
    if (c && c.updatedAt === S.c.updatedAt) { mergo.render(); return; }
    clearTimeout(S.saveTimer);
    S.dirty = false;
    if (!c) { toast('This campaign was deleted in another tab', 'err'); navigate('builder', true); return; }
    await open(c.id);
    toast('Updated: this campaign was changed in another tab');
  }

  /* ================= saving ================= */
  function scheduleSave() {
    S.dirty = true;
    $('#cSaved').textContent = 'Unsaved changes';
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(flush, 700);
  }
  async function flush() {
    clearTimeout(S.saveTimer);
    if (!S.dirty || !S.c) return;
    try {
      await campaigns.save(S.c);
      S.dirty = false;
      $('#cSaved').textContent = `Saved ${fmtTime(S.c.updatedAt)}`;
    } catch (err) { toast(err.message, 'err'); }
  }
  $('#saveDraft').addEventListener('click', async () => {
    if (!S.c) return;
    S.dirty = true;
    await flush();
    if (!S.dirty) toast(S.c.status === STATUS.DRAFT ? '✔ Draft saved' : '✔ Saved', 'ok');
  });
  window.addEventListener('beforeunload', () => { if (S.dirty && S.c) campaigns.save(S.c); });   // the store writes synchronously

  function change(patch) {
    if (!S.c || isLocked(S.c)) return;
    S.c = updateCampaign(S.c, patch, now());
    scheduleSave();
    renderHeader();
    renderSignature();
    schedulePreview();
  }

  /* ================= editor ================= */
  name.addEventListener('input', () => change({ name: name.value }));
  subject.addEventListener('input', () => { change({ subject: subject.value }); renderSubjectCount(); });
  fb.addEventListener('input', () => change({ fallbacks: { College: fb.value } }));
  body.addEventListener('input', () => change({ bodyHtml: body.innerHTML }));
  subject.addEventListener('focus', () => { S.lastField = 'subject'; });
  body.addEventListener('focus', () => { S.lastField = 'body'; });
  document.addEventListener('selectionchange', () => {
    const sel = getSelection();
    if (sel.rangeCount && body.contains(sel.anchorNode)) S.range = sel.getRangeAt(0).cloneRange();
  });
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* not supported */ }

  function focusBody() {
    body.focus();
    const sel = getSelection();
    sel.removeAllRanges();
    if (S.range && body.contains(S.range.startContainer)) sel.addRange(S.range);
    else { const r = document.createRange(); r.selectNodeContents(body); r.collapse(false); sel.addRange(r); }
  }

  // Pasted or dropped content is sanitised before it enters the editor.
  body.addEventListener('paste', e => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html'), text = e.clipboardData.getData('text/plain');
    if (html) document.execCommand('insertHTML', false, sanitizeHtml(html));
    else if (text) document.execCommand('insertText', false, text);
  });
  body.addEventListener('drop', e => {
    e.preventDefault();
    const text = e.dataTransfer.getData('text/plain');
    if (text) document.execCommand('insertText', false, text);
  });

  $('.etools').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  $('.etools').addEventListener('click', e => {
    const b = e.target.closest('[data-cmd]');
    if (!b || !S.c || isLocked(S.c)) return;
    if (b.dataset.cmd === 'link') return openLink();
    focusBody();
    document.execCommand(b.dataset.cmd, false, null);
  });

  // Links: only http, https and mailto (checked again by the sanitiser).
  const linkDlg = $('#linkDlg'), linkUrl = $('#linkUrl');
  function openLink() {
    const sel = getSelection();
    if (!S.range || S.range.collapsed) { toast('Select the text to turn into a link first'); return; }
    $('#linkErr').textContent = '';
    linkUrl.value = sel.anchorNode?.parentElement?.closest('a')?.getAttribute('href') || '';
    linkDlg.showModal();
    linkUrl.focus();
  }
  $('#linkNo').addEventListener('click', () => linkDlg.close());
  $('#linkForm').addEventListener('submit', e => {
    e.preventDefault();
    let v = linkUrl.value.trim();
    if (v && !/^[a-z][a-z0-9+.-]*:/i.test(v)) v = (/@/.test(v) && !v.includes('/') ? 'mailto:' : 'https://') + v;
    const href = safeHref(v);
    if (!href) { $('#linkErr').textContent = 'Use a web address starting with https:// or http://, or an email address.'; return; }
    linkDlg.close();
    focusBody();
    document.execCommand('createLink', false, href);
  });

  /* ================= variables ================= */
  $('#varBtns').innerHTML = VARIABLES.map(v => `<button class="varbtn" type="button" data-var="${esc(v.tag)}" title="Insert ${esc(token(v.tag))}${v.required ? '' : ' (optional value)'}">${esc(token(v.tag))}</button>`).join('');
  $('#varBtns').addEventListener('mousedown', e => { if (e.target.closest('[data-var]')) e.preventDefault(); });
  $('#varBtns').addEventListener('click', e => {
    const b = e.target.closest('[data-var]');
    if (!b || !S.c || isLocked(S.c)) return;
    const t = token(b.dataset.var);
    if (S.lastField === 'subject') {
      subject.focus();
      const a = subject.selectionStart ?? subject.value.length, z = subject.selectionEnd ?? a;
      subject.setRangeText(t, a, z, 'end');
      subject.dispatchEvent(new Event('input'));
    } else {
      focusBody();
      document.execCommand('insertText', false, t);
    }
  });

  /* ================= signature ================= */
  const sigPick = $('#sigPick'), sigDlg = $('#sigDlg'), sigWhich = $('#sigWhich');
  const options = (list, chosen) => list.map(s => `<option value="${esc(s.id)}"${s.id === chosen ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
  function renderSignature() {
    const list = signatures.list(), used = hasSignature(S.c) ? S.c.signature.id : '';
    const gone = used && !list.some(s => s.id === used) ? `<option value="${esc(used)}" selected>Deleted signature</option>` : '';
    sigPick.innerHTML = `<option value="">No signature</option>${options(list, used)}${gone}`;
    sigPick.disabled = isLocked(S.c);
  }
  function useSignature(sig) {
    const edited = S.c.signature && !hasSignature(S.c);
    S.c = setSignature(S.c, sig, now());
    body.innerHTML = S.c.bodyHtml;
    S.range = null;                                      // the old cursor position is gone
    scheduleSave();
    renderAll();
    if (edited && sig) toast('The earlier signature was changed by hand, so it stays in the text. Delete it there if you no longer need it.');
  }
  sigPick.addEventListener('change', () => {
    if (!S.c || isLocked(S.c)) return;
    const id = sigPick.value, sig = signatures.get(id);
    if (id && !sig) return renderSignature();
    useSignature(sig);
  });

  function showSignature(id) {
    const s = signatures.get(id);
    sigWhich.innerHTML = `${options(signatures.list(), s?.id)}<option value=""${s ? '' : ' selected'}>New signature</option>`;
    $('#sigName').value = s?.name || '';
    $('#sigText').value = s?.text || '';
    $('#sigErr').textContent = '';
    $('#sigDel').hidden = !s;
  }
  $('#sigEdit').addEventListener('click', () => { showSignature(sigPick.value || signatures.list()[0]?.id); sigDlg.showModal(); });
  sigWhich.addEventListener('change', () => showSignature(sigWhich.value));
  $('#sigNo').addEventListener('click', () => sigDlg.close());
  $('#sigForm').addEventListener('submit', e => {
    e.preventDefault();
    let s;
    try { s = signatures.save({ id: sigWhich.value || crypto.randomUUID(), name: $('#sigName').value, text: $('#sigText').value }); }
    catch (err) { $('#sigErr').textContent = err.message; return; }
    sigDlg.close();
    if (S.c && !isLocked(S.c) && hasSignature(S.c) && S.c.signature.id === s.id) useSignature(s);
    else renderSignature();
    toast(`✔ Signature "${s.name}" saved`, 'ok');
  });
  $('#sigDel').addEventListener('click', async () => {
    const s = signatures.get(sigWhich.value);
    if (!s) return;
    sigDlg.close();
    if (!(await ask('Delete this signature?', `"${s.name}" leaves the list. Emails that already have it do not change.`, 'Delete signature', { danger: true }))) return;
    try { signatures.remove(s.id); } catch (err) { toast(err.message, 'err'); return; }
    renderSignature();
    toast('Signature deleted');
  });

  /* ================= attachments ================= */
  const fileIn = $('#atIn');
  fileIn.accept = ACCEPT;
  function renderAttachments() {
    const list = S.c.attachments || [], locked = isLocked(S.c);
    $('#atList').hidden = !list.length;
    $('#atList').innerHTML = list.map(f => `<li><span class="mail">${esc(f.name)}</span> <span class="muted">${esc(fmtSize(f.size))}</span>
      <button class="icon rm" type="button" data-at-rm="${esc(f.id)}" aria-label="Remove ${esc(f.name)}" title="Remove" ${locked ? 'disabled' : ''}>×</button></li>`).join('');
    $('#atNote').textContent = list.length ? `${fmtSize(totalSize(list))} of ${fmtSize(ATTACH.total)} used. Every recipient gets ${list.length === 1 ? 'this file' : 'these files'}.` : `PDF, Word or Excel. At most ${ATTACH.files} files, ${fmtSize(ATTACH.total)} together.`;
    $('#atBtn').disabled = locked;
    $('#pvFilesRow').hidden = !list.length;
    $('#pvFiles').textContent = listText(list);
    $('#mgFiles').hidden = !list.length;
    $('#mgFiles').innerHTML = `<b>Add the attachments to the Gmail draft yourself:</b> ${esc(list.map(f => f.name).join(', '))}. Neither the spreadsheet nor the copied body carries them. Check them in Mergo's test email.`;
  }
  $('#atBtn').addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', async () => {
    const id = S.c?.id, picked = [...fileIn.files], errors = [];
    fileIn.value = '';                                   // the same file can be chosen again
    $('#atBtn').disabled = true;
    for (const f of picked) {
      const file = { id: crypto.randomUUID(), name: cleanName(f.name), size: f.size };
      try {
        const problem = checkFile({ ...file, head: new Uint8Array(await f.slice(0, HEAD_BYTES).arrayBuffer()) });
        if (problem) throw new Error(problem);
        addAttachment(S.c, file, now());                 // the limits, before anything is stored
        await files.put(file.id, await f.arrayBuffer());
        if (S.c?.id !== id) throw new Error(`${file.name} was not attached, because another campaign was opened.`);
        await commit(addAttachment(S.c, file, now()));
      } catch (err) { errors.push(err.message); files.remove([file.id]).catch(() => {}); }
    }
    if (S.c?.id !== id) return;
    renderAttachments();
    $('#atErr').textContent = errors.join(' ');
  });
  $('#atList').addEventListener('click', async e => {
    const id = e.target.closest('[data-at-rm]')?.dataset.atRm;
    if (!id || !S.c || isLocked(S.c)) return;
    $('#atErr').textContent = '';
    if (await tryCommit(removeAttachment(S.c, id, now()))) files.remove([id]).catch(() => {});
  });

  /* ================= templates ================= */
  function renderTemplates() {
    $('#tpls').innerHTML = TEMPLATES.map(t => `<button class="tpl${S.c.templateId === t.id ? ' on' : ''}" type="button" data-tpl="${esc(t.id)}" ${isLocked(S.c) ? 'disabled' : ''}>
      <b>${esc(t.name)}</b><span>${esc(t.description)}</span>${S.c.templateId === t.id ? '<em>Loaded</em>' : ''}</button>`).join('');
  }
  $('#tpls').addEventListener('click', async e => {
    const b = e.target.closest('[data-tpl]');
    if (!b || !S.c || isLocked(S.c)) return;
    const t = templateById(b.dataset.tpl);
    const hasContent = S.c.subject.trim() || htmlToText(S.c.bodyHtml);
    if (hasContent && !(await ask('Replace the subject and body?', `The "${t.name}" template will replace your current subject and body. The campaign name and recipients stay.`, 'Use template'))) return;
    const sig = hasSignature(S.c) ? signatures.get(S.c.signature.id) : null;
    S.c = applyTemplate(S.c, t, now());
    if (sig) S.c = setSignature(S.c, sig, now());        // the chosen signature stays
    subject.value = S.c.subject;
    body.innerHTML = S.c.bodyHtml;
    scheduleSave();
    renderAll();
    toast(`"${t.name}" loaded. Edit it as you like.`);
  });

  /* ================= recipients ================= */
  function filterText(f) {
    if (!f) return 'Selected on the Candidates page.';
    const parts = [f.courses?.length && `Course: ${f.courses.join(', ')}`, f.years?.length && `Passing Out Year: ${f.years.join(', ')}`, f.q?.trim() && `Search: "${f.q.trim()}"`].filter(Boolean);
    return parts.length ? `Filters on the Candidates page when created: ${parts.join(' · ')}` : 'Selected on the Candidates page without filters.';
  }
  function renderRecipients() {
    const c = S.c, locked = isLocked(c);
    $('#rcCount').textContent = fmtN(c.recipients.length);
    $('#rcFilters').textContent = filterText(c.audience?.filters);
    const by = (k) => { const m = new Map(); c.recipients.forEach(r => m.set(r[k], (m.get(r[k]) || 0) + 1)); return [...m].sort((a, b) => String(a[0]).localeCompare(String(b[0]))); };
    $('#rcBreakdown').innerHTML = c.recipients.length ? [...by('course').map(([k, n]) => `<span class="chip plain">${esc(k)} · ${n}</span>`), ...by('passing_year').map(([k, n]) => `<span class="chip plain year">${esc(k)} · ${n}</span>`)].join('') : '';
    const q = S.recQ.trim().toLowerCase();
    const list = c.recipients.map((r, i) => ({ r, i })).filter(({ r }) => !q || [r.name, r.email, r.course, r.college, r.passing_year].some(v => String(v).toLowerCase().includes(q)));
    const pages = Math.max(1, Math.ceil(list.length / REC_PAGE));
    S.recPage = Math.min(S.recPage, pages - 1);
    const rows = list.slice(S.recPage * REC_PAGE, S.recPage * REC_PAGE + REC_PAGE);
    $('#rcTable').innerHTML = rows.length ? `<thead><tr><th>Name and Mail ID</th><th>Course</th><th>Year</th><th>College</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${
      rows.map(({ r, i }) => `<tr class="${i === S.pv ? 'cur' : ''}">
        <td data-l="Name">${esc(r.name)}<div class="muted small mail">${esc(r.email)}</div></td><td data-l="Course">${esc(r.course)}</td>
        <td data-l="Year">${esc(r.passing_year)}</td><td data-l="College">${r.college ? esc(r.college) : '<span class="muted">–</span>'}</td>
        <td class="actions"><button class="link" type="button" data-rc-pv="${i}">Preview</button>
          <button class="icon rm" type="button" data-rc-rm="${esc(r.candidateId)}" aria-label="Remove ${esc(r.name)}" title="Remove" ${locked ? 'disabled' : ''}>×</button></td></tr>`).join('')}</tbody>` : '';
    $('#rcEmpty').hidden = !!rows.length;
    $('#rcEmpty').innerHTML = c.recipients.length ? '<p>No recipients match this search.</p>' : '<p>No recipients left. Restore removed ones, or select others on the Candidates page to start a new campaign.</p>';
    $('#rcPager').innerHTML = pages > 1 ? `<button class="btn outline" type="button" data-rp="-1" ${S.recPage ? '' : 'disabled'}>‹ Previous</button><span>Page ${S.recPage + 1} of ${pages}</span><button class="btn outline" type="button" data-rp="1" ${S.recPage < pages - 1 ? '' : 'disabled'}>Next ›</button>` : '';
    $('#rcRemoved').innerHTML = c.removed.length ? `${plural(c.removed.length, 'recipient')} removed · <button class="link" type="button" id="rcRestore" ${locked ? 'disabled' : ''}>Restore all</button>` : '';
  }
  $('#rcSearch').addEventListener('input', e => { S.recQ = e.target.value; S.recPage = 0; renderRecipients(); });
  $('[data-panel="recipients"]').addEventListener('click', e => {
    const rm = e.target.closest('[data-rc-rm]'), pv = e.target.closest('[data-rc-pv]'), pg = e.target.closest('[data-rp]');
    if (rm && !isLocked(S.c)) {
      const r = S.c.recipients.find(x => x.candidateId === rm.dataset.rcRm);
      S.c = removeRecipient(S.c, rm.dataset.rcRm, now());
      S.pv = Math.min(S.pv, Math.max(0, S.c.recipients.length - 1));
      scheduleSave(); renderAll();
      toast(`${r?.name || 'Recipient'} removed`);
    } else if (pv) { S.pv = Number(pv.dataset.rcPv); renderPreview(); renderRecipients(); if (matchMedia('(max-width: 1100px)').matches) $('.pcol').scrollIntoView({ behavior: 'smooth' }); }
    else if (pg) { S.recPage += Number(pg.dataset.rp); renderRecipients(); }
    else if (e.target.id === 'rcRestore' && !isLocked(S.c)) { S.c = restoreRecipients(S.c, now()); scheduleSave(); renderAll(); toast('Removed recipients restored'); }
  });

  /* ================= review ================= */
  function renderReview() {
    const c = S.c, v = validateCampaign(c);
    const t = templateById(c.templateId);
    const dd = [
      ['Campaign name', esc(displayName(c))], ['Subject', esc(c.subject || '–')], ['Status', `<span class="status ${esc(c.status.toLowerCase())}">${esc(c.status)}</span>`],
      ['Campaign type', c.type === TYPE.TEST ? 'Test (left out of the production numbers)' : 'Production'],
      ['Recipients', fmtN(c.recipients.length) + (c.removed.length ? ` <span class="muted">(${fmtN(c.removed.length)} removed)</span>` : '')],
      ['Template', esc(t ? `${t.name} (edited copy)` : 'None')], ['If College is empty', c.fallbacks?.College ? `"${esc(c.fallbacks.College)}"` : '<span class="muted">left blank</span>'],
      ['Created', esc(fmtTime(c.createdAt))], ['Last change', esc(fmtTime(c.updatedAt))], ...(c.readyAt ? [['Marked Ready', esc(fmtTime(c.readyAt))]] : []),
    ];
    $('#rvDetails').innerHTML = dd.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('');
    const icon = { ok: '✓', warn: '!', error: '✕' };
    $('#rvList').innerHTML = v.items.map(i => `<li class="${i.level}" data-check="${esc(i.id)}"><span class="ic" aria-hidden="true">${icon[i.level]}</span>
      <div><b>${esc(i.label)}</b><span>${esc(i.detail)}</span></div><span class="sr">${i.level === 'ok' ? 'passed' : i.level === 'warn' ? 'warning' : 'error'}</span></li>`).join('');
    $('#rvSummary').innerHTML = v.errors ? `<span class="tag r">${plural(v.errors, 'error')}</span> ${v.warnings ? `<span class="tag a">${plural(v.warnings, 'warning')}</span>` : ''}`
      : v.warnings ? `<span class="tag a">${plural(v.warnings, 'warning')}</span> <span class="muted">Ready is allowed</span>` : '<span class="tag g">All checks passed</span>';
    const mr = $('#markReady');
    mr.hidden = c.status !== STATUS.DRAFT;
    mr.disabled = !v.ready;
    mr.title = v.ready ? '' : 'Fix the errors in the checklist first';
    const pill = $('#tabIssues');
    pill.textContent = v.errors ? String(v.errors) : '✓';
    pill.className = `pill ${v.errors ? 'r' : 'g'}`;
  }
  $('#markReady').addEventListener('click', async () => {
    if (!S.c || !validateCampaign(S.c).ready) return;
    if (!(await ask('Mark this campaign as Ready?', `Its content and ${plural(S.c.recipients.length, 'recipient')} will be locked for the Mergo handoff. You can move it back to Draft at any time. Nothing is sent.`, 'Mark as Ready'))) return;
    if (await tryCommit(markReady(S.c, now()))) toast('✔ Campaign is Ready', 'ok');
  });
  $('#toDraft').addEventListener('click', async () => {
    if (!S.c || S.c.status !== STATUS.READY) return;
    if (await tryCommit(backToDraft(S.c, now()))) toast('Back to Draft. You can edit again.');
  });

  /* ================= preview ================= */
  function schedulePreview() { clearTimeout(S.pvTimer); S.pvTimer = setTimeout(() => { renderPreview(); renderReview(); }, 120); }
  function renderPreview() {
    const c = S.c, n = c.recipients.length;
    S.pv = Math.min(Math.max(0, S.pv), Math.max(0, n - 1));
    const r = c.recipients[S.pv];
    $('#pvPos').textContent = n ? `${fmtN(S.pv + 1)} of ${fmtN(n)}` : '0 of 0';
    $('#pvPrev').disabled = S.pv <= 0;
    $('#pvNext').disabled = S.pv >= n - 1;
    const marks = $('#pvMarks').checked;
    if (!r) {
      $('#pvTo').textContent = 'No recipients';
      $('#pvSubject').textContent = c.subject || '(no subject)';
      $('#pvFrame').srcdoc = previewDoc('<p class="empty">Add recipients to see a personalised preview.</p>');
      $('#pvNote').textContent = '';
      return;
    }
    const s = renderText(c.subject, r, c.fallbacks), b = renderHtml(c.bodyHtml, r, c.fallbacks, { mark: marks });
    $('#pvTo').textContent = `${r.name} <${r.email}>`;
    $('#pvSubject').textContent = s.text.trim() || '(no subject)';
    $('#pvFrame').srcdoc = previewDoc(htmlToText(c.bodyHtml) ? b.html : '<p class="empty">The email body is empty.</p>');
    const missing = [...new Set([...s.missing, ...b.missing])], bad = [...new Set([...s.unsupported, ...b.unsupported])];
    const notes = [];
    if (missing.length) notes.push(`${r.name} has no ${missing.join(', ')}${missing.every(t => c.fallbacks?.[t]) ? ': the fallback text is shown' : ''}.`);
    if (bad.length) notes.push(`Not supported: ${bad.join(', ')}.`);
    if (isDirect(c)) notes.push('An Unsubscribe link is added at the end.');
    if (S.optOut?.has(String(r.email).trim().toLowerCase())) notes.push(`${r.name} is on the opt-out list and is left out of ${isDirect(c) ? 'Direct Email' : 'the Mergo spreadsheet'}.`);
    $('#pvNote').textContent = notes.join(' ');
  }
  autoFit($('#pvFrame'));
  $('#pvPrev').addEventListener('click', () => { S.pv--; renderPreview(); if (S.tab === 'recipients') renderRecipients(); });
  $('#pvNext').addEventListener('click', () => { S.pv++; renderPreview(); if (S.tab === 'recipients') renderRecipients(); });
  $('#pvMarks').addEventListener('change', renderPreview);

  /* ================= campaign type ================= */
  $('#cType').addEventListener('change', async e => {
    const type = e.target.value;
    const real = type === TYPE.TEST && liveExports(S.c).length;
    if (real && !(await ask('Change to a Test campaign?', 'Its recipient spreadsheet was already downloaded. As a Test campaign it leaves the production numbers and can only make test spreadsheets.', 'Change to Test'))) { renderHeader(); return; }
    if (await tryCommit(setCampaignType(S.c, type, now()))) toast(`This is now a ${type} campaign`, 'ok');
    else renderHeader();
  });

  /* ================= header, tabs, lock ================= */
  function renderSubjectCount() {
    const n = subject.value.trim().length;
    $('#subjCount').textContent = `${n} / ${LIMITS.subject}`;
    $('#subjCount').className = n > LIMITS.subject ? 'tag r' : n > LIMITS.subjectLong ? 'tag a' : 'muted';
  }
  function renderHeader() {
    const c = S.c;
    $('#recipientCount').textContent = fmtN(c.recipients.length);
    $('#tabRc').textContent = fmtN(c.recipients.length);
    const st = $('#cStatus');
    st.textContent = c.status;
    st.className = `status ${c.status.toLowerCase()}`;
    $('#cType').value = c.type;
    $('#cType').classList.toggle('test', isTestCampaign(c));
    $('#cType').disabled = isDirect(c);
    $('#pvFrom').textContent = isDirect(c) ? 'The connected Azisly mailbox, through Direct Email' : 'Your Gmail account, sent through Mergo';
  }
  function setLock() {
    const locked = isLocked(S.c);
    const exported = S.c.status === STATUS.EXPORTED;
    $('#lockText').innerHTML = isDirect(S.c)
      ? '<b>Direct Email.</b> This campaign is locked. To edit it or use Mergo, withdraw it on the Direct Email tab.'
      : exported
      ? `<b>Exported ${esc(fmtTime(S.c.exportedAt))}.</b> The recipient spreadsheet may already be in Mergo, so this campaign stays locked. Exporting is not sending: whether it was sent shows only in Mergo's results.`
      : '<b>Ready.</b> This campaign is locked for the Mergo handoff. Move it back to Draft to make changes.';
    $('#toDraft').hidden = exported || isDirect(S.c);
    name.readOnly = subject.readOnly = fb.readOnly = locked;
    body.contentEditable = locked ? 'false' : 'true';
    body.classList.toggle('locked', locked);
    $$('.etools button, .varbtn').forEach(b => { b.disabled = locked; });
    $('#lockbar').hidden = !locked;
    $('#saveDraft').hidden = locked;
  }
  $('#bEdit').addEventListener('click', e => {
    const g = e.target.closest('[data-goto]');
    if (g) $(`.tabs [data-tab="${g.dataset.goto}"]`).click();
  });
  $('.tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    S.tab = b.dataset.tab;
    $$('.tabs [data-tab]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    const bar = b.parentElement;                         // on phones the tabs scroll sideways
    bar.scrollLeft = b.offsetLeft - bar.offsetLeft - 4;
    $$('.tabpanel').forEach(p => { p.hidden = p.dataset.panel !== S.tab; });
    if (S.tab === 'review') renderReview();
    direct.render(S.tab === 'direct');
  });
  function renderAll() {
    renderHeader(); renderSubjectCount(); renderSignature(); renderAttachments(); renderTemplates(); renderRecipients(); renderReview(); renderPreview(); setLock();
    mergo.render();
    direct.render(S.tab === 'direct');
  }

  return { render, flush, sync };
}
