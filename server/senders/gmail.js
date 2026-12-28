/* Sends through the connected Gmail mailbox and reads it for bounces, replies and unsubscribes.
   Same interface as the fake sender. Only the fact is kept, never the text of a reply. */
import { SendError } from './errors.js';
import { GoogleError, NotConnected } from '../google/mailbox.js';
import { toMime } from '../email/mime.js';

const NEWS_EVERY_MS = 60_000, OVERLAP_S = 600, MIN = 60_000;
const NEWS_HEADERS = ['From', 'Subject', 'Auto-Submitted', 'X-Autoreply', 'X-Failed-Recipients', 'Content-Type'];
const seconds = iso => Math.floor(Date.parse(iso) / 1000);
const address = v => (/<([^<>]+)>\s*$/.exec(v)?.[1] ?? v).trim().toLowerCase();
const header = (m, name) => m.payload?.headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
const findPart = (p, type) => (!p ? null : p.mimeType === type ? p : (p.parts || []).map(x => findPart(x, type)).find(Boolean) || null);
const partText = p => (!p ? '' : [p.body?.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : '', ...(p.parts || []).map(partText)].join('\n'));

/** Did this reply ask to unsubscribe? Looks only at what the person wrote, before the quoted email. */
export function wantsOut(subject, snippet) {
  const own = String(snippet).split(/\bOn\b.{5,120}\bwrote:|-{3,}\s*Original Message/i)[0].slice(0, 120);
  return /^\s*(re:\s*)?unsubscribe\b/i.test(subject) || /\bunsubscribe\b|\bopt[ -]?out\b|\bremove me\b|\bstop (emailing|sending|contacting)\b|^\W*stop\W*$/i.test(own);
}

