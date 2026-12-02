// Uploaded warmups, kept on this phone in IndexedDB so they're there next time.
// Falls back to memory (lost on reload) where storage is refused, like some
// private-browsing modes.

export interface WarmupMeta {
  id: string;
  name: string;
  added: number;
}

interface Row extends WarmupMeta {
  data: ArrayBuffer;
}

const DB_NAME = "vocal-trainer";
const STORE = "warmups";
const memory = new Map<string, Row>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      if (!("indexedDB" in globalThis)) return resolve(null);
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Newest first. */
export async function listWarmups(): Promise<WarmupMeta[]> {
  const db = await openDb();
  let rows: Row[] = [...memory.values()];
  if (db) {
    try {
      rows = rows.concat(await run<Row[]>(db, "readonly", (s) => s.getAll()));
    } catch {
      // fall through with whatever memory holds
    }
  }
  return rows.map(({ id, name, added }) => ({ id, name, added })).sort((a, b) => b.added - a.added);
}

export async function getWarmupData(id: string): Promise<ArrayBuffer> {
  const mem = memory.get(id);
  if (mem) return mem.data;
  const db = await openDb();
  const row = db ? await run<Row | undefined>(db, "readonly", (s) => s.get(id)) : undefined;
  if (!row) throw new Error("That exercise isn't saved on this phone any more.");
  return row.data;
}

/** Save a warmup. Returns its id and whether it will still be here after a reload. */
export async function addWarmup(name: string, data: ArrayBuffer): Promise<{ id: string; saved: boolean }> {
  const row: Row = { id: `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name, added: Date.now(), data };
  const db = await openDb();
  if (db) {
    try {
      await run(db, "readwrite", (s) => s.put(row));
      return { id: row.id, saved: true };
    } catch {
      // storage full or refused: keep it for this visit
    }
  }
  memory.set(row.id, row);
  return { id: row.id, saved: false };
}

export async function removeWarmup(id: string): Promise<void> {
  memory.delete(id);
  const db = await openDb();
  if (db) await run(db, "readwrite", (s) => s.delete(id));
}
