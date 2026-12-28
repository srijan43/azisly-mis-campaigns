/* Browser tests for Direct Email (Playwright): the built page served by the real local server, with a
   temporary database and the fake sender. Only fictional data; nothing leaves this computer.
   Run with: npm run test:e2e */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { readyCampaign, TEST_INBOXES, ALL } from './direct-helpers.js';

const PORT = 4178, URL_ = `http://localhost:${PORT}/`;
const OUT = new URL('../test-results/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const shot = f => fileURLToPath(new URL(f, OUT));
const script = f => fileURLToPath(new URL(`../server/${f}`, import.meta.url));

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { if (ok) { pass++; console.log(`  ✔ ${name}`); } else { fail++; console.log(`  ✖ ${name} ${info}`); } };
const eq = (name, a, b) => check(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const dir = mkdtempSync(join(tmpdir(), 'direct-e2e-'));
const env = { ...process.env, DIRECT_DATABASE: join(dir, 'test.sqlite'), DIRECT_PORT: String(PORT), DIRECT_TEST_RECIPIENTS: TEST_INBOXES.join(','), DIRECT_TICK_MS: '100', DIRECT_BATCH: '2', DIRECT_DAILY_CAP: '500', DIRECT_PROVIDER: 'fake', DIRECT_PRODUCTION_SENDING: 'off' };
const added = spawnSync(process.execPath, [script('add-admin.js'), 'admin@example.com'], { env, encoding: 'utf8' });
const password = /shown once\): (\S+)/.exec(added.stdout)?.[1];
const server = spawn(process.execPath, [script('index.js')], { env, stdio: 'ignore' });
const SEED = [readyCampaign('big', ALL.slice(0, 20)), readyCampaign('mergo', ALL.slice(20, 25)), readyCampaign('tst', ALL.slice(0, 3), 'Test')];

let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(URL_)).ok) break; } catch { /* not up yet */ }
    if (i > 60) throw new Error('Direct Email server did not start');
    await new Promise(r => setTimeout(r, 250));
  }
  browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  const errors = [], outside = new Set();
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.hostname !== 'localhost') outside.add(u.hostname); });
  const text = s => page.textContent(s).then(t => t.trim());
  const num = async s => Number((await text(s)).replace(/[^\d]/g, ''));
  const camp = id => page.evaluate(i => JSON.parse(localStorage.getItem('azislyCampaigns.campaigns.v1')).find(c => c.id === i), id);
  const noScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const yes = async () => { await page.waitForSelector('#askDlg[open]'); await page.click('#askYes'); };
  const open = async (id, tab = 'direct') => { await page.goto(`${URL_}#builder/${id}`); await page.waitForSelector('#bEdit:not([hidden])'); await page.click(`[data-tab="${tab}"]`); };
  const count = s => page.textContent(`[data-de-count="${s}"]`).then(Number);
  const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 15000 });

  await page.goto(URL_);
  await page.evaluate(list => { localStorage.clear(); localStorage.setItem('azislyCampaigns.campaigns.v1', JSON.stringify(list)); }, SEED);
  await page.reload();

  console.log('Server not running');
  await page.route('**/api/**', r => r.abort());
  await open('big');
  await page.waitForSelector('#deDown:not([hidden])');
  check('clear message, nothing else shown', await page.isHidden('#deMain') && await page.isHidden('#deLogin'));
  await page.click('[data-tab="mergo"]');
  await page.check('#mgConfirm');
  check('Mergo works without the server', await page.isEnabled('#mgDownload'));
  await page.unroute('**/api/**');

  console.log('Sign-in');
  await page.click('[data-tab="direct"]');
  await page.waitForSelector('#deLogin:not([hidden])');
  await page.fill('#deEmail', 'admin@example.com'); await page.fill('#dePassword', 'wrong'); await page.click('#deSignIn');
  await until(() => document.querySelector('#toast').textContent.includes('Wrong email or password'));
  eq('password field is emptied', await page.inputValue('#dePassword'), '');
  await page.fill('#dePassword', password); await page.press('#dePassword', 'Enter');
  await page.waitForSelector('#deMain:not([hidden])');
  check('simulation notice shown', (await text('#deMode')).includes('No email leaves this computer'));
  check('session cookie is hidden from scripts', !(await page.evaluate(() => document.cookie)).includes('azisly'));

  console.log('Submit and lock');
  await page.click('[data-tab="mergo"]');
  await page.fill('#ooAdd', ALL[0].email); await page.click('#ooAddBtn');
  await page.click('[data-tab="direct"]');
  await page.click('#deSubmit'); await yes();
  await page.waitForSelector('#deSteps:not([hidden])');
  eq('campaign locked to Direct Email', (await camp('big')).channel, 'direct');
  check('Back to Draft and type are locked', await page.isHidden('#toDraft') && await page.isDisabled('#cType'));
  eq('nobody may get it without consent', await num('#deEligible'), 0);
  check('approval disabled', await page.isDisabled('#deApprove') && await page.isDisabled('#deSend'));
  await page.click('[data-tab="mergo"]');
  check('Mergo is locked, with the reason', await page.isVisible('#mgDirect') && await page.isHidden('#mgNotReady') && await page.isDisabled('#mgConfirm') && await page.isDisabled('#mgDownload') && await page.isDisabled('#mgTestDownload'));
  await page.click('#mgDirect [data-goto]');
  eq('link goes to the Direct Email tab', await page.getAttribute('[data-tab="direct"]', 'aria-selected'), 'true');

  console.log('Consent and approval');
  await page.selectOption('#deSource', 'placement'); await page.fill('#deSourceName', 'Fictional Placement Cell'); await page.fill('#deDate', '2026-11-01'); await page.fill('#deEvidence', 'Fictional letter 7');
  await page.click('#deConsentSave');
  await until(() => /Confirm that these Candidates agreed/.test(document.querySelector('#toast').textContent));
  await page.check('#deAgreed'); await page.click('#deConsentSave');
  await until(() => document.querySelector('#deEligible').textContent === '19');
  check('opted-out Candidate is left out', (await text('#deLeftOut')).includes('Opted out 1'));
  check('approve needs the confirmation', await page.isDisabled('#deApprove'));
  await page.check('#deConfirm'); await page.click('#deApprove');
  await until(() => document.querySelector('#deApproval .tag.g'));
  check('sending is possible after approval', await page.isEnabled('#deSend'));

  await page.click('[data-tab="mergo"]');
  await page.fill('#ooAdd', ALL[1].email); await page.click('#ooAddBtn');
  await page.click('[data-tab="direct"]');
  await until(() => /no longer valid/.test(document.querySelector('#deApproval').textContent));
  check('a new opt-out cancels the approval', await page.isDisabled('#deSend') && !(await page.isChecked('#deConfirm')));
  eq('and leaves the person out', await num('#deEligible'), 18);
  await page.check('#deConfirm'); await page.click('#deApprove');
  await until(() => document.querySelector('#deApproval .tag.g'));

  console.log('Test and simulated send');
  eq('3 authorised test recipients listed', await page.locator('#deTestList li').count(), 3);
  await page.click('#deTest'); await yes();
  await until(() => document.querySelector('#deRunStatus')?.textContent === 'Completed');
  eq('test went to 3 recipients', await count('Accepted'), 3);
  check('and to no Candidate', (await page.$$eval('#deMessages .mail', l => l.map(e => e.textContent))).every(e => TEST_INBOXES.includes(e)));

  await page.selectOption('#deScenario', 'mixed');
  await page.click('#deSend'); await yes();
  await page.waitForSelector('[data-de-stop]');
  await page.click('[data-de-stop]');
  await page.waitForSelector('[data-de-resume]');
  check('stopped: some recipients still Pending', await count('Pending') > 0);
  await page.click('[data-de-resume]');
  await until(() => document.querySelector('#deRunStatus')?.textContent === 'Completed' && document.querySelector('[data-de-count="Unsubscribed"]').textContent === '2');
  const all = {};
  for (const s of ['Pending', 'Sending', 'Accepted', 'Failed', 'Unknown', 'Bounced', 'Replied', 'Unsubscribed']) all[s] = await count(s);
  eq('every recipient has one status', Object.values(all).reduce((a, b) => a + b), 18);
  check('all outcomes appear', ['Accepted', 'Failed', 'Unknown', 'Bounced', 'Replied', 'Unsubscribed'].every(s => all[s] > 0), JSON.stringify(all));
  check('every row is labelled Simulated', await page.$$eval('#deMessages tbody tr', l => l.length === 10 && l.every(r => r.textContent.includes('Simulated'))));
  check('the finished approval stays shown as approved', await page.isVisible('#deApproval .tag.g') && await page.isDisabled('#deApprove'));
  check('it cannot be started again', await page.isDisabled('#deSend') && (await text('#deSendNote')).includes('Already started'));
  await page.screenshot({ path: shot('direct-desktop.png'), fullPage: true });
  await page.selectOption('#deFilter', 'Unknown');
  await page.click('[data-de-check]');
  await until(n => document.querySelector('[data-de-count="Unknown"]').textContent === String(n), all.Unknown - 1);
  check('an Unknown email can be checked', true);

  console.log('Persistence and withdrawal');
  await page.reload(); await page.click('[data-tab="direct"]');
  await page.waitForSelector('#deRunsCard:not([hidden])');
  eq('statuses survive a reload', await count('Bounced'), all.Bounced);
  await page.goto(`${URL_}#builder`); await page.click('[data-del="big"]');
  await until(() => /withdraw it there first/.test(document.querySelector('#toast').textContent));
  check('a campaign in Direct Email cannot be deleted', !!(await camp('big')));
  await page.goto(`${URL_}#history/big`); await page.waitForSelector('#hView:not([hidden])');
  check('Campaign management shows the sending method', (await text('#hvFacts')).includes('Direct Email'));
  await open('big'); await page.waitForSelector('#deRelease:not([hidden])');
  await page.click('#deRelease'); await yes();
  await until(() => !JSON.parse(localStorage.getItem('azislyCampaigns.campaigns.v1')).find(c => c.id === 'big').channel);
  await page.click('[data-tab="mergo"]'); await page.check('#mgConfirm');
  check('after withdrawing, Mergo works again', await page.isEnabled('#mgDownload') && await page.isHidden('#mgDirect'));

  console.log('Mergo first');
  await open('mergo', 'mergo'); await page.check('#mgConfirm');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#mgDownload')]);
  check('Mergo export works', dl.suggestedFilename().endsWith('.xlsx'));
  await page.click('[data-tab="direct"]'); await page.waitForSelector('#deMergo:not([hidden])');
  check('Direct Email is locked after a Mergo export', await page.isDisabled('#deSubmit'));

  console.log('Test campaign and phone layout');
  await open('tst'); await page.waitForFunction(() => !document.querySelector('#deSubmit').disabled);
  await page.click('#deSubmit'); await yes(); await page.waitForSelector('#deSteps:not([hidden])');
  check('a Test campaign only offers the test', await page.isHidden('#deSendCard') && await page.isHidden('#deApproveCard') && await page.isVisible('#deTestOnly') && await page.isEnabled('#deTest'));
  await open('mergo'); await open('tst');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector('#deSteps:not([hidden])');
  check('phone: no sideways scrolling', await noScroll());
  await page.click('[data-tab="content"]'); await page.click('[data-tab="direct"]');
  check('phone: the open tab is in view', await page.$eval('[data-tab="direct"]', b => { const r = b.getBoundingClientRect(), p = b.parentElement.getBoundingClientRect(); return r.right <= p.right + 1 && r.left >= p.left - 1; }));
  await page.screenshot({ path: shot('direct-phone.png'), fullPage: true });
  await page.click('#deSignOut'); await page.waitForSelector('#deLogin:not([hidden])');
  check('signed out', await page.isHidden('#deMain'));

  eq('no script errors', errors.join(' | '), '');
  eq('only the font hosts are contacted', [...outside].filter(h => !/^fonts\.(googleapis|gstatic)\.com$/.test(h)).join(), '');
} catch (e) { fail++; console.error(e); }
finally {
  await browser?.close();
  if (server.exitCode === null) { server.kill(); await new Promise(r => server.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
