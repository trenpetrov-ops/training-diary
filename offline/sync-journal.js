import { isOfflineWorkEnabled } from './offline-work-policy.js';

const DB_NAME = 'training-diary-sync-journal-v1';
const STORE_NAME = 'events';
const MAX_STORED_EVENTS = 300;

const listeners = new Set();
let dbPromise = null;
let writeChain = Promise.resolve();
let revision = 0;
let writesSincePrune = 0;

function canUseIndexedDb() {
    return typeof indexedDB !== 'undefined';
}

function wrapRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('sync_journal_request_failed'));
    });
}

function openDb() {
    if (!isOfflineWorkEnabled()) return Promise.resolve(null);
    if (!canUseIndexedDb()) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                    store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                    store.createIndex('byUpdatedAt', 'updatedAt', { unique: false });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('sync_journal_db_failed'));
        }).catch((error) => {
            console.warn('[sync-journal] IndexedDB unavailable:', error);
            dbPromise = null;
            return null;
        });
    }
    return dbPromise;
}

function emit() {
    revision += 1;
    listeners.forEach((listener) => {
        try {
            listener({ revision });
        } catch (error) {
            console.warn('[sync-journal] listener failed:', error);
        }
    });
}

function normalizeChangeSummary(value, fallback = null) {
    const source = value && typeof value === 'object'
        ? value
        : fallback && typeof fallback === 'object'
            ? fallback
            : null;
    if (!source) return null;

    const lines = (Array.isArray(source.lines) ? source.lines : [])
        .map((line) => ({
            title: String(line?.title || '').trim(),
            detail: String(line?.detail || '').trim()
        }))
        .filter((line) => line.title || line.detail)
        .slice(0, 10);
    if (!lines.length) return null;

    return {
        category: String(source.category || '').trim(),
        sectionTitle: String(source.sectionTitle || '').trim(),
        compactTitle: String(source.compactTitle || '').trim(),
        compactDetail: String(source.compactDetail || '').trim(),
        date: String(source.date || '').trim(),
        dateLabel: String(source.dateLabel || '').trim(),
        exact: source.exact === true,
        totalChanges: Math.max(lines.length, Number(source.totalChanges || 0) || 0),
        lines
    };
}

function normalizeEntry(entry = {}, previous = null) {
    const now = Date.now();
    const id = String(entry.id || previous?.id || '').trim();
    if (!id) return null;
    const status = String(entry.status ?? previous?.status ?? 'pending').trim() || 'pending';

    return {
        id,
        ownerUid: String(entry.ownerUid ?? previous?.ownerUid ?? '').trim(),
        queueKey: String(entry.queueKey ?? previous?.queueKey ?? '').trim(),
        kind: String(entry.kind ?? previous?.kind ?? 'data').trim() || 'data',
        status,
        title: String(entry.title ?? previous?.title ?? 'Синхронизация').trim() || 'Синхронизация',
        detail: String(entry.detail ?? previous?.detail ?? '').trim(),
        error: String(entry.error ?? previous?.error ?? '').trim(),
        operation: String(entry.operation ?? previous?.operation ?? '').trim(),
        path: String(entry.path ?? previous?.path ?? '').trim(),
        quarantineReason: String(
            entry.quarantineReason ?? previous?.quarantineReason ?? ''
        ).trim(),
        conflictPaths: Array.isArray(entry.conflictPaths)
            ? entry.conflictPaths.map((path) => String(path || '').trim()).filter(Boolean)
            : Array.isArray(previous?.conflictPaths)
                ? previous.conflictPaths
                : [],
        changedFields: Array.isArray(entry.changedFields)
            ? entry.changedFields.map((field) => String(field || '').trim()).filter(Boolean)
            : Array.isArray(previous?.changedFields)
                ? previous.changedFields
                : [],
        changeSummary: normalizeChangeSummary(entry.changeSummary, previous?.changeSummary),
        fileName: String(entry.fileName ?? previous?.fileName ?? '').trim(),
        fileSize: Math.max(0, Number(entry.fileSize ?? previous?.fileSize ?? 0) || 0),
        retryable: Boolean(entry.retryable ?? previous?.retryable ?? false),
        nextRetryAt: Math.max(0, Number(entry.nextRetryAt ?? previous?.nextRetryAt ?? 0) || 0),
        attempts: Math.max(0, Number(entry.attempts ?? previous?.attempts ?? 0) || 0),
        createdAt: Number(previous?.createdAt || entry.createdAt || now) || now,
        updatedAt: Number(entry.updatedAt || now) || now,
        finishedAt: ['success', 'error', 'cancelled', 'queued', 'quarantined'].includes(status)
            ? Number(entry.finishedAt || now) || now
            : 0
    };
}

async function readEntry(db, id) {
    const tx = db.transaction(STORE_NAME, 'readonly');
    return wrapRequest(tx.objectStore(STORE_NAME).get(String(id))).catch(() => null);
}

