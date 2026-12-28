/* Direct Email HTTP layer: sign-in, permissions and request checks, against a server on a free local port. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { setup, readyCampaign, payload } from './direct-helpers.js';
import { createAuth, hashPassword } from '../server/auth.js';
import { createApp } from '../server/app.js';

async function serve(t) {
  const x = await setup();
  const auth = createAuth({ repo: x.repo, config: x.config, clock: x.clock });
  await x.repo.setPassword('admin@example.com', await hashPassword('right-password'));
  await x.repo.addUser({ email: 'viewer@example.com', password: await hashPassword('right-password'), isAdmin: false, at: x.clock().toISOString() });
  const server = createApp({ service: x.service, auth, log: { error() {} } }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const { port } = server.address(), origin = `http://localhost:${port}`;
  const call = (method, path, { body, cookie, headers = {} } = {}) => new Promise((ok, no) => {
    const all = { host: `localhost:${port}`, origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers };
    const req = request({ host: '127.0.0.1', port, method, path: `/api${path}`, headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)) }, res => {
      let s = ''; res.on('data', d => { s += d; }); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: s ? JSON.parse(s) : null }));
    });
    req.on('error', no); req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
  const login = async (email = 'admin@example.com', password = 'right-password') => call('POST', '/session', { body: { email, password } });
  return { ...x, call, login, cookieOf: r => r.headers['set-cookie'][0].split(';')[0] };
}

const ROUTES = [['PUT', '/campaigns/c1'], ['GET', '/campaigns/c1'], ['POST', '/campaigns/c1/consents'], ['POST', '/campaigns/c1/approve'], ['POST', '/campaigns/c1/send'], ['POST', '/campaigns/c1/runs/r/stop'],
  ['POST', '/campaigns/c1/runs/r/resume'], ['POST', '/campaigns/c1/messages/m/check'], ['POST', '/campaigns/c1/release'], ['POST', '/consents/withdraw'], ['GET', '/optouts'], ['POST', '/optouts'], ['POST', '/optouts/remove']];

test('nobody without an admin session reaches any route', async t => {
  const s = await serve(t);
  const viewer = await s.repo.userByEmail('viewer@example.com');
  const token = 'a'.repeat(64), { createHash } = await import('node:crypto');
  await s.repo.addSession(createHash('sha256').update(token).digest('hex'), viewer.id, '2027-01-01T00:00:00.000Z', s.clock().toISOString());
  for (const [m, p] of ROUTES) {
    const body = m === 'GET' ? undefined : {};
    assert.equal((await s.call(m, p, { body })).status, 401, `${m} ${p}`);
    assert.equal((await s.call(m, p, { body, cookie: `azisly_direct=${token}` })).status, 403, `${m} ${p} as non-admin`);
  }
  assert.deepEqual((await s.call('GET', '/session')).body, { user: null });
  assert.equal((await s.login('viewer@example.com')).status, 403);
});

test('sign-in: safe cookie, sign-out and expiry', async t => {
  const s = await serve(t), r = await s.login();
  assert.equal(r.status, 200);
  assert.match(r.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const cookie = s.cookieOf(r), me = await s.call('GET', '/session', { cookie });
  assert.equal(me.body.user.email, 'admin@example.com');
  assert.deepEqual([me.body.settings.simulated, me.body.settings.productionSending], [true, false]);
  await s.call('POST', '/session/end', { cookie, body: {} });
  assert.equal((await s.call('GET', '/optouts', { cookie })).status, 401);
  const second = s.cookieOf(await s.login());
  assert.equal((await s.call('GET', '/optouts', { cookie: second })).status, 200);
  s.advance(8 * 3600_000 + 1);
  assert.equal((await s.call('GET', '/optouts', { cookie: second })).status, 401);
});

test('sign-in: 5 wrong passwords block the email for 15 minutes', async t => {
  const s = await serve(t);
  for (let i = 0; i < 5; i++) assert.equal((await s.login('admin@example.com', 'wrong')).status, 401);
  assert.equal((await s.login()).status, 429);
  assert.equal((await s.login('nobody@example.com', 'wrong')).body.error, 'Wrong email or password.');
  s.advance(15 * 60_000 + 1);
  assert.equal((await s.login()).status, 200);
});

test('requests from other sites, other hosts or in other formats are refused', async t => {
  const s = await serve(t), cookie = s.cookieOf(await s.login());
  const post = headers => s.call('POST', '/optouts', { cookie, body: { optOuts: [] }, headers });
  assert.equal((await post({})).status, 200);
  assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ origin: null })).status, 403);
  assert.equal((await post({ 'content-type': 'text/plain' })).status, 415);
  assert.equal((await s.call('GET', '/optouts', { cookie, headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await s.call('POST', '/optouts', { cookie, body: '{bad' })).status, 400);
  assert.equal((await s.call('GET', '/nothing', { cookie })).status, 404);
});

test('an admin can run a campaign over HTTP; a repeated send is harmless', async t => {
  const s = await serve(t), cookie = s.cookieOf(await s.login()), c = readyCampaign();
  const go = async (m, p, body) => { const r = await s.call(m, p, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  await go('PUT', '/campaigns/c1', payload(c));
  let v = await go('POST', '/campaigns/c1/consents', { college: null, source: 'college', sourceName: 'Fictional College', evidence: 'Letter', obtainedAt: '2026-11-01', confirmed: true });
  v = await go('POST', '/campaigns/c1/approve', { approvalHash: v.approvalHash, count: v.eligible, confirmed: true });
  const send = { kind: 'campaign', scenario: 'accepted', requestId: 'one' };
  await go('POST', '/campaigns/c1/send', send); await go('POST', '/campaigns/c1/send', send);
  assert.equal((await s.call('POST', '/campaigns/c1/send', { cookie, body: { ...send, requestId: 'two' } })).status, 409);
  await s.settle('c1');
  v = await go('GET', '/campaigns/c1');
  assert.deepEqual([v.runs.length, v.runs[0].counts.Accepted], [1, 10]);
});
