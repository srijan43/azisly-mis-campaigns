/* Campaign store in LocalStorage (prototype).

   Interface (a Supabase version must match it; see docs/ARCHITECTURE.md):
     list(): Promise<Campaign[]>          newest change first
     get(id): Promise<Campaign | null>
     save(campaign): Promise<Campaign>    insert or replace by id
     remove(id): Promise<void>

   Each campaign keeps its own recipient snapshot, so clearing or changing Candidates
   never changes a saved campaign. `storage` is injectable for tests. */
export const CAMPAIGNS_KEY = 'azislyCampaigns.campaigns.v1';

export function createLocalCampaignStore(storage = globalThis.localStorage, key = CAMPAIGNS_KEY) {
  function read() {
    try {
      const v = JSON.parse(storage.getItem(key) || '[]');
      return Array.isArray(v) ? v.filter(c => c && typeof c.id === 'string') : [];
    } catch { return []; }
  }
  function write(list) {
    try { storage.setItem(key, JSON.stringify(list)); }
    catch (e) {
      throw new Error(/quota/i.test(e?.name + e?.message) ? 'Browser storage is full. Delete some campaigns or Candidates and try again.' : 'Could not save to browser storage.');
    }
  }
  return {
    kind: 'local',
    async list() { return read().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))); },
    async get(id) { return read().find(c => c.id === id) || null; },
    async save(campaign) {
      if (!campaign || typeof campaign.id !== 'string') throw new Error('A campaign needs an id.');
      const list = read().filter(c => c.id !== campaign.id);
      const copy = JSON.parse(JSON.stringify(campaign));
      write([...list, copy]);
      return copy;
    },
    async remove(id) { write(read().filter(c => c.id !== id)); },
  };
}