async function pruneJournal(db) {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const all = await wrapRequest(tx.objectStore(STORE_NAME).getAll()).catch(() => []);
    if (!Array.isArray(all) || all.length <= MAX_STORED_EVENTS) return;

    const staleIds = all
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
        .slice(MAX_STORED_EVENTS)
        .map((entry) => String(entry.id || ''))
        .filter(Boolean);
    if (!staleIds.length) return;

    const deleteTx = db.transaction(STORE_NAME, 'readwrite');
    const store = deleteTx.objectStore(STORE_NAME);
    await Promise.all(staleIds.map((id) => wrapRequest(store.delete(id))));
}

async function writeEntry(entry = {}) {
    const db = await openDb();
    if (!db) return null;

    const previous = await readEntry(db, entry.id);
    const normalized = normalizeEntry(entry, previous);
    if (!normalized) return null;

    const tx = db.transaction(STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_NAME).put(normalized));
    writesSincePrune += 1;
    if (writesSincePrune >= 20) {
        writesSincePrune = 0;
        await pruneJournal(db);
    }
    emit();
    return normalized;
}

export function upsertSyncJournalEntry(entry = {}) {
    if (!isOfflineWorkEnabled()) return Promise.resolve(null);
    const task = writeChain
        .catch(() => {})
        .then(() => writeEntry(entry));
    const safeTask = task.catch((error) => {
        console.warn('[sync-journal] write failed:', error);
        return null;
    });
    writeChain = safeTask;
    return safeTask;
}

export async function listSyncJournalEntries(options = {}) {
    if (!isOfflineWorkEnabled()) return [];
    await writeChain.catch(() => {});
    const db = await openDb();
    if (!db) return [];
    await pruneJournal(db);

    const ownerUid = String(options.ownerUid || '').trim();
    const limit = Math.max(1, Math.min(MAX_STORED_EVENTS, Number(options.limit) || 200));
    const staleBefore = Date.now() - 10 * 60 * 1000;
    const tx = db.transaction(STORE_NAME, 'readonly');
    const entries = await wrapRequest(tx.objectStore(STORE_NAME).getAll()).catch(() => []);

    return (Array.isArray(entries) ? entries : [])
        .map((entry) => normalizeEntry(entry))
        .filter(Boolean)
        .filter((entry) => !ownerUid || !entry.ownerUid || entry.ownerUid === ownerUid)
        .map((entry) => (
            entry.status === 'syncing' && entry.updatedAt < staleBefore
                ? { ...entry, status: 'error', error: entry.error || 'sync_interrupted' }
                : entry
        ))
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
        .slice(0, limit);
}

export function subscribeSyncJournal(listener) {
    listeners.add(listener);
    try {
        listener({ revision });
    } catch (error) {
        console.warn('[sync-journal] initial listener failed:', error);
    }
    return () => listeners.delete(listener);
}

export function createSyncJournalId(kind, queueKey) {
    const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return `${String(kind || 'sync')}:${String(queueKey || 'item')}:${suffix}`;
}

export function getDataSyncTitle(path = '', operation = 'set') {
    const normalizedPath = String(path || '').toLowerCase();
    let entity = 'данных';

    if (normalizedPath.includes('supplement')) entity = 'БАДов';
    else if (normalizedPath.includes('journal')) entity = 'журнала';
    else if (normalizedPath.includes('report')) entity = 'отчёта';
    else if (normalizedPath.includes('meal')) entity = 'питания';
    else if (normalizedPath.includes('program')) entity = 'программы';
    else if (normalizedPath.includes('cycle')) entity = 'цикла';
    else if (normalizedPath.includes('client')) entity = 'клиента';
    else if (normalizedPath.includes('support')) entity = 'обращения';
    else if (normalizedPath.includes('/users/')) entity = 'профиля';

    const action = operation === 'delete' ? 'Удаление' : 'Сохранение';
    return `${action} ${entity}`;
}

export function getMediaSyncTitle(target = null, folder = '') {
    switch (String(target?.type || '').trim()) {
        case 'program-exercise-photo':
            return 'Фото упражнения';
        case 'program-exercise-media':
            return 'Фото комментария к упражнению';
        case 'program-training-media':
            return 'Фото комментария к тренировке';
        case 'journal-record-media':
            return 'Фото завершённой тренировки';
        case 'report-photo':
            return 'Фото отчёта';
        case 'meal-photo':
            return 'Фото приёма пищи';
        case 'support-ticket-attachment':
            return 'Вложение обращения';
        default:
            switch (String(folder || '').trim()) {
                case 'support':
                    return 'Вложение обращения';
                case 'reports':
                    return 'Фото отчёта';
                case 'meal-photos':
                    return 'Фото приёма пищи';
                case 'training-media':
                    return 'Фото тренировки';
                default:
                    return 'Фото';
            }
    }
}
