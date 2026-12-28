/* Browser tests for the Gmail method (Playwright): the real page and server, with a stand-in for Google on
   this computer. No real account or email is used. Run with: npm run test:e2e */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as XLSX from 'xlsx';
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

  console.log('Founder demo: upload, filter, select, send, track');
  await server.stop(); await start({});
  const book = rows => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Phone', 'Mail ID', 'Course', 'Passing Out Year', 'College'], ...rows]), 'Candidates'); return { name: 'demo.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) }; };
  const upload = async rows => { await page.setInputFiles('#fileIn', book(rows)); await page.waitForSelector('#demoNote:not([hidden])'); };
  await page.goto(`${URL_}#audience`); await page.reload();
  await upload(Array.from({ length: 21 }, (_, i) => [`Too Many ${'ABCDEFGHIJKLMNOPQRSTU'[i]}`, String(9200000000 + i), `many${i}@campus.internal`, 'BA', 2025, 'City College']));
  check('a file with more than 20 is not added', (await text('#demoNote')).startsWith('Not added to the demo list'));
  await upload([['Asha Rao', '9300000001', 'asha@campus.internal', 'MBA', 2025, 'City College'], ['Ravi Das', '9300000002', 'ravi@campus.internal', 'MBA', 2025, 'City College'],
    ['Meena Paul', '9300000003', 'meena@campus.internal', 'MBA', 2024, 'City College'], ['Omar Khan', '9300000004', 'omar@campus.internal', 'BTech', 2025, 'City College'],
    ['Fiction Person', '9300000005', 'fiction@example.com', 'MBA', 2025, 'City College'], ['No Mail', '9300000006', 'not an address', 'MBA', 2025, 'City College']]);
  check('only valid, real Mail IDs are taken', (await text('#demoNote')).includes('4 Mail IDs from this file'), await text('#demoNote'));
  await page.screenshot({ path: fileURLToPath(new URL('gmail-upload.png', OUT)), fullPage: true });
  await page.click('[data-ms="course"]'); await page.check('[data-ms-opt="course"][value="MBA"]');
  await page.click('[data-ms="year"]'); await page.check('[data-ms-opt="year"][value="2025"]');
  await page.click('#selectAllBtn'); await page.click('#createBtn');
  await page.waitForSelector('#bEdit:not([hidden])');
  await page.fill('#cName', 'Founder demo'); await page.click('[data-tpl="career-opportunity"]');
  await until(() => document.querySelector('#pvSubject').textContent.trim().length > 5);

  console.log('Signature and attachments in the draft');
  const bodyText = () => page.innerText('#cBody'), options = await page.locator('#sigPick option').allTextContents();
  check('the list has No signature, Eshna and Srijan', options.join() === 'No signature,Eshna,Srijan', options.join());
  await page.selectOption('#sigPick', 'eshna');
  check('Eshna replaces the team sign-off', /Best regards,\s+Eshna\s+Azisly/.test(await bodyText()) && !(await bodyText()).includes('Careers Team'));
  await page.selectOption('#sigPick', 'srijan');
  check('Srijan replaces Eshna', (await bodyText()).includes('Srijan Tiwari') && !(await bodyText()).includes('Eshna'));
  await page.click('#cBody p'); await page.keyboard.type('Edited. ');
  eq('still chosen after typing', await page.inputValue('#sigPick'), 'srijan');
  await page.click('[data-tpl="programme-introduction"]'); await yes();
  check('another template keeps the signature', (await bodyText()).includes('Srijan Tiwari') && !(await bodyText()).includes('The Azisly Team'));
  await page.click('[data-tpl="career-opportunity"]'); await yes();
  await page.selectOption('#sigPick', ''); check('No signature brings the team sign-off back', (await bodyText()).includes('The Azisly Careers Team'));
  await page.selectOption('#sigPick', 'eshna');
  await page.click('#sigEdit'); eq('the dialog opens on the chosen one', await page.inputValue('#sigName'), 'Eshna');
  await page.screenshot({ path: fileURLToPath(new URL('gmail-signature-dialog.png', OUT)) });
  await page.fill('#sigText', "Best regards,\nEshna\nAzisly's team & <partners>"); await page.click('#sigYes');
  check('an edited signature is updated in the draft', (await bodyText()).includes("Azisly's team & <partners>") && (await bodyText()).split('Eshna').length === 2);
  await page.click('#cBody p'); await page.keyboard.type('x'); eq('quotes and signs do not confuse it', await page.inputValue('#sigPick'), 'eshna');
  await page.click('#sigEdit'); await page.selectOption('#sigWhich', ''); await page.fill('#sigName', 'eshna'); await page.fill('#sigText', 'x'); await page.click('#sigYes');
  check('a name can be used once', (await text('#sigErr')).includes('already a signature'));
  await page.fill('#sigName', 'Meera'); await page.click('#sigYes');
  check('a new signature is in the list', (await page.locator('#sigPick option').allTextContents()).includes('Meera'));

  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(300_000)]);
  await page.setInputFiles('#atIn', [{ name: 'Azisly brochure.pdf', mimeType: 'application/pdf', buffer: pdf }, { name: 'virus.exe', mimeType: 'application/pdf', buffer: pdf }, { name: 'fake.docx', mimeType: 'x/y', buffer: Buffer.from('hello') }]);
  await until(() => /virus/.test(document.querySelector('#atErr').textContent) && /fake/.test(document.querySelector('#atErr').textContent));
  eq('only the real PDF is attached', await page.locator('#atList li').count(), 1);
  await page.setInputFiles('#atIn', { name: 'too big.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([pdf, Buffer.alloc(10 * 1024 * 1024)]) });
  await until(() => /too big/.test(document.querySelector('#atErr').textContent));
  await page.setInputFiles('#atIn', { ...book([['Fees', '1', 'a@b.internal', 'MBA', 2025, 'x']]), name: 'Fees.xlsx' });
  await until(() => document.querySelectorAll('#atList li').length === 2);
  await page.setInputFiles('#atIn', { name: 'Extra.pdf', mimeType: 'application/pdf', buffer: pdf }); await until(() => document.querySelectorAll('#atList li').length === 3);
  await page.click('#atList li:last-child [data-at-rm]'); await until(() => document.querySelectorAll('#atList li').length === 2);
  await page.reload(); await until(() => document.querySelectorAll('#atList li').length === 2);
  check('the files and the signature survive a reload', (await text('#pvFiles')).startsWith('Azisly brochure.pdf (293 KB), Fees.xlsx') && await page.inputValue('#sigPick') === 'eshna', await text('#pvFiles'));
  await page.screenshot({ path: fileURLToPath(new URL('gmail-draft.png', OUT)), fullPage: true });
  await page.setViewportSize({ width: 390, height: 800 });
  check('no sideways scrolling on a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: fileURLToPath(new URL('gmail-draft-phone.png', OUT)), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.click('[data-tab="mergo"]'); check('Mergo says to attach them by hand', (await text('#mgFiles')).includes('Fees.xlsx'));
  await page.click('[data-tab="review"]'); await page.click('#markReady'); await yes();
  await page.click('[data-tab="direct"]');
  await until(() => document.querySelector('#deMode')?.textContent.includes('demo list (4 addresses)'));
  check('the upload filled the demo list by itself', (await page.locator('#deMode li').allTextContents()).join() === ['asha', 'meena', 'omar', 'ravi'].map(n => `${n}@campus.internal`).join());
  await page.click('#deSubmit'); await yes(); await until(() => document.querySelector('#deEligible')?.textContent === '2');
  await page.check('#deConfirm'); await page.click('#deApprove'); await until(() => !document.querySelector('#deSend').disabled);
  const from = google.sent.length;
  check('the files are shown before approval', (await text('#deFiles')).includes('Azisly brochure.pdf'));
  await page.click('#deSend'); check('the question names the files', (await yes()).includes('2 files attached: Azisly brochure.pdf, Fees.xlsx')); await completed('Campaign');
  eq('only MBA 2025 with a real address got it', google.sent.slice(from).map(m => m.to).sort().join(), 'asha@campus.internal,ravi@campus.internal');
  const asha = google.sent.slice(from).find(m => m.to.startsWith('asha'));
  check('the email carries both files, whole, and the signature', asha.upload && asha.raw.replace(/\r\n/g, '').includes(pdf.toString('base64')) && asha.raw.includes('filename="Fees.xlsx"') && Buffer.from(/text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(asha.raw)[1], 'base64').toString().includes('Eshna'));
  google.receive({ from: asha.to, threadOf: asha, snippet: 'Interested' }); shift.ms += 61_000;
  await until(() => document.querySelector('[data-de-count="Replied"]').textContent === '1');
  check('the reply is tracked', true);
  await page.screenshot({ path: fileURLToPath(new URL('gmail-founder-demo.png', OUT)), fullPage: true });

  console.log('The same email again, in a new campaign');
  await page.click('a[data-page="audience"]'); await until(() => document.querySelector('#pageTitle').textContent === 'Candidates');
  eq('its address too', new URL(page.url()).hash, '#candidates');
  check('the word Audience is gone', !(await page.innerText('body')).includes('Audience'));
  await page.evaluate(async () => {                      // the same content for the same people
    const k = 'azislyCampaigns.campaigns.v1', all = JSON.parse(localStorage.getItem(k)), c = all.find(x => x.name === 'Founder demo'), { channel, ...rest } = c;
    localStorage.setItem(k, JSON.stringify([...all, { ...rest, id: 'again', name: 'Founder demo again' }]));
  });
  await page.goto(`${URL_}#builder/again/direct`); await page.reload(); await page.waitForSelector('#deSubmit:not([disabled])');
  await page.click('#deSubmit'); await yes(); await until(() => document.querySelector('#deEligible')?.textContent === '2');
  check('it says who gets it again', (await text('#deAgain')).startsWith('2 Candidates already got this same email'), await text('#deAgain'));
  await page.check('#deConfirm'); await page.click('#deApprove'); await until(() => !document.querySelector('#deSend').disabled);
  await page.screenshot({ path: fileURLToPath(new URL('gmail-again.png', OUT)), fullPage: true });
  const beforeAgain = google.sent.length;
  await page.click('#deSend'); check('the question repeats it', (await yes()).includes('already got this same email before')); await completed('Campaign');
  eq('both got it again', google.sent.length - beforeAgain, 2);
  await page.click('[data-de-demo-clear]'); await yes(); await until(() => document.querySelector('#deMode').textContent.includes('Production sending is off'));
  check('the demo list can be cleared', true);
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
