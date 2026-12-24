import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VARIABLES, token, findTags, syntaxProblems, valueFor, renderText, renderHtml, analyseContent, suggestTag, normaliseTags } from '../src/domain/personalise.js';

const asha = { name: 'Asha Menon', course: 'BTech', passing_year: 2026, college: 'Northfield Institute of Technology' };
const noCollege = { ...asha, college: '' };

test('exactly the four Mergo merge tags are supported', () => {
  assert.deepEqual(VARIABLES.map(v => token(v.tag)), ['{{Name}}', '{{Course}}', '{{Passing Year}}', '{{College}}']);
});

test('renders subject text with every variable', () => {
  const r = renderText('{{Name}} – {{Course}} {{Passing Year}} at {{College}}', asha);
  assert.equal(r.text, 'Asha Menon – BTech 2026 at Northfield Institute of Technology');
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.unsupported, []);
});

test('tags are case- and space-sensitive, like Mergo', () => {
  const r = renderText('{{name}} {{ Name }} {{PassingYear}} {{Passing Out Year}}', asha);
  assert.equal(r.text, '{{name}} {{ Name }} {{PassingYear}} {{Passing Out Year}}', 'left as typed');
  assert.deepEqual(r.unsupported, ['{{name}}', '{{ Name }}', '{{PassingYear}}', '{{Passing Out Year}}']);
});

test('suggests the intended tag', () => {
  assert.equal(suggestTag('name'), 'Name');
  assert.equal(suggestTag(' Name '), 'Name');
  assert.equal(suggestTag('passing_year'), 'Passing Year');
  assert.equal(suggestTag('Passing Out Year'), 'Passing Year');
  assert.equal(suggestTag('first name'), 'Name');
  assert.equal(suggestTag('Phone'), null);
  assert.deepEqual(findTags('{{Phone}} {{college}}').unsupported, [{ raw: '{{Phone}}', suggestion: null }, { raw: '{{college}}', suggestion: 'College' }]);
});

test('missing optional College: blank without fallback, fallback text when set', () => {
  assert.deepEqual(valueFor(noCollege, 'College'), { value: '', missing: true, fallback: false });
  assert.deepEqual(valueFor(noCollege, 'College', { College: 'your college' }), { value: 'your college', missing: true, fallback: true });
  assert.equal(renderText('at {{College}}', noCollege).text, 'at ');
  const r = renderText('at {{College}}', noCollege, { College: 'your college' });
  assert.equal(r.text, 'at your college');
  assert.deepEqual(r.missing, ['College']);
  assert.equal(valueFor({ ...asha, college: '   ' }, 'College').missing, true, 'spaces only count as empty');
});

test('HTML rendering escapes Candidate values (no injection through data)', () => {
  const evil = { ...asha, college: '<img src=x onerror=alert(1)>', name: 'A "B" & C' };
  const r = renderHtml('<p>{{Name}} at {{College}}</p>', evil);
  assert.equal(r.html, '<p>A &quot;B&quot; &amp; C at &lt;img src=x onerror=alert(1)&gt;</p>');
  const m = renderHtml('<p>{{College}}</p>', evil, {}, { mark: true });
  assert.doesNotMatch(m.html, /<img/);
});

test('preview marks: values, fallbacks, missing and unsupported', () => {
  const r = renderHtml('{{Name}} {{College}} {{Phone}}', noCollege, { College: 'your college' }, { mark: true });
  assert.match(r.html, /<mark class="v" title="\{\{Name\}\}">Asha Menon<\/mark>/);
  assert.match(r.html, /<mark class="fb"[^>]*>your college<\/mark>/);
  assert.match(r.html, /<mark class="bad">\{\{Phone\}\}<\/mark>/);
  assert.match(renderHtml('{{College}}', noCollege, {}, { mark: true }).html, /<mark class="miss"/);
});

test('syntax problems: unmatched and single braces', () => {
  assert.deepEqual(syntaxProblems('Hi {{Name}}, welcome'), []);
  assert.equal(syntaxProblems('Hi {{Name}').length, 1);
  assert.equal(syntaxProblems('Hi Name}}').length, 1);
  assert.match(syntaxProblems('Hi {Name}')[0], /single braces/);
  assert.match(syntaxProblems('Year {passing year}')[0], /\{\{Passing Year\}\}/);
});

test('analyseContent: used tags, unsupported, split by formatting', () => {
  const a = analyseContent({ subject: 'Hi {{Name}}', bodyHtml: '<p>{{Course}} {{course}}</p><p>{{<b>College</b>}}</p>' });
  assert.deepEqual([...a.used].sort(), ['College', 'Course', 'Name']);
  assert.deepEqual(a.unsupported.map(u => u.raw), ['{{course}}']);
  assert.deepEqual(a.split, ['College']);
});

test('normaliseTags turns &nbsp; inside tags into spaces', () => {
  assert.equal(normaliseTags('<p>{{Passing&nbsp;Year}} and&nbsp;more</p>'), '<p>{{Passing Year}} and&nbsp;more</p>');
  assert.equal(normaliseTags('{{Passing Year}}'), '{{Passing Year}}');
});
