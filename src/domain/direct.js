/* Direct Email rules shared by the page and the server: recipient statuses, consent and who is left out.
   Pure: no DOM, no network, no database. The server is the authority; the page only shows its answers. */
import { isMailId, isFormulaLike, normEmail } from './mergo.js';

/** Recipient-level statuses. Accepted means the email provider took the email: it does not mean inbox. */
export const MSG = {
  PENDING: 'Pending', SENDING: 'Sending', ACCEPTED: 'Accepted', FAILED: 'Failed', UNKNOWN: 'Unknown',
  BOUNCED: 'Bounced', REPLIED: 'Replied', UNSUBSCRIBED: 'Unsubscribed',
};
export const RUN = { SENDING: 'Sending', STOPPED: 'Stopped', COMPLETED: 'Completed' };
export const KIND = { TEST: 'test', CAMPAIGN: 'campaign' };
export const MAX_TEST_RECIPIENTS = 3;

/* Unknown never goes back to Pending: the email may already have left, so sending again could duplicate it. */
const MOVES = {
  Pending: ['Sending'],
  Sending: ['Accepted', 'Failed', 'Unknown', 'Pending'],          // Pending only when the provider surely did not take it
  Unknown: ['Accepted', 'Bounced', 'Replied', 'Unsubscribed'],
  Accepted: ['Bounced', 'Replied', 'Unsubscribed'],
  Replied: ['Unsubscribed'],
  Failed: [], Bounced: [], Unsubscribed: [],
};
export const canMove = (from, to) => (MOVES[from] || []).includes(to);
/** The email left, or may have left. Such a person must not get the same email again. */
export const MAY_HAVE_LEFT = [MSG.SENDING, MSG.ACCEPTED, MSG.UNKNOWN, MSG.BOUNCED, MSG.REPLIED, MSG.UNSUBSCRIBED];

/** Counts per status, every status present. */
export function statusCounts(messages) {
  const out = Object.fromEntries(Object.values(MSG).map(s => [s, 0]));
  for (const m of messages) out[m.status]++;
  return out;
}

/* ---------------- consent ---------------- */

/** Who passed on the Candidate's agreement. */
export const CONSENT_SOURCES = { college: 'College', placement: 'Placement department', candidate: 'Candidate directly' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = v => DAY.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/**
 * Checks a consent record before it is saved. Receiving Candidate data from a college is not consent by
 * itself, so evidence and an explicit confirmation that the Candidates agreed are required.
 * Returns { value } or { error }. today: 'YYYY-MM-DD'.
 */
export function checkConsentInput(input, today) {
  const text = k => String(input?.[k] ?? '').trim();
  const source = text('source'), sourceName = text('sourceName'), evidence = text('evidence'), obtainedAt = text('obtainedAt');
  if (!Object.hasOwn(CONSENT_SOURCES, source)) return { error: 'Choose who confirmed the consent.' };
  if (source !== 'candidate' && sourceName.length < 2) return { error: 'Enter the name of the college or placement department.' };
  if (evidence.length < 3) return { error: 'Enter where the evidence is kept, for example a letter or form reference.' };
  if (!isDay(obtainedAt)) return { error: 'Enter the date the Candidates agreed.' };
  if (obtainedAt > today) return { error: 'The consent date is in the future.' };
  if (input?.confirmed !== true) return { error: 'Confirm that these Candidates agreed to receive email from Azisly.' };
  return { value: { source, sourceName: sourceName.slice(0, 160), evidence: evidence.slice(0, 300), obtainedAt } };
}

/** Why this consent record does not allow an email, or ''. record: the latest one, or null. */
export function consentProblem(record, today) {
  if (!record) return 'No consent recorded';
  if (record.status !== 'Granted') return 'Consent withdrawn';
  if (!isDay(record.obtainedAt) || record.obtainedAt > today) return 'Consent record is not valid';
  return '';
}

/* ---------------- eligibility ---------------- */

/**
 * Splits campaign recipients into the ones who may get the email and the ones left out, with the reason.
 * consents: Map email -> latest record. suppressed: Set of emails. alreadySent: Set of emails that got this
 * same content in another campaign.
 */
export function eligibility(recipients, { consents, suppressed, alreadySent = new Set(), today }) {
  const eligible = [], excluded = [], emails = new Set(), phones = new Set();
  for (const r of recipients) {
    const email = normEmail(r.email), phone = String(r.phone ?? '').trim();
    const reason = !isMailId(email) || isFormulaLike(email) ? 'Invalid Mail ID'
      : suppressed.has(email) ? 'Opted out'
        : emails.has(email) ? 'Duplicate Mail ID'
          : phone && phones.has(phone) ? 'Duplicate phone'
            : alreadySent.has(email) ? 'Already got this email in another campaign'
              : consentProblem(consents.get(email), today);
    if (reason) { excluded.push({ email, name: r.name, college: r.college, reason }); continue; }
    emails.add(email); if (phone) phones.add(phone);
    eligible.push({ ...r, email });
  }
  return { eligible, excluded };
}
