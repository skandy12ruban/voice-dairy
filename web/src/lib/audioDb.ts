// Audio and photo blobs live in IndexedDB; memory metadata lives in localStorage (see store.ts).
const DB = 'voice-diary-audio';
const STORE = 'blobs';

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  }));
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

export const putAudio = (id: string, blob: Blob) => run<void>('readwrite', (s) => s.put(blob, id));
export const getAudio = (id: string) => run<Blob | undefined>('readonly', (s) => s.get(id));
export const audioIds = () => run<string[]>('readonly', (s) => s.getAllKeys());
export const deleteAudio = (id: string) => run<void>('readwrite', (s) => s.delete(id));
export const clearAudio = () => run<void>('readwrite', (s) => s.clear());
