/* SQLite repository. All SQL of the project is in this file and schema.sql.

   To move to PostgreSQL/Supabase, write another module with the same async functions. Each function is one
   atomic step (a transaction where needed), so no caller ever needs a transaction of its own. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canMove, MAY_HAVE_LEFT } from '../../src/domain/direct.js';
import { ConflictError } from './errors.js';

const sql = f => readFileSync(new URL(f, import.meta.url), 'utf8');
/** Applied in order; pragma user_version says how many a database already has. Never edit one that was released. */
const MIGRATIONS = [sql('./schema.sql'), sql('./002-gmail.sql'), sql('./003-demo-list.sql'), sql('./004-attachments.sql')];
const LEFT = MAY_HAVE_LEFT.map(s => `'${s}'`).join(', ');
const J = JSON.stringify;
const isUnique = e => /UNIQUE constraint failed/.test(e?.message);

const toCampaign = r => r && ({
  id: r.id, version: r.version, state: r.state, type: r.type, name: r.name, subject: r.subject, bodyHtml: r.body_html,
  fallbacks: JSON.parse(r.fallbacks), recipients: JSON.parse(r.recipients), contentHash: r.content_hash,
  approval: r.approval_hash ? { hash: r.approval_hash, by: r.approved_by, at: r.approved_at, count: r.approved_count } : null,
  submittedAt: r.submitted_at,
});
const toRun = r => r && ({
  id: r.id, campaignId: r.campaign_id, version: r.version, kind: r.kind, provider: r.provider, account: r.account, simulated: !!r.simulated, scenario: r.scenario,
  status: r.status, contentHash: r.content_hash, subject: r.subject, bodyHtml: r.body_html, fallbacks: JSON.parse(r.fallbacks),
  excluded: JSON.parse(r.excluded), again: JSON.parse(r.again), startedAt: r.started_at, finishedAt: r.finished_at,
});
const toMessage = r => r && ({
  id: r.id, runId: r.run_id, campaignId: r.campaign_id, kind: r.kind, simulated: !!r.simulated, contentHash: r.content_hash, seq: r.seq,
  email: r.email, recipient: JSON.parse(r.recipient), status: r.status, attempts: r.attempts, claim: r.claim, claimedAt: r.claimed_at,
  providerId: r.provider_id, threadId: r.thread_id, acceptedAt: r.accepted_at, detail: r.detail, updatedAt: r.updated_at,
});

