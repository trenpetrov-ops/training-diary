import {
    ACTION_HISTORY_LIMIT,
    closeActionHistoryRedoBranch,
    findCoalescibleActionHistoryEntry,
    mergeCoalescedActionHistoryEntry,
    normalizeActionHistoryEntry,
    sortActionHistoryEntries,
    trimActionHistoryEntries
} from './action-history-model.js';

const DB_NAME = 'training-diary-action-history-v1';
const DB_VERSION = 2;
const STORE_NAME = 'actions';
const META_STORE_NAME = 'meta';
const SNAPSHOT_META_ID = 'state';
const FALLBACK_KEY = 'training-diary-action-history-fallback-v1';
const OPEN_DB_TIMEOUT_MS = 1_500;
const TRANSACTION_TIMEOUT_MS = 1_500;
const FALLBACK_FORMAT_VERSION = 2;
const listeners = new Set();
let dbPromise = null;
let writeChain = Promise.resolve();
let lastSnapshotRevision = 0;
let memoryFallbackSnapshot = { revision: 0, entries: [] };
let memoryFallbackDirty = false;

function emitChange(reason, entry = null) {
    listeners.forEach((listener) => {
        try {
            listener({ reason, entry });
        } catch (error) {
            console.warn('[action-history] listener failed:', error);
        }
    });
}

function compactEntries(entries = []) {
    const grouped = new Map();
    entries.forEach((value) => {
        const entry = normalizeActionHistoryEntry(value);
        if (!entry.id || !entry.ownerUid) return;
        const ownerEntries = grouped.get(entry.ownerUid) || [];
        ownerEntries.push(entry);
        grouped.set(entry.ownerUid, ownerEntries);
    });
    return sortActionHistoryEntries(
        [...grouped.values()].flatMap((ownerEntries) => (
            trimActionHistoryEntries(ownerEntries, ACTION_HISTORY_LIMIT).kept
        ))
    );
}

function mergeEntryCollections(...collections) {
    const merged = new Map();
    collections.forEach((entries) => {
        (Array.isArray(entries) ? entries : []).forEach((value) => {
            const entry = normalizeActionHistoryEntry(value);
            if (!entry.id || !entry.ownerUid) return;
            const key = `${entry.ownerUid}\u0000${entry.id}`;
            const current = merged.get(key);
            if (!current || entry.updatedAt >= current.updatedAt) merged.set(key, entry);
        });
    });
    return compactEntries([...merged.values()]);
}

function createSnapshot(value = {}) {
    return {
        revision: Math.max(0, Number(value.revision) || 0),
        entries: compactEntries(value.entries)
    };
}

function entriesMatch(left = [], right = []) {
    return JSON.stringify(compactEntries(left)) === JSON.stringify(compactEntries(right));
}

function readFallbackSnapshot() {
    try {
        const raw = localStorage.getItem(FALLBACK_KEY);
        if (!raw) return createSnapshot(memoryFallbackSnapshot);
        const parsed = JSON.parse(raw);
        const diskSnapshot = createSnapshot(Array.isArray(parsed)
            ? { revision: 0, entries: parsed }
            : parsed);
        if (
            !memoryFallbackDirty
            || diskSnapshot.revision > memoryFallbackSnapshot.revision
            || !memoryFallbackSnapshot.entries.length
        ) {
            memoryFallbackSnapshot = diskSnapshot;
            memoryFallbackDirty = false;
        }
        return createSnapshot(memoryFallbackSnapshot);
    } catch (_) {
        return createSnapshot(memoryFallbackSnapshot);
    }
}

function writeFallbackSnapshot(value) {
    const snapshot = createSnapshot(value);
    memoryFallbackSnapshot = snapshot;
    memoryFallbackDirty = true;
    try {
        localStorage.setItem(FALLBACK_KEY, JSON.stringify({
            version: FALLBACK_FORMAT_VERSION,
            revision: snapshot.revision,
            entries: snapshot.entries
        }));
        memoryFallbackDirty = false;
        return true;
    } catch (_) {
        return false;
    }
}

function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    const pending = new Promise((resolve) => {
        let settled = false;
        let timeoutId = 0;
        const finish = (value) => {
            if (settled) {
                if (value) {
                    try {
                        value.close();
                    } catch (_) {}
                }
                return;
            }
            settled = true;
            globalThis.clearTimeout(timeoutId);
            resolve(value);
        };
        let request;
        try {
            request = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (error) {
            console.warn('[action-history] IndexedDB unavailable:', error);
            finish(null);
            return;
        }
        timeoutId = globalThis.setTimeout(() => {
            console.warn('[action-history] IndexedDB open timed out');
            finish(null);
        }, OPEN_DB_TIMEOUT_MS);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('ownerUid', 'ownerUid', { unique: false });
            }
            if (!db.objectStoreNames.contains(META_STORE_NAME)) {
                db.createObjectStore(META_STORE_NAME, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => {
                try { db.close(); } catch (_) {}
                if (dbPromise === pending) dbPromise = null;
            };
            finish(db);
        };
        request.onerror = () => {
            console.warn('[action-history] IndexedDB unavailable:', request.error);
            finish(null);
        };
        request.onblocked = () => finish(null);
    });
    dbPromise = pending;
    void pending.then((db) => {
        if (!db && dbPromise === pending) dbPromise = null;
    });
    return pending;
}

