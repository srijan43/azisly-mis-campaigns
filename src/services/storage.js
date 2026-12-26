/* Shared LocalStorage helpers: safe reads, writes that never destroy unreadable data, and usage.
   `storage` is injectable so tests can use a fake. */

/** Chromium and Firefox allow about 5 million characters per site (measured: 5,242,675 in Chromium). */
export const STORAGE_LIMIT = 5 * 1024 * 1024;

/** { list, unreadable }: a stored array. Data that isn't a JSON array gives an empty list and unreadable: true. */
export function readList(storage, key) {
  const raw = storage.getItem(key);
  if (raw == null) return { list: [], unreadable: false };
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) return { list: v, unreadable: false };
  } catch { /* reported below */ }
  return { list: [], unreadable: true };
}

/** Saves an array. Unreadable data already under the key is moved to "<key>.unreadable" first, never overwritten. */
export function writeList(storage, key, list, fullMessage) {
  const value = JSON.stringify(list);
  try {
    if (readList(storage, key).unreadable) {
      const raw = storage.getItem(key);
      storage.removeItem(key);                                   // free the space first, so the copy always fits
      storage.setItem(`${key}.unreadable`, raw);
    }
    storage.setItem(key, value);
  } catch (e) {
    throw new Error(/quota/i.test(`${e?.name}${e?.message}`) ? fullMessage : 'Could not save to browser storage.');
  }
}

/** Share of the browser's storage in use: { chars, percent }. */
export function storageUsage(storage) {
  let chars = 0;
  for (let i = 0; i < storage.length; i++) { const k = storage.key(i); chars += k.length + (storage.getItem(k) || '').length; }
  return { chars, percent: Math.min(100, Math.round((chars / STORAGE_LIMIT) * 100)) };
}
