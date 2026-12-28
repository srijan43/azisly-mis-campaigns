/* Signatures and attachments: the rules, the campaign model, the email and the server. No network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SIGNATURES, signatureHtml, checkSignature } from '../src/domain/signatures.js';
import { ATTACH, checkFile, checkList, cleanName, fmtSize } from '../src/domain/attachments.js';
import { createCampaign, updateCampaign, applyTemplate, setSignature, hasSignature, addAttachment, removeAttachment, validateCampaign, backToDraft } from '../src/domain/campaign.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { createSignatureStore, SIGNATURES_KEY } from '../src/services/signatures.js';
import { toMime } from '../server/email/mime.js';
import { createApp } from '../server/app.js';
import { setup, readyCampaign, payload, refused, ALL } from './direct-helpers.js';

const NOW = '2026-12-28T10:00:00.000Z', [eshna, srijan] = DEFAULT_SIGNATURES;
const draft = () => createCampaign({ id: 'c1', now: NOW, candidates: ALL.slice(0, 3) });
const PDF = Buffer.from('%PDF-1.4 brochure'), ZIP = Buffer.from([0x50, 0x4b, 3, 4, 1]), OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const file = (name, data = PDF) => ({ name, data: data.toString('base64') });

test('signature: replaces the sign-off of every template, switches, and gives it back', () => {
  for (const t of TEMPLATES) {
    const c = applyTemplate(draft(), t, NOW), a = setSignature(c, eshna, NOW), b = setSignature(a, srijan, NOW);
    assert.ok(a.bodyHtml.includes('<p>Best regards,<br>Eshna<br>Azisly</p><p><i>You are receiving'), t.id);
    assert.ok(!/Team<\/p>/.test(a.bodyHtml));
    assert.ok(b.bodyHtml.includes('Srijan Tiwari') && !b.bodyHtml.includes('Eshna'));
    assert.equal(b.bodyHtml.split('Best regards').length, 2);
    const none = setSignature(b, null, NOW);
    assert.equal(none.bodyHtml, c.bodyHtml);
    assert.equal(hasSignature(none), false);
  }
});

test('signature: goes to the end of an own text, and a hand-edited one is never deleted', () => {
  const c = setSignature(updateCampaign(draft(), { bodyHtml: '<p>Hello</p>' }, NOW), eshna, NOW);
  assert.equal(c.bodyHtml, '<p>Hello</p><p>Best regards,<br>Eshna<br>Azisly</p>');
  assert.equal(setSignature(c, null, NOW).bodyHtml, '<p>Hello</p>');
  const edited = updateCampaign(c, { bodyHtml: c.bodyHtml.replace('Eshna', 'Eshna R') }, NOW);
  assert.equal(hasSignature(edited), false);
  assert.ok(setSignature(edited, srijan, NOW).bodyHtml.includes('Eshna R'));
  assert.throws(() => setSignature(readyCampaign(), eshna, NOW), /Ready/);
});

test('signature: text is never treated as HTML', () => {
  assert.equal(signatureHtml('A & "B"\r\n<img src=x>\n\n\nC'), '<p>A &amp; "B"<br>&lt;img src=x&gt;</p><p>C</p>');
  const again = updateCampaign(draft(), { bodyHtml: signatureHtml("O'Neil & Co <x>") }, NOW).bodyHtml;
  assert.equal(again, signatureHtml("O'Neil & Co <x>"));
});

test('signature list: starts with Eshna and Srijan, keeps changes, and can be emptied', () => {
  const m = new Map(), storage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const s = createSignatureStore(storage);
  assert.deepEqual(s.list().map(x => x.name), ['Eshna', 'Srijan']);
  s.save({ ...eshna, text: 'New' }); s.save({ id: 'm', name: ' Meera ', text: 'Hi' });
  assert.deepEqual(s.list().map(x => [x.name, x.text === 'New']), [['Eshna', true], ['Srijan', false], ['Meera', false]]);
  assert.throws(() => s.save({ id: 'n', name: 'meera', text: 'x' }), /already/);
  for (const bad of [{ name: '', text: 'x' }, { name: 'x', text: ' ' }, { name: 'x', text: 'y'.repeat(1001) }]) assert.throws(() => checkSignature({ id: 'z', ...bad }));
  s.list().forEach(x => s.remove(x.id));
  assert.deepEqual(s.list(), []);
  m.set(SIGNATURES_KEY, 'garbage'); assert.deepEqual(s.list(), []);
});

test('attachments: only real PDF, Word and Excel files within the limits', () => {
  const ok = (name, head) => assert.equal(checkFile({ name, size: 10, head }), '', name);
  ok('a.PDF', PDF); ok('a.docx', ZIP); ok('a.xlsx', ZIP); ok('a.xlsx', OLE); ok('a.doc', OLE); ok('a.xls', OLE);
  for (const [name, head] of [['a.exe', PDF], ['a.xlsm', ZIP], ['a', PDF], ['a.constructor', PDF], ['a.pdf', ZIP], ['a.docx', PDF], ['a.xls', ZIP]]) assert.ok(checkFile({ name, size: 10, head }), name);
  assert.match(checkFile({ name: 'a.pdf', size: 0, head: [] }), /empty/);
  assert.match(checkFile({ name: 'a.pdf', size: ATTACH.total + 1, head: PDF }), /10 MB/);
  const f = (name, size = 1) => ({ name, size });
  assert.equal(checkList([f('a.pdf'), f('b.pdf')]), '');
  assert.match(checkList([f('a.pdf'), f('A.pdf')]), /already/);
  assert.match(checkList([f('a.pdf', ATTACH.total), f('b.pdf')]), /limit/);
  assert.match(checkList(Array.from({ length: 6 }, (_, i) => f(`${i}.pdf`))), /at most 5/);
  assert.equal(cleanName('C:\\x\\..\\Fee"s\r\nBcc: a.pdf'), 'Fee_sBcc_ a.pdf');
  assert.equal(cleanName('annual\u202efdp.exe'), 'annualfdp.exe');   // would look like annualexe.pdf
  assert.equal(cleanName(`${'é'.repeat(200)}.pdf`).length, 100);
  assert.deepEqual([fmtSize(10), fmtSize(1536), fmtSize(1.5 * 1024 * 1024), fmtSize(ATTACH.total)], ['1 KB', '2 KB', '1.5 MB', '10 MB']);
});

test('attachments: part of the draft, locked with it, and on the checklist', () => {
  let c = addAttachment(draft(), { id: 'f1', name: 'a.pdf', size: 2048, extra: 'x' }, NOW);
  assert.deepEqual(c.attachments, [{ id: 'f1', name: 'a.pdf', size: 2048 }]);
  assert.throws(() => addAttachment(c, { id: 'f2', name: 'a.pdf', size: 1 }, NOW), /already/);
  assert.equal(validateCampaign(c).items.find(i => i.id === 'attachments').detail, 'a.pdf (2 KB)');
  assert.equal(validateCampaign(draft()).items.some(i => i.id === 'attachments'), false);
  c = removeAttachment(c, 'f1', NOW);
  assert.deepEqual(c.attachments, []);
  assert.throws(() => addAttachment(readyCampaign(), { id: 'f', name: 'a.pdf', size: 1 }, NOW), /Ready/);
  assert.ok(addAttachment(backToDraft(readyCampaign(), NOW), { id: 'f', name: 'a.pdf', size: 1 }, NOW));
});

test('attachments: a correct message, and an unchanged one without files', () => {
  const email = { from: 'Azisly <a@azisly.internal>', to: 'b@mail.internal', subject: 'Hi', html: '<p>x</p>', text: 'x', key: 'k', headers: {} };
  assert.ok(!toMime(email).includes('multipart/mixed'));
  const raw = toMime({ ...email, attachments: [{ name: "Gebühr (1)'.pdf", data: PDF }, { name: '漢'.repeat(96) + '.xlsx', data: Buffer.alloc(500, 7) }] });
  const outer = /multipart\/mixed; boundary="([^"]+)"/.exec(raw)[1], parts = raw.split(`--${outer}`);
  assert.equal(parts.length, 5);
  assert.match(parts[1], /^\r\nContent-Type: multipart\/alternative/);
  assert.ok(parts[2].includes(`filename="Geb_hr (1)'.pdf"`) && parts[2].includes("filename*=UTF-8''Geb%C3%BChr%20%281%29%27.pdf") && parts[2].includes('Content-Type: application/pdf'));
  assert.deepEqual(Buffer.from(parts[3].split('\r\n\r\n')[1], 'base64'), Buffer.alloc(500, 7));
  assert.equal(parts[4], '--\r\n');
  assert.ok(raw.split('\r\n').every(l => l.length <= 998));
});

test('server: files are checked, covered by the approval, and sent with every email', async () => {
  const got = [], sender = { name: 'stub', simulated: true, async send(e) { got.push(e.attachments); return { providerId: 'x' }; }, async find() { return null; }, async events() { return []; } };
  const t = await setup({ sender }), c = readyCampaign('c1', ALL.slice(0, 2)), submit = attachments => t.service.submit(t.user, 'c1', payload(c, { attachments }));
  for (const bad of ['x', Array(6).fill(file('a.pdf')), [{ name: 'a.pdf' }], [{ name: 'a.pdf', data: '***' }]]) await assert.rejects(submit(bad), refused(400));
  for (const bad of [[file('a.exe')], [file('a.docx')], [file('a.pdf'), file('A.PDF')], [file('a.pdf', Buffer.concat([PDF, Buffer.alloc(ATTACH.total)]))]]) await assert.rejects(submit(bad), refused(422));
  const v = await submit([file('../b.pdf'), file('Fees.xlsx', ZIP)]);
  assert.deepEqual(v.attachments, [{ name: 'b.pdf', size: PDF.length }, { name: 'Fees.xlsx', size: 5 }]);
  const old = v.approvalHash, other = await submit([file('b.pdf', Buffer.from('%PDF-1.4 brochurE')), file('Fees.xlsx', ZIP)]);
  await assert.rejects(t.service.approve(t.user, 'c1', { approvalHash: old, count: 2, confirmed: true }), refused(409));
  await t.service.approve(t.user, 'c1', { approvalHash: other.approvalHash, count: 2, confirmed: true });
  await t.start('c1'); await t.settle('c1');
  assert.deepEqual(got.map(a => a.map(f => [f.name, f.data.toString()])), Array(2).fill([['b.pdf', '%PDF-1.4 brochurE'], ['Fees.xlsx', ZIP.toString()]]));
  await t.service.release(t.user, 'c1');
  assert.deepEqual(await t.repo.listAttachments('c1'), []);
});

test('server: the largest allowed attachments fit through the web request, for admins only', async t => {
  const x = await setup(), who = { user: { ...x.user, isAdmin: true } };
  const app = createApp({ service: x.service, auth: { user: async () => who.user } });
  const s = await new Promise(ok => { const l = app.listen(0, '127.0.0.1', () => ok(l)); });
  t.after(() => { s.close(); s.closeAllConnections(); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const put = () => fetch(`${url}/api/campaigns/c1`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify(payload(readyCampaign(), { attachments: [file('a.pdf', Buffer.concat([PDF, Buffer.alloc(ATTACH.total - PDF.length)]))] })) });
  const r = await put();
  assert.equal(r.status, 200);
  assert.equal((await r.json()).attachments[0].size, ATTACH.total);
  who.user = null;
  assert.equal((await put()).status, 401);
});
