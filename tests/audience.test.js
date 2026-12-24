import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterCandidates, sortCandidates, facets, paginate, emptyFilters, PAGE_SIZE,
  selectIds, deselectIds, toggleId, selectAllFiltered, selectionState, pruneSelection, resolveRecipients,
} from '../src/domain/audience.js';
import { FICTIONAL_CANDIDATES as ALL } from '../src/data/fictional-candidates.js';

const F = (o = {}) => ({ ...emptyFilters(), ...o });
const count = f => filterCandidates(ALL, F(f)).length;
const manual = (pred) => ALL.filter(pred).length;

test('no filters match every Candidate', () => {
  assert.equal(count({}), 50);
});

test('OR within the Course filter', () => {
  assert.equal(count({ courses: ['BTech', 'MBA'] }), manual(c => c.course === 'BTech' || c.course === 'MBA'));
  assert.ok(count({ courses: ['BTech', 'MBA'] }) > count({ courses: ['BTech'] }));
});

test('OR within the Passing Out Year filter, numbers or strings', () => {
  const want = manual(c => c.passing_year === 2025 || c.passing_year === 2027);
  assert.equal(count({ years: [2025, 2027] }), want);
  assert.equal(count({ years: ['2025', '2027'] }), want);
});

test('AND across Course, Year and search', () => {
  const pred = c => ['BTech', 'BCA'].includes(c.course) && [2025, 2026].includes(c.passing_year);
  assert.equal(count({ courses: ['BTech', 'BCA'], years: [2025, 2026] }), manual(pred));
  const withQ = filterCandidates(ALL, F({ courses: ['BTech', 'BCA'], years: [2025, 2026], q: 'northfield' }));
  assert.ok(withQ.every(c => pred(c) && /northfield/i.test(c.college)));
  assert.equal(count({ courses: ['BTech'], years: [2024] }), 0, 'no BTech 2024 in the data');
});

test('search covers name, Mail ID, phone and college, case-insensitive', () => {
  const a = ALL[0];
  assert.ok(filterCandidates(ALL, F({ q: a.name.toUpperCase() })).some(c => c.id === a.id));
  assert.equal(filterCandidates(ALL, F({ q: a.email })).length, 1);
  assert.equal(filterCandidates(ALL, F({ q: a.phone })).length, 1);
  assert.equal(filterCandidates(ALL, F({ q: '90000 00001' })).length, 1, 'spaced phone');
  assert.equal(count({ q: 'lakeview' }), manual(c => /lakeview/i.test(c.college)));
  assert.equal(count({ q: '   ' }), 50);
  assert.equal(count({ q: 'zzz-no-match' }), 0);
});

test('facets count each option against the other filters', () => {
  const f = facets(ALL, F({ courses: ['BTech'] }));
  const y2025 = f.years.find(y => y.value === 2025).count;
  assert.equal(y2025, manual(c => c.course === 'BTech' && c.passing_year === 2025));
  const btech = f.courses.find(c => c.value === 'BTech').count;
  assert.equal(btech, manual(c => c.course === 'BTech'), 'course counts ignore the course filter itself');
  const g = facets(ALL, F({ years: [2024] }));
  assert.equal(g.courses.find(c => c.value === 'BTech').count, 0, 'options stay listed with 0');
  assert.deepEqual(g.years.map(y => y.value), [...g.years.map(y => y.value)].sort((a, b) => a - b));
});

test('pagination: 25 per page, clamped, with from/to', () => {
  const s = sortCandidates(ALL);
  const p0 = paginate(s, 0), p1 = paginate(s, 1), far = paginate(s, 99);
  assert.equal(PAGE_SIZE, 25);
  assert.deepEqual([p0.rows.length, p0.pages, p0.from, p0.to], [25, 2, 1, 25]);
  assert.deepEqual([p1.rows.length, p1.from, p1.to], [25, 26, 50]);
  assert.equal(far.page, 1);
  assert.deepEqual(paginate([], 0), { rows: [], page: 0, pages: 1, total: 0, from: 0, to: 0 });
  assert.equal(new Set([...p0.rows, ...p1.rows].map(c => c.id)).size, 50, 'no Candidate on two pages');
});

test('sort is newest first and stable', () => {
  const s = sortCandidates(ALL);
  for (let i = 1; i < s.length; i++) assert.ok(s[i - 1].created_at >= s[i].created_at);
});

test('select all filtered covers every page, not just the visible one', () => {
  const f = F({ courses: ['BTech', 'MBA', 'BBA', 'BCA', 'BSc', 'BCom'] });
  const matching = filterCandidates(ALL, f);
  assert.ok(matching.length > PAGE_SIZE, 'needs more than one page');
  const sel = selectAllFiltered(new Set(), ALL, f);
  assert.equal(sel.size, matching.length);
  const page2 = paginate(sortCandidates(matching), 1).rows;
  assert.ok(page2.length && page2.every(c => sel.has(c.id)));
});

test('selection survives filter and page changes, and can be cleared', () => {
  let sel = toggleId(new Set(), ALL[0].id);
  sel = selectIds(sel, [ALL[1].id, ALL[2].id]);
  sel = toggleId(sel, ALL[1].id);
  assert.deepEqual([...sel].sort(), [ALL[0].id, ALL[2].id].sort());
  const otherFilter = filterCandidates(ALL, F({ courses: [ALL[49].course] }));
  sel = selectIds(sel, otherFilter.map(c => c.id));
  assert.ok(sel.has(ALL[0].id), 'earlier picks are kept');
  assert.equal(deselectIds(sel, [...sel]).size, 0);
});

test('selectionState for the header checkbox', () => {
  const ids = ALL.slice(0, 3).map(c => c.id);
  assert.equal(selectionState(new Set(), ids), 'none');
  assert.equal(selectionState(new Set([ids[0]]), ids), 'some');
  assert.equal(selectionState(new Set(ids), ids), 'all');
});

test('pruneSelection drops ids that no longer exist', () => {
  assert.deepEqual([...pruneSelection(new Set([ALL[0].id, 'gone']), ALL)], [ALL[0].id]);
});

test('resolveRecipients prevents duplicate recipients by Mail ID and phone', () => {
  const a = ALL[0];
  const list = [a, { ...a, id: 'copy-email', email: ` ${a.email.toUpperCase()} `, phone: '9111111111' },
    { ...ALL[1], id: 'copy-phone', email: 'other@example.com', phone: a.phone }, ALL[1], { ...ALL[2], id: 'no-mail', email: '' }];
  const { recipients, skipped } = resolveRecipients(list, list.map(c => c.id));
  assert.deepEqual(recipients.map(c => c.id), [a.id, ALL[1].id]);
  assert.deepEqual(skipped.map(s => s.reason), ['Same Mail ID as another recipient', 'Same phone as another recipient', 'No Mail ID']);
  assert.equal(resolveRecipients(ALL, new Set(ALL.map(c => c.id))).recipients.length, 50);
});