function discardDb(db) {
    if (dbPromise) dbPromise = null;
    try { db?.close(); } catch (_) {}
}

async function readIndexedSnapshot() {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
        let settled = false;
        let timeoutId = 0;
        let tx;
        let entries = [];
        let revision = 0;
        const finish = (value, options = {}) => {
            if (settled) return;
            settled = true;
            globalThis.clearTimeout(timeoutId);
            if (options.abort === true) {
                try { tx?.abort(); } catch (_) {}
            }
            if (options.discard === true) discardDb(db);
            resolve(value);
        };
        try {
            tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readonly');
            const entriesRequest = tx.objectStore(STORE_NAME).getAll();
            const metaRequest = tx.objectStore(META_STORE_NAME).get(SNAPSHOT_META_ID);
            entriesRequest.onsuccess = () => {
                entries = compactEntries(entriesRequest.result || []);
            };
            metaRequest.onsuccess = () => {
                revision = Math.max(0, Number(metaRequest.result?.revision) || 0);
            };
            entriesRequest.onerror = () => finish(null, { abort: true, discard: true });
            metaRequest.onerror = () => finish(null, { abort: true, discard: true });
            tx.oncomplete = () => finish({ entries, revision });
            tx.onerror = () => finish(null, { discard: true });
            tx.onabort = () => finish(null, { discard: true });
            timeoutId = globalThis.setTimeout(() => {
                console.warn('[action-history] IndexedDB read timed out');
                finish(null, { abort: true, discard: true });
            }, TRANSACTION_TIMEOUT_MS);
        } catch (error) {
            console.warn('[action-history] IndexedDB read unavailable:', error);
            finish(null, { abort: true, discard: true });
        }
    });
}

async function replaceIndexedSnapshot(value) {
    const db = await openDb();
    if (!db) return false;
    const snapshot = createSnapshot(value);
    return new Promise((resolve) => {
        let settled = false;
        let timeoutId = 0;
        let tx;
        const finish = (result, options = {}) => {
            if (settled) return;
            settled = true;
            globalThis.clearTimeout(timeoutId);
            if (options.abort === true) {
                try { tx?.abort(); } catch (_) {}
            }
            if (options.discard === true) discardDb(db);
            resolve(result);
        };
        try {
            tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.clear();
            snapshot.entries.forEach((entry) => store.put(entry));
            tx.objectStore(META_STORE_NAME).put({
                id: SNAPSHOT_META_ID,
                revision: snapshot.revision,
                updatedAt: Date.now()
            });
            tx.oncomplete = () => finish(true);
            tx.onerror = () => finish(false, { discard: true });
            tx.onabort = () => finish(false, { discard: true });
            timeoutId = globalThis.setTimeout(() => {
                console.warn('[action-history] IndexedDB write timed out');
                finish(false, { abort: true, discard: true });
            }, TRANSACTION_TIMEOUT_MS);
        } catch (error) {
            console.warn('[action-history] IndexedDB write unavailable:', error);
            finish(false, { abort: true, discard: true });
        }
    });
}

async function readAllEntries() {
    const fallback = readFallbackSnapshot();
    const indexed = await readIndexedSnapshot();
    if (!indexed) {
        lastSnapshotRevision = Math.max(lastSnapshotRevision, fallback.revision);
        return fallback.entries;
    }

    if (indexed.revision > fallback.revision) {
        const selected = createSnapshot(indexed);
        lastSnapshotRevision = Math.max(lastSnapshotRevision, selected.revision);
        writeFallbackSnapshot(selected);
        return selected.entries;
    }

    if (fallback.revision > indexed.revision) {
        lastSnapshotRevision = Math.max(lastSnapshotRevision, fallback.revision);
        await replaceIndexedSnapshot(fallback);
        return fallback.entries;
    }

    if (entriesMatch(indexed.entries, fallback.entries)) {
        lastSnapshotRevision = Math.max(lastSnapshotRevision, indexed.revision);
        return indexed.entries;
    }

    const recovered = createSnapshot({
        revision: Math.max(1, indexed.revision + 1),
        entries: mergeEntryCollections(indexed.entries, fallback.entries)
    });
    lastSnapshotRevision = Math.max(lastSnapshotRevision, recovered.revision);
    writeFallbackSnapshot(recovered);
    await replaceIndexedSnapshot(recovered);
    return recovered.entries;
}

async function replaceAllEntries(entries) {
    const snapshot = createSnapshot({
        revision: Math.max(1, lastSnapshotRevision + 1),
        entries
    });
    lastSnapshotRevision = snapshot.revision;
    const fallbackPersisted = writeFallbackSnapshot(snapshot);
    const indexedPersisted = await replaceIndexedSnapshot(snapshot);
    return indexedPersisted || fallbackPersisted;
}

function enqueueWrite(operation) {
    const next = writeChain.catch(() => false).then(operation);
    writeChain = next.catch(() => false);
    return next;
}

