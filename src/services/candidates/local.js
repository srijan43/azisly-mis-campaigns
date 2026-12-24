/* Candidate store in LocalStorage (prototype). Works like the MIS candidates table:
   Mail ID and phone are unique, and only records that pass the MIS constraints are kept.
   `storage` is injectable (anything with getItem/setItem/removeItem) so tests can use a fake. */
import { candidateProblems } from '../../domain/candidate.js';

export const STORAGE_KEY = 'azislyCampaigns.candidates.v1';

export function createLocalCandidateStore(storage = globalThis.localStorage, key = STORAGE_KEY) {
  function read() {
    try {
      const v = JSON.parse(storage.getItem(key) || '[]');
      return Array.isArray(v) ? v : [];
    } catch { return []; }               // unreadable data: start empty rather than crash
  }
  function write(list) {
    try { storage.setItem(key, JSON.stringify(list)); }
    catch (e) {
      throw new Error(/quota/i.test(e?.name + e?.message)
        ? 'Browser storage is full. Clear some Candidates and try again.'
        : 'Could not save to browser storage.');
    }
  }

  return {
    kind: 'local',
    label: 'Imported Candidates (this browser)',
    async listAll() { return read(); },
    async count() { return read().length; },
    /**
     * Adds records in one save (all or nothing). Skips any record whose Mail ID or phone is already
     * stored or appears earlier in `records`, or that breaks an MIS constraint.
     * Returns { added: Candidate[], rejected: [{ record, reason }] }.
     */
    async addMany(records) {
      const list = read();
      const emails = new Set(list.map(c => String(c.email).toLowerCase())), phones = new Set(list.map(c => String(c.phone)));
      const added = [], rejected = [];
      for (const r of records) {
        const problems = candidateProblems(r);
        const e = String(r.email).toLowerCase(), p = String(r.phone);
        if (problems.length) rejected.push({ record: r, reason: problems.join('; ') });
        else if (emails.has(e)) rejected.push({ record: r, reason: 'Mail ID already stored' });
        else if (phones.has(p)) rejected.push({ record: r, reason: 'Phone already stored' });
        else { emails.add(e); phones.add(p); added.push({ ...r }); }
      }
      if (added.length) write([...list, ...added]);
      return { added, rejected };
    },
    async clear() { storage.removeItem(key); },
  };
}
