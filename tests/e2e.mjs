/* Browser tests (Playwright): builds are served with `vite preview`, then the Audience flow is
   clicked through on desktop and phone sizes. Run with: npm run test:e2e
   Uses only fictional data. Screenshots go to test-results/ (not committed). */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as XLSX from 'xlsx';
import { SAMPLE_IMPORT_AOA } from '../src/data/sample-import.js';

const PORT = 4175, URL_ = `http://localhost:${PORT}/`;
const OUT = new globalThis.URL('../test-results/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const shot = f => fileURLToPath(new globalThis.URL(f, OUT));

let pass = 0, fail = 0;
function check(name, ok, info = '') {
  if (ok) { pass++; console.log(`  ✔ ${name}`); } else { fail++; console.log(`  ✖ ${name} ${info}`); }
}
const eq = (name, a, b) => check(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const viteBin = fileURLToPath(new globalThis.URL('../node_modules/vite/bin/vite.js', import.meta.url));
const server = spawn(process.execPath, [viteBin, 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL_)).ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('preview server did not start');
}

function sampleFile(name = 'sample-upload.xlsx') {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(SAMPLE_IMPORT_AOA), 'Template');
  return { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' })) };
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const text = s => page.textContent(s).then(t => t.trim());
  const num = async s => Number((await text(s)).replace(/[^\d]/g, ''));
  const rows = () => page.locator('#candTable tbody tr').count();
  const openMs = async id => { await page.click(`[data-ms="${id}"]`); };
  const pick = async (id, v) => { await page.check(`[data-ms-opt="${id}"][value="${v}"]`); };
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('azislyCampaigns.candidates.v1') || '[]'));

  console.log('Import');
  await page.goto(URL_);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  check('empty state shown on first visit', (await text('#candEmpty')).includes('No Candidates yet'));
  check('Create Campaign disabled with nothing selected', await page.isDisabled('#createBtn'));

  await page.click('#seedBtn');
  await page.waitForFunction(() => document.querySelector('#matchCount').textContent === '50');
  eq('50 fictional Candidates loaded', await num('#matchCount'), 50);
  await page.click('#seedBtn');
  await page.waitForTimeout(200);
  eq('loading fictional data again adds nothing', (await stored()).length, 50);

  await page.click('#sampleBtn');
  await page.waitForSelector('#summary:not([hidden])');
  eq('sample: rows read', await num('#stTotal'), 14);
  eq('sample: imported', await num('#stImported'), 6);
  eq('sample: need fix', await num('#stFix'), 6);
  eq('sample: duplicates (same Mail ID in file, phone already stored)', await num('#stDup'), 2);
  eq('sample: rows not imported listed with reasons', await page.locator('#issuesTable tbody tr').count(), 8);
  check('duplicate reason shown', (await text('#issuesTable')).includes('Phone already in database'));
  eq('56 Candidates after sample', await num('#matchCount'), 56);
  check('cleaning: name and phone fixed', (await text('#candTable')).includes('Rahul Verma') && (await text('#candTable')).includes('9000000101'));
  check('cleaning: long course name became BTech', (await page.locator('#candTable tr', { hasText: 'Rahul Verma' }).textContent()).includes('BTech'));

  await page.setInputFiles('#fileIn', sampleFile());
  await page.waitForFunction(() => document.querySelector('#summaryTitle').textContent.includes('sample-upload.xlsx'));
  eq('re-upload: nothing imported', await num('#stImported'), 0);
  eq('re-upload: 8 duplicates', await num('#stDup'), 8);
  const st = await stored();
  eq('store still has 56 Candidates', st.length, 56);
  eq('no duplicate Mail IDs stored', new Set(st.map(c => c.email)).size, 56);
  eq('no duplicate phones stored', new Set(st.map(c => c.phone)).size, 56);

  await page.setInputFiles('#fileIn', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Phone\n') });
  check('non-xlsx file refused', (await text('#importErr')).includes('Only .xlsx'));
  await page.setInputFiles('#fileIn', { name: 'bad.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from([]) });
  check('empty xlsx refused', (await text('#importErr')).includes('empty'));

  console.log('Filters');
  const all = await stored();
  const expect = (courses, years, q = '') => all.filter(c => (!courses.length || courses.includes(c.course)) && (!years.length || years.includes(c.passing_year))
    && (!q || [c.name, c.email, c.college, c.course].some(v => String(v).toLowerCase().includes(q)))).length;
  await openMs('course'); await pick('course', 'BTech'); await pick('course', 'MBA');
  eq('Course BTech OR MBA', await num('#matchCount'), expect(['BTech', 'MBA'], []));
  check('course menu stays open while picking', await page.isVisible('#msCourse .ms-panel'));
  await openMs('year'); await pick('year', '2026');
  check('opening Year closes Course', !(await page.isVisible('#msCourse .ms-panel')));
  eq('(BTech OR MBA) AND 2026', await num('#matchCount'), expect(['BTech', 'MBA'], [2026]));
  await pick('year', '2025');
  eq('(BTech OR MBA) AND (2025 OR 2026)', await num('#matchCount'), expect(['BTech', 'MBA'], [2025, 2026]));
  await page.keyboard.press('Escape');
  eq('chips for each chosen option', await page.locator('#chips .chip[data-chip]').count(), 4);
  eq('table shows the matching Candidates', await rows(), expect(['BTech', 'MBA'], [2025, 2026]));
  await page.fill('#search', 'northfield');
  await page.waitForFunction(n => document.querySelector('#matchCount').textContent === String(n), expect(['BTech', 'MBA'], [2025, 2026], 'northfield'));
  eq('filters AND search', await num('#matchCount'), expect(['BTech', 'MBA'], [2025, 2026], 'northfield'));
  await page.click('#chips [data-chip="course"][data-v="MBA"]');
  eq('removing a chip updates results', await num('#matchCount'), expect(['BTech'], [2025, 2026], 'northfield'));
  await page.click('#resetFilters');
  eq('reset filters shows all 56', await num('#matchCount'), 56);
  eq('reset clears search box', await page.inputValue('#search'), '');

  console.log('Paging and selection');
  check('pager shows 3 pages', (await text('#pager')).includes('Page 1 of 3'));
  await page.locator('[data-pick]').nth(0).check();
  await page.click('[data-pg="1"]');
  check('next page', (await text('#pager')).includes('Page 2 of 3'));
  await page.locator('[data-pick]').nth(0).check();
  eq('selection kept across pages', await num('#selCount'), 2);
  await page.check('#pickPage');
  eq('header checkbox selects the page', await num('#selCount'), 26);
  check('offer to select all matching', (await text('#pageNotice')).includes('Select all 56 matching'));
  await page.click('#clearSel');
  eq('clear selection', await num('#selCount'), 0);

  await openMs('course'); await pick('course', 'BTech'); await pick('course', 'MBA'); await pick('course', 'BBA'); await pick('course', 'BCA'); await pick('course', 'BSc'); await pick('course', 'BCom'); await page.keyboard.press('Escape');
  const m = await num('#matchCount');
  check('filtered result spans more than one page', m > 25, `(m=${m})`);
  await page.click('#selectAllBtn');
  eq('select all filtered selects every match', await num('#selCount'), m);
  await page.click('[data-pg="1"]');
  const p2 = await page.locator('[data-pick]').count();
  eq('every row on page 2 is selected', await page.locator('[data-pick]:checked').count(), p2);
  check('notice says all matching are selected', (await text('#pageNotice')).includes(`All ${m} matching`));
  await page.click('#resetFilters');
  check('selection kept after filters change', (await text('#selCount')).startsWith(String(m)));
  eq('Create Campaign shows the count', await text('#createBtn'), `Create Campaign (${m})`);

  console.log('Persistence and handoff');
  await page.click('#createBtn');
  await page.waitForSelector('#recipientCount');
  eq('Campaign Builder received the recipients', await num('#recipientCount'), m);
  check('URL is #builder', page.url().endsWith('#builder'));
  await page.reload();
  await page.waitForSelector('#recipientCount');
  eq('handoff survives reload', await num('#recipientCount'), m);
  await page.click('a[data-page="audience"]');
  await page.waitForFunction(() => document.querySelector('#matchCount').textContent === '56');
  eq('Candidates survive reload', await num('#matchCount'), 56);

  console.log('Layout');
  await page.screenshot({ path: shot('desktop-audience.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  eq('mobile: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  check('mobile: rows stack as cards', (await page.locator('#candTable thead').isHidden()));
  await page.screenshot({ path: shot('mobile-audience.png'), fullPage: true });
  await page.click('a[data-page="builder"]');
  await page.waitForSelector('#recipientCount');
  eq('mobile builder: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: shot('mobile-builder.png'), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });

  console.log('Clear all');
  await page.click('a[data-page="audience"]');
  await page.click('#clearAllBtn');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#matchCount').textContent === '0');
  eq('clear all empties the store', (await stored()).length, 0);
  await page.click('a[data-page="builder"]');
  await page.waitForFunction(() => document.querySelector('#handoff').textContent.includes('No recipients yet'), null, { timeout: 5000 }).catch(() => {});
  check('builder has no recipients after clear', (await text('#handoff')).includes('No recipients yet'));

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