export function createGmailSender({ mailbox, repo, clock }) {
  const now = () => clock().getTime();
  let paused = { until: 0, why: '' }, nextNews = 0, done = null;
  const seen = new Set();

  function pause(until, why) { paused = { until, why }; return new SendError('later', why, until); }

  /** Translates a Gmail error. When in doubt it is 'unknown': better one missing email than one sent twice. */
  function sendError(e) {
    if (e instanceof NotConnected) return new SendError('later', e.message, now());
    if (!(e instanceof GoogleError)) return new SendError('unknown', 'Unexpected error while sending');
    if (!e.status) return e.sure ? new SendError('later', 'Google cannot be reached', now() + MIN) : new SendError('unknown', e.message);
    if (e.status === 401) return new SendError('retry', 'Google asked to sign in again');
    if (e.status === 429) return pause(e.retryAt || now() + 15 * MIN, `Gmail's sending limit is reached: ${e.message}`);
    if (e.status === 403) return pause(e.retryAt || now() + (/rateLimit/i.test(e.reason) ? MIN : 15 * MIN), `Gmail refused: ${e.message}`);
    return e.status >= 500 ? new SendError('unknown', e.message) : new SendError('rejected', e.message);
  }

  /** Looks in the Sent folder for a message by our own id. */
  async function find(message) {
    const { messages = [] } = await mailbox.call('/messages', { query: { q: `in:sent to:${message.email} after:${seconds(message.claimedAt) - 60}`, maxResults: 20 } });
    for (const { id, threadId } of messages) {
      const m = await mailbox.call(`/messages/${id}`, { query: { format: 'metadata', metadataHeaders: ['X-Azisly-Message'] } });
      if (header(m, 'X-Azisly-Message') === message.id) return { providerId: id, threadId };
    }
    return null;
  }

  /** What one incoming mail says about our messages, or null. */
  async function read(ref, messages) {
    const m = await mailbox.call(`/messages/${ref.id}`, { query: { format: 'metadata', metadataHeaders: NEWS_HEADERS } });
    const from = address(header(m, 'From')), subject = header(m, 'Subject'), thread = messages.filter(x => x.threadId && x.threadId === ref.threadId);
    const news = (x, to, detail, extra) => (x ? { messageId: x.id, key: `gmail-${ref.id}`, to, detail, ...extra } : null);
    const newest = list => list.reduce((a, b) => (!a || String(b.claimedAt) > String(a.claimedAt) ? b : a), null);
    const pick = (email, list) => newest(list.filter(x => x.email === email));

    if (/^(mailer-daemon|postmaster)@/.test(from) || /multipart\/report/i.test(header(m, 'Content-Type'))) {
      const report = partText(findPart((await mailbox.call(`/messages/${ref.id}`, { query: { format: 'full' } })).payload, 'message/delivery-status'));
      const action = /^Action:\s*(\w+)/im.exec(report)?.[1].toLowerCase(), code = /^Status:\s*([245]\.\d+\.\d+)/im.exec(report)?.[1] || '';
      const failed = address(/^Final-Recipient:\s*[^;\r\n]+;\s*(\S+)/im.exec(report)?.[1] || header(m, 'X-Failed-Recipients'));
      if (action ? action !== 'failed' : !header(m, 'X-Failed-Recipients')) return null;   // only a delay, or no delivery report
      const x = pick(failed, thread) || (thread.length === 1 ? thread[0] : null) || pick(failed, messages.filter(y => !y.threadId));
      return news(x, 'Bounced', `Bounced${code ? ` (${code})` : ''}`, { badAddress: /^5\.1\./.test(code) });
    }
    const coded = /unsubscribe\s+([0-9a-f-]{36})\b/i.exec(subject)?.[1].toLowerCase();
    if (coded) return news(messages.find(x => x.id === coded), 'Unsubscribed', 'Used the Unsubscribe link');
    const auto = header(m, 'Auto-Submitted');
    if ((auto && auto.toLowerCase() !== 'no') || header(m, 'X-Autoreply')) return null;    // out of office
    const out = wantsOut(subject, m.snippet || ''), x = pick(from, thread) || (thread.length === 1 ? thread[0] : null) || (out ? pick(from, messages) : null);
    return out ? news(x, 'Unsubscribed', 'Asked by reply') : news(x, 'Replied', 'Reply received');
  }

  return {
    name: 'gmail', simulated: false,
    /** connected: the mailbox can be read. canSend: and nothing stops sending now. */
    async state() {
      const s = await mailbox.status(), waiting = paused.until > now();
      return { connected: s.connected, canSend: s.connected && !waiting, account: s.connected ? s.email : '', pausedUntil: waiting ? new Date(paused.until).toISOString() : null, reason: waiting ? paused.why : '' };
    },
    async send(email) {
      const mime = Buffer.from(toMime(email));
      try {                                              // files make a message too large for the plain call
        const r = await mailbox.call('/messages/send', email.attachments?.length ? { method: 'POST', upload: mime } : { method: 'POST', body: { raw: mime.toString('base64url') } });
        if (!r.id) throw new SendError('unknown', 'Gmail gave no message id');
        return { providerId: r.id, threadId: r.threadId || null };
      } catch (e) { throw e instanceof SendError ? e : sendError(e); }
    },
    find,
    /** Reads new mail about once a minute. confirmEvents is called after the results were stored. */
    async events(messages) {
      if (now() < nextNews) return [];
      nextNews = now() + NEWS_EVERY_MS;
      const box = await repo.getMailbox(), started = clock().toISOString(), out = [], read1 = [];
      if (!box) return [];
      for (const m of messages.filter(x => x.status === 'Unknown' && now() - Date.parse(x.claimedAt) < 24 * 60 * MIN)) {
        const f = await find(m);
        if (f) out.push({ messageId: m.id, key: `found-${m.id}`, to: 'Accepted', detail: 'Found in the Sent folder', ...f });
      }
      const oldest = messages.map(m => m.claimedAt).filter(Boolean).sort()[0] || started;
      const query = { q: `after:${seconds(box.newsCursor || oldest) - OVERLAP_S} -from:me -in:drafts`, includeSpamTrash: true, maxResults: 100 };
      let pageToken;
      do {
        const page = await mailbox.call('/messages', { query: pageToken ? { ...query, pageToken } : query });
        for (const ref of page.messages || []) {
          if (seen.has(ref.id)) continue;
          const n = await read(ref, messages);
          read1.push(ref.id);
          if (n) out.push(n);
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      done = { email: box.email, cursor: started, ids: read1 };
      return out.reverse();                              // Gmail lists the newest first
    },
    async confirmEvents() {
      if (!done) return;
      const d = done; done = null;
      if (seen.size > 5000) seen.clear();
      d.ids.forEach(i => seen.add(i));
      await repo.setNewsCursor(d.email, d.cursor);
    },
  };
}
