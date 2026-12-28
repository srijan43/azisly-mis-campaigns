/* The connected Google Workspace mailbox: OAuth 2.0 sign-in, tokens and calls to the Gmail API.
   This is the only file that contacts another computer, and only the Google addresses below.
   Tokens and the client secret never leave this file: not to the page, not to a log, not into an error. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { encrypt, decrypt } from './crypto.js';

export const GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  gmail: 'https://gmail.googleapis.com/gmail/v1/users/me',
  upload: 'https://gmail.googleapis.com/upload/gmail/v1/users/me',
};
/** Send, and read the mailbox to find bounces, replies and unsubscribes. */
export const SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly'];

/** status 0: no answer. sure: the request certainly never reached Google. */
export class GoogleError extends Error {
  constructor(message, { status = 0, reason = '', retryAt = null, sure = false } = {}) { super(message); Object.assign(this, { status, reason, retryAt, sure }); }
}
export class NotConnected extends Error {}

const PENDING_MS = 10 * 60_000, TIMEOUT_MS = 25_000, UPLOAD_MS = 90_000;
const NEVER_LEFT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH']);
const b64 = b => b.toString('base64url');
const sha = v => createHash('sha256').update(v).digest();

/** google can be replaced by a local stand-in in tests. */
export function createMailbox({ repo, config, clock, google = GOOGLE }) {
  const pending = new Map();                             // OAuth state -> what the callback needs
  let access = null, refreshing = null, lastError = '';
  const now = () => clock().getTime(), iso = () => clock().toISOString();
  const missing = () => [['GOOGLE_CLIENT_ID', config.google.clientId], ['GOOGLE_CLIENT_SECRET', config.google.clientSecret], ['GOOGLE_WORKSPACE_DOMAIN', config.google.domain], ['DIRECT_TOKEN_KEY', config.google.tokenKey]].filter(([, v]) => !v).map(([k]) => k);

  async function http(url, options) {
    let res, text;
    try {
      res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), ...options });
      text = await res.text();
    } catch (e) { throw new GoogleError('No answer from Google', { sure: NEVER_LEFT.has(e?.cause?.code) }); }
    let data = {};
    try { data = JSON.parse(text); } catch { /* an empty or broken body: the status decides */ }
    return { res, data };
  }
  async function tokenCall(params) {
    const { res, data } = await http(google.token, { method: 'POST', body: new URLSearchParams({ client_id: config.google.clientId, client_secret: config.google.clientSecret, ...params }) });
    if (!res.ok) throw new GoogleError(`Google refused the sign-in (${String(data.error || res.status).slice(0, 60)})`, { status: res.status, reason: String(data.error || ''), sure: true });
    return data;
  }

  async function refresh() {
    const box = await repo.getMailbox();
    if (!box || box.state !== 'Connected') throw new NotConnected('The Gmail mailbox is not connected.');
    const lost = async why => { access = null; await repo.setMailboxState(box.email, 'Reconnect', why); throw new NotConnected(why); };
    let token;
    try { token = decrypt(box.refreshToken, config.google.tokenKey, box.email); }
    catch { return lost('The stored sign-in cannot be read. Connect the mailbox again.'); }
    try {
      const t = await tokenCall({ grant_type: 'refresh_token', refresh_token: token });
      access = { email: box.email, token: t.access_token, until: now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 };
      return access;
    } catch (e) {
      if (e.reason === 'invalid_grant') return lost('Google ended this sign-in. Connect the mailbox again.');
      throw e;
    }
  }
  const accessToken = async () => (access && access.until > now() ? access : (refreshing ??= refresh().finally(() => { refreshing = null; })));

  /** Calls the Gmail API. path: '/messages/send'. upload: a whole message as bytes, instead of body. Throws GoogleError or NotConnected. */
  async function call(path, { method = 'GET', query = {}, body, upload, token } = {}) {
    const url = new URL((upload ? google.upload : google.gmail) + path);
    if (upload) url.searchParams.set('uploadType', 'media');
    for (const [k, v] of Object.entries(query)) for (const x of [v].flat()) url.searchParams.append(k, x);
    const bearer = token || (await accessToken()).token;
    const { res, data } = await http(url, {
      method, headers: { Authorization: `Bearer ${bearer}`, ...(upload ? { 'Content-Type': 'message/rfc822' } : body ? { 'Content-Type': 'application/json' } : {}) },
      ...(upload ? { body: upload, signal: AbortSignal.timeout(UPLOAD_MS) } : body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.ok) return data;
    if (res.status === 401) access = null;
    const message = String(data.error?.message || `Google answered ${res.status}`).slice(0, 250);
    const at = Date.parse(/Retry after (\S+)/i.exec(message)?.[1] ?? ''), seconds = Number(res.headers.get('retry-after'));
    throw new GoogleError(message, { status: res.status, reason: String(data.error?.errors?.[0]?.reason || data.error?.status || ''), retryAt: at || (seconds > 0 ? now() + seconds * 1000 : null) });
  }

  return {
    call,
    /** For the page: never contains a secret. */
    async status() {
      const box = await repo.getMailbox();
      return {
        missing: missing(), domain: config.google.domain, email: box?.email || '', connected: box?.state === 'Connected' && !missing().length,
        connectedAt: box?.connectedAt || null, verifiedAt: box?.verifiedAt || null, error: box?.error || lastError,
      };
    },
    /** Starts the sign-in. Returns Google's address and a value for a short-lived cookie that ties it to this browser. */
    async begin(user, returnTo) {
      const m = missing();
      if (m.length) throw new GoogleError(`Not set up yet. Missing in .env: ${m.join(', ')}`);
      for (const [k, p] of pending) if (p.until <= now()) pending.delete(k);
      const state = b64(randomBytes(32)), nonce = b64(randomBytes(32)), verifier = b64(randomBytes(48));
      pending.set(state, { user, returnTo, verifier, nonce: sha(nonce), until: now() + PENDING_MS });
      lastError = '';
      const url = new URL(google.auth);
      url.search = new URLSearchParams({
        client_id: config.google.clientId, redirect_uri: config.google.redirectUri, response_type: 'code', scope: SCOPES.join(' '), state,
        access_type: 'offline', prompt: 'consent', hd: config.google.domain, code_challenge: b64(sha(verifier)), code_challenge_method: 'S256',
      });
      return { url: url.href, nonce };
    },
    /** Handles Google's answer. Returns where to send the browser, or null when this browser never asked for it. */
    async finish({ state, code, error, nonce }) {
      const p = pending.get(String(state));
      if (!p || p.until <= now() || !nonce || !timingSafeEqual(sha(String(nonce)), p.nonce)) return null;
      pending.delete(String(state));                     // works once
      try {
        if (error || !code) throw new GoogleError(error === 'access_denied' ? 'The Google sign-in was cancelled.' : error === 'admin_policy_enforced' ? 'Your Google Workspace admin blocks this app. Allow it in the Admin console.' : 'Google did not complete the sign-in.');
        const t = await tokenCall({ grant_type: 'authorization_code', code: String(code), redirect_uri: config.google.redirectUri, code_verifier: p.verifier });
        const granted = new Set(String(t.scope || '').split(' '));
        if (!SCOPES.every(s => granted.has(s))) throw new GoogleError('Both Gmail permissions are needed. Connect again and tick both.');
        if (!t.refresh_token) throw new GoogleError('Google gave no lasting sign-in. Connect again.');
        const email = String((await call('/profile', { token: t.access_token })).emailAddress || '').toLowerCase();
        if (!email.endsWith(`@${config.google.domain}`)) {
          await http(google.revoke, { method: 'POST', body: new URLSearchParams({ token: t.refresh_token }) }).catch(() => {});
          throw new GoogleError(`Use a mailbox of ${config.google.domain}.`);
        }
        await repo.saveMailbox({ email, refreshToken: encrypt(t.refresh_token, config.google.tokenKey, email) }, p.user.id, iso());
        access = null; lastError = '';
      } catch (e) { lastError = e instanceof GoogleError ? e.message : 'The mailbox could not be connected.'; }
      return p.returnTo;
    },
    /** Forgets the mailbox here and tells Google to end the sign-in. */
    async disconnect(user) {
      const box = await repo.getMailbox();
      if (!box) return;
      await repo.removeMailbox(user.id, iso());          // refused while sending
      access = null; lastError = '';
      try {
        const { res } = await http(google.revoke, { method: 'POST', body: new URLSearchParams({ token: decrypt(box.refreshToken, config.google.tokenKey, box.email) }) });
        if (!res.ok) throw new Error();
      } catch { lastError = 'Disconnected here, but Google could not be told. Remove the app under Google Account > Security too.'; }
    },
  };
}
