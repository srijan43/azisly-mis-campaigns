import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalCandidateStore, STORAGE_KEY } from '../src/services/candidates/local.js';
import { saveAudienceHandoff, loadAudienceHandoff, clearAudienceHandoff } from '../src/services/handoff.js';
import { FICTIONAL_CANDIDATES } from '../src/data/fictional-candidates.js';

// Minimal LocalStorage stand-in that keeps strings, like the real one.
function fakeStorage({ quota = Infinity } = {}) {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      if (String(v).length > quota) { const e = new Error('exceeded the quota'); e.name = 'QuotaExceededError'; throw e; }
      m.set(k, String(v));
    },
    removeItem: k => m.delete(k),
    _map: m,
  };
}

test('Candidates persist across store instances (a page reload)', async () => {
  const storage = fakeStorage();
  const s1 = createLocalCandidateStore(storage);
  const { added } = await s1.addMany(FICTIONAL_CANDIDATES.slice(0, 10));
  assert.equal(added.length, 10);
  const s2 = createLocalCandidateStore(storage);
  assert.equal(await s2.count(), 10);
  assert.deepEqual(await s2.listAll(), FICTIONAL_CANDIDATES.slice(0, 10));
});

test('duplicate Mail IDs and phones are never stored', async () => {
  const store = createLocalCandidateStore(fakeStorage());
  await store.addMany(FICTIONAL_CANDIDATES.slice(0, 5));
  const a = FICTIONAL_CANDIDATES[0];
  const { added, rejected } = await store.addMany([
    { ...a, id: 'n1', phone: '9111111111', email: a.email.toUpperCase().toLowerCase() },
    { ...a, id: 'n2', email: 'new.one@example.com' },
    { ...a, id: 'n3', phone: '9222222222', email: 'twice@example.com' },
    { ...a, id: 'n4', phone: '9333333333', email: 'twice@example.com' },
  ]);
  assert.deepEqual(added.map(c => c.id), ['n3']);
  assert.deepEqual(rejected.map(r => r.reason), ['Mail ID already stored', 'Phone already stored', 'Mail ID already stored']);
  assert.equal(await store.count(), 6);
});

test('records breaking MIS constraints are rejected', async () => {
  const store = createLocalCandidateStore(fakeStorage());
  const { added, rejected } = await store.addMany([{ ...FICTIONAL_CANDIDATES[0], phone: '123' }]);
  assert.equal(added.length, 0);
  assert.match(rejected[0].reason, /Phone/);
});

test('loading the 50 fictional Candidates twice adds them once', async () => {
  const store = createLocalCandidateStore(fakeStorage());
  assert.equal((await store.addMany(FICTIONAL_CANDIDATES)).added.length, 50);
  assert.equal((await store.addMany(FICTIONAL_CANDIDATES)).added.length, 0);
  assert.equal(await store.count(), 50);
});

test('clear removes everything; unreadable storage starts empty', async () => {
  const storage = fakeStorage();
  const store = createLocalCandidateStore(storage);
  await store.addMany(FICTIONAL_CANDIDATES.slice(0, 3));
  await store.clear();
  assert.equal(await store.count(), 0);
  storage.setItem(STORAGE_KEY, '{not json');
  assert.deepEqual(await store.listAll(), []);
  storage.setItem(STORAGE_KEY, '{"a":1}');
  assert.deepEqual(await store.listAll(), []);
});

test('a full browser storage gives a clear error and saves nothing', async () => {
  const storage = fakeStorage({ quota: 2000 });
  const store = createLocalCandidateStore(storage);
  await assert.rejects(store.addMany(FICTIONAL_CANDIDATES), /Browser storage is full/);
  assert.equal(await store.count(), 0);
});

test('handoff to the Campaign Builder keeps unique ids and survives a reload', () => {
  const storage = fakeStorage();
  assert.equal(loadAudienceHandoff(storage), null);
  saveAudienceHandoff(storage, { candidateIds: ['a', 'b', 'a'], filters: { courses: ['BTech'], years: [], q: '' } });
  const h = loadAudienceHandoff(storage);
  assert.deepEqual(h.candidateIds, ['a', 'b']);
  assert.deepEqual(h.filters.courses, ['BTech']);
  clearAudienceHandoff(storage);
  assert.equal(loadAudienceHandoff(storage), null);
  storage.setItem('azislyCampaigns.pendingAudience.v1', 'garbage');
  assert.equal(loadAudienceHandoff(storage), null);
});