/** file: a path, or ':memory:' for tests. */
export function openSqlite(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('pragma foreign_keys = on; pragma busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('pragma journal_mode = wal;');
  const cache = new Map();
  const q = sql => { if (!cache.has(sql)) cache.set(sql, db.prepare(sql)); return cache.get(sql); };
  const one = (sql, ...a) => q(sql).get(...a);
  const all = (sql, ...a) => q(sql).all(...a);
  const run = (sql, ...a) => q(sql).run(...a).changes;
  function tx(work) {
    db.exec('begin immediate');
    try { const v = work(); db.exec('commit'); return v; } catch (e) { db.exec('rollback'); throw e; }
  }
  for (let v = one('pragma user_version').user_version; v < MIGRATIONS.length; v++) tx(() => { db.exec(MIGRATIONS[v]); db.exec(`pragma user_version = ${v + 1}`); });
  const log = (a, at) => run('insert into audit (user_id, action, campaign_id, detail, created_at) values (?, ?, ?, ?, ?)', a.userId, a.action, a.campaignId ?? null, a.detail ?? '', at);
  /** Completes a run once nothing in it waits or is being sent. */
  const finish = (runId, at) => run(`update runs set status = 'Completed', finished_at = ? where id = ? and status <> 'Completed'
    and not exists (select 1 from messages where run_id = runs.id and status in ('Pending', 'Sending'))`, at, runId);

  return {
    kind: 'sqlite',
    async close() { db.close(); },

    /* ---------- users and sessions ---------- */
    async addUser({ email, password, isAdmin, at }) {
      const id = randomUUID();
      run('insert into users (id, email, password, is_admin, created_at) values (?, ?, ?, ?, ?)', id, email, password, isAdmin ? 1 : 0, at);
      return id;
    },
    /** Replaces the password and signs the user out everywhere. */
    async setPassword(email, password) {
      return tx(() => {
        run('delete from sessions where user_id in (select id from users where email = ?)', email);
        return run('update users set password = ? where email = ?', password, email);
      });
    },
    async userByEmail(email) {
      const r = one('select * from users where email = ?', email);
      return r ? { id: r.id, email: r.email, password: r.password, isAdmin: !!r.is_admin } : null;
    },
    async addSession(tokenHash, userId, expiresAt, at) {
      run('delete from sessions where expires_at <= ?', at);
      run('insert into sessions (token_hash, user_id, expires_at) values (?, ?, ?)', tokenHash, userId, expiresAt);
    },
    async sessionUser(tokenHash, at) {
      const r = one('select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = ? and s.expires_at > ?', tokenHash, at);
      return r ? { id: r.id, email: r.email, isAdmin: !!r.is_admin } : null;
    },
    async removeSession(tokenHash) { run('delete from sessions where token_hash = ?', tokenHash); },

    /* ---------- campaigns ---------- */
    async getCampaign(id) { return toCampaign(one('select * from campaigns where id = ?', id)); },

    /** Saves a submitted copy and adds its opt-outs. Clears any approval. Refused while a run is open or after a real run. */
    async submitCampaign(c, optOuts, userId, at) {
      return tx(() => {
        const open = one(`select simulated, kind, status from runs where campaign_id = ? and (status <> 'Completed' or (simulated = 0 and kind = 'campaign'))
          and not (status = 'Stopped' and simulated = 1) limit 1`, c.id);
        if (open) throw new ConflictError(open.simulated ? 'This campaign is still sending. Stop it first.' : 'This campaign was already sent.');
        run(`insert into campaigns (id, state, type, name, subject, body_html, fallbacks, recipients, content_hash, submitted_by, submitted_at)
          values (?, 'Active', ?, ?, ?, ?, ?, ?, ?, ?, ?)
          on conflict (id) do update set version = campaigns.version + 1, state = 'Active', type = excluded.type, name = excluded.name,
            subject = excluded.subject, body_html = excluded.body_html, fallbacks = excluded.fallbacks, recipients = excluded.recipients,
            content_hash = excluded.content_hash, submitted_by = excluded.submitted_by, submitted_at = excluded.submitted_at,
            approval_hash = null, approved_by = null, approved_at = null, approved_count = null`,
        c.id, c.type, c.name, c.subject, c.bodyHtml, J(c.fallbacks), J(c.recipients), c.contentHash, userId, at);
        run('delete from attachments where campaign_id = ?', c.id);
        (c.attachments || []).forEach((f, i) => run('insert into attachments (campaign_id, seq, name, size, data) values (?, ?, ?, ?, ?)', c.id, i, f.name, f.size, f.data));
        for (const o of optOuts) run('insert into suppressions (email, simulated, reason, created_at) values (?, 0, ?, ?) on conflict do nothing', o.email, o.reason, at);
        log({ userId, action: 'submit', campaignId: c.id, detail: `${c.recipients.length} recipients` }, at);
      });
    },
    /** The files of the submitted copy: [{ name, size }], with data when asked. */
    async listAttachments(campaignId, { data = false } = {}) {
      return all(`select name, size${data ? ', data' : ''} from attachments where campaign_id = ? order by seq`, campaignId).map(f => ({ name: f.name, size: f.size, ...(data ? { data: Buffer.from(f.data) } : {}) }));
    },
    async approveCampaign(id, version, { hash, count }, userId, at) {
      tx(() => {
        const n = run(`update campaigns set approval_hash = ?, approved_by = ?, approved_at = ?, approved_count = ? where id = ? and version = ? and state = 'Active'`, hash, userId, at, count, id, version);
        if (!n) throw new ConflictError('The campaign changed. Check it and approve again.');
        log({ userId, action: 'approve', campaignId: id, detail: `${count} recipients, ${hash}` }, at);
      });
    },
    /** Gives the campaign back, so Mergo can be used. Refused while sending and after any real send. */
    async releaseCampaign(id, userId, at) {
      tx(() => {
        if (one(`select 1 from runs where campaign_id = ? and status = 'Sending'`, id)) throw new ConflictError('This campaign is still sending. Stop it first.');
        if (one(`select 1 from messages where campaign_id = ? and kind = 'campaign' and simulated = 0 and status in (${LEFT})`, id)) throw new ConflictError('Real emails were already sent for this campaign, so it cannot move to Mergo.');
        run(`update campaigns set state = 'Released', approval_hash = null, approved_by = null, approved_at = null, approved_count = null where id = ?`, id);
        run('delete from attachments where campaign_id = ?', id);
        log({ userId, action: 'withdraw', campaignId: id }, at);
      });
    },

    /* ---------- opt-outs ---------- */
    /** Emails that must not be used, with the reason. Simulated ones count only when simulated is true. */
    async suppressedEmails(simulated) {
      return new Map(all('select email, reason from suppressions where simulated <= ? order by simulated desc', simulated ? 1 : 0).map(r => [r.email, r.reason]));
    },
    async listSuppressions() { return all('select email, simulated, reason, created_at from suppressions order by created_at desc, email').map(r => ({ email: r.email, simulated: !!r.simulated, reason: r.reason, at: r.created_at })); },
    async addSuppressions(list, userId, at) {
      tx(() => {
        let n = 0;
        for (const o of list) n += run('insert into suppressions (email, simulated, reason, created_at) values (?, 0, ?, ?) on conflict do nothing', o.email, o.reason, at);
        if (n) log({ userId, action: 'add opt-outs', detail: `${n} addresses` }, at);
      });
    },
    async removeSuppression(email, simulated, userId, at) {
      tx(() => { if (run('delete from suppressions where email = ? and simulated = ?', email, simulated ? 1 : 0)) log({ userId, action: 'remove opt-out', detail: email }, at); });
    },
    /* ---------- demo list ---------- */
    async demoEmails() { return all('select email from demo_list order by added_at, email').map(r => r.email); },
    /** All of them or none. others: addresses that count towards max too. */
    async addDemoEmails(emails, others, max, userId, at) {
      tx(() => {
        let n = 0;
        for (const e of emails) n += run('insert into demo_list (email, added_by, added_at) values (?, ?, ?) on conflict do nothing', e, userId, at);
        const total = new Set([...others, ...all('select email from demo_list').map(r => r.email)]).size;
        if (total > max) throw new ConflictError(`The demo list holds at most ${max} addresses, and this would make ${total}. Nothing was added. Clear the list first.`);
        if (n) log({ userId, action: 'add to demo list', detail: `${n} addresses` }, at);
      });
    },
    async clearDemoEmails(userId, at) {
      tx(() => {
        if (one(`select 1 from runs where simulated = 0 and kind = 'campaign' and status = 'Sending'`)) throw new ConflictError('A campaign is still sending. Stop it first.');
        const n = run('delete from demo_list');
        if (n) log({ userId, action: 'clear demo list', detail: `${n} addresses` }, at);
      });
    },

    /** Emails that got, or may have got, this same content in another campaign. */
    async alreadySent(contentHash, campaignId, simulated) {
      return new Set(all(`select distinct email from messages where content_hash = ? and campaign_id <> ? and kind = 'campaign' and simulated = ? and status in (${LEFT})`, contentHash, campaignId, simulated ? 1 : 0).map(r => r.email));
    },

    /* ---------- runs ---------- */
    /**
     * Creates a run with all its messages, or nothing. A campaign run needs the approval it was checked against
     * to be still in place. Returns { runId, repeated }: repeated when this request was handled before.
     */
    async startRun(r, recipients, userId, at) {
      try {
        return tx(() => {
          const before = one('select id, campaign_id, kind from runs where request_id = ?', r.requestId);
          if (before) {
            if (before.campaign_id !== r.campaignId || before.kind !== r.kind) throw new ConflictError('This request was already used.');
            return { runId: before.id, repeated: true };
          }
          const c = one('select version, state, approval_hash from campaigns where id = ?', r.campaignId);
          if (!c || c.state !== 'Active' || c.version !== r.version || (r.kind === 'campaign' && (!c.approval_hash || c.approval_hash !== r.approvalHash))) {
            throw new ConflictError('The campaign changed. Check it and approve again.');
          }
          const id = randomUUID(), sim = r.simulated ? 1 : 0;
          run(`insert into runs (id, request_id, campaign_id, version, kind, provider, account, simulated, scenario, status, content_hash, subject, body_html, fallbacks, excluded, again, started_by, started_at)
            values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Sending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          id, r.requestId, r.campaignId, r.version, r.kind, r.provider, r.account, sim, r.scenario, r.contentHash, r.subject, r.bodyHtml, J(r.fallbacks), J(r.excluded), J(r.again ?? []), userId, at);
          recipients.forEach((p, i) => run(`insert into messages (id, run_id, campaign_id, kind, simulated, content_hash, seq, email, recipient, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            randomUUID(), id, r.campaignId, r.kind, sim, r.contentHash, i, p.email, J(p.recipient), at));
          log({ userId, action: `start ${r.kind}`, campaignId: r.campaignId, detail: `${recipients.length} recipients, ${r.provider}` }, at);
          return { runId: id, repeated: false };
        });
      } catch (e) {
        if (isUnique(e)) throw new ConflictError('This campaign was already sent.');
        throw e;
      }
    },
    async listRuns(campaignId) { return all('select * from runs where campaign_id = ? order by started_at desc, rowid desc', campaignId).map(toRun); },
    async getRun(id) { return toRun(one('select * from runs where id = ?', id)); },
    async listMessages(runId) { return all('select * from messages where run_id = ? order by seq', runId).map(toMessage); },
    async getMessage(id) { return toMessage(one('select * from messages where id = ?', id)); },
    async listEvents(messageId) { return all('select * from events where message_id = ? order by id', messageId).map(e => ({ from: e.from_status, to: e.to_status, source: e.source, simulated: !!e.simulated, detail: e.detail, at: e.created_at })); },
    /** Stops or resumes a run. Returns false when it was not in the expected state. */
    async setRunStatus(campaignId, runId, from, to, userId, at) {
      return tx(() => {
        const n = run(`update runs set status = ? where id = ? and campaign_id = ? and status = ?
          and exists (select 1 from campaigns c where c.id = runs.campaign_id and c.state = 'Active' and c.version = runs.version)`, to, runId, campaignId, from);
        if (n) log({ userId, action: to === 'Stopped' ? 'stop' : 'resume', campaignId, detail: runId }, at);
        return n > 0;
      });
    },

    /* ---------- worker ---------- */
    /**
     * Takes the next waiting message and marks it Sending, in one step, so two workers never take the same one.
     * Only messages of runs made for this provider and mailbox are taken: a simulated run can never reach a real one.
     */
    async claimNext({ provider, account = '', simulated, claim, at }) {
      return tx(() => {
        const m = one(`select m.id from messages m join runs r on r.id = m.run_id join campaigns c on c.id = m.campaign_id
          where m.status = 'Pending' and m.not_before <= ? and r.status = 'Sending' and r.provider = ? and r.account = ? and r.simulated = ? and c.state = 'Active'
          order by r.started_at, m.seq limit 1`, at, provider, account, simulated ? 1 : 0);
        if (!m) return null;
        run(`update messages set status = 'Sending', claim = ?, claimed_at = ?, attempts = attempts + 1, updated_at = ? where id = ?`, claim, at, at, m.id);
        run(`insert into events (message_id, from_status, to_status, source, simulated, created_at) values (?, 'Pending', 'Sending', 'worker', ?, ?)`, m.id, simulated ? 1 : 0, at);
        return toMessage(one('select * from messages where id = ?', m.id));
      });
    },
    /**
     * Moves a message to another status if the rules allow it, and records the event. Returns true when it moved.
     * claim: only the worker that holds the message may finish it. eventKey: the same provider event counts once.
     * refund: the try did not count (nothing was sent). badAddress: a bounce that will repeat, so the address is blocked.
     */
    async moveMessage(id, to, { source, at, detail = '', providerId = null, threadId = null, eventKey = null, claim = null, notBefore = '', refund = false, badAddress = false }) {
      return tx(() => {
        const m = one('select * from messages where id = ?', id);
        if (!m || !canMove(m.status, to) || (claim && m.claim !== claim)) return false;
        if (eventKey && one('select 1 from events where event_key = ?', eventKey)) return false;
        run('update messages set status = ?, detail = ?, provider_id = coalesce(?, provider_id), thread_id = coalesce(?, thread_id), accepted_at = coalesce(accepted_at, ?), not_before = ?, updated_at = ? where id = ?', to, detail, providerId, threadId, to === 'Accepted' ? at : null, notBefore, at, id);
        if (refund) run('update messages set attempts = attempts - 1, claimed_at = null where id = ?', id);
        run('insert into events (message_id, event_key, from_status, to_status, source, simulated, detail, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)', id, eventKey, m.status, to, source, m.simulated, detail, at);
        if (to === 'Unsubscribed') run('insert into suppressions (email, simulated, reason, created_at) values (?, ?, ?, ?) on conflict do nothing', m.email, m.simulated, m.simulated ? 'Simulated unsubscribe' : 'Unsubscribed', at);
        if (to === 'Bounced' && badAddress) run('insert into suppressions (email, simulated, reason, created_at) values (?, ?, ?, ?) on conflict do nothing', m.email, m.simulated, 'Bounced', at);
        finish(m.run_id, at);
        return true;
      });
    },
    /** Messages left in Sending by a worker that stopped. */
    async staleSending(before) { return all(`select * from messages where status = 'Sending' and claimed_at < ?`, before).map(toMessage); },
    /** Sends tried since a moment, for the daily cap. */
    async attemptsSince(since, simulated) { return one('select count(*) n from messages where claimed_at >= ? and simulated = ?', since, simulated ? 1 : 0).n; },
    /** Messages of this mailbox, sent since a moment, that can still get a bounce, reply or unsubscribe. */
    async trackable(provider, account, since) {
      return all(`select m.*, r.scenario from messages m join runs r on r.id = m.run_id where r.provider = ? and r.account = ? and m.claimed_at >= ? and m.status in ('Accepted', 'Replied', 'Unknown')`, provider, account, since).map(r => ({ ...toMessage(r), scenario: r.scenario }));
    },

    /* ---------- mailbox ---------- */
    async getMailbox() {
      const r = one('select * from mailbox where id = 1');
      return r ? { email: r.email, refreshToken: r.refresh_token, state: r.state, error: r.error, connectedAt: r.connected_at, verifiedAt: r.verified_at, newsCursor: r.news_cursor } : null;
    },
    /** Connects a mailbox. The same mailbox keeps its verification; another one starts without. */
    async saveMailbox({ email, refreshToken }, userId, at) {
      tx(() => {
        const old = one('select email from mailbox where id = 1');
        if (old && old.email !== email) {
          if (one(`select 1 from runs where provider = 'gmail' and status = 'Sending'`)) throw new ConflictError('A campaign is still sending from the other mailbox.');
          run('delete from mailbox');
        }
        run(`insert into mailbox (id, email, refresh_token, state, connected_by, connected_at) values (1, ?, ?, 'Connected', ?, ?)
          on conflict (id) do update set refresh_token = excluded.refresh_token, state = 'Connected', error = '', connected_by = excluded.connected_by, connected_at = excluded.connected_at`, email, refreshToken, userId, at);
        log({ userId, action: 'connect mailbox', detail: email }, at);
      });
    },
    async setMailboxState(email, state, error) { run('update mailbox set state = ?, error = ? where email = ?', state, error, email); },
    async removeMailbox(userId, at) {
      tx(() => {
        if (one(`select 1 from runs where provider = 'gmail' and status = 'Sending'`)) throw new ConflictError('A campaign is still sending. Stop it first.');
        if (run('delete from mailbox')) log({ userId, action: 'disconnect mailbox' }, at);
      });
    },
    async verifyMailbox(email, campaignId, userId, at) {
      tx(() => {
        if (!run('update mailbox set verified_at = ?, verified_by = ? where email = ?', at, userId, email)) throw new ConflictError('The mailbox changed. Run the test again.');
        log({ userId, action: 'verify test', campaignId, detail: email }, at);
      });
    },
    async setNewsCursor(email, cursor) { run('update mailbox set news_cursor = ? where email = ?', cursor, email); },
    async listAudit(campaignId) { return all('select action, detail, created_at from audit where campaign_id = ? order by id', campaignId).map(a => ({ action: a.action, detail: a.detail, at: a.created_at })); },
  };
}
