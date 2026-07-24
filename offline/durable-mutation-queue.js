import {
    deleteDoc as commitDeleteDoc,
    deleteField,
    doc,
    increment,
    arrayRemove,
    arrayUnion,
    serverTimestamp,
    setDoc as commitSetDoc,
    Timestamp,
    updateDoc as commitUpdateDoc,
    writeBatch as createWriteBatch
} from 'firebase/firestore';
import {
    createSyncJournalId,
    getDataSyncTitle,
    upsertSyncJournalEntry
} from './sync-journal.js';

const DB_NAME = 'training-diary-durable-mutations-v1';
const STORE_NAME = 'mutations';

const timers = new Map();
const errorHandlers = new Map();
const queueListeners = new Set();
let dbPromise = null;
let activeFirestore = null;
let activeOwnerUid = '';
let revisionCounter = 0;
const TRANSFORM_MARKER = '__tdFirestoreTransform';
const TIMESTAMP_MARKER = '__tdFirestoreTimestamp';

function encodeFirestoreValue(value) {
    if (Array.isArray(value)) {
        return value.map((item) => encodeFirestoreValue(item));
    }
    if (!value || typeof value !== 'object') return value;

    const method = String(value._methodName || '');
    if (method) {
        return {
            [TRANSFORM_MARKER]: method,
            elements: Array.isArray(value._elements)
                ? value._elements.map((item) => encodeFirestoreValue(item))
                : undefined,
            operand: value._operand
        };
    }

    if (
        value instanceof Timestamp
        || (
            value?.constructor?.name === 'Timestamp'
            && Number.isFinite(value.seconds)
            && Number.isFinite(value.nanoseconds)
        )
    ) {
        return {
            [TIMESTAMP_MARKER]: true,
            seconds: Number(value.seconds),
            nanoseconds: Number(value.nanoseconds)
        };
    }

    if (value instanceof Date) return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, encodeFirestoreValue(item)])
    );
}

function decodeFirestoreValue(value) {
    if (Array.isArray(value)) {
        return value.map((item) => decodeFirestoreValue(item));
    }
    if (!value || typeof value !== 'object') return value;

    if (value[TIMESTAMP_MARKER] === true) {
        return new Timestamp(
            Number(value.seconds) || 0,
            Number(value.nanoseconds) || 0
        );
    }

    const method = String(value[TRANSFORM_MARKER] || '');
    if (method === 'deleteField') return deleteField();
    if (method === 'serverTimestamp') return serverTimestamp();
    if (method === 'arrayUnion') {
        return arrayUnion(...(value.elements || []).map((item) => decodeFirestoreValue(item)));
    }
    if (method === 'arrayRemove') {
        return arrayRemove(...(value.elements || []).map((item) => decodeFirestoreValue(item)));
    }
    if (method === 'increment') return increment(Number(value.operand) || 0);

    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, decodeFirestoreValue(item)])
    );
}

function canUseIndexedDb() {
    return typeof indexedDB !== 'undefined';
}

function emitQueueChange(reason = 'changed', record = null) {
    queueListeners.forEach((listener) => {
        try {
            listener({ reason, record });
        } catch (error) {
            console.warn('[durable-mutations] queue listener failed:', error);
        }
    });
}

function syncMutationJournal(record, patch = {}) {
    if (!record?.journalId) return;
    void upsertSyncJournalEntry({
        id: record.journalId,
        ownerUid: record.ownerUid,
        queueKey: record.key,
        kind: 'data',
        title: getDataSyncTitle(record.path, record.operation),
        detail: record.operation === 'batch' ? 'Пакет изменений' : '',
        ...patch
    }).catch((error) => {
        console.warn('[durable-mutations] journal update failed:', error);
    });
}

function wrapRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('durable_mutation_request_failed'));
    });
}

function openDb() {
    if (!canUseIndexedDb()) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
                    store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('durable_mutation_db_failed'));
        }).catch((error) => {
            console.warn('[durable-mutations] IndexedDB unavailable:', error);
            dbPromise = null;
            return null;
        });
    }
    return dbPromise;
}

