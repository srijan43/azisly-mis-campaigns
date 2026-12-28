/* A stand-in for Google on this computer: OAuth and the parts of the Gmail API that the app uses. It records
   what it was asked to send and never forwards anything. */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

export async function startGoogle({ email = 'campaigns@azisly.internal' } = {}) {
  const g = { email, scope: null, sent: [], inbox: [], calls: [], tokens: 0, revoked: [], refreshError: '', dropRefresh: false, onSend: null, codes: new Map() };
  const read = req => new Promise(r => { const parts = []; req.on('data', d => parts.push(d)); req.on('end', () => r(Buffer.concat(parts).toString('utf8'))); });
  const headersOf = raw => raw.split('\r\n\r\n')[0].replace(/\r\n[ \t]/g, ' ').split('\r\n').map(l => ({ name: l.slice(0, l.indexOf(':')), value: l.slice(l.indexOf(':') + 1).trim() }));
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), body = await read(req);
    const json = (o, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const err = (status, reason, message = reason) => json({ error: { code: status, message, errors: [{ reason }] } }, status);
    g.calls.push(`${req.method} ${u.pathname}`);
    if (u.pathname === '/auth') {                        // the sign-in page: agrees at once
      const code = `code${g.codes.size}`; g.codes.set(code, u.searchParams);
      const to = new URL(u.searchParams.get('redirect_uri')); to.searchParams.set('state', u.searchParams.get('state')); to.searchParams.set('code', code);
      res.writeHead(302, { Location: to.href }); return res.end();
    }
    if (u.pathname === '/token') {
      const p = new URLSearchParams(body);
      if (p.get('client_secret') !== 'stub-secret') return json({ error: 'invalid_client' }, 401);
      if (p.get('grant_type') === 'refresh_token') {
        if (g.refreshError) return json({ error: g.refreshError }, 400);
        return p.get('refresh_token') === 'stub-refresh' ? json({ access_token: `at${++g.tokens}`, expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400);
      }
      const asked = g.codes.get(p.get('code')); g.codes.delete(p.get('code'));
      if (!asked || asked.get('redirect_uri') !== p.get('redirect_uri') || createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') !== asked.get('code_challenge')) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: `at${++g.tokens}`, expires_in: 3600, scope: g.scope ?? asked.get('scope'), ...(g.dropRefresh ? {} : { refresh_token: 'stub-refresh' }) });
    }
    if (u.pathname === '/revoke') { g.revoked.push(new URLSearchParams(body).get('token')); return json({}); }
    if (req.headers.authorization !== `Bearer at${g.tokens}`) return err(401, 'authError');
    const upload = u.pathname.startsWith('/upload/'), path = u.pathname.replace(/^\/(gmail|upload)/, '');
    if (upload && (u.searchParams.get('uploadType') !== 'media' || req.headers['content-type'] !== 'message/rfc822')) return err(400, 'badRequest');
    if (path === '/profile') return json({ emailAddress: g.email });
    if (path === '/messages/send') {
      const raw = upload ? body : Buffer.from(JSON.parse(body).raw, 'base64url').toString('utf8'), n = g.sent.length + 1;
      const m = { id: `gm${n}`, threadId: `th${n}`, raw, upload, headers: headersOf(raw) };
      m.to = m.headers.find(h => h.name === 'To').value;
      const act = g.onSend?.(m, n) ?? {};
      if (act.error) return err(...act.error);
      g.sent.push(m);
      if (act.lostAnswer) return req.socket.destroy();
      return json({ id: m.id, threadId: m.threadId, labelIds: ['SENT'] });
    }
    if (path === '/messages') {
      const q = u.searchParams.get('q');
      if (q.startsWith('in:sent')) { const to = /to:(\S+)/.exec(q)[1]; return json({ messages: g.sent.filter(m => m.to === to).map(({ id, threadId }) => ({ id, threadId })) }); }
      const list = [...g.inbox].reverse(), from = Number(u.searchParams.get('pageToken') || 0);   // newest first, in small pages
      return json({ messages: list.slice(from, from + 2).map(({ id, threadId }) => ({ id, threadId })), ...(from + 2 < list.length ? { nextPageToken: String(from + 2) } : {}) });
    }
    const m = [...g.sent, ...g.inbox].find(x => path === `/messages/${x.id}`);
    return m ? json({ id: m.id, threadId: m.threadId, snippet: m.snippet || '', payload: { headers: m.headers, parts: u.searchParams.get('format') === 'full' ? m.parts : undefined } }) : err(404, 'notFound');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://localhost:${server.address().port}`;
  g.urls = { auth: `${base}/auth`, token: `${base}/token`, revoke: `${base}/revoke`, gmail: `${base}/gmail`, upload: `${base}/upload` };
  /** Puts a mail in the inbox. threadOf: the sent message it answers. */
  g.receive = ({ from, subject = 'Re: hello', snippet = '', threadOf = null, headers = {}, parts }) => g.inbox.push({
    id: `in${g.inbox.length + 1}`, threadId: threadOf?.threadId || `new${g.inbox.length}`, snippet, parts,
    headers: Object.entries({ From: from, Subject: subject, ...headers }).map(([name, value]) => ({ name, value })),
  });
  g.bounce = (threadOf, { action = 'failed', status = '5.1.1', to = threadOf.to } = {}) => g.receive({
    from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification', threadOf, headers: { 'Content-Type': 'multipart/report; report-type=delivery-status' },
    parts: [{ mimeType: 'text/plain', body: {} }, { mimeType: 'message/delivery-status', body: { data: Buffer.from(`Reporting-MTA: dns; x\r\n\r\nFinal-Recipient: rfc822; ${to}\r\nAction: ${action}\r\nStatus: ${status}\r\n`).toString('base64url') } }],
  });
  g.stop = () => { server.close(); server.closeAllConnections(); };
  return g;
}
