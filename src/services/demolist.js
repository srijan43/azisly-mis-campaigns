/* Mail IDs from uploaded spreadsheets, waiting to be added to the server's demo list. The Candidates page works
   without the server, so they wait here until an admin opens the Direct Email tab. */
import { readList, writeList } from './storage.js';
import { MAX_DEMO_RECIPIENTS, isExampleAddress } from '../domain/direct.js';

export const DEMO_KEY = 'azislyCampaigns.demoList.v1';

export function createDemoList(storage = globalThis.localStorage) {
  const list = () => readList(storage, DEMO_KEY).list.filter(e => typeof e === 'string');
  return {
    list,
    /** Returns { found, added }: found counts the usable Mail IDs of the file. Too many: nothing is added. */
    add(emails) {
      const real = [...new Set(emails)].filter(e => e && !isExampleAddress(e)), all = [...new Set([...list(), ...real])];
      const added = real.length > 0 && all.length <= MAX_DEMO_RECIPIENTS;
      if (added) writeList(storage, DEMO_KEY, all, 'Browser storage is full, so the demo list was not saved.');
      return { found: real.length, added };
    },
    clear() { storage.removeItem(DEMO_KEY); },
  };
}
