/* Browser tests for the Gmail method (Playwright): the real page and server, with a stand-in for Google on
   this computer. No real account or email is used. Run with: npm run test:e2e */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startGoogle } from './google-stub.js';
import { readyCampaign, INTERNAL, INTERNAL_INBOXES } from './direct-helpers.js';
import { readConfig } from '../server/config.js';
import { startServer } from '../server/start.js';
import { hashPassword } from '../server/auth.js';

const PORT = 4179, URL_ = `http://localhost:${PORT}/`;
const OUT = new URL('../test-results/', import.meta.url);
mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, info = '') => { if (ok) { pass++; console.log(`  ✔ ${name}`); } else { fail++; console.log(`  ✖ ${name} ${info}`); } };
const eq = (name, a, b) => check(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const dir = mkdtempSync(join(tmpdir(), 'gmail-e2e-')), google = await startGoogle(), shift = { ms: 0 };
const env = {
  DIRECT_DATABASE: join(dir, 'test.sqlite'), DIRECT_PORT: String(PORT), DIRECT_TEST_RECIPIENTS: INTERNAL_INBOXES.join(','), GOOGLE_CLIENT_ID: 'stub-client', GOOGLE_CLIENT_SECRET: 'stub-secret',
  GOOGLE_WORKSPACE_DOMAIN: 'azisly.internal', DIRECT_TOKEN_KEY: randomBytes(32).toString('base64url'),
};
let server, browser;
/** The clock can jump, so the once-a-minute mailbox check needs no waiting. */
const start = async extra => { server = await startServer({ config: { ...readConfig({ ...env, ...extra }), tickMs: 60 }, google: google.urls, clock: () => new Date(Date.now() + shift.ms) }); };
try {
  await start({});
  await server.repo.addUser({ email: 'admin@example.com', password: await hashPassword('fictional-password'), isAdmin: true, at: new Date().toISOString() });
  browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  const errors = [], outside = new Set(), seen = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.hostname !== 'localhost') outside.add(u.hostname); });
  page.on('response', async r => { if (r.url().includes('/api/')) seen.push(await r.text().catch(() => '')); });
  const text = s => page.textContent(s).then(t => t.trim());
  const yes = async () => { await page.waitForSelector('#askDlg[open]'); const t = await text('#askText'); await page.click('#askYes'); return t; };
  const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 15000 });
  const completed = kind => until(k => document.querySelector('#deRunHead')?.textContent.includes(k) && document.querySelector('#deRunStatus')?.textContent === 'Completed', kind);
  const count = s => page.textContent(`[data-de-count="${s}"]`).then(Number);
  const signIn = async () => { await page.waitForSelector('#deLogin:not([hidden])'); await page.fill('#deEmail', 'admin@example.com'); await page.fill('#dePassword', 'fictional-password'); await page.click('#deSignIn'); await page.waitForSelector('#deMain:not([hidden])'); };

  await page.goto(URL_);
  await page.evaluate(c => { localStorage.clear(); localStorage.setItem('azislyCampaigns.campaigns.v1', JSON.stringify([c])); }, readyCampaign('big', INTERNAL.slice(0, 5)));
  await page.goto(`${URL_}#builder/big/direct`); await page.reload();

  console.log('Connect');
  await signIn();
  check('production sending shown as off', (await text('#deMode')).includes('Production sending is off'));
  await page.click('#deSubmit'); await yes(); await page.waitForSelector('#deSteps:not([hidden])');
  check('nothing can be sent before Gmail is connected', await page.isDisabled('#deTest') && await page.isDisabled('#deSend') && (await text('#deBoxBadge')) === 'Not connected');
  await page.click('#deConnect');
  await until(() => document.querySelector('#deBoxBadge')?.textContent === 'Connected');
  eq('back on the same campaign and tab', new URL(page.url()).hash, '#builder/big/direct');
  check('mailbox shown', (await text('#deBoxText')).includes('campaigns@azisly.internal'));
  check('no "Simulated" and no consent form', !(await page.innerText('[data-panel="direct"]')).match(/simulat|consent/i));
  check('preview mentions the Unsubscribe link', (await text('#pvNote')).includes('Unsubscribe link'));

  console.log('Real test');
  check('the question names the addresses', (await (async () => { await page.click('#deTest'); return yes(); })()).includes(INTERNAL_INBOXES.join(', ')));
  await completed('Test');
  eq('3 emails to the test recipients only', google.sent.map(m => m.to).join(), INTERNAL_INBOXES.join());
  check('Gmail ids shown', (await text('#deMessages')).includes('Gmail ID gm1'));
  await page.check('#deConfirm'); await page.click('#deApprove'); await until(() => document.querySelector('#deApproval .tag.g'));
  check('the campaign itself stays blocked', await page.isDisabled('#deSend') && (await text('#deSendNote')).includes('Production sending is off'));
  await page.screenshot({ path: fileURLToPath(new URL('gmail-test-done.png', OUT)), fullPage: true });
  await page.click('#deVerifyBtn'); await until(() => /Verified/.test(document.querySelector('#deVerifyText').textContent));
  check('test confirmed', await page.isHidden('#deVerifyBtn'));

  console.log('Production, only with the setting on (stand-in for Google)');
  await server.stop(); await start({ DIRECT_PRODUCTION_SENDING: 'on' }); await page.reload();
  await until(() => document.querySelector('#deSend') && !document.querySelector('#deSend').disabled);
  await page.click('#deSend');
  check('the question gives the number and sender', /5 real emails.*campaigns@azisly\.internal/.test(await yes()));
  await completed('Campaign');
  eq('every Candidate got one email', new Set(google.sent.slice(3).map(m => m.to)).size, 5);
  const [a, b, c] = google.sent.slice(3);
  google.bounce(a); google.receive({ from: b.to, threadOf: b, snippet: 'Tell me more' }); google.receive({ from: c.to, threadOf: c, snippet: 'unsubscribe' });
  shift.ms += 61_000;
  await until(() => ['Bounced', 'Replied', 'Unsubscribed'].every(s => document.querySelector(`[data-de-count="${s}"]`).textContent === '1'));
  eq('the others stay Accepted', await count('Accepted'), 2);
  check('sending again is blocked', await page.isDisabled('#deSend'));
  await until(m => (JSON.parse(localStorage.getItem('azislyCampaigns.optouts.v1') || '[]')).some(o => o.email === m), c.to);
  check('the unsubscribe also reached the Mergo opt-out list', true);
  await page.screenshot({ path: fileURLToPath(new URL('gmail-campaign.png', OUT)), fullPage: true });

  console.log('Demo list, with production sending off');
  const people = INTERNAL.slice(10, 15), before = google.sent.length;
  await server.stop(); await start({ DIRECT_DEMO_RECIPIENTS: `${people[1].email},${people[3].email}` });
  await page.evaluate(c2 => { const k = 'azislyCampaigns.campaigns.v1'; localStorage.setItem(k, JSON.stringify([...JSON.parse(localStorage.getItem(k)), c2])); }, readyCampaign('demo', people));
  await page.goto(`${URL_}#builder/demo/direct`); await page.reload(); await page.waitForSelector('#deSubmit:not([disabled])');
  check('demo sending shown', (await text('#deMode')).includes('only the selected Candidates who are on the demo list (2 addresses)'), await text('#deMode'));
  await page.click('#deSubmit'); await yes(); await page.waitForSelector('#deSteps:not([hidden])');
  await until(() => document.querySelector('#deEligible')?.textContent === '2');
  check('the others are left out with the reason', (await text('#deLeftOut summary')).includes('Not on the demo list 3'));
  await page.check('#deConfirm'); await page.click('#deApprove'); await until(() => !document.querySelector('#deSend').disabled);
  await page.screenshot({ path: fileURLToPath(new URL('gmail-demo-list.png', OUT)), fullPage: true });
  await page.click('#deSend'); check('the question says 2 emails', /2 real emails/.test(await yes()));
  await completed('Campaign');
  eq('only the selected people on the list got it', google.sent.slice(before).map(m => m.to).join(), [people[1].email, people[3].email].join());
  await page.goto(`${URL_}#builder/big/direct`); await page.reload(); await page.waitForSelector('#deRelease:not([hidden])');

  console.log('Opt-outs and withdrawal');
  await page.fill('#deOptOutMail', 'asked@mail.internal'); await page.click('#deOptOutAdd');
  await until(() => /Added to the opt-out list/.test(document.querySelector('#toast').textContent));
  await page.click('#deOptOuts summary'); await until(() => document.querySelector('#deOptOutList').textContent.includes('asked@mail.internal'));
  check('opt-out added by hand is on the server', true);
  await page.click('#deRelease'); await yes();
  await until(() => /already sent/.test(document.querySelector('#toast').textContent));
  await page.click('[data-tab="mergo"]');
  check('after a real send Mergo stays locked', await page.isVisible('#mgDirect') && await page.isDisabled('#mgDownload'));
  await page.click('[data-tab="direct"]'); await page.click('#deDisconnect'); await yes();
  await until(() => document.querySelector('#deBoxBadge')?.textContent === 'Not connected');
  eq('Google was told to end the sign-in', google.revoked.join(), 'stub-refresh');

  const all = seen.join('\n');
  check('no secret ever reached the page', !['stub-secret', 'stub-refresh', env.DIRECT_TOKEN_KEY].some(s => all.includes(s)) && !/"at\d+"/.test(all));
  eq('no script errors', errors.join(' | '), '');
  eq('only the font hosts are contacted', [...outside].filter(h => !/^fonts\.(googleapis|gstatic)\.com$/.test(h)).join(), '');
} catch (e) { fail++; console.error(e); }
finally {
  await browser?.close(); await server?.stop().catch(() => {}); google.stop();
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
