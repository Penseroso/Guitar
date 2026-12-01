export interface LibraryEntry {
    id: string;
    name: string;
    updatedAt: number;
    revision: number;
}

export class LibraryConflictError extends Error {
    constructor() {
        super('This saved project changed or was deleted in another tab.');
        this.name = 'LibraryConflictError';
    }
}

const DATABASE = 'the-modus-tab-library';
const ENTRIES = 'entries';
const CONTENTS = 'contents';

function openLibrary(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        if (!globalThis.indexedDB) throw new Error('Browser storage is unavailable.');
        const request = globalThis.indexedDB.open(DATABASE, 1);
        let blocked = false;
        request.onblocked = () => {
            blocked = true;
            reject(new Error('Close other THE MODUS tabs and reopen the library.'));
        };
        request.onupgradeneeded = () => {
            if (blocked) { request.transaction?.abort(); return; }
            request.result.createObjectStore(ENTRIES, { keyPath: 'id' });
            request.result.createObjectStore(CONTENTS);
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            if (blocked) db.close(); else resolve(db);
        };
    });
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function transact<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    let db: IDBDatabase | undefined;
    try {
        db = await openLibrary();
        const tx = db.transaction(stores, mode);
        const committed = new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error ?? new Error('The library operation was interrupted.'));
        });
        const operation = work(tx).catch(error => {
            // Also roll back a synchronous exception after the first write was queued.
            try { tx.abort(); } catch { /* The transaction already ended. */ }
            throw error;
        });
        const [value] = await Promise.all([operation, committed]);
        return value;
    } catch (error) {
        if (error instanceof DOMException) {
            if (error.name === 'QuotaExceededError') throw new Error('Browser storage is full.');
            if (error.name === 'SecurityError' || error.name === 'InvalidStateError') throw new Error('Browser storage is unavailable.');
        }
        throw error;
    } finally { db?.close(); }
}

function checkedName(name: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Enter a project name.');
    return trimmed;
}

// Called inside the same read/write transaction as the write or delete.
async function currentEntry(tx: IDBTransaction, expected: LibraryEntry): Promise<LibraryEntry> {
    const entry: LibraryEntry | undefined = await resultOf(tx.objectStore(ENTRIES).get(expected.id));
    if (!entry || entry.revision !== expected.revision) throw new LibraryConflictError();
    return entry;
}

export function listLibraryProjects(): Promise<LibraryEntry[]> {
    return transact([ENTRIES], 'readonly', async tx => {
        const entries: LibraryEntry[] = await resultOf(tx.objectStore(ENTRIES).getAll());
        return entries.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    });
}

export function readLibraryProject(id: string): Promise<{ entry: LibraryEntry; text: string }> {
    return transact([ENTRIES, CONTENTS], 'readonly', async tx => {
        const [entry, text] = await Promise.all([
            resultOf(tx.objectStore(ENTRIES).get(id)),
            resultOf(tx.objectStore(CONTENTS).get(id)),
        ]);
        if (!entry) throw new Error('This project is no longer in the library.');
        if (typeof text !== 'string') throw new Error('The saved project could not be read.');
        return { entry, text };
    });
}

export async function saveLibraryProject(name: string, text: string, expected?: LibraryEntry): Promise<LibraryEntry> {
    name = checkedName(name);
    const { MAX_PROJECT_BYTES } = await import('./project');
    if (new TextEncoder().encode(text).length > MAX_PROJECT_BYTES) throw new Error('The project exceeds the 8 MB file limit.');
    return transact([ENTRIES, CONTENTS], 'readwrite', async tx => {
        const previous = expected && await currentEntry(tx, expected);
        const entry = {
            id: previous?.id ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
            name, updatedAt: Date.now(), revision: (previous?.revision ?? 0) + 1,
        };
        const entries = tx.objectStore(ENTRIES);
        await resultOf(previous ? entries.put(entry) : entries.add(entry));
        await resultOf(tx.objectStore(CONTENTS).put(text, entry.id));
        return entry;
    });
}

export async function renameLibraryProject(expected: LibraryEntry, name: string): Promise<LibraryEntry> {
    name = checkedName(name);
    return transact([ENTRIES], 'readwrite', async tx => {
        const previous = await currentEntry(tx, expected);
        const entry = { ...previous, name, updatedAt: Date.now(), revision: previous.revision + 1 };
        await resultOf(tx.objectStore(ENTRIES).put(entry));
        return entry;
    });
}

export function deleteLibraryProject(expected: LibraryEntry): Promise<void> {
    return transact([ENTRIES, CONTENTS], 'readwrite', async tx => {
        await currentEntry(tx, expected);
        await resultOf(tx.objectStore(ENTRIES).delete(expected.id));
        await resultOf(tx.objectStore(CONTENTS).delete(expected.id));
    });
}
