/* Opt-out (suppression) list in LocalStorage. Addresses on it are left out of every Mergo export.
   Mergo's docs show no way to read its unsubscribes automatically, so the admin adds them here
   (for example, people who replied "unsubscribe").

   Interface (a Supabase version must match it; table email_suppressions in docs/ARCHITECTURE.md):
     list(): Promise<[{ email, reason, at }]>     newest first
     emails(): Promise<Set<string>>               throws when the list can't be read, so exports stop
     add(emails[], reason): Promise<{ added, skipped }>
     remove(email): Promise<void> */
import { readList, writeList } from '../storage.js';

export const OPTOUT_KEY = 'azislyCampaigns.optouts.v1';
const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;
const norm = e => String(e ?? '').trim().toLowerCase();

export function createLocalOptOutStore(storage = globalThis.localStorage, key = OPTOUT_KEY) {
  const valid = list => list.filter(x => x && typeof x.email === 'string');
  const read = () => valid(readList(storage, key).list);
  const write = list => writeList(storage, key, list, 'Browser storage is full, so the opt-out list was not saved. Delete some campaigns or Candidates and try again.');
  return {
    async list() { return read().sort((a, b) => String(b.at).localeCompare(String(a.at))); },
    async emails() {
      const { list, unreadable } = readList(storage, key);
      if (unreadable) throw new Error('The opt-out list in this browser cannot be read, so exports are blocked. Add the opted-out addresses again to start a new list.');
      return new Set(valid(list).map(x => x.email));
    },
    async add(emails, reason = '', at = new Date().toISOString()) {
      const list = read(), have = new Set(list.map(x => x.email));
      const added = [], skipped = [];
      for (const raw of emails) {
        const e = norm(raw);
        if (!e) continue;
        if (!EMAIL_RX.test(e)) skipped.push({ email: e, reason: 'Not a valid email address' });
        else if (have.has(e)) skipped.push({ email: e, reason: 'Already on the list' });
        else { have.add(e); added.push({ email: e, reason: String(reason).slice(0, 120), at }); }
      }
      if (added.length) write([...list, ...added]);
      return { added, skipped };
    },
    async remove(email) { write(read().filter(x => x.email !== norm(email))); },
  };
}
