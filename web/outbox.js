// Words that have not arrived yet, in IndexedDB: they survive a closed app and an empty battery. An entry is deleted
// as soon as the orchestrator has answered with its turn.

const STORE = "words";

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export class Outbox {
  /** Without a database (a private window) words live only as long as the page. */
  static async open(factory = globalThis.indexedDB) {
    try {
      const request = factory.open("orchestrator", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
      return new Outbox(await done(request));
    } catch { return new Outbox(null); }
  }

  constructor(database) { this.database = database; }

  async store(mode, act) {
    if (!this.database) return undefined;
    try { return await done(act(this.database.transaction(STORE, mode).objectStore(STORE))); } catch { return undefined; }
  }

  async all() { return (await this.store("readonly", (store) => store.getAll())) ?? []; }

  async put(entry) { await this.store("readwrite", (store) => store.put(entry)); }

  async remove(key) { await this.store("readwrite", (store) => store.delete(key)); }
}
