/* HTTP layer: sign-in, permissions and routes. No rules here: see service.js. */
import express from 'express';
import { existsSync } from 'node:fs';
import { Refusal } from './service.js';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/** distDir: the built page, served too when it exists. */
export function createApp({ service, auth, distDir = null, log = console }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "frame-ancestors 'self'" });
    // Only this computer: a foreign host name means DNS rebinding.
    let host = '';
    try { host = new URL(`http://${req.headers.host}`).hostname; } catch { /* refused below */ }
    if (!LOCAL.has(host)) return res.status(403).json({ error: 'This server only answers on localhost.' });
    next();
  });

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET') return next();
    // Changes must come from this page itself, as JSON: stops requests forged by other sites.
    if (req.headers.origin !== `http://${req.headers.host}`) return res.status(403).json({ error: 'Request from another site refused.' });
    if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
    next();
  });
  const small = express.json({ limit: '20kb' }), large = express.json({ limit: '5mb' });

  api.get('/session', async (req, res) => {
    const u = await auth.user(req);
    res.json(u?.isAdmin ? { user: { email: u.email }, settings: service.settings() } : { user: null });
  });
  api.post('/session', small, async (req, res) => {
    const r = await auth.login(req.body?.email, req.body?.password);
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.set('Set-Cookie', r.cookie).json({ ok: true });
  });
  api.post('/session/end', async (req, res) => { res.set('Set-Cookie', await auth.logout(req)).json({ ok: true }); });

  // Everything below is for admins only.
  api.use(async (req, res, next) => {
    req.user = await auth.user(req);
    if (!req.user) return res.status(401).json({ error: 'Sign in first.' });
    if (!req.user.isAdmin) return res.status(403).json({ error: 'Only admins can use Direct Email.' });
    next();
  });
  api.put('/campaigns/:id', large, async (req, res) => res.json(await service.submit(req.user, req.params.id, req.body)));
  api.post('/optouts', large, async (req, res) => { await service.addOptOuts(req.user, req.body?.optOuts); res.json({ ok: true }); });
  api.use(small);
  api.get('/campaigns/:id', async (req, res) => res.json(await service.view(req.params.id)));
  api.post('/campaigns/:id/consents', async (req, res) => res.json(await service.grantConsent(req.user, req.params.id, req.body)));
  api.post('/campaigns/:id/approve', async (req, res) => res.json(await service.approve(req.user, req.params.id, req.body)));
  api.post('/campaigns/:id/send', async (req, res) => res.json(await service.send(req.user, req.params.id, req.body)));
  api.post('/campaigns/:id/runs/:run/stop', async (req, res) => res.json(await service.setRunning(req.user, req.params.id, req.params.run, false)));
  api.post('/campaigns/:id/runs/:run/resume', async (req, res) => res.json(await service.setRunning(req.user, req.params.id, req.params.run, true)));
  api.post('/campaigns/:id/messages/:message/check', async (req, res) => res.json(await service.checkUnknown(req.user, req.params.id, req.params.message)));
  api.post('/campaigns/:id/release', async (req, res) => { await service.release(req.user, req.params.id); res.json({ ok: true }); });
  api.post('/consents/withdraw', async (req, res) => { await service.withdrawConsent(req.user, req.body); res.json({ ok: true }); });
  api.get('/optouts', async (req, res) => res.json(await service.listOptOuts()));
  api.post('/optouts/remove', async (req, res) => { await service.removeOptOut(req.user, req.body?.email, req.body?.simulated); res.json({ ok: true }); });
  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);

  if (distDir && existsSync(distDir)) app.use(express.static(distDir));
  app.use((err, req, res, next) => {                     // eslint-disable-line no-unused-vars
    if (err instanceof Refusal) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'This campaign is too large.' });
    if (err.status === 400) return res.status(400).json({ error: 'The request could not be read.' });
    log.error('Direct Email', err);
    res.status(500).json({ error: 'Something went wrong on the server. Nothing more was sent.' });
  });
  return app;
}
