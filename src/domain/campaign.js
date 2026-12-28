/* Campaign model, recipient snapshots, validation checklist and status rules. Pure: no DOM.

   Status flow:  Draft -> Ready (checklist has no errors) -> Exported (recipient sheet downloaded).
   Ready can go back to Draft. Exported is final: its snapshot stays locked, because the file may
   already be in Mergo. Exporting never means "sent": delivery only comes from Mergo's own
   "Merge status" values, imported from its sheet and kept as written. */
import { sanitizeHtml } from './sanitize.js';
import { VARIABLES, analyseContent, normaliseTags, token, valueFor } from './personalise.js';
import { resolveRecipients } from './audience.js';
import { checkList, listText } from './attachments.js';
import { signatureHtml, placeSignature } from './signatures.js';

export const STATUS = { DRAFT: 'Draft', READY: 'Ready', EXPORTED: 'Exported' };
/** Every campaign is one of these, chosen by the admin. Test campaigns can only make test sheets and are never in the metrics. */
export const TYPE = { PRODUCTION: 'Production', TEST: 'Test' };
export const DEFAULT_FALLBACKS = { College: 'your college' };
export const LIMITS = { name: 120, subject: 150, subjectLong: 90, bodyHtml: 100000 };

const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;

/** The fields of a Candidate kept in a campaign. Copied at creation, so later edits to Candidates don't change it. */
export function snapshotRecipient(c) {
  return { candidateId: c.id ?? c.candidateId, name: c.name ?? '', email: String(c.email ?? '').trim().toLowerCase(),
    phone: String(c.phone ?? ''), course: c.course ?? '', passing_year: c.passing_year ?? '', college: c.college ?? '' };
}

/** A new Draft campaign. candidates: the selected Candidate records (duplicates are dropped). */
export function createCampaign({ id, now, candidates = [], filters = null, type = TYPE.PRODUCTION }) {
  const withIds = candidates.map(c => ({ ...c, id: c.id ?? c.candidateId }));
  const { recipients } = resolveRecipients(withIds, withIds.map(c => c.id));
  return {
    id, type, name: '', subject: '', bodyHtml: '', templateId: null,
    fallbacks: { ...DEFAULT_FALLBACKS },
    recipients: recipients.map(snapshotRecipient),
    removed: [],
    audience: { filters: filters ? { courses: [...(filters.courses || [])], years: [...(filters.years || [])], q: filters.q || '' } : null, selected: recipients.length },
    status: STATUS.DRAFT,
    exports: [],
    createdAt: now, updatedAt: now, readyAt: null, exportedAt: null,
  };
}

export const isLocked = c => c.status !== STATUS.DRAFT;
function editable(c) { if (isLocked(c)) throw new Error(`This campaign is ${c.status}. Move it back to Draft to edit it.`); }

/** Changes name, subject, body, fallbacks or templateId. The body is always sanitised. */
export function updateCampaign(c, patch, now) {
  editable(c);
  const next = { ...c, updatedAt: now };
  if ('name' in patch) next.name = String(patch.name ?? '').slice(0, LIMITS.name);
  if ('subject' in patch) next.subject = String(patch.subject ?? '').replace(/[\r\n]+/g, ' ');
  if ('bodyHtml' in patch) next.bodyHtml = normaliseTags(sanitizeHtml(patch.bodyHtml));
  if ('fallbacks' in patch) next.fallbacks = { ...c.fallbacks, ...patch.fallbacks };
  if ('templateId' in patch) next.templateId = patch.templateId;
  if ('signature' in patch) next.signature = patch.signature;
  return next;
}

/** Copies a starter template into the campaign. The template object is not changed. */
export const applyTemplate = (c, t, now) => updateCampaign(c, { subject: t.subject, bodyHtml: t.bodyHtml, templateId: t.id }, now);

/**
 * Writes a signature into the body, in place of the one chosen before; null takes it out. The campaign keeps a copy
 * of what it wrote ({ id, html, replaced }), so later changes to the list don't change it.
 */
