/* Direct Email rules shared by the page and the server: recipient statuses and who is left out.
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
export const MAX_DEMO_RECIPIENTS = 20;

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

/* ---------------- eligibility ---------------- */

/** Reserved names that can never receive email: the fictional Candidates use them. */
export const isExampleAddress = e => /@(?:[^@]+\.)?(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i.test(String(e));

/**
 * Splits campaign recipients into the ones who may get the email and the ones left out, with the reason.
 * suppressed: Map email -> reason. alreadySent: Set of emails that got this same content in another
 * campaign. real: a real sender is used, so example addresses are left out. only: Set of the only emails that
 * may be used (the demo list), or null for no such limit.
 */
export function eligibility(recipients, { suppressed, alreadySent = new Set(), real = false, only = null }) {
  const eligible = [], excluded = [], emails = new Set(), phones = new Set();
  for (const r of recipients) {
    const email = normEmail(r.email), phone = String(r.phone ?? '').trim();
    const reason = !isMailId(email) || isFormulaLike(email) ? 'Invalid Mail ID'
      : suppressed.has(email) ? (suppressed.get(email) === 'Bounced' ? 'Address bounced before' : 'Opted out')
        : only && !only.has(email) ? 'Not on the demo list'
          : real && isExampleAddress(email) ? 'Example address, cannot receive email'
            : emails.has(email) ? 'Duplicate Mail ID'
              : phone && phones.has(phone) ? 'Duplicate phone'
                : alreadySent.has(email) ? 'Already got this email in another campaign' : '';
    if (reason) { excluded.push({ email, name: r.name, reason }); continue; }
    emails.add(email); if (phone) phones.add(phone);
    eligible.push({ ...r, email });
  }
  return { eligible, excluded };
}
