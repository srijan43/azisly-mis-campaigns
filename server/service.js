/* Direct Email use cases. Every rule is checked here again: nothing the page sends is trusted.
   No HTTP and no SQL in this file. */
import { createHash } from 'node:crypto';
import { TYPE, LIMITS, STATUS, validateCampaign, snapshotRecipient } from '../src/domain/campaign.js';
import { sanitizeHtml } from '../src/domain/sanitize.js';
import { normaliseTags } from '../src/domain/personalise.js';
import { isMailId, isFormulaLike, normEmail } from '../src/domain/mergo.js';
import { KIND, MSG, RUN, MAX_DEMO_RECIPIENTS, eligibility, isExampleAddress, statusCounts } from '../src/domain/direct.js';
import { ATTACH, HEAD_BYTES, checkFile, checkList, cleanName } from '../src/domain/attachments.js';
import { ConflictError } from './db/errors.js';
import { SCENARIOS } from './senders/fake.js';

/** An answer for the user: status is the HTTP status. */
export class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const MAX_RECIPIENTS = 5000;
const ID = /^[\w-]{1,80}$/;
const sha = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const str = (v, max, label) => {
  if (typeof v !== 'string' || v.length > max) throw new Refusal(400, `${label} is missing or too long.`);
  return v;
};
/** The attached files as sent by the page: [{ name, data: base64 }]. */
function readFiles(list = []) {
  if (!Array.isArray(list) || list.length > ATTACH.files) throw new Refusal(400, `Attach at most ${ATTACH.files} files.`);
  const files = list.map(f => {
    if (typeof f?.name !== 'string' || typeof f.data !== 'string') throw new Refusal(400, 'An attachment is not valid.');
    const data = Buffer.from(f.data, 'base64');
    if (data.toString('base64') !== f.data) throw new Refusal(400, 'An attachment did not arrive complete. Try again.');
    return { name: cleanName(f.name), size: data.length, data };
  });
  const problem = files.map(f => checkFile({ ...f, head: f.data.subarray(0, HEAD_BYTES) })).find(Boolean) || checkList(files);
  if (problem) throw new Refusal(422, problem);
  return files;
}
const fallbackList = f => Object.entries(f).sort(([a], [b]) => (a < b ? -1 : 1));

/** The people a demo may reach: from .env and from uploaded spreadsheets. */
export const demoList = async ({ repo, config }) => [...new Set([...config.demoRecipients, ...await repo.demoEmails()])];

/**
 * Whether this sender may handle this message at all. The last gate before every send:
 * a real sender may only email authorised test recipients and, in a campaign, the people on the demo list.
 * Everybody else needs production sending on and an empty demo list.
 * Returns the reason for refusing, or ''.
 */
export function sendingProblem({ message, sender, config, demo = config.demoRecipients }) {
  if (message.simulated !== sender.simulated) return 'This run was made for another sender';
  if (message.kind === KIND.TEST) return config.testRecipients.includes(message.email) ? '' : 'Not an authorised test recipient';
  if (sender.simulated) return '';
  if (demo.length) return demo.includes(message.email) ? '' : 'Not on the demo list';
  return config.productionSending === true ? '' : 'Production sending is off';
}