export function setSignature(c, sig, now) {
  const html = sig ? signatureHtml(sig.text) : '', { body, replaced } = placeSignature(c.bodyHtml, html, c.signature);
  return updateCampaign(c, { bodyHtml: body, signature: sig ? { id: sig.id, html, replaced } : null }, now);
}
/** The chosen signature is still in the body as it was written. False after editing it by hand. */
export const hasSignature = c => !!c.signature && c.bodyHtml.includes(c.signature.html);

/** Adds an attached file: { id, name, size }. Its bytes are kept by src/services/files.js. Throws with the reason. */
export function addAttachment(c, file, now) {
  editable(c);
  const attachments = [...(c.attachments || []), { id: file.id, name: file.name, size: file.size }], problem = checkList(attachments);
  if (problem) throw new Error(problem);
  return { ...c, attachments, updatedAt: now };
}
export function removeAttachment(c, id, now) {
  editable(c);
  return { ...c, attachments: (c.attachments || []).filter(f => f.id !== id), updatedAt: now };
}

export function removeRecipient(c, candidateId, now) {
  editable(c);
  const r = c.recipients.find(x => x.candidateId === candidateId);
  if (!r) return c;
  return { ...c, recipients: c.recipients.filter(x => x !== r), removed: [...c.removed, r], updatedAt: now };
}

/** Puts removed recipients back, skipping any whose Mail ID or phone is already a recipient. */
export function restoreRecipients(c, now) {
  editable(c);
  const emails = new Set(c.recipients.map(r => r.email)), phones = new Set(c.recipients.map(r => r.phone));
  const back = [];
  for (const r of c.removed) {
    if (emails.has(r.email) || (r.phone && phones.has(r.phone))) continue;
    emails.add(r.email); phones.add(r.phone); back.push(r);
  }
  return { ...c, recipients: [...c.recipients, ...back], removed: [], updatedAt: now };
}

/**
 * The review checklist. Each item: { id, label, level: 'ok' | 'warn' | 'error', detail }.
 * Errors block "Ready"; warnings don't.
 */
