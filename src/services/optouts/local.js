/* Opt-out (suppression) list in LocalStorage. Addresses on it are left out of every Mergo export.
   Mergo's docs show no way to read its unsubscribes automatically, so the admin adds them here
   (for example, people who replied "unsubscribe").

   Interface (a Supabase version must match it; table email_suppressions in docs/ARCHITECTURE.md):
     list(): Promise<[{ email, reason, at }]>     newest first
     emails(): Promise<Set<string>>
     add(emails[], reason): Promise<{ added, skipped }>
     remove(email): Promise<void> */
export const OPTOUT_KEY = 'azislyCampaigns.optouts.v1';
const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;
const norm = e => String(e ?? '').trim().toLowerCase();

export function createLocalOptOutStore(storage = globalThis.localStorage, key = OPTOUT_KEY) {
  function read() {
    try { const v = JSON.parse(storage.getItem(key) || '[]'); return Array.isArray(v) ? v.filter(x => x && typeof x.email === 'string') : []; }
    catch { return []; }
  }
  function write(list) {
    try { storage.setItem(key, JSON.stringify(list)); }
    catch { throw new Error('Could not save the opt-out list to browser storage.'); }
  }
  return {
    async list() { return read().sort((a, b) => String(b.at).localeCompare(String(a.at))); },
    async emails() { return new Set(read().map(x => x.email)); },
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