export async function listActionHistoryEntries(options = {}) {
    await writeChain.catch(() => false);
    const ownerUid = String(options.ownerUid || '').trim();
    const entries = await readAllEntries();
    return sortActionHistoryEntries(entries.filter((entry) => (
        !ownerUid || entry.ownerUid === ownerUid
    )));
}

export function saveActionHistoryEntry(value, options = {}) {
    return enqueueWrite(async () => {
        const incoming = normalizeActionHistoryEntry(value);
        if (!incoming.id || !incoming.ownerUid) {
            throw new Error('action_history_entry_invalid');
        }
        const now = Math.max(0, Number(options.now) || Date.now());
        const allEntries = await readAllEntries();
        const foreignEntries = allEntries.filter((entry) => entry.ownerUid !== incoming.ownerUid);
        let ownerEntries = allEntries.filter((entry) => entry.ownerUid === incoming.ownerUid);
        const coalescible = findCoalescibleActionHistoryEntry(ownerEntries, incoming, now);
        let closedRedoEntries = [];
        let savedEntry;

        if (coalescible) {
            savedEntry = mergeCoalescedActionHistoryEntry(coalescible, incoming, now);
            ownerEntries = ownerEntries.map((entry) => (
                entry.id === coalescible.id ? savedEntry : entry
            ));
        } else {
            const closed = closeActionHistoryRedoBranch(ownerEntries, now);
            ownerEntries = closed.entries;
            closedRedoEntries = closed.changed;
            savedEntry = normalizeActionHistoryEntry({
                ...incoming,
                createdAt: incoming.createdAt || now,
                updatedAt: now
            });
            ownerEntries = ownerEntries.filter((entry) => entry.id !== savedEntry.id);
            ownerEntries.push(savedEntry);
        }

        const trimmed = trimActionHistoryEntries(ownerEntries, ACTION_HISTORY_LIMIT);
        await replaceAllEntries([...foreignEntries, ...trimmed.kept]);
        emitChange(coalescible ? 'coalesced' : 'created', savedEntry);
        return {
            entry: savedEntry,
            coalesced: Boolean(coalescible),
            evictedIds: trimmed.evicted.map((entry) => entry.id),
            closedRedoEntries
        };
    });
}

export function patchActionHistoryEntry(id, patch = {}) {
    return enqueueWrite(async () => {
        const normalizedId = String(id || '').trim();
        const entries = await readAllEntries();
        const current = entries.find((entry) => entry.id === normalizedId);
        if (!current) return null;
        const next = normalizeActionHistoryEntry({
            ...current,
            ...patch,
            id: current.id,
            ownerUid: current.ownerUid,
            updatedAt: Math.max(
                Number(patch.updatedAt) || Date.now(),
                Number(current.updatedAt || 0) + 1
            )
        });
        await replaceAllEntries(entries.map((entry) => entry.id === normalizedId ? next : entry));
        emitChange('updated', next);
        return next;
    });
}

export function mergeActionHistoryEntriesFromServer(ownerUid, serverEntries = []) {
    return enqueueWrite(async () => {
        const uid = String(ownerUid || '').trim();
        if (!uid) return { entries: [], evictedIds: [] };
        const allEntries = await readAllEntries();
        const foreignEntries = allEntries.filter((entry) => entry.ownerUid !== uid);
        const merged = new Map(
            allEntries
                .filter((entry) => entry.ownerUid === uid)
                .map((entry) => [entry.id, normalizeActionHistoryEntry(entry)])
        );
        serverEntries.forEach((value) => {
            const incoming = normalizeActionHistoryEntry({ ...value, ownerUid: uid });
            if (!incoming.id) return;
            const local = merged.get(incoming.id);
            const confirmsPendingSync = Boolean(
                local
                && incoming.updatedAt === local.updatedAt
                && local.syncState !== 'synced'
                && incoming.syncState === 'synced'
            );
            if (!local || incoming.updatedAt > local.updatedAt || confirmsPendingSync) {
                merged.set(incoming.id, incoming);
            }
        });
        const trimmed = trimActionHistoryEntries([...merged.values()], ACTION_HISTORY_LIMIT);
        await replaceAllEntries([...foreignEntries, ...trimmed.kept]);
        emitChange('hydrated');
        return {
            entries: trimmed.kept,
            evictedIds: trimmed.evicted.map((entry) => entry.id)
        };
    });
}

export function subscribeActionHistory(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export async function resetActionHistoryStoreForTests() {
    writeChain = Promise.resolve();
    lastSnapshotRevision = 0;
    memoryFallbackSnapshot = { revision: 0, entries: [] };
    memoryFallbackDirty = false;
    try { localStorage.removeItem(FALLBACK_KEY); } catch (_) {}
    const db = await openDb();
    if (!db) return;
    await replaceIndexedSnapshot({ revision: 0, entries: [] });
}

export async function closeActionHistoryStoreForTests() {
    await writeChain.catch(() => false);
    const db = dbPromise ? await dbPromise.catch(() => null) : null;
    try { db?.close(); } catch (_) {}
    dbPromise = null;
    writeChain = Promise.resolve();
}
