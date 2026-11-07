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
const STORE_NAME = 'actions';
const FALLBACK_KEY = 'training-diary-action-history-fallback-v1';
const listeners = new Set();
let dbPromise = null;
let writeChain = Promise.resolve();

function emitChange(reason, entry = null) {
    listeners.forEach((listener) => {
        try {
            listener({ reason, entry });
        } catch (error) {
            console.warn('[action-history] listener failed:', error);
        }
    });
}

function readFallback() {
    try {
        const parsed = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
        return Array.isArray(parsed) ? parsed.map(normalizeActionHistoryEntry) : [];
    } catch (_) {
        return [];
    }
}

function writeFallback(entries) {
    try {
        localStorage.setItem(FALLBACK_KEY, JSON.stringify(entries));
        return true;
    } catch (_) {
        return false;
    }
}

function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('ownerUid', 'ownerUid', { unique: false });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
            console.warn('[action-history] IndexedDB unavailable:', request.error);
            resolve(null);
        };
        request.onblocked = () => resolve(null);
    });
    return dbPromise;
}

async function readIndexedEntries() {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const request = tx.objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve(
            (request.result || []).map(normalizeActionHistoryEntry)
        );
        request.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
    });
}

async function replaceIndexedEntries(entries) {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        entries.forEach((entry) => store.put(normalizeActionHistoryEntry(entry)));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
    });
}

async function readAllEntries() {
    const indexed = await readIndexedEntries();
    if (indexed) {
        if (indexed.length) writeFallback(indexed);
        return indexed;
    }
    return readFallback();
}

async function replaceAllEntries(entries) {
    const normalized = entries.map(normalizeActionHistoryEntry);
    const persisted = await replaceIndexedEntries(normalized);
    writeFallback(normalized);
    return persisted;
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
    try { localStorage.removeItem(FALLBACK_KEY); } catch (_) {}
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = resolve;
        tx.onerror = resolve;
        tx.onabort = resolve;
    });
}

export async function closeActionHistoryStoreForTests() {
    await writeChain.catch(() => false);
    const db = dbPromise ? await dbPromise.catch(() => null) : null;
    try { db?.close(); } catch (_) {}
    dbPromise = null;
    writeChain = Promise.resolve();
}
