/* Signature list in LocalStorage. It starts with DEFAULT_SIGNATURES; a list emptied on purpose stays empty. */
import { readList, writeList } from './storage.js';
import { DEFAULT_SIGNATURES, SIG_LIMITS, checkSignature } from '../domain/signatures.js';

export const SIGNATURES_KEY = 'azislyCampaigns.signatures.v1';

export function createSignatureStore(storage = globalThis.localStorage) {
  const list = () => (storage.getItem(SIGNATURES_KEY) == null ? DEFAULT_SIGNATURES
    : readList(storage, SIGNATURES_KEY).list.filter(s => s && ['id', 'name', 'text'].every(k => typeof s[k] === 'string')));
  const write = l => writeList(storage, SIGNATURES_KEY, l, 'Browser storage is full, so the signature was not saved.');
  return {
    list,
    get: id => list().find(s => s.id === id) || null,
    /** Adds or replaces by id. Throws with the reason when it is not valid. */
    save(input) {
      const all = list(), s = checkSignature(input, all), i = all.findIndex(x => x.id === s.id);
      if (i < 0 && all.length >= SIG_LIMITS.count) throw new Error(`At most ${SIG_LIMITS.count} signatures can be saved.`);
      write(i < 0 ? [...all, s] : all.map(x => (x.id === s.id ? s : x)));
      return s;
    },
    remove(id) { write(list().filter(s => s.id !== id)); },
  };
}
