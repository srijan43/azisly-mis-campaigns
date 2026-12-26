/* Browser tests (Playwright): builds are served with `vite preview`, then the Audience flow is
   clicked through on desktop and phone sizes. Run with: npm run test:e2e
   Uses only fictional data. Screenshots go to test-results/ (not committed). */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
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
// --bypass-lock: both browser test files serve the same finished build at once, on their own ports.
const server = spawn(process.execPath, [viteBin, 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore' });
async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL_)).ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('preview server did not start');
}

function sheetFile(name, aoa, sheet) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheet);
  return { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' })) };
}

function sampleFile(name = 'sample-upload.xlsx', aoa = SAMPLE_IMPORT_AOA) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Template');
  return { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' })) };
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const text = s => page.textContent(s).then(t => t.trim());
  const num = async s => Number((await text(s)).replace(/[^\d]/g, ''));
  const rows = () => page.locator('#candTable tbody tr').count();
  const openMs = async id => { await page.click(`[data-ms="${id}"]`); };
  const pick = async (id, v) => { await page.check(`[data-ms-opt="${id}"][value="${v}"]`); };
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('azislyCampaigns.candidates.v1') || '[]'));
  const camps = () => page.evaluate(() => JSON.parse(localStorage.getItem('azislyCampaigns.campaigns.v1') || '[]'));
  const frameHtml = () => page.evaluate(() => document.querySelector('#pvFrame').contentDocument?.body?.innerHTML || '');
  const frameText = () => page.evaluate(() => document.querySelector('#pvFrame').contentDocument?.body?.innerText || '');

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

  console.log('Handoff to the Campaign builder');
  await page.click('#createBtn');
  await page.waitForFunction(() => location.hash.startsWith('#builder/') && !document.querySelector('#bEdit').hidden);
  eq('a new campaign opens with the selected recipients', await num('#recipientCount'), m);
  eq('new campaign is a Draft', await text('#cStatus'), 'Draft');
  check('no lock notice on a Draft', !(await page.isVisible('#lockbar')));
  const campId = page.url().split('#builder/')[1];
  check('URL holds the campaign id', !!campId);
  eq('one campaign saved', (await camps()).length, 1);
  eq('snapshot saved with the campaign', (await camps())[0].recipients.length, m);
  await page.reload();
  await page.waitForSelector('#bEdit:not([hidden])');
  eq('campaign survives reload', await num('#recipientCount'), m);
  await page.click('a[data-page="audience"]');
  await page.waitForFunction(() => document.querySelector('#matchCount').textContent === '56');
  eq('Candidates survive reload', await num('#matchCount'), 56);

  console.log('Campaign builder: templates, editing, personalisation');
  await page.goto(`${URL_}#builder/${campId}`);
  await page.waitForSelector('#bEdit:not([hidden])');
  const recips = (await camps())[0].recipients;
  check('empty body shows a hint in the preview', (await frameText()).includes('The email body is empty'));
  await page.click('[data-tpl="programme-introduction"]');
  await page.waitForFunction(() => document.querySelector('#cSubject').value.length > 0);
  eq('template fills the subject', await page.inputValue('#cSubject'), '{{Name}}, an introduction to Azisly for {{Course}} students');
  check('template marked as loaded', (await text('[data-tpl="programme-introduction"]')).includes('Loaded'));
  await page.waitForTimeout(250);
  eq('preview subject is personalised', await text('#pvSubject'), `${recips[0].name}, an introduction to Azisly for ${recips[0].course} students`);
  check('preview body is personalised', (await frameText()).includes(`Hi ${recips[0].name},`) && (await frameText()).includes(`${recips[0].course} students graduating in ${recips[0].passing_year}`));
  eq('preview To line', await text('#pvTo'), `${recips[0].name} <${recips[0].email}>`);
  await page.click('#pvNext');
  eq('navigate to the next recipient', await text('#pvPos'), `2 of ${m}`);
  check('preview follows the recipient', (await text('#pvSubject')).startsWith(recips[1].name));
  await page.click('#pvPrev');
  eq('navigate back', await text('#pvPos'), `1 of ${m}`);

  await page.fill('#cName', 'December outreach');
  await page.focus('#cSubject');
  await page.keyboard.press('End');
  await page.keyboard.type(' –');
  await page.click('[data-var="Passing Year"]');
  check('variable inserted into the subject at the cursor', (await page.inputValue('#cSubject')).endsWith('students –{{Passing Year}}'));
  await page.evaluate(() => { const b = document.querySelector('#cBody'); b.focus(); const r = document.createRange(); r.selectNodeContents(b); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await page.keyboard.type('Extra line for ');
  await page.click('[data-var="Name"]');
  await page.waitForTimeout(900);
  const saved1 = (await camps())[0];
  check('edited template body autosaved', saved1.bodyHtml.includes('Extra line for {{Name}}'));
  eq('name autosaved', saved1.name, 'December outreach');
  check('edited subject autosaved', saved1.subject.endsWith('{{Passing Year}}'));
  check('preview shows the edit, personalised', (await frameText()).includes(`Extra line for ${recips[0].name}`));

  await page.click('#cBody');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' {{name}}');
  await page.waitForTimeout(300);
  await page.click('[data-tab="review"]');
  check('unsupported variable is an error', await page.locator('[data-check="variables"].error').count() === 1);
  check('suggestion offered', (await text('[data-check="variables"]')).includes('did you mean {{Name}}'));
  check('Mark as Ready disabled with errors', await page.isDisabled('#markReady'));
  check('unsupported variable flagged in preview', (await frameHtml()).includes('<mark class="bad">{{name}}</mark>'));
  await page.click('[data-tab="content"]');
  await page.click('#cBody');
  await page.keyboard.press('Control+End');
  for (let i = 0; i < 9; i++) await page.keyboard.press('Backspace');
  await page.waitForTimeout(300);
  await page.click('[data-tab="review"]');
  check('error cleared after fixing the variable', await page.locator('[data-check="variables"].ok').count() === 1);

  console.log('Missing values and fallbacks');
  const blankIdx = recips.findIndex(r => !r.college);
  check('there is a recipient without College', blankIdx >= 0);
  await page.click('[data-tab="recipients"]');
  await page.fill('#rcSearch', recips[blankIdx].email);
  await page.click('[data-rc-pv]');
  eq('preview jumps to the chosen recipient', await text('#pvPos'), `${blankIdx + 1} of ${m}`);
  await page.waitForFunction(() => document.querySelector('#pvFrame').contentDocument?.body?.innerHTML.includes('class="fb"'), null, { timeout: 5000 }).catch(() => {});
  check('missing College shows the fallback', (await frameHtml()).includes('<mark class="fb" title="{{College}}">your college</mark>'));
  check('preview explains the fallback', (await text('#pvNote')).includes('has no College'));
  await page.click('[data-tab="content"]');
  await page.fill('#fbCollege', '');
  await page.waitForTimeout(300);
  check('without fallback the value is flagged as missing', (await frameHtml()).includes('<mark class="miss"'));
  await page.click('#pvMarks');
  await page.waitForFunction(() => { const b = document.querySelector('#pvFrame').contentDocument?.body; return b && !b.innerHTML.includes('<mark') && /learn at\s+into/.test(b.innerText); }, null, { timeout: 5000 }).catch(() => {});
  check('with highlights off, missing College is blank', !(await frameText()).includes('{{College}}') && /learn at\s+into/.test(await frameText()));
  await page.click('#pvMarks');
  await page.click('[data-tab="review"]');
  check('missing College is a warning', await page.locator('[data-check="optional-College"].warn').count() === 1);
  check('a warning does not block Ready', !(await page.isDisabled('#markReady')));
  await page.click('[data-tab="content"]');
  await page.fill('#fbCollege', 'your college');

  console.log('Security: pasted HTML');
  await page.evaluate(() => {
    const b = document.querySelector('#cBody');
    b.focus();
    const r = document.createRange(); r.selectNodeContents(b); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const dt = new DataTransfer();
    dt.setData('text/html', '<p onclick="window.__xss=1">pasted <b>bold-ok</b><img src=x onerror="window.__xss=2"><script>window.__xss=3</script><a href="javascript:window.__xss=4">bad link</a><iframe src="https://example.com"></iframe></p>');
    b.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(900);
  const edHtml = await page.innerHTML('#cBody');
  check('pasted formatting kept', edHtml.includes('bold-ok'));
  check('pasted script, handlers, iframe and javascript: links removed', !/onerror|onclick|<script|<iframe|<img|javascript:/i.test(edHtml), edHtml.slice(-300));
  check('saved body is clean', !/onerror|onclick|<script|<iframe|<img|javascript:/i.test((await camps())[0].bodyHtml));
  eq('no script ran', await page.evaluate(() => window.__xss), undefined);
  check('preview iframe is sandboxed without scripts', (await page.getAttribute('#pvFrame', 'sandbox')) === 'allow-same-origin');

  console.log('Recipients: remove and restore');
  await page.click('[data-tab="recipients"]');
  await page.fill('#rcSearch', '');
  await page.locator('[data-rc-rm]').first().click();
  eq('remove one recipient', await num('#recipientCount'), m - 1);
  check('removed count shown', (await text('#rcRemoved')).includes('1 recipient removed'));
  await page.click('#rcRestore');
  eq('restore all', await num('#recipientCount'), m);
  await page.locator('[data-rc-rm]').first().click();
  eq('remove again', await num('#recipientCount'), m - 1);
  await page.click('#saveDraft');
  await page.waitForSelector('#toast:not([hidden])');
  check('Save draft confirms', (await text('#toast')).includes('Draft saved'));

  console.log('Draft persistence');
  await page.reload();
  await page.waitForSelector('#bEdit:not([hidden])');
  eq('name restored', await page.inputValue('#cName'), 'December outreach');
  check('subject restored', (await page.inputValue('#cSubject')).endsWith('{{Passing Year}}'));
  check('edited body restored', (await page.innerHTML('#cBody')).includes('Extra line for {{Name}}'));
  eq('recipient removal restored', await num('#recipientCount'), m - 1);
  eq('fallback restored', await page.inputValue('#fbCollege'), 'your college');

  console.log('Review and Ready');
  await page.click('[data-tab="review"]');
  check('checklist has no errors', await page.locator('#rvList li.error').count() === 0, await text('#rvList'));
  check('details show the recipient count', (await text('#rvDetails')).includes(String(m - 1)));
  await page.click('#markReady');
  await page.click('#askYes');
  await page.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Ready');
  eq('campaign is Ready', await text('#cStatus'), 'Ready');
  check('Ready locks the name and subject', await page.$eval('#cName', e => e.readOnly) && await page.$eval('#cSubject', e => e.readOnly));
  eq('Ready locks the body', await page.getAttribute('#cBody', 'contenteditable'), 'false');
  check('Ready disables variables', await page.isDisabled('[data-var="Name"]'));
  check('lock notice shown', await page.isVisible('#lockbar'));
  await page.reload();
  await page.waitForSelector('#bEdit:not([hidden])');
  eq('Ready survives reload', await text('#cStatus'), 'Ready');
  await page.click('#toDraft');
  await page.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Draft');
  eq('back to Draft unlocks', await page.getAttribute('#cBody', 'contenteditable'), 'true');
  check('lock notice hidden again', !(await page.isVisible('#lockbar')));
  check('Save draft visible again', await page.isVisible('#saveDraft'));

  console.log('Campaign list and snapshots');
  await page.click('.back');
  await page.waitForSelector('#bList:not([hidden])');
  check('list shows the draft', (await text('#campTable')).includes('December outreach'));
  await page.click('a[data-page="audience"]');
  await page.click('#clearAllBtn');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#matchCount').textContent === '0');
  eq('clear all empties the Candidate store', (await stored()).length, 0);
  await page.goto(`${URL_}#builder`);
  await page.click(`#campTable a[href="#builder/${campId}"].strong`);
  await page.waitForSelector('#bEdit:not([hidden])');
  eq('draft keeps its recipient snapshot after Candidates are cleared', await num('#recipientCount'), m - 1);

  console.log('Security: Candidate data');
  await page.click('a[data-page="audience"]');
  const evilRows = [SAMPLE_IMPORT_AOA[0], ['Evil Test', '9000000777', 'evil.test@example.com', 'BTech', '2026', '', '', '<img src=x onerror="window.__xss=5"><b>College</b>']];
  await page.setInputFiles('#fileIn', sampleFile('evil.xlsx', evilRows));
  await page.waitForFunction(() => document.querySelector('#summaryTitle').textContent.includes('evil.xlsx'));
  eq('evil row imported as text', await num('#stImported'), 1);
  await page.locator('[data-pick]').first().check();
  await page.click('#createBtn');
  await page.waitForFunction(() => location.hash.startsWith('#builder/') && !document.querySelector('#bEdit').hidden);
  await page.click('[data-tpl="programme-introduction"]');
  await page.waitForTimeout(400);
  check('College HTML shown as text in the preview', (await frameHtml()).includes('&lt;img src=x onerror="window.__xss=5"&gt;') || (await frameHtml()).includes('&lt;img src=x onerror=&quot;window.__xss=5&quot;&gt;'));
  check('no element injected into the preview', await page.evaluate(() => document.querySelector('#pvFrame').contentDocument.querySelectorAll('img').length === 0));
  eq('no script ran from Candidate data', await page.evaluate(() => window.__xss), undefined);
  await page.click('.back');
  await page.waitForSelector('#bList:not([hidden])');
  eq('two campaigns listed', await page.locator('#campTable tbody tr').count(), 2);
  await page.locator('#campTable tbody tr').first().locator('[data-del]').click();
  await page.click('#askYes');
  await page.waitForFunction(() => document.querySelectorAll('#campTable tbody tr').length === 1);
  eq('delete removes the campaign', (await camps()).length, 1);

  console.log('Mergo: export only when Ready');
  await page.goto(`${URL_}#builder/${campId}`);
  await page.waitForSelector('#bEdit:not([hidden])');
  await page.click('[data-tab="mergo"]');
  check('Draft: "mark Ready first" notice', await page.isVisible('#mgNotReady'));
  check('Draft: download disabled', await page.isDisabled('#mgDownload'));
  check('Draft: confirmation disabled', await page.isDisabled('#mgConfirm'));
  check('Draft: test download disabled', await page.isDisabled('#mgTestDownload'));
  await page.click('[data-goto="review"]');
  await page.click('#markReady');
  await page.click('#askYes');
  await page.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Ready');
  await page.click('[data-tab="mergo"]');
  check('Ready: notice gone', !(await page.isVisible('#mgNotReady')));
  const c4 = (await camps()).find(c => c.id === campId);
  const n4 = c4.recipients.length;
  eq('all recipients will be exported', await num('#mgRows'), n4);
  check('export verified against the preview', (await text('#mgVerify')).startsWith('✓ Spreadsheet values match the preview for all'));
  check('download needs the confirmation', await page.isDisabled('#mgDownload'));

  console.log('Mergo: opt-out list');
  const optEmail = c4.recipients[0].email;
  await page.fill('#ooAdd', `${optEmail.toUpperCase()}\nnot-an-email`);
  await page.fill('#ooReason', 'Replied unsubscribe');
  await page.click('#ooAddBtn');
  await page.waitForFunction(n => document.querySelector('#mgRows')?.textContent === String(n), n4 - 1);
  eq('opted-out recipient left out', await num('#mgRows'), n4 - 1);
  eq('left-out count', await num('#mgExcluded'), 1);
  check('reason shown', (await text('#mgSummary')).includes('Opted out'));
  check('preview flags the opted-out recipient', (await text('#pvNote')).includes('is on the opt-out list'));
  check('invalid opt-out address reported', (await text('#ooErr')).includes('not-an-email'));
  check('opt-out listed, lowercased', (await text('#ooTable')).includes(optEmail));

  console.log('Mergo: recipient spreadsheet');
  await page.check('#mgConfirm');
  const [dl1] = await Promise.all([page.waitForEvent('download'), page.click('#mgDownload')]);
  const file1 = shot('export-live.xlsx');
  await dl1.saveAs(file1);
  check('file name', /_mergo_\d{4}-\d\d-\d\d\.xlsx$/.test(dl1.suggestedFilename()), dl1.suggestedFilename());
  const wb1 = XLSX.read(readFileSync(file1), { type: 'buffer' });
  const ws1 = wb1.Sheets[wb1.SheetNames[0]];
  const aoa1 = XLSX.utils.sheet_to_json(ws1, { header: 1, raw: true, defval: '' });
  eq('exact headers', JSON.stringify(aoa1[0]), JSON.stringify(['Email', 'Name', 'Course', 'Passing Year', 'College']));
  eq('row count', aoa1.length - 1, n4 - 1);
  check('opted-out address not in the file', !aoa1.some(r => r[0] === optEmail));
  check('every cell is text, no formulas', Object.entries(ws1).filter(([a]) => a[0] !== '!').every(([, cell]) => cell.t === 's' && !cell.f));
  const byMail = new Map(c4.recipients.map(r => [r.email, r]));
  const fbVal = c4.fallbacks.College;
  check('values match the campaign, with the College fallback', aoa1.slice(1).every(r => {
    const x = byMail.get(r[0]);
    return x && r[1] === x.name && r[2] === x.course && r[3] === String(x.passing_year) && r[4] === (x.college || fbVal);
  }));
  check('a blank College got the fallback', aoa1.slice(1).some(r => !byMail.get(r[0]).college && r[4] === fbVal));
  await page.waitForFunction(() => document.querySelector('#cStatus').textContent === 'Exported');
  eq('campaign is Exported (not Sent)', await text('#cStatus'), 'Exported');
  check('lock notice explains export is not sending', (await text('#lockText')).includes('Exporting is not sending'));
  check('Exported cannot go back to Draft', !(await page.isVisible('#toDraft')));
  check('Exported keeps content locked', await page.$eval('#cSubject', e => e.readOnly));
  check('confirmation resets after download', !(await page.isChecked('#mgConfirm')));

  console.log('Mergo: re-export needs explicit confirmation');
  await page.check('#mgConfirm');
  eq('button warns it is a repeat', await text('#mgDownload'), 'Download again…');
  await page.click('#mgDownload');
  await page.waitForSelector('#askDlg[open]');
  check('re-export warning mentions duplicates', (await text('#askText')).includes('get the email twice'));
  await page.click('#askNo');
  eq('cancelled: still one recipient export', (await camps()).find(c => c.id === campId).exports.filter(e => e.kind === 'live').length, 1);
  await page.check('#mgConfirm');
  await page.click('#mgDownload');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#askYes')]);
  check('confirmed: second file downloaded', !!(await dl2.path()));
  eq('both exports recorded', (await camps()).find(c => c.id === campId).exports.filter(e => e.kind === 'live').length, 2);

  console.log('Mergo: test spreadsheet');
  await page.fill('#mgTestAddr', 'qa1@example.org, qa2@example.org, qa3@example.org, qa4@example.org');
  await page.click('#mgTestDownload');
  check('more than 3 test addresses refused', (await text('#mgTestErr')).includes('at most 3'));
  await page.fill('#mgTestAddr', 'qa1@example.org\nQA2@example.org, qa3@example.org');
  const [dl3] = await Promise.all([page.waitForEvent('download'), page.click('#mgTestDownload')]);
  const file3 = shot('export-test.xlsx');
  await dl3.saveAs(file3);
  check('test file is labelled TEST', dl3.suggestedFilename().startsWith('TEST_'));
  const aoa3 = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(file3), { type: 'buffer' }).Sheets.Test, { header: 1, defval: '' });
  eq('test file holds only the 3 test addresses', JSON.stringify(aoa3.slice(1).map(r => r[0])), JSON.stringify(['qa1@example.org', 'qa2@example.org', 'qa3@example.org']));
  eq('test rows use real recipients\' values', aoa3[1][1], c4.recipients[0].name);
  check('no Candidate address in the test file', !aoa3.slice(1).some(r => byMail.has(r[0])));
  eq('test export does not change the status', await text('#cStatus'), 'Exported');
  check('test summary names the versions', (await text('#mgTestLast')).includes(`qa1@example.org gets ${c4.recipients[0].name}'s version`));

  console.log('Mergo: copy subject and body');
  await page.click('#mgCopySubject');
  eq('subject copied with variables', await page.evaluate(() => navigator.clipboard.readText()), c4.subject);
  await page.click('#mgCopyBody');
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Formatted body copied'));
  const clip = await page.evaluate(async () => { const items = await navigator.clipboard.read(); const it = items[0]; return { types: it.types, html: await (await it.getType('text/html')).text() }; });
  check('body copied as HTML', clip.types.includes('text/html') && clip.html.includes('<p>') && clip.html.includes('{{Name}}'));
  check('copied body is sanitised', !/onerror|<script|javascript:/i.test(clip.html));

  console.log('Mergo: result import');
  // Test fixture only: these status values are invented to check that the app copies them
  // verbatim. They are not presented anywhere as real Mergo output.
  const live = aoa1.slice(1);
  const resAoa = [[...aoa1[0], 'Merge status', 'Merge date'],
    ...live.slice(1).map((r, i) => [...r, i % 2 ? 'FIXTURE STATUS B' : 'FIXTURE STATUS A', '24/12/2026 10:0' + (i % 10)]),
    [...live[1], 'FIXTURE STATUS A', 'dup row'],
    ['stranger@example.org', 'X', 'BTech', '2026', '', 'FIXTURE STATUS A', '']];
  await page.setInputFiles('#mgResultIn', sheetFile('mergo-results.xlsx', resAoa, 'Recipients'));
  await page.waitForSelector('#mgResults .result');
  const resTxt = await text('#mgResults');
  eq('matched rows', await num('#mgResults .mgMatched'), live.length - 1);
  check('Merge status values kept verbatim', resTxt.includes('FIXTURE STATUS A') && resTxt.includes('FIXTURE STATUS B'));
  check('Merge date kept verbatim', (await page.innerHTML('#mgResults')).includes('24/12/2026 10:00'));
  check('missing row flagged', resTxt.includes('1 exported row missing from the file'));
  check('unmatched row flagged', resTxt.includes('1 row not in this export'));
  check('duplicate row flagged', resTxt.includes('1 duplicate row'));
  eq('status is still Exported after results (never "Sent")', await text('#cStatus'), 'Exported');
  const saved4 = (await camps()).find(c => c.id === campId);
  check('results stored on the latest recipient export', !!saved4.exports.filter(e => e.kind === 'live').at(-1).results);
  check('"Sent" appears nowhere as a status', !JSON.stringify(saved4).includes('"status":"Sent"'));
  await page.setInputFiles('#mgResultIn', sheetFile('no-status.xlsx', [aoa1[0], live[0]], 'Recipients'));
  await page.waitForFunction(() => document.querySelector('#mgResultErr')?.textContent.trim(), null, { timeout: 5000 }).catch(() => {});
  check('file without Merge status refused', (await text('#mgResultErr')).includes('No "Merge status" column'));
  await page.setInputFiles('#mgResultIn', sheetFile('test-results.xlsx', [[...aoa3[0], 'Merge status', 'Merge date'], ...aoa3.slice(1).map(r => [...r, 'FIXTURE TEST', ''])], 'Test'));
  await page.waitForFunction(() => document.querySelectorAll('#mgResults .result').length === 2);
  check('test results matched to the test sheet', (await text('#mgResults .result')).startsWith('Test sheet'));

  console.log('Mergo: persistence');
  await page.reload();
  await page.waitForSelector('#bEdit:not([hidden])');
  await page.click('[data-tab="mergo"]');
  eq('Exported survives reload', await text('#cStatus'), 'Exported');
  eq('results survive reload', await page.locator('#mgResults .result').count(), 2);
  eq('opt-out survives reload', await num('#mgRows'), n4 - 1);
  eq('export history lists 2 recipient exports and 1 test', await page.locator('#mgExportTable tbody tr').count(), 3);
  await page.screenshot({ path: shot('desktop-mergo.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  eq('mobile Mergo tab: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: shot('mobile-mergo.png'), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.locator('[data-oo-rm]').first().click();
  await page.click('#askYes');
  await page.waitForFunction(n => document.querySelector('#mgRows')?.textContent === String(n), n4);
  eq('removing the opt-out includes the recipient again', await num('#mgRows'), n4);

  console.log('Layout');
  await page.goto(`${URL_}#builder/${campId}`);
  await page.waitForSelector('#bEdit:not([hidden])');
  await page.screenshot({ path: shot('desktop-builder.png'), fullPage: true });
  const colsDesktop = await page.evaluate(() => getComputedStyle(document.querySelector('.cgrid')).gridTemplateColumns.split(' ').length);
  eq('desktop: two columns (editor and preview)', colsDesktop, 2);
  await page.click('[data-tab="review"]');
  await page.screenshot({ path: shot('desktop-review.png'), fullPage: true });
  await page.click('[data-tab="content"]');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  eq('mobile builder: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  check('mobile: preview frame fits its content', await page.evaluate(() => { const f = document.querySelector('#pvFrame'); return f.offsetHeight >= f.contentDocument.documentElement.scrollHeight - 2; }));
  eq('mobile: one column', await page.evaluate(() => getComputedStyle(document.querySelector('.cgrid')).gridTemplateColumns.split(' ').length), 1);
  await page.screenshot({ path: shot('mobile-builder.png'), fullPage: true });
  await page.click('a[data-page="audience"]');
  await page.click('#seedBtn');
  await page.waitForFunction(() => document.querySelector('#matchCount').textContent !== '1');
  eq('mobile audience: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  check('mobile: rows stack as cards', (await page.locator('#candTable thead').isHidden()));
  await page.screenshot({ path: shot('mobile-audience.png'), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.screenshot({ path: shot('desktop-audience.png'), fullPage: true });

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
