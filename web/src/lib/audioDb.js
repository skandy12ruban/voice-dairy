// Audio and photo blobs live in IndexedDB; memory metadata lives in localStorage (see store.ts).
const DB = 'voice-diary-audio';
const STORE = 'blobs';
let dbp = null;
function open() {
    return (dbp ??= new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { dbp = null; reject(req.error); };
    }));
}
async function run(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
export const putAudio = (id, blob) => run('readwrite', (s) => s.put(blob, id));
export const getAudio = (id) => run('readonly', (s) => s.get(id));
export const deleteAudio = (id) => run('readwrite', (s) => s.delete(id));
export const clearAudio = () => run('readwrite', (s) => s.clear());