export function validateCampaign(c) {
  const items = [];
  const add = (id, label, level, detail = '') => items.push({ id, label, level, detail });
  const a = analyseContent({ subject: c.subject, bodyHtml: c.bodyHtml });

  const name = String(c.name ?? '').trim();
  add('name', 'Campaign name', !name ? 'error' : 'ok', !name ? 'Give the campaign a name.' : name);

  const subj = String(c.subject ?? '').trim();
  add('subject', 'Email subject',
    !subj ? 'error' : subj.length > LIMITS.subject ? 'error' : subj.length > LIMITS.subjectLong ? 'warn' : 'ok',
    !subj ? 'Write a subject.' : subj.length > LIMITS.subject ? `Shorten it to ${LIMITS.subject} characters or fewer (now ${subj.length}).`
      : subj.length > LIMITS.subjectLong ? `${subj.length} characters: long subjects may be cut off in inboxes.` : `${subj.length} characters`);

  add('body', 'Email body',
    !a.bodyText ? 'error' : String(c.bodyHtml).length > LIMITS.bodyHtml ? 'error' : 'ok',
    !a.bodyText ? 'Write the email body, or start from a template.' : String(c.bodyHtml).length > LIMITS.bodyHtml ? 'The body is too long.' : `${a.bodyText.split(/\s+/).length} words`);

  if (c.attachments?.length) add('attachments', 'Attachments', checkList(c.attachments) ? 'error' : 'ok', checkList(c.attachments) || listText(c.attachments));

  const n = c.recipients.length;
  add('recipients', 'Recipients', n ? 'ok' : 'error', n ? `${n} Candidate${n === 1 ? '' : 's'}` : 'There are no recipients. Select them on the Candidates page.');

  const emails = new Set(), phones = new Set();
  let dups = 0, badMail = 0;
  for (const r of c.recipients) {
    if (emails.has(r.email) || (r.phone && phones.has(r.phone))) dups++;
    emails.add(r.email); if (r.phone) phones.add(r.phone);
    if (!EMAIL_RX.test(r.email) || r.email !== r.email.toLowerCase()) badMail++;
  }
  add('duplicates', 'No duplicate recipients', dups ? 'error' : 'ok', dups ? `${dups} duplicate Mail ID or phone` : 'Every Mail ID and phone is unique');
  add('mailids', 'Valid Mail IDs', badMail ? 'error' : 'ok', badMail ? `${badMail} recipient${badMail === 1 ? ' has' : 's have'} an invalid Mail ID` : 'All Mail IDs are valid');

  add('variables', 'Only supported variables', a.unsupported.length ? 'error' : 'ok',
    a.unsupported.length ? a.unsupported.map(u => `${u.raw} is not supported${u.suggestion ? ` (did you mean ${token(u.suggestion)}?)` : ''}`).join('; ')
      : `Supported: ${VARIABLES.map(v => token(v.tag)).join(', ')}`);

  const broken = [...a.syntax, ...a.split.map(t => `${token(t)} has formatting inside it. Remove the bold, italic or link from the variable`)];
  add('syntax', 'Variables are typed correctly', broken.length ? 'error' : 'ok', broken.length ? broken.join('; ') : 'No broken braces or split variables');

  const missingRequired = [];
  for (const v of VARIABLES.filter(v => v.required && a.used.has(v.tag))) {
    const k = c.recipients.filter(r => valueFor(r, v.tag).missing).length;
    if (k) missingRequired.push(`${k} recipient${k === 1 ? ' has' : 's have'} no ${v.tag}`);
  }
  add('required', 'Every recipient has the values used', missingRequired.length ? 'error' : 'ok', missingRequired.length ? missingRequired.join('; ') : 'Name, Course and Passing Year are filled in');

  for (const v of VARIABLES.filter(v => !v.required)) {
    if (!a.used.has(v.tag)) continue;
    const k = c.recipients.filter(r => valueFor(r, v.tag).missing).length;
    const fb = String(c.fallbacks?.[v.tag] ?? '').trim();
    add(`optional-${v.tag}`, `Missing ${v.tag} values`, !k ? 'ok' : fb ? 'ok' : 'warn',
      !k ? `Every recipient has a ${v.tag}` : fb ? `${k} recipient${k === 1 ? '' : 's'} will see "${fb}"` : `${k} recipient${k === 1 ? ' has' : 's have'} no ${v.tag}; it will be left blank. Add a fallback text.`);
  }

  add('personalised', 'Personalised', a.used.size ? 'ok' : 'warn', a.used.size ? `Uses ${[...a.used].map(token).join(', ')}` : 'No variables used: every recipient gets the same email.');

  const errors = items.filter(i => i.level === 'error').length, warnings = items.filter(i => i.level === 'warn').length;
  return { items, errors, warnings, ready: errors === 0 };
}

export function markReady(c, now) {
  if (c.status !== STATUS.DRAFT) throw new Error(`Only a Draft can be marked Ready (this one is ${c.status}).`);
  const v = validateCampaign(c);
  if (!v.ready) throw new Error(`Fix ${v.errors} checklist error${v.errors === 1 ? '' : 's'} first.`);
  return { ...c, status: STATUS.READY, readyAt: now, updatedAt: now };
}

export function backToDraft(c, now) {
  if (isDirect(c)) throw new Error('This campaign is in Direct Email. Withdraw it there first.');
  if (c.status !== STATUS.READY) throw new Error(`Only a Ready campaign can go back to Draft (this one is ${c.status}).`);
  return { ...c, status: STATUS.DRAFT, readyAt: null, updatedAt: now };
}

export const displayName = c => String(c.name ?? '').trim() || 'Untitled campaign';

/* ---------------- Mergo export (Phase 4) ---------------- */

export const canExport = c => !isDirect(c) && (c.status === STATUS.READY || c.status === STATUS.EXPORTED);
/** The recipient spreadsheet is only for Production campaigns, so a real send is always in the metrics. */
export const canExportLive = c => canExport(c) && !isTestCampaign(c);
export const liveExports = c => (c.exports || []).filter(e => e.kind === 'live');
export const lastLiveExport = c => liveExports(c).at(-1) || null;

/**
 * Records a downloaded sheet. kind 'live' moves the campaign to Exported; kind 'test' (at most 3
 * authorised addresses) leaves the status as it is. record: { id, kind, at, file, rows, excluded, neutralised, samples? }
 */
