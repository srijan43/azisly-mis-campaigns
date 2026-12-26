/* Browser tests, Phase 6: the founder demonstration exactly as in docs/DEMO.md, the safety cases found in
   the final audit, and the layout of every screen at three sizes. Run with: npm run test:e2e
   Only fictional data. "FIXTURE" statuses are test values. */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import * as XLSX from 'xlsx';
import { createCampaign, updateCampaign, applyTemplate, markReady } from '../src/domain/campaign.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const PORT = 4177, URL_ = `http://localhost:${PORT}/`;
const OUT = new URL('../test-results/p6/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const shot = f => fileURLToPath(new URL(f, OUT)), demo = f => fileURLToPath(new URL(`../demo/${f}`, import.meta.url));
const CK = 'azislyCampaigns.campaigns.v1', OK_ = 'azislyCampaigns.optouts.v1';

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { if (ok) { pass++; console.log(`  ✔ ${name}`); } else { fail++; console.log(`  ✖ ${name} ${info}`); } };
const eq = (name, a, b) => check(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const T = '2026-12-20T10:00:00.000Z';
const ready = (id, list = ALL.slice(0, 5)) => markReady(applyTemplate(updateCampaign(createCampaign({ id, now: T, candidates: list }), { name: id }, T), TEMPLATES[0], T), T);
const many = n => Array.from({ length: n }, (_, i) => ({ ...ALL[i % 50], id: `m${i}`, email: `person.${i}@example.com`, phone: String(9100000000 + i) }));

const viteBin = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const server = spawn(process.execPath, [viteBin, 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore' });
let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(URL_)).ok) break; } catch { /* not up yet */ }
    if (i > 60) throw new Error('preview server did not start');
    await new Promise(r => setTimeout(r, 250));
  }
  browser = await chromium.launch();
  const errors = [], outside = new Set();
  async function fresh(seed = {}) {                 // a new browser profile, like an Incognito window
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript(s => { if (location.protocol === 'about:') return; if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } }, seed);
    const page = await ctx.newPage();
    watch(page);
    return { ctx, page, ...tools(page) };
  }
  function watch(page) {
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', r => { const h = new URL(r.url()); if (/^http/.test(h.protocol) && h.hostname !== 'localhost') outside.add(h.hostname); });
  }
  const tools = page => ({
    text: s => page.textContent(s).then(t => t.trim()),
    num: s => page.textContent(s).then(t => Number(t.replace(/[^\d]/g, ''))),
    camps: () => page.evaluate(k => JSON.parse(localStorage.getItem(k) || '[]'), CK),
    openMergo: async id => { await page.goto(`${URL_}#builder/${id}`); await page.waitForSelector('#bEdit:not([hidden])'); await page.click('[data-tab="mergo"]'); await page.waitForFunction(() => document.querySelector('#mgRows')); },
  });

  /** Visible text below WCAG AA contrast (4.5, or 3 for large text). Disabled controls are exempt. */
  const lowContrast = page => page.evaluate(() => {
    const rgb = c => { const v = c.match(/[\d.]+/g).map(Number); return v.length > 3 ? v : [...v, 1]; };
    const over = (t, b) => [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3]));
    const lum = c => { const [r, g, b] = c.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
    const bad = new Set();
    for (const e of document.querySelectorAll('body *')) {
      if (!e.checkVisibility({ visibilityProperty: true }) || e.closest(':disabled') || e.matches('option, script, style')) continue;
      if (![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
      const layers = [];
      for (let p = e; p; p = p.parentElement) { const b = rgb(getComputedStyle(p).backgroundColor); layers.push(b); if (b[3] === 1) break; }
      const bg = layers.reduceRight((acc, l) => over(l, acc), [255, 255, 255]), s = getComputedStyle(e), size = parseFloat(s.fontSize);
      const [x, y] = [lum(over(rgb(s.color), bg)), lum(bg)].sort((a, b) => b - a), ratio = (x + .05) / (y + .05);
      if (ratio < (size >= 24 || (size >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5)) bad.add(`${e.tagName}.${e.className} "${e.textContent.trim().slice(0, 25)}" ${ratio.toFixed(2)}`);
    }
    return [...bad].join('; ');
  });

  console.log('Founder demonstration (docs/DEMO.md)');
  {
    const { ctx, page, text, num, camps, openMergo } = await fresh();
    await page.goto(`${URL_}#history`);
    await page.click('#hDemo');
    await page.waitForSelector('#hTable tbody tr');
    const cards = async () => (await Promise.all(['#ovTotal', '#ovDraft', '#ovExported', '#ovSent'].map(text))).join();
    eq('1. overview: 3 production campaigns, nothing claimed as SENT', await cards(), '3,1,1,0');
    check('1. the test campaign is left out', (await text('#hTests')).startsWith('1 test campaign'));

    await page.click('a[data-page="audience"]');
    await page.setInputFiles('#fileIn', demo('Demo_candidates_upload.xlsx'));
    await page.waitForSelector('#summary:not([hidden])');
    eq('2. upload: 14 read, 6 imported, 6 need fix, 2 duplicates', (await Promise.all(['#stTotal', '#stImported', '#stFix', '#stDup'].map(num))).join(), '14,6,6,2');
    await page.click('[data-ms="course"]'); await page.check('[data-ms-opt="course"][value="BTech"]');
    await page.click('[data-ms="year"]'); await page.check('[data-ms-opt="year"][value="2025"]'); await page.check('[data-ms-opt="year"][value="2026"]');
    await page.keyboard.press('Escape');
    const n = await num('#matchCount');
    check('3. filter BTech 2025 or 2026', n > 3, `(n=${n})`);
    console.log(`    BTech 2025/2026 matches: ${n}`);
    await page.click('#selectAllBtn'); await page.click('#createBtn');
    await page.waitForSelector('#bEdit:not([hidden])');
    eq('3. every match became a recipient', await num('#recipientCount'), n);

    await page.fill('#cName', 'BTech demo campaign');
    await page.click('[data-tpl="programme-introduction"]');
    await page.waitForFunction(() => /an introduction to Azisly/.test(document.querySelector('#pvSubject').textContent));
    check('4. preview is personalised', !(await text('#pvSubject')).includes('{{'));
    eq('4. new campaigns are Production', await page.inputValue('#cType'), 'Production');
    await page.click('[data-tab="review"]'); await page.click('#markReady'); await page.click('#askYes');
    await page.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Ready');

    await page.click('[data-tab="mergo"]');
    eq('5. the opted-out Candidate is left out', await num('#mgRows'), n - 1);
    check('5. with the reason', (await text('#mgSummary')).includes('parth.bose.31@example.com') && (await text('#mgSummary')).includes('Opted out'));
    await page.check('#mgConfirm');
    await page.waitForTimeout(250);
    eq('main button: readable contrast', await lowContrast(page), '');
    await page.hover('#mgDownload');
    await page.waitForTimeout(250);
    eq('main button on hover: readable contrast', await lowContrast(page), '');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#mgDownload')]);
    await dl.saveAs(shot('demo-export.xlsx'));
    const rows = XLSX.utils.sheet_to_json(Object.values(XLSX.read(readFileSync(shot('demo-export.xlsx'))).Sheets)[0]);
    check('5. file has the right rows and no opted-out address', rows.length === n - 1 && !rows.some(r => r.Email === 'parth.bose.31@example.com') && new Set(rows.map(r => r.Email)).size === rows.length);

    await openMergo('demo-live-test');
    check('6. a Test campaign cannot download recipients', await page.isVisible('#mgTestType') && await page.isDisabled('#mgConfirm') && await page.isDisabled('#mgDownload'));
    await page.setInputFiles('#mgResultIn', demo('Mergo_live_test_result_redacted.xlsx'));
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Results imported for the test sheet'));
    eq('6. import: 3 of 3 matched', await num('#mgResults .mgMatched'), 3);
    await page.click('a[data-page="history"]');
    await page.waitForSelector('#hTable tbody tr');
    eq('7. overview after the demo: test results still not counted', await cards(), '4,1,2,0');
    await page.click('tr[data-id="demo-live-test"] .actions a');
    await page.waitForSelector('#hView:not([hidden])');
    check('7. verified result and the Spam finding are shown', (await text('#hvNote')).includes('1 in Spam') && (await text('#hvTestResults')).includes('SENT'));
    check('no real address anywhere in the workspace', JSON.stringify(await page.evaluate(() => ({ ...localStorage }))).match(/[\w.+-]+@[\w.-]+/g).every(e => e.endsWith('@example.com')));
    eq('nothing was marked Sent', (await camps()).filter(c => c.status === 'Sent').length, 0);

    console.log('Layout of every screen');
    const long = (await camps()).find(c => c.name === 'BTech demo campaign').id;
    const screens = [['audience', '#audience', '#candTable tbody tr'], ['campaigns', '#builder', '#campTable tbody tr'], ['builder', '#builder/demo-draft', '#bEdit'], ['management', '#history', '#hTable tbody tr'], ['details', '#history/demo-live-test', '#hView']];
    for (const [w, h, size] of [[1366, 900, 'desktop'], [1024, 768, 'landscape'], [820, 1180, 'tablet'], [390, 844, 'mobile']]) {
      await page.setViewportSize({ width: w, height: h });
      const noScroll = async name => {
        const r = await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, [...document.querySelectorAll('.scroll')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => `${e.querySelector('table')?.id} +${e.scrollWidth - e.clientWidth}px`).join()]);
        check(`${size} ${name}: no sideways scrolling, no hidden columns`, r[0] && !r[1], r[1]);
        const low = await lowContrast(page);
        check(`${size} ${name}: readable contrast`, !low, low);
      };
      for (const [name, hash, ready_] of screens) {
        await page.goto('about:blank');
        await page.goto(URL_ + hash);
        await page.waitForSelector(`${ready_}:visible`);
        await page.waitForTimeout(200);
        await noScroll(name);
        await page.screenshot({ path: shot(`${size}-${name}.png`), fullPage: true });
        if (name !== 'builder') continue;
        for (const tab of ['recipients', 'review']) { await page.click(`[data-tab="${tab}"]`); await noScroll(tab); await page.screenshot({ path: shot(`${size}-${tab}.png`), fullPage: true }); }
        await openMergo(long);
        await noScroll('mergo');
        await page.screenshot({ path: shot(`${size}-mergo.png`), fullPage: true });
      }
    }
    await ctx.close();
  }

  console.log('Campaign type in the builder');
  {
    const { ctx, page, text, camps, openMergo } = await fresh({ [CK]: JSON.stringify([ready('typed')]) });
    await openMergo('typed');
    await page.selectOption('#cType', 'Test');
    await page.waitForSelector('#mgTestType:not([hidden])');
    eq('saved at once', (await camps())[0].type, 'Test');
    check('test spreadsheet still allowed', !(await page.isDisabled('#mgTestDownload')));
    await page.selectOption('#cType', 'Production');
    await page.waitForSelector('#mgTestType', { state: 'hidden' });
    await page.check('#mgConfirm');

    console.log('Double click makes one file and one record');
    let files = 0;
    page.on('download', () => files++);
    await page.evaluate(() => { const b = document.querySelector('#mgDownload'); b.click(); b.click(); });
    await page.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Exported');
    await page.waitForTimeout(500);
    eq('one file', files, 1);
    eq('one record', (await camps())[0].exports.length, 1);
    await page.selectOption('#cType', 'Test');
    await page.waitForSelector('#askDlg[open]');
    check('changing an exported campaign to Test asks first', (await text('#askText')).includes('already downloaded'));
    await page.click('#askNo');
    eq('cancel keeps Production', await page.inputValue('#cType'), 'Production');
    await ctx.close();
  }

  console.log('Opt-out list that cannot be read');
  {
    const { ctx, page, text, num, openMergo } = await fresh({ [CK]: JSON.stringify([ready('oo')]), [OK_]: `[{"email":"${ALL[0].email}"` });
    await openMergo('oo');
    check('exports are blocked with a reason', await page.isDisabled('#mgConfirm') && await page.isDisabled('#mgDownload') && await page.isDisabled('#mgTestDownload') && (await text('#mgOptErr')).includes('exports are blocked'));
    await page.fill('#ooAdd', ALL[0].email);
    await page.click('#ooAddBtn');
    await page.waitForSelector('#mgOptErr', { state: 'hidden' });
    eq('a new list unblocks exports and is applied', await num('#mgRows'), 4);
    check('the unreadable list is kept', (await page.evaluate(k => localStorage.getItem(`${k}.unreadable`), OK_)).startsWith('[{"email"'));
    await page.fill('#mgTestAddr', ALL[0].email);
    await page.click('#mgTestDownload');
    await page.waitForFunction(() => document.querySelector('#mgTestErr').textContent);
    check('an opted-out test address is refused', (await text('#mgTestErr')).includes('On the opt-out list'));
    await ctx.close();
  }

  console.log('Two tabs');
  {
    const { ctx, page, openMergo } = await fresh({ [CK]: JSON.stringify([ready('tabs')]) });
    await openMergo('tabs');
    const p2 = await ctx.newPage(); watch(p2);
    const t2 = tools(p2);
    await t2.openMergo('tabs');
    await page.check('#mgConfirm');
    await Promise.all([page.waitForEvent('download'), page.click('#mgDownload')]);
    await p2.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Exported');
    check('the other tab follows an export at once', true);
    eq('the other tab now warns about a repeat', await t2.text('#mgDownload'), 'Download again…');
    await ctx.close();
  }

  console.log('Full storage');
  {
    const { ctx, page, text, camps, openMergo } = await fresh({ [CK]: JSON.stringify([ready('full')]) });
    await openMergo('full');
    await page.evaluate(() => { let n = 4e6; while (n > 50) { try { localStorage.setItem('filler', (localStorage.getItem('filler') || '') + 'x'.repeat(n)); } catch { n = Math.floor(n / 2); } } });
    let files = 0;
    page.on('download', () => files++);
    await page.check('#mgConfirm');
    await page.click('#mgDownload');
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Browser storage is full'));
    await page.waitForTimeout(400);
    eq('no file without a saved record', files, 0);
    eq('campaign stays Ready on screen', await text('#cStatus'), 'Ready');
    eq('and in storage', (await camps())[0].status, 'Ready');
    await page.click('a[data-page="audience"]');
    await page.waitForFunction(() => /^Browser storage: (99|100)% used\. Delete/.test(document.querySelector('#usage').textContent));
    check('usage warning', true);
    await page.setInputFiles('#fileIn', demo('Demo_candidates_upload.xlsx'));
    await page.waitForSelector('#importErr:not([hidden])');
    check('import reports full storage', (await text('#importErr')).includes('Browser storage is full'));
    await page.setInputFiles('#fileIn', { name: 'huge.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.alloc(11 * 1024 * 1024) });
    await page.waitForFunction(() => document.querySelector('#importErr').textContent.includes('largest file'));
    check('files above 10 MB are refused', true);
    await ctx.close();
  }

  console.log('Scale and page security');
  {
    const { ctx, page, num } = await fresh({ 'azislyCampaigns.candidates.v1': JSON.stringify(many(5000)) });
    let t = Date.now();
    await page.goto(`${URL_}#audience`);
    await page.waitForFunction(() => document.querySelector('#matchCount').textContent === '5,000');
    const load = Date.now() - t;
    t = Date.now();
    await page.click('#selectAllBtn'); await page.click('#createBtn');
    await page.waitForSelector('#bEdit:not([hidden])');
    eq('5,000 recipients in one campaign', await num('#recipientCount'), 5000);
    console.log(`    5,000 Candidates: load ${load} ms, create campaign ${Date.now() - t} ms`);
    check('both within 3 seconds', load < 3000 && Date.now() - t < 3000);
    const before = errors.length;
    const ran = await page.evaluate(async () => {
      const s = document.createElement('script'); s.textContent = 'window.__inline=1'; document.body.append(s);
      document.body.insertAdjacentHTML('beforeend', '<img src="data:," onerror="window.__handler=1">');
      let out = 'blocked'; try { await fetch('https://example.com/'); out = 'allowed'; } catch { /* blocked */ }
      await new Promise(r => setTimeout(r, 200));
      return [window.__inline, window.__handler, out].join();
    });
    eq('CSP blocks inline script, inline handlers and outside requests', ran, ',,blocked');
    errors.splice(before);                                  // the violations above are expected
    await ctx.close();
  }
  eq('only the font hosts are contacted', [...outside].filter(h => !/^fonts\.(googleapis|gstatic)\.com$/.test(h)).join(), '');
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
