/* Browser tests for Campaign management (Playwright). Campaigns are built with the app's own domain
   functions and put in LocalStorage, so this runs apart from e2e.mjs and at the same time.
   Run with: npm run test:e2e. Only fictional data; Merge status values are test fixtures. */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createCampaign, updateCampaign, applyTemplate, markReady, recordExport, attachResults } from '../src/domain/campaign.js';
import { buildRecipientRows, buildTestRows, reconcileResults } from '../src/domain/mergo.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const PORT = 4176, URL_ = `http://localhost:${PORT}/`;
const OUT = new URL('../test-results/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const shot = f => fileURLToPath(new URL(f, OUT));

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { if (ok) { pass++; console.log(`  ✔ ${name}`); } else { fail++; console.log(`  ✖ ${name} ${info}`); } };
const eq = (name, a, b) => check(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

/* ---------- fixtures ---------- */
const at = (d, h = 10) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
const make = (id, name, list, day) => applyTemplate(updateCampaign(createCampaign({ id, now: at(day), candidates: list }), { name }, at(day)), TEMPLATES[0], at(day));
const exp = (c, id, kind, day, h, opt = []) => {
  const b = kind === 'test' ? { ...buildTestRows(c, 'qa1@example.org, qa2@example.org'), excluded: [] } : buildRecipientRows(c, opt);
  return recordExport(c, { id, kind, at: at(day, h), file: `${kind === 'test' ? 'TEST_' : ''}${id}.xlsx`, rows: b.rows, excluded: b.excluded, samples: b.samples });
};
const res = (c, id, day, statusOf) => {
  const ex = c.exports.find(e => e.id === id);
  const body = ex.rows.map((r, i) => ({ n: i + 2, cells: [r.Email, statusOf(i)] }));
  return attachResults(c, id, { importedAt: at(day, 15), file: 'mergo-results.xlsx', ...reconcileResults({ cols: { email: 0, status: 1, date: -1 }, body }, ex.rows) });
};
const btech = ALL.filter(c => c.course === 'BTech'), mba = ALL.filter(c => c.course === 'MBA');
const evil = '<img src=x onerror="window.__xss=1">';
let main = markReady(make('exp1', 'Winter BTech outreach', ALL.slice(0, 14), 10), at(10, 11));
main = exp(main, 'main-test', 'test', 10, 12);
main = exp(main, 'main-live', 'live', 10, 13, [main.recipients[0].email]);
main = res(main, 'main-test', 11, () => 'SENT');
main = res(main, 'main-live', 11, i => (i === 0 ? 'FIXTURE ERROR' : i === 1 ? '' : 'SENT'));   // 13 rows: 11 SENT
const SEED = [
  main,
  exp(markReady(make('exp2', 'MBA careers', mba, 12), at(12, 11)), 'mba-live', 'live', 12, 12),
  make('dr1', `Draft ${evil}`, btech, 14),
  markReady(make('rd1', 'Spring intake', ALL.slice(5, 8), 15), at(15, 11)),
  res(exp(markReady(make('tst', 'Mergo live test', ALL.slice(0, 3), 16), at(16, 11)), 'only-test', 'test', 16, 12), 'only-test', 16, () => 'SENT'),
];

delete SEED[4].type;                   // saved before Phase 6: must become a Test campaign
SEED[3].isTest = false; delete SEED[3].type;
const viteBin = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
// --bypass-lock: both browser test files serve the same finished build at once, on their own ports.
const server = spawn(process.execPath, [viteBin, 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore' });
let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(URL_)).ok) break; } catch { /* not up yet */ }
    if (i > 60) throw new Error('preview server did not start');
    await new Promise(r => setTimeout(r, 250));
  }
  browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const text = s => page.textContent(s).then(t => t.trim());
  const names = () => page.$$eval('#hTable .cn', l => l.map(e => e.textContent));
  const noScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const cards = async () => (await Promise.all(['#ovTotal', '#ovDraft', '#ovExported', '#ovSent'].map(text))).join();
  const view = async id => { await page.goto(`${URL_}#history/${id}`); await page.waitForFunction(i => !document.querySelector('#hView').hidden && document.querySelector('#hvOpen').hash.endsWith(i), id); };
  const list = async () => { await page.click('#hView .back'); await page.waitForSelector('#hList:not([hidden])'); };

  console.log('Overview');
  await page.goto(`${URL_}#history`);
  await page.waitForSelector('#hEmpty:not([hidden])');
  check('empty state', (await text('#hEmpty')).includes('No campaigns yet'));
  eq('empty: every card is 0', await cards(), '0,0,0,0');
  await page.evaluate(s => localStorage.setItem('azislyCampaigns.campaigns.v1', s), JSON.stringify(SEED));
  await page.reload();
  await page.waitForSelector('#hTable tbody tr');
  eq('cards: total, draft, exported, SENT (tests left out)', await cards(), '4,1,2,11');
  check('says a test campaign is left out', (await text('#hTests')).startsWith('1 test campaign'));
  check('SENT card says it is not inbox delivery', (await text('#hCards')).includes('not inbox delivery'));

  console.log('History table');
  eq('all campaigns, newest first', (await names()).map(n => n.split(' ')[0]).join(), 'Mergo,Spring,Draft,MBA,Winter');
  const row = page.locator('#hTable tr[data-id="exp1"]');
  const cells = await row.locator('td').allTextContents();
  check('created date', cells[1].includes('10 Dec 2026'), cells[1]);
  check('course and year', cells[2].includes(main.recipients.map(r => r.course).sort()[0]) && /20\d\d/.test(cells[2]), cells[2]);
  eq('recipient count', cells[3], '14');
  eq('campaign status', cells[4], 'Exported');
  eq('result status: one row left empty', cells[5], 'Partly imported');
  eq('exported without results', await text('tr[data-id="exp2"] td:nth-child(6)'), 'Not imported');
  eq('test campaign is tagged', await page.locator('#hTable tr[data-id="tst"] .tag.a').first().textContent(), 'Test');
  eq('campaign name is shown as text, not run', await page.evaluate(() => [window.__xss, document.querySelectorAll('#hTable img').length].join()), ',0');
  await page.screenshot({ path: shot('desktop-history.png'), fullPage: true });

  console.log('Search, filters, sorting');
  await page.fill('#hSearch', 'mba careers');
  eq('search by name', (await names()).join(), 'MBA careers');
  await page.fill('#hSearch', '');
  await page.selectOption('#hStatus', 'Exported');
  eq('status filter', (await names()).join(), 'MBA careers,Winter BTech outreach');
  await page.selectOption('#hResult', 'Partly imported');
  eq('status AND result filter', (await names()).join(), 'Winter BTech outreach');
  eq('match count', await text('#hCount'), '1 of 5 campaigns');
  eq('filters do not change the overview', await cards(), '4,1,2,11');
  await page.selectOption('#hStatus', 'Draft');
  check('no match message', (await text('#hEmpty')).includes('No campaigns match'));
  await page.click('#hReset');
  eq('reset shows all', (await names()).length, 5);
  await page.selectOption('#hType', 'test');
  eq('test only', (await names()).join(), 'Mergo live test');
  await page.selectOption('#hType', 'production');
  eq('production only', (await names()).length, 4);
  await page.click('#hReset');
  await page.click('[data-sort="recipients"]');
  eq('header sort: most recipients first', (await names())[0], 'Winter BTech outreach');
  eq('aria-sort set', await page.getAttribute('th:has([data-sort="recipients"])', 'aria-sort'), 'descending');
  await page.click('[data-sort="recipients"]');
  eq('second click reverses', (await names()).at(-1), 'Winter BTech outreach');
  await page.selectOption('#hSort', 'name:asc');
  check('sort menu: name A–Z', (await names())[0].startsWith('Draft'));

  console.log('Campaign details');
  await page.evaluate(() => window.scrollTo(0, 9999));
  eq('action label', await row.locator('.actions a').innerText().then(t => t.replace(/\s+/g, ' ')), 'View campaign');
  await row.locator('.actions a').click();
  await page.waitForSelector('#hView:not([hidden])');
  eq('details open at the top', await page.evaluate(() => scrollY), 0);
  eq('name', await text('#hvName'), 'Winter BTech outreach');
  eq('original subject keeps its variables', await text('#hvSubject'), main.subject);
  await page.waitForFunction(() => document.querySelector('#hvFrame').contentDocument?.body?.innerText.includes('{{Name}}'));
  check('original body keeps its variables', true);
  check('body frame is sandboxed without scripts', (await page.getAttribute('#hvFrame', 'sandbox')) === 'allow-same-origin');
  const bd = await page.$$eval('#hvBreakdown tr', l => l.map(r => [...r.cells].map(c => c.textContent).join('=')).slice(1).join());
  eq('breakdown adds up, values as written', bd, 'SENT=11,FIXTURE ERROR=1,Left empty by Mergo=1,Exported recipients=13');
  check('breakdown says SENT is not inbox delivery', (await text('#hvBreakdown')).includes('does not confirm that the email reached the inbox'));
  check('snapshot size', (await text('#hvRecN')) === '14 recipients');
  check('opted-out recipient explained', (await text('#hvRecTable tbody tr')).includes('Left out: Opted out'));
  await page.click('[data-hr="1"]');
  eq('snapshot page 2', await page.locator('#hvRecTable tbody tr').count(), 4);
  eq('export history: recipient sheets only', await page.locator('#hvExportTable tbody tr').count(), 1);
  eq('imported results: recipient sheets only', await page.locator('#hvResults .result').count(), 1);
  check('test sheet and result in their own section', (await page.locator('#hvTestTable tbody tr').count()) === 1 && (await text('#hvTestResults')).includes('Test sheet'));
  check('test addresses appear only in the test section', await page.evaluate(() => [...document.querySelectorAll('#hView .card')].filter(c => c.textContent.includes('qa1@example.org')).map(c => c.id).join() === 'hvTests'));
  check('no rates or percentages anywhere', !/%|open rate|click rate|delivery rate|delivered/i.test(await page.innerText('[data-view="history"]')));
  await page.screenshot({ path: shot('desktop-history-details.png'), fullPage: true });

  console.log('Test campaigns (one saved before types existed)');
  await view('tst');
  check('test-only campaign explained', (await text('#hvTestNote')).includes('Left out of the overview'));
  check('its breakdown stays empty', (await text('#hvBreakdown')).includes('has not been downloaded'));
  await page.screenshot({ path: shot('desktop-history-test.png'), fullPage: true });
  await view('exp1');
  await page.click('#hvType');
  await page.click('#askYes');
  await page.waitForSelector('#hvTestNote:not([hidden])');
  await list();
  eq('marked as test: leaves every number', await cards(), '3,1,1,0');
  await page.reload();
  await page.waitForSelector('#hTable tbody tr');
  eq('mark survives a reload', await cards(), '3,1,1,0');
  await view('exp1');
  await page.click('#hvType');
  await page.click('#askYes');
  await page.waitForSelector('#hvTestNote', { state: 'hidden' });
  await list();
  eq('counted as production again', await cards(), '4,1,2,11');
  await view('dr1');
  eq('draft can be edited from details', await text('#hvOpen'), 'Edit in builder');
  await page.click('#hvOpen');
  await page.waitForSelector('#bEdit:not([hidden])');
  await page.fill('#cName', 'Renamed draft');
  await page.click('a[data-page="history"]');
  await page.waitForFunction(() => [...document.querySelectorAll('#hTable .cn')].some(e => e.textContent === 'Renamed draft'));
  check('unsaved builder edits show at once', true);
  await page.goto(`${URL_}#history/nope`);
  await page.waitForFunction(() => location.hash === '#history' && !document.querySelector('#hList').hidden);
  check('unknown campaign goes back to the list', true);

  await page.waitForSelector('#toast', { state: 'hidden' });
  console.log('Layout');
  for (const [w, h, label] of [[1024, 768, 'tablet'], [390, 844, 'mobile']]) {
    await page.setViewportSize({ width: w, height: h });
    await page.reload();
    await page.waitForSelector('#hTable tbody tr');
    check(`${label} list: no sideways scrolling`, await noScroll());
    const inView = s => page.evaluate(q => { const r = document.querySelector(q).getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }, s);
    check(`${label}: View button and current menu item in sight`, (await inView('#hTable .actions .btn')) && (await inView('nav [aria-current]')));
    check(`${label}: no column is covered or cut off`, await page.evaluate(() => {
      const box = document.querySelector('#hTable').closest('.scroll');
      return box.scrollWidth <= box.clientWidth + 1;
    }));
    await page.screenshot({ path: shot(`${label}-history.png`), fullPage: true });
    await view('exp1');
    await page.waitForTimeout(300);
    check(`${label} details: no sideways scrolling`, await noScroll());
    check(`${label}: email frame fits its content`, await page.evaluate(() => { const f = document.querySelector('#hvFrame'); return f.offsetHeight >= f.contentDocument.documentElement.scrollHeight - 2; }));
    await page.screenshot({ path: shot(`${label}-history-details.png`), fullPage: true });
    await list();
  }
  eq('no console errors', errors.join(' | '), '');
} catch (err) {
  fail++;
  console.error(err);
} finally {
  await browser?.close();
  server.kill();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
