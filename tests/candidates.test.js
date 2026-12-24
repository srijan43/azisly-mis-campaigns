import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FICTIONAL_CANDIDATES as DATA } from '../src/data/fictional-candidates.js';
import { CANDIDATE_FIELDS, COURSES, candidateProblems, recipientKey } from '../src/domain/candidate.js';
import { createFixtureSource } from '../src/services/candidates/index.js';

test('there are exactly 50 fictional candidates', () => {
  assert.equal(DATA.length, 50);
});

test('every record has exactly the MIS candidate fields', () => {
  for (const c of DATA) assert.deepEqual(Object.keys(c).sort(), [...CANDIDATE_FIELDS].sort(), c.name);
});

test('every record passes the MIS database constraints', () => {
  for (const c of DATA) assert.deepEqual(candidateProblems(c), [], `${c.name}: ${candidateProblems(c)}`);
});

test('every email is on the reserved example.com domain, so no real person can receive it', () => {
  for (const c of DATA) assert.match(c.email, /@example\.com$/, c.email);
});

test('ids, phones and emails are unique, like the MIS unique constraints', () => {
  for (const f of ['id', 'phone', 'email']) assert.equal(new Set(DATA.map(c => c[f])).size, 50, f);
});

test('data covers several courses and years, and some blank colleges', () => {
  assert.ok(new Set(DATA.map(c => c.course)).size >= 8);
  assert.ok(new Set(DATA.map(c => c.passing_year)).size >= 3);
  assert.ok(DATA.some(c => !c.college), 'needs a blank college to test empty variables');
  for (const c of DATA) assert.ok(Object.hasOwn(COURSES, c.course));
});

test('candidateProblems catches each broken MIS rule', () => {
  const ok = DATA[0];
  assert.deepEqual(candidateProblems(ok), []);
  assert.equal(candidateProblems({ ...ok, name: 'A' }).length, 1);
  assert.equal(candidateProblems({ ...ok, phone: '5000000001' }).length, 1);
  assert.equal(candidateProblems({ ...ok, phone: '+919000000001' }).length, 1);
  assert.equal(candidateProblems({ ...ok, email: 'Upper@Example.com' }).length, 1);
  assert.equal(candidateProblems({ ...ok, email: 'no-at-sign' }).length, 1);
  assert.equal(candidateProblems({ ...ok, course: 'MCA' }).length, 1);
  assert.equal(candidateProblems({ ...ok, passing_year: 1999 }).length, 1);
  assert.equal(candidateProblems({ ...ok, linkedin: 'https://example.com/x' }).length, 1);
  assert.deepEqual(candidateProblems(null), ['Candidate is not an object']);
});

test('recipientKey trims and lowercases the email', () => {
  assert.equal(recipientKey({ email: '  Aarav.Sharma@Example.com ' }), 'aarav.sharma@example.com');
  assert.equal(recipientKey({}), '');
});

test('fixture source returns copies of all 50 records', async () => {
  const src = createFixtureSource();
  const a = await src.listAll();
  assert.equal(a.length, 50);
  a[0].name = 'changed';
  assert.notEqual((await src.listAll())[0].name, 'changed');
});