export function recordExport(c, record) {
  if (isDirect(c)) throw new Error('This campaign is in Direct Email, so it cannot be exported for Mergo. Withdraw it there first.');
  if (!canExport(c)) throw new Error('Only a Ready campaign can be exported. Review it and mark it Ready first.');
  if (!['live', 'test'].includes(record.kind)) throw new Error('Unknown export kind');
  if (record.kind === 'live' && !canExportLive(c)) throw new Error('A Test campaign can only make test spreadsheets. Change its type to Production first.');
  const next = { ...c, exports: [...(c.exports || []), { ...record, results: null }], updatedAt: record.at };
  if (record.kind === 'live') {
    next.status = STATUS.EXPORTED;
    next.exportedAt = c.exportedAt || record.at;
  }
  return next;
}

/** Stores reconciled Mergo results on the export they belong to. The status is not changed. */
export function attachResults(c, exportId, results) {
  if (!(c.exports || []).some(e => e.id === exportId)) throw new Error('That export does not belong to this campaign.');
  return { ...c, exports: c.exports.map(e => (e.id === exportId ? { ...e, results } : e)), updatedAt: results.importedAt };
}

/* ---------------- Campaign type (Phase 6) ---------------- */

export const isTestCampaign = c => c.type === TYPE.TEST;

/**
 * Sets the type. Only changes how the campaign is counted and what it may export, so it is allowed in
 * every status, also when the content is locked.
 */
export function setCampaignType(c, type, now) {
  if (!Object.values(TYPE).includes(type)) throw new Error('Unknown campaign type');
  if (isDirect(c)) throw new Error('This campaign is in Direct Email. Withdraw it there to change its type.');
  return { ...c, type, updatedAt: now };
}

/**
 * Gives a campaign saved before Phase 6 its explicit type. Everything else is kept as it was.
 * An earlier "Mark as test" choice (isTest) is kept; otherwise a campaign that only ever made test sheets
 * becomes Test, and any other becomes Production. Campaigns that have a type are returned unchanged.
 */
export function migrateCampaign(c) {
  if (Object.values(TYPE).includes(c.type)) return c;
  const { isTest, ...rest } = c;
  const kinds = (c.exports || []).map(e => e.kind);
  const test = typeof isTest === 'boolean' ? isTest : kinds.includes('test') && !kinds.includes('live');
  return { ...rest, type: test ? TYPE.TEST : TYPE.PRODUCTION };
}

/* ---------------- Sending method (Direct Email, Phase 1) ---------------- */

/** channel is 'direct' while Direct Email holds the campaign. Campaigns without it use Mergo, as before. */
export const CHANNEL = { DIRECT: 'direct' };
export const isDirect = c => c.channel === CHANNEL.DIRECT;
export const methodName = c => (isDirect(c) ? 'Direct Email' : liveExports(c).length ? 'Mergo' : 'Not chosen yet');

/** Gives a Ready campaign to Direct Email. Refused once its recipient spreadsheet was downloaded: Mergo may have sent it. */
export function lockToDirect(c, now) {
  if (isDirect(c)) return c;
  if (liveExports(c).length) throw new Error('The recipient spreadsheet was already downloaded for Mergo. Sending it here too could email people twice.');
  if (c.status !== STATUS.READY) throw new Error('Only a Ready campaign can use Direct Email.');
  return { ...c, channel: CHANNEL.DIRECT, updatedAt: now };
}

/** Takes the campaign back from Direct Email. The caller first asks the server, which refuses after a real send. */
export function releaseDirect(c, now) {
  const { channel, ...rest } = c;
  return channel ? { ...rest, updatedAt: now } : c;
}

/** Stops an old copy (another tab) from using both methods for one campaign. Checked by the store on every save. */
export function assertOneChannel(stored, next) {
  if (!stored) return;
  if ((isDirect(stored) && liveExports(next).length > liveExports(stored).length) || (isDirect(next) && liveExports(stored).length)) {
    throw new Error('This campaign already uses the other sending method. Reload the page.');
  }
}
