/* Campaign store in LocalStorage (prototype).

   Interface (a Supabase version must match it; see docs/ARCHITECTURE.md):
     list(): Promise<Campaign[]>          newest change first
     get(id): Promise<Campaign | null>
     save(campaign): Promise<Campaign>    insert or replace by id
     remove(id): Promise<void>

   Each campaign keeps its own recipient snapshot, so clearing or changing Candidates
   never changes a saved campaign. Campaigns saved before Phase 6 get their explicit type when they are
   read (migrateCampaign), and it is stored with the next save. `storage` is injectable for tests. */
import { readList, writeList } from '../storage.js';
import { migrateCampaign, assertOneChannel } from '../../domain/campaign.js';

export const CAMPAIGNS_KEY = 'azislyCampaigns.campaigns.v1';

export function createLocalCampaignStore(storage = globalThis.localStorage, key = CAMPAIGNS_KEY) {
  const read = () => readList(storage, key).list.filter(c => c && typeof c.id === 'string').map(migrateCampaign);
  const write = list => writeList(storage, key, list, 'Browser storage is full. Delete some campaigns or Candidates and try again.');
  return {
    kind: 'local',
    async list() { return read().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))); },
    async get(id) { return read().find(c => c.id === id) || null; },
    async save(campaign) {
      if (!campaign || typeof campaign.id !== 'string') throw new Error('A campaign needs an id.');
      const all = read(), list = all.filter(c => c.id !== campaign.id);
      assertOneChannel(all.find(c => c.id === campaign.id), campaign);
      const copy = JSON.parse(JSON.stringify(campaign));
      write([...list, copy]);
      return copy;
    },
    async remove(id) { write(read().filter(c => c.id !== id)); },
  };
}
