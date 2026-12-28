/* Attached files in IndexedDB: LocalStorage holds only about 5 MB in all. A campaign keeps just the id, name and
   size of a file; the bytes stay here until the campaign is given to Direct Email. */
const DB = 'azislyCampaigns.files', STORE = 'files';

export function createFileStore(idb = globalThis.indexedDB) {
  let opening = null;
  const open = () => (opening ??= new Promise((ok, no) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }).catch(e => { opening = null; throw e; }));
  async function run(mode, work) {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction(STORE, mode), r = work(t.objectStore(STORE));
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  }
  return {
    async put(id, buffer) {
      try { await run('readwrite', s => s.put(buffer, id)); }
      catch { throw new Error('The browser could not store this file. Free some space or allow site data, and try again.'); }
    },
    /** The bytes (ArrayBuffer), or null. */
    get: async id => (await run('readonly', s => s.get(id))) ?? null,
    async remove(ids) { if (ids.length) await run('readwrite', s => { ids.forEach(id => s.delete(id)); }); },
  };
}

/** Bytes as base64, for the server. */
export const toBase64 = buffer => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] || '');
  r.onerror = () => no(r.error);
  r.readAsDataURL(new Blob([buffer]));
});