export function createService({ repo, sender, mailbox = null, config, clock = () => new Date() }) {
  const now = () => clock().toISOString();
  const senderState = async () => await sender.state?.() ?? { connected: true, canSend: true, account: '' };

  async function load(id) {
    const c = ID.test(String(id)) ? await repo.getCampaign(id) : null;
    if (!c || c.state !== 'Active') throw new Refusal(404, 'This campaign is not in Direct Email.');
    return c;
  }
  async function check(c) {
    const [demo, suppressed, alreadySent, { account }] = await Promise.all([demoList({ repo, config }), repo.suppressedEmails(sender.simulated), repo.alreadySent(c.contentHash, c.id, sender.simulated), senderState()]);
    const e = eligibility(c.recipients, { suppressed, real: !sender.simulated, only: !sender.simulated && demo.length ? new Set(demo) : null });
    // They get the same content once more. Allowed, but the admin sees it and approves exactly these people.
    const again = e.eligible.filter(r => alreadySent.has(r.email)).map(r => ({ email: r.email, name: r.name }));
    // What an approval covers: the sending mailbox, this version, its exact content (with the files) and the exact people who will get it.
    const hash = sha([sender.name, account, c.id, c.version, c.type, c.contentHash, e.eligible.map(r => [r.email, r.name, r.course, r.passing_year, r.college]), again.map(r => r.email)]);
    return { ...e, again, hash };
  }
  const cleanOptOuts = list => {
    if (!Array.isArray(list) || list.length > 50_000) throw new Refusal(400, 'The opt-out list is missing.');
    return list.map(o => ({ email: normEmail(o?.email).slice(0, 254), reason: String(o?.reason ?? '').slice(0, 120) })).filter(o => o.email);
  };
  const conflict = async work => { try { return await work(); } catch (e) { if (e instanceof ConflictError) throw new Refusal(409, e.message); throw e; } };

  const api = {
    /** What the page may show about sending. */
    async settings() {
      const s = await senderState(), uploaded = sender.simulated ? [] : await repo.demoEmails();
      return {
        simulated: sender.simulated, productionSending: config.productionSending, testRecipients: config.testRecipients, demoRecipients: sender.simulated ? [] : await demoList({ repo, config }), demoUploaded: uploaded.length, dailyCap: config.dailyCap,
        scenarios: sender.simulated ? SCENARIOS : {}, mailbox: await mailbox?.status() ?? null, pausedUntil: s.pausedUntil ?? null, pauseReason: s.reason ?? '',
      };
    },

    /** Takes over a Ready campaign. The content is sanitised and the whole checklist runs again. */
    async submit(user, id, input) {
      if (!ID.test(String(id))) throw new Refusal(400, 'Invalid campaign id.');
      if (input?.mergoExported !== false) throw new Refusal(409, 'The recipient spreadsheet was already downloaded for Mergo. Sending it here too could email people twice.');
      if (!Array.isArray(input.recipients) || input.recipients.length > MAX_RECIPIENTS) throw new Refusal(400, `Send at most ${MAX_RECIPIENTS} recipients.`);
      const optOuts = cleanOptOuts(input.optOuts);
      if (!Object.values(TYPE).includes(input.type)) throw new Refusal(400, 'Unknown campaign type.');
      const c = {
        id, type: input.type, status: STATUS.READY, name: str(input.name, LIMITS.name, 'The campaign name').trim(),
        subject: str(input.subject, 1000, 'The subject').replace(/[\r\n]+/g, ' '),
        bodyHtml: normaliseTags(sanitizeHtml(str(input.bodyHtml, LIMITS.bodyHtml, 'The email body'))),
        fallbacks: { College: str(input.fallbacks?.College ?? '', 60, 'The College fallback').trim() },
        recipients: input.recipients.map(r => {
          if (!r || typeof r !== 'object') throw new Refusal(400, 'A recipient is not valid.');
          const s = snapshotRecipient(r);
          return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v ?? '').slice(0, 300)]));
        }),
      };
      c.attachments = readFiles(input.attachments);
      const v = validateCampaign(c);
      if (!v.ready) throw new Refusal(422, v.items.filter(i => i.level === 'error').map(i => `${i.label}: ${i.detail}`).join(' '));
      c.contentHash = sha([c.subject, c.bodyHtml, fallbackList(c.fallbacks), ...(c.attachments.length ? [c.attachments.map(f => [f.name, createHash('sha256').update(f.data).digest('hex')])] : [])]);
      await conflict(() => repo.submitCampaign(c, optOuts, user.id, now()));
      return api.view(id);
    },

    /** Everything the Direct Email tab shows. */
    async view(id) {
      const c = await load(id), e = await check(c);
      const runs = [];
      for (const r of await repo.listRuns(id)) {
        const messages = await repo.listMessages(r.id);
        runs.push({
          id: r.id, kind: r.kind, account: r.account, simulated: r.simulated, scenario: r.scenario, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt, current: r.version === c.version, excluded: r.excluded,
          counts: statusCounts(messages),
          messages: messages.map(m => ({ id: m.id, email: m.email, name: m.recipient.name, status: m.status, detail: m.detail, attempts: m.attempts, providerId: m.providerId, acceptedAt: m.acceptedAt, updatedAt: m.updatedAt, simulated: m.simulated })),
        });
      }
      return {
        id: c.id, name: c.name, type: c.type, subject: c.subject, recipients: c.recipients.length, submittedAt: c.submittedAt,
        eligible: e.eligible.length, excluded: e.excluded, again: e.again, attachments: await repo.listAttachments(id),
        approvalHash: e.hash,
        approval: c.approval ? { at: c.approval.at, count: c.approval.count, valid: c.approval.hash === e.hash } : null,
        capLeft: Math.max(0, config.dailyCap - await repo.attemptsSince(new Date(clock().getTime() - 86_400_000).toISOString(), sender.simulated)),
        runs,
      };
    },

    /** An admin confirms that the exact people they were shown may be emailed, and approves the content. */
    async approve(user, id, input) {
      const c = await load(id), e = await check(c);
      if (c.type !== TYPE.PRODUCTION) throw new Refusal(409, 'A Test campaign only sends to the test recipients, so it needs no approval.');
      if (!e.eligible.length) throw new Refusal(409, 'Nobody in this campaign can get this email.');
      if (input?.confirmed !== true) throw new Refusal(400, 'Confirm the recipients first.');
      if (input.approvalHash !== e.hash || input.count !== e.eligible.length) throw new Refusal(409, 'The recipients or content changed. Check them and confirm again.');
      await conflict(() => repo.approveCampaign(id, c.version, { hash: e.hash, count: e.eligible.length }, user.id, now()));
      return api.view(id);
    },

    /** Starts a run in the background. requestId makes a repeated click harmless. */
    async send(user, id, input) {
      const c = await load(id), kind = input?.kind;
      if (!Object.values(KIND).includes(kind)) throw new Refusal(400, 'Unknown kind of send.');
      if (!ID.test(String(input.requestId ?? ''))) throw new Refusal(400, 'The request id is missing.');
      const scenario = sender.simulated ? input.scenario ?? 'accepted' : '';
      if (sender.simulated && !Object.hasOwn(SCENARIOS, scenario)) throw new Refusal(400, 'Unknown simulation.');
      const { connected, account } = await senderState();
      if (!connected) throw new Refusal(409, 'Connect the Gmail mailbox first.');
      const base = { requestId: input.requestId, campaignId: id, version: c.version, kind, provider: sender.name, account, simulated: sender.simulated, scenario, contentHash: c.contentHash, subject: c.subject, bodyHtml: c.bodyHtml, fallbacks: c.fallbacks };
      if (kind === KIND.TEST) {
        const list = config.testRecipients;
        if (!list.length) throw new Refusal(409, 'No test recipients are set up on the server (DIRECT_TEST_RECIPIENTS).');
        const opted = await repo.suppressedEmails(sender.simulated), blocked = list.filter(t => opted.has(t));
        if (blocked.length) throw new Refusal(409, `On the opt-out list: ${blocked.join(', ')}`);
        const people = list.map((email, i) => ({ email, recipient: c.recipients[i % c.recipients.length] }));
        await conflict(() => repo.startRun({ ...base, excluded: [] }, people, user.id, now()));
        return api.view(id);
      }
      if (c.type !== TYPE.PRODUCTION) throw new Refusal(409, 'A Test campaign can only send to the test recipients.');
      if (!sender.simulated && config.productionSending !== true && !(await demoList({ repo, config })).length) throw new Refusal(403, 'Production sending is off.');
      if (!sender.simulated && !(await repo.getMailbox())?.verifiedAt) throw new Refusal(403, 'Send a real test and confirm that it arrived first.');
      if (!c.approval) throw new Refusal(409, 'Approve this campaign first.');
      const e = await check(c);
      if (c.approval.hash !== e.hash) throw new Refusal(409, 'The recipients changed after the approval. Check them and approve again.');
      await conflict(() => repo.startRun({ ...base, approvalHash: e.hash, excluded: e.excluded, again: e.again.map(r => r.email) }, e.eligible.map(r => ({ email: r.email, recipient: r })), user.id, now()));
      return api.view(id);
    },

    async setRunning(user, id, runId, running) {
      await load(id);
      const [from, to] = running ? [RUN.STOPPED, RUN.SENDING] : [RUN.SENDING, RUN.STOPPED];
      if (!(await repo.setRunStatus(id, String(runId), from, to, user.id, now()))) throw new Refusal(409, running ? 'This run cannot be resumed.' : 'This run is not sending.');
      return api.view(id);
    },
    async release(user, id) {
      await load(id);
      await conflict(() => repo.releaseCampaign(id, user.id, now()));
    },
    /** Asks the provider whether an Unknown email left. It never sends again. */
    async checkUnknown(user, id, messageId) {
      await load(id);
      const m = await repo.getMessage(String(messageId));
      if (!m || m.campaignId !== id || m.status !== MSG.UNKNOWN) throw new Refusal(409, 'Only an Unknown email can be checked.');
      if (m.simulated !== sender.simulated) throw new Refusal(409, 'This email was handled by another sender.');
      const run = await repo.getRun(m.runId), s = await senderState();
      if (!s.connected || s.account !== run.account) throw new Refusal(409, 'Connect the mailbox that sent this email first.');
      let found;
      try { found = await sender.find(m); } catch { throw new Refusal(502, 'The provider did not answer. Try again later.'); }
      if (found) await repo.moveMessage(m.id, MSG.ACCEPTED, { source: 'provider', at: now(), detail: m.simulated ? 'Simulated: found at the provider' : 'Found at the provider', providerId: found.providerId, threadId: found.threadId });
      return api.view(id);
    },

    /**
     * Adds Mail IDs of an uploaded spreadsheet to the demo list. Only while production sending is off. The other
     * safeguards stay: the confirmed real test, the approval, opt-outs and the size limit.
     */
    async addDemo(user, emails) {
      if (sender.simulated) throw new Refusal(409, 'The fake sender has no demo list.');
      if (config.productionSending === true) throw new Refusal(409, 'Production sending is on, so uploads do not fill the demo list.');
      if (!Array.isArray(emails) || emails.length > 1000) throw new Refusal(400, 'The list of addresses is missing or too long.');
      const list = [...new Set(emails.map(e => normEmail(e)))];
      if (list.some(e => e.length > 254 || !isMailId(e) || isFormulaLike(e) || isExampleAddress(e))) throw new Refusal(400, 'The list holds an address that cannot be used.');
      await conflict(() => repo.addDemoEmails(list, config.demoRecipients, MAX_DEMO_RECIPIENTS, user.id, now()));
      return api.settings();
    },
    async clearDemo(user) {
      await conflict(() => repo.clearDemoEmails(user.id, now()));
      return api.settings();
    },

    /** Adds the page's opt-out list to the server's. It never removes anybody. */
    addOptOuts: (user, list) => repo.addSuppressions(cleanOptOuts(list), user.id, now()),
    /** An admin saw the real test emails arrive. Production sending needs this, besides its own setting. */
    async verifyTest(user, id, runId) {
      await load(id);
      const run = await repo.getRun(String(runId));
      if (!run || run.campaignId !== id || run.kind !== KIND.TEST || run.simulated || run.status !== RUN.COMPLETED) throw new Refusal(409, 'Only a finished real test can be confirmed.');
      const ok = [MSG.ACCEPTED, MSG.REPLIED, MSG.UNSUBSCRIBED];
      if (!(await repo.listMessages(run.id)).every(m => ok.includes(m.status))) throw new Refusal(409, 'Not every test email was accepted. Fix the problem and test again.');
      await conflict(() => repo.verifyMailbox(run.account, id, user.id, now()));
      return api.view(id);
    },
    listOptOuts: () => repo.listSuppressions(),
    removeOptOut: (user, email, simulated) => repo.removeSuppression(normEmail(email), simulated === true, user.id, now()),
  };
  return api;
}