function extractOwnerUid(path) {
    const match = String(path || '').match(/\/users\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function createRevision() {
    revisionCounter = (revisionCounter + 1) % 1000000;
    return `${Date.now()}-${revisionCounter}`;
}

function mergeMutationData(previous, next) {
    if (
        !previous
        || !next
        || Array.isArray(previous)
        || Array.isArray(next)
        || typeof previous !== 'object'
        || typeof next !== 'object'
        || previous[TRANSFORM_MARKER]
        || next[TRANSFORM_MARKER]
        || previous[TIMESTAMP_MARKER]
        || next[TIMESTAMP_MARKER]
    ) {
        return next;
    }

    const merged = { ...previous };
    Object.entries(next).forEach(([key, value]) => {
        merged[key] = Object.prototype.hasOwnProperty.call(previous, key)
            ? mergeMutationData(previous[key], value)
            : value;
    });
    return merged;
}

function coalesceMutation(previous, next) {
    if (!previous || previous.operation === 'batch' || next.operation === 'batch') return next;
    const samePath = String(previous.path || '') === String(next.path || '');
    if (!samePath) return next;

    if (next.operation === 'delete') {
        return {
            ...next,
            createdAt: previous.createdAt || next.createdAt
        };
    }

    if (
        previous.operation === 'set'
        && next.operation === 'update'
    ) {
        return {
            ...next,
            operation: 'set',
            merge: previous.merge === true,
            data: mergeMutationData(previous.data || {}, next.data || {}),
            createdAt: previous.createdAt || next.createdAt
        };
    }

    if (
        previous.operation === 'update'
        && next.operation === 'update'
    ) {
        return {
            ...next,
            data: mergeMutationData(previous.data || {}, next.data || {}),
            createdAt: previous.createdAt || next.createdAt
        };
    }

    if (
        next.operation === 'set'
        && next.merge === true
        && ['set', 'update'].includes(previous.operation)
    ) {
        return {
            ...next,
            operation: 'set',
            merge: previous.operation === 'set' ? previous.merge === true : true,
            data: mergeMutationData(previous.data || {}, next.data || {}),
            createdAt: previous.createdAt || next.createdAt
        };
    }

    return {
        ...next,
        createdAt: previous.createdAt || next.createdAt
    };
}

async function putMutation(record) {
    const db = await openDb();
    if (!db) return false;
    const tx = db.transaction(STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_NAME).put(record));
    emitQueueChange('upserted', record);
    return true;
}

async function getMutation(key) {
    const db = await openDb();
    if (!db) return null;
    const tx = db.transaction(STORE_NAME, 'readonly');
    return wrapRequest(tx.objectStore(STORE_NAME).get(String(key))).catch(() => null);
}

async function listMutations() {
    const db = await openDb();
    if (!db) return [];
    const tx = db.transaction(STORE_NAME, 'readonly');
    return wrapRequest(tx.objectStore(STORE_NAME).getAll()).catch(() => []);
}

async function deleteMutationIfCurrent(key, revision) {
    const db = await openDb();
    if (!db) return;
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const current = await wrapRequest(store.get(String(key))).catch(() => null);
    if (current?.revision !== revision) return;
    await wrapRequest(store.delete(String(key)));
    emitQueueChange('deleted', current);
}

async function updateMutationAttempt(record, patch = {}) {
    const current = await getMutation(record?.key);
    if (!current || current.revision !== record?.revision) return null;
    const next = {
        ...current,
        ...patch,
        updatedAt: Date.now()
    };
    await putMutation(next);
    return next;
}

async function ensureMutationJournalRecord(record) {
    if (!record || record.journalId) return record;
    const next = {
        ...record,
        journalId: createSyncJournalId('data', record.key),
        status: String(record.status || 'pending'),
        attempts: Number(record.attempts || 0),
        lastAttemptAt: Number(record.lastAttemptAt || 0),
        lastError: String(record.lastError || '')
    };
    await putMutation(next);
    syncMutationJournal(next, {
        status: next.lastError ? 'error' : next.status,
        attempts: next.attempts,
        error: next.lastError
    });
    return next;
}

async function executeMutation(record, firestore = activeFirestore) {
    if (!record?.path || !firestore) return false;
    if (activeOwnerUid && record.ownerUid && record.ownerUid !== activeOwnerUid) return false;

    const attempts = Math.max(0, Number(record.attempts) || 0) + 1;
    await updateMutationAttempt(record, {
        status: 'syncing',
        attempts,
        lastAttemptAt: Date.now(),
        lastError: ''
    });
    syncMutationJournal(record, {
        status: 'syncing',
        attempts,
        error: ''
    });

    try {
        if (record.operation === 'batch') {
            const batch = createWriteBatch(firestore);
            (Array.isArray(record.actions) ? record.actions : []).forEach((action) => {
                const reference = doc(firestore, action.path);
                const actionData = decodeFirestoreValue(action.data || {});
                if (action.operation === 'delete') {
                    batch.delete(reference);
                } else if (action.operation === 'update') {
                    batch.update(reference, actionData);
                } else if (action.merge === true) {
                    batch.set(reference, actionData, { merge: true });
                } else {
                    batch.set(reference, actionData);
                }
            });
            await batch.commit();
        } else if (record.operation === 'update') {
            await commitUpdateDoc(
                doc(firestore, record.path),
                decodeFirestoreValue(record.data || {})
            );
        } else if (record.operation === 'delete') {
            await commitDeleteDoc(doc(firestore, record.path));
        } else if (record.merge === true) {
            await commitSetDoc(
                doc(firestore, record.path),
                decodeFirestoreValue(record.data || {}),
                { merge: true }
            );
        } else {
            await commitSetDoc(
                doc(firestore, record.path),
                decodeFirestoreValue(record.data || {})
            );
        }

        await deleteMutationIfCurrent(record.key, record.revision);
        syncMutationJournal(record, {
            status: 'success',
            attempts,
            error: ''
        });
        return true;
    } catch (error) {
        const message = String(error?.message || error || 'sync_failed').trim();
        await updateMutationAttempt(record, {
            status: 'error',
            attempts,
            lastAttemptAt: Date.now(),
            lastError: message
        });
        syncMutationJournal(record, {
            status: 'error',
            attempts,
            error: message
        });
        throw error;
    }
}

async function executeKey(key) {
    timers.delete(String(key));
    const record = await getMutation(key);
    if (!record) return false;

    try {
        return await executeMutation(record);
    } catch (error) {
        console.error('[durable-mutations] replay failed:', record.key, error);
        errorHandlers.get(record.key)?.(error);
        return false;
    }
}

function armMutation(key, delayMs = 0) {
    const normalizedKey = String(key);
    const existing = timers.get(normalizedKey);
    if (existing) clearTimeout(existing);
    timers.set(normalizedKey, setTimeout(() => {
        void executeKey(normalizedKey);
    }, Math.max(0, Number(delayMs) || 0)));
}

export async function scheduleDurableFirestoreMutation(options = {}) {
    const path = String(options.path || '').trim();
    const logicalKey = String(options.key || path).trim();
    if (!path || !logicalKey) throw new Error('durable_mutation_path_missing');

    activeFirestore = options.firestore || activeFirestore;
    const ownerUid = String(
        options.ownerUid
        || activeOwnerUid
        || extractOwnerUid(path)
        || ''
    ).trim();
    const key = ownerUid ? `${ownerUid}::${logicalKey}` : logicalKey;
    const previousRecord = await getMutation(key);
    const preserveJournal = previousRecord && previousRecord.status !== 'syncing';
    const nextRecord = {
        key,
        revision: createRevision(),
        journalId: preserveJournal
            ? (previousRecord.journalId || createSyncJournalId('data', key))
            : createSyncJournalId('data', key),
        ownerUid,
        operation: ['set', 'update', 'delete'].includes(options.operation)
            ? options.operation
            : 'set',
        path,
        data: options.data === undefined ? null : encodeFirestoreValue(options.data),
        merge: options.merge === true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'pending',
        attempts: preserveJournal ? Number(previousRecord.attempts || 0) : 0,
        lastAttemptAt: preserveJournal ? Number(previousRecord.lastAttemptAt || 0) : 0,
        lastError: ''
    };
    const record = coalesceMutation(previousRecord, nextRecord);

    if (typeof options.onError === 'function') {
        errorHandlers.set(key, options.onError);
    }

    const persisted = await putMutation(record);
    syncMutationJournal(record, {
        status: 'pending',
        attempts: Number(record.attempts || 0),
        error: ''
    });
    if (!persisted) {
        await executeMutation(record, activeFirestore);
        return { persisted: false, key, revision: record.revision };
    }

    armMutation(key, options.delayMs);
    return { persisted: true, key, revision: record.revision };
}

export async function scheduleDurableFirestoreBatch(options = {}) {
    const rawActions = Array.isArray(options.actions) ? options.actions : [];
    const actions = rawActions
        .map((action) => ({
            operation: ['set', 'update', 'delete'].includes(action?.operation)
                ? action.operation
                : 'set',
            path: String(action?.path || '').trim(),
            data: action?.data === undefined ? null : encodeFirestoreValue(action.data),
            merge: action?.merge === true
        }))
        .filter((action) => action.path);
    if (!actions.length) throw new Error('durable_mutation_batch_empty');

    const logicalKey = String(
        options.key
        || `batch:${actions.map((action) => action.path).join('|')}`
    ).trim();
    activeFirestore = options.firestore || activeFirestore;
    const ownerUid = String(
        options.ownerUid
        || activeOwnerUid
        || actions.map((action) => extractOwnerUid(action.path)).find(Boolean)
        || ''
    ).trim();
    const key = ownerUid ? `${ownerUid}::${logicalKey}` : logicalKey;
    const previousRecord = await getMutation(key);
    const preserveJournal = previousRecord && previousRecord.status !== 'syncing';
    const record = {
        key,
        revision: createRevision(),
        journalId: preserveJournal
            ? (previousRecord.journalId || createSyncJournalId('data', key))
            : createSyncJournalId('data', key),
        ownerUid,
        operation: 'batch',
        path: actions[0].path,
        actions,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'pending',
        attempts: preserveJournal ? Number(previousRecord.attempts || 0) : 0,
        lastAttemptAt: preserveJournal ? Number(previousRecord.lastAttemptAt || 0) : 0,
        lastError: ''
    };

    if (typeof options.onError === 'function') {
        errorHandlers.set(key, options.onError);
    }

    const persisted = await putMutation(record);
    syncMutationJournal(record, {
        status: 'pending',
        attempts: Number(record.attempts || 0),
        error: ''
    });
    if (!persisted) {
        await executeMutation(record, activeFirestore);
        return { persisted: false, key, revision: record.revision };
    }

    armMutation(key, options.delayMs);
    return { persisted: true, key, revision: record.revision };
}

export async function replayDurableFirestoreMutations(options = {}) {
    activeFirestore = options.firestore || activeFirestore;
    activeOwnerUid = String(options.ownerUid || activeOwnerUid || '').trim();
    if (!activeFirestore || !activeOwnerUid) return { replayed: 0, pending: 0 };

    const records = await Promise.all((await listMutations())
        .filter((record) => !record.ownerUid || record.ownerUid === activeOwnerUid)
        .sort((a, b) => Number(a.updatedAt || 0) - Number(b.updatedAt || 0))
        .map((record) => ensureMutationJournalRecord(record)));

    records.forEach((record) => armMutation(record.key, 0));
    return { replayed: records.length, pending: records.length };
}

export async function listPendingDurableFirestoreMutations(options = {}) {
    const ownerUid = String(options.ownerUid || '').trim();
    const records = await Promise.all((await listMutations())
        .filter((record) => !ownerUid || !record.ownerUid || record.ownerUid === ownerUid)
        .map((record) => ensureMutationJournalRecord(record)));
    return records
        .map((record) => ({
            key: String(record.key || ''),
            ownerUid: String(record.ownerUid || ''),
            operation: String(record.operation || ''),
            path: String(record.path || ''),
            actions: Array.isArray(record.actions)
                ? record.actions.map((action) => ({
                    operation: String(action?.operation || ''),
                    path: String(action?.path || '')
                }))
                : [],
            updatedAt: Number(record.updatedAt || 0),
            status: String(record.status || 'pending'),
            attempts: Number(record.attempts || 0),
            lastAttemptAt: Number(record.lastAttemptAt || 0),
            lastError: String(record.lastError || ''),
            journalId: String(record.journalId || '')
        }));
}

export async function retryDurableFirestoreMutation(key) {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return { ok: false, skipped: 'missing-key' };
    const record = await getMutation(normalizedKey);
    if (!record) return { ok: false, skipped: 'missing-record' };

    await updateMutationAttempt(record, {
        status: 'pending',
        lastError: '',
        updatedAt: Date.now()
    });
    syncMutationJournal(record, {
        status: 'pending',
        error: ''
    });
    const ok = await executeKey(normalizedKey);
    return { ok };
}

export function subscribeDurableMutationQueue(listener) {
    queueListeners.add(listener);
    return () => queueListeners.delete(listener);
}

export async function flushDurableFirestoreMutations(options = {}) {
    activeFirestore = options.firestore || activeFirestore;
    activeOwnerUid = String(options.ownerUid || activeOwnerUid || '').trim();
    const records = (await listMutations())
        .filter((record) => !activeOwnerUid || !record.ownerUid || record.ownerUid === activeOwnerUid);

    records.forEach((record) => {
        const timer = timers.get(record.key);
        if (timer) clearTimeout(timer);
        timers.delete(record.key);
    });

    let settledResults = null;
    const commitTask = Promise.allSettled(
        records.map((record) => executeMutation(record, activeFirestore))
    ).then((results) => {
        settledResults = results;
        return results;
    });
    const timeoutMs = Number(options.timeoutMs);
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        let timedOut = false;
        await Promise.race([
            commitTask,
            new Promise((resolve) => {
                setTimeout(() => {
                    timedOut = true;
                    resolve();
                }, timeoutMs);
            })
        ]);
        return {
            flushed: records.length,
            failed: settledResults
                ? settledResults.filter((result) => result.status === 'rejected').length
                : 0,
            timedOut
        };
    }

    await commitTask;
    return {
        flushed: records.length,
        failed: settledResults.filter((result) => result.status === 'rejected').length,
        timedOut: false
    };
}

export function clearDurableMutationQueueSession() {
    activeFirestore = null;
    activeOwnerUid = '';
    errorHandlers.clear();
}

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
        void flushDurableFirestoreMutations();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            void flushDurableFirestoreMutations();
        }
    });
}
