import {
    deleteDoc as commitDeleteDoc,
    deleteField,
    doc,
    getDoc as fetchDoc,
    getDocFromCache,
    increment,
    arrayRemove,
    arrayUnion,
    runTransaction as commitRunTransaction,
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
import {
    buildSessionQueueScope,
    evaluateSessionBoundRecord,
    getSessionAdjustedNow,
    getSessionWriteGateSnapshot,
    getSessionWriteRecordContext,
    isSessionWriteSyncAllowed,
    subscribeSessionWriteGate,
    waitForSessionWriteAccess
} from './session-write-gate.js';
import {
    attachDurableSyncMetadata,
    buildDurableSyncMetadata,
    reconcileDurableMutation
} from './durable-mutation-reconciliation.js';
import { buildDurableMutationChangeSummary } from './sync-change-summary.js';
import { buildDurableMutationReview } from './sync-review-model.js';
import { isNetworkOffline } from './network-status.js';
import { isOnlineOnlyWorkMode } from './offline-work-policy.js';
import {
    ACTION_HISTORY_MISSING_FIELD,
    cloneActionHistoryValue,
    isActionHistoryMissingField,
    serializeActionHistoryEntryForServer
} from './action-history-model.js';
import {
    listActionHistoryEntries,
    patchActionHistoryEntry,
    saveActionHistoryEntry
} from './action-history-store.js';

const DB_NAME = 'training-diary-durable-mutations-v1';
const STORE_NAME = 'mutations';
const FALLBACK_STORAGE_KEY = 'training-diary-durable-mutations-fallback-v1';
const INDEXED_DB_TIMEOUT_MS = 1_500;
const TD_E2E_MODE = import.meta.env.VITE_TD_E2E === '1';
const RECONCILIATION_SCHEMA_VERSION = 3;
export const ACTION_HISTORY_CONFLICT_DIAGNOSTIC_CODE = 'TD-ACT-CONFLICT-001';

const timers = new Map();
const reconciliationTimers = new Map();
const inFlightMutations = new Map();
const mutationScheduleChains = new Map();
const errorHandlers = new Map();
const queueListeners = new Set();
const memoryFallbackMutations = new Map();
let dbPromise = null;
let activeDb = null;
let activeFirestore = null;
let activeOwnerUid = '';
let revisionCounter = 0;
let actionHistoryCaptureEnabled = false;
const TRANSFORM_MARKER = '__tdFirestoreTransform';
const TIMESTAMP_MARKER = '__tdFirestoreTimestamp';
const DATE_MARKER = '__tdFirestoreDate';
const RETRY_DELAYS_MS = Object.freeze([
    5_000,
    15_000,
    30_000,
    60_000,
    5 * 60_000,
    15 * 60_000
]);
const RETRY_JITTER_RATIO = 0.1;
const RETRYABLE_ERROR_CODES = new Set([
    'aborted',
    'cancelled',
    'deadline-exceeded',
    'internal',
    'network-request-failed',
    'resource-exhausted',
    'unavailable',
    'unknown'
]);
const PERMANENT_ERROR_CODES = new Set([
    'already-exists',
    'data-loss',
    'failed-precondition',
    'invalid-argument',
    'not-found',
    'out-of-range',
    'permission-denied',
    'unauthenticated',
    'unimplemented'
]);

export function configureDurableActionHistory(options = {}) {
    actionHistoryCaptureEnabled = options.enabled === true;
}

function normalizeMutationErrorCode(error) {
    const explicit = String(error?.code || '')
        .trim()
        .toLowerCase()
        .replace(/^firestore\//, '');
    if (explicit) return explicit;

    const message = String(error?.message || error || '').toLowerCase();
    const knownCodes = [...RETRYABLE_ERROR_CODES, ...PERMANENT_ERROR_CODES];
    return knownCodes.find((code) => (
        message.includes(code)
        || message.includes(code.replaceAll('-', ' '))
    )) || '';
}

export function classifyDurableMutationError(error) {
    const code = normalizeMutationErrorCode(error);
    const message = String(error?.message || error || '').trim();
    if (RETRYABLE_ERROR_CODES.has(code)) {
        return { code, retryable: true, message };
    }
    if (PERMANENT_ERROR_CODES.has(code)) {
        return { code, retryable: false, message };
    }

    const normalizedMessage = message.toLowerCase();
    const retryable = (
        /\b(408|425|429|500|502|503|504)\b/.test(normalizedMessage)
        || /network|offline|timeout|timed out|connection|socket|fetch failed|temporar|server unavailable/.test(
            normalizedMessage
        )
    );
    return {
        code: code || (retryable ? 'network-unavailable' : 'unknown-permanent'),
        retryable,
        message
    };
}

export function getDurableMutationRetryDelayMs(retryAttempt, random = Math.random) {
    const attempt = Math.max(1, Math.floor(Number(retryAttempt) || 1));
    const baseDelay = RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)];
    const randomValue = Math.min(1, Math.max(0, Number(random()) || 0));
    const jitterMultiplier = 1 - RETRY_JITTER_RATIO + (randomValue * RETRY_JITTER_RATIO * 2);
    return Math.max(1_000, Math.round(baseDelay * jitterMultiplier));
}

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

    if (value instanceof Date) {
        return {
            [DATE_MARKER]: true,
            value: value.toISOString()
        };
    }
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, encodeFirestoreValue(item)])
    );
}

function decodeFirestoreValue(value) {
    if (Array.isArray(value)) {
        return value.map((item) => decodeFirestoreValue(item));
    }
    if (!value || typeof value !== 'object') return value;
    if (value instanceof Date) return value;

    if (value[TIMESTAMP_MARKER] === true) {
        return new Timestamp(
            Number(value.seconds) || 0,
            Number(value.nanoseconds) || 0
        );
    }

    if (value[DATE_MARKER] === true) {
        const parsed = new Date(String(value.value || ''));
        return Number.isNaN(parsed.getTime()) ? null : parsed;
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

function getMutationChangeSummary(record = {}) {
    return buildDurableMutationChangeSummary({
        path: record.path,
        operation: record.operation,
        data: record.data == null ? null : decodeFirestoreValue(record.data),
        actions: Array.isArray(record.actions)
            ? record.actions.map((action) => ({
                operation: action?.operation,
                path: action?.path,
                data: action?.data == null ? null : decodeFirestoreValue(action.data),
                merge: action?.merge === true
            }))
            : [],
        changeContext: record.changeContext || null,
        baseSnapshot: {
            captured: record.baseSnapshot?.captured === true,
            exists: record.baseSnapshot?.exists === true,
            data: record.baseSnapshot?.data == null
                ? null
                : decodeFirestoreValue(record.baseSnapshot.data)
        }
    });
}

function getMutationReview(record = {}, serverSnapshot = null) {
    return buildDurableMutationReview({
        key: record.key,
        queueKey: record.key,
        path: record.path,
        operation: record.operation,
        merge: record.merge === true,
        data: record.data == null ? null : decodeFirestoreValue(record.data),
        baseSnapshot: {
            captured: record.baseSnapshot?.captured === true,
            exists: record.baseSnapshot?.exists === true,
            data: record.baseSnapshot?.data == null
                ? null
                : decodeFirestoreValue(record.baseSnapshot.data)
        }
    }, serverSnapshot ? { serverSnapshot } : {});
}

function normalizeMutationChangeContext(value) {
    if (!value || typeof value !== 'object') return null;
    const category = String(value.category || '').trim();
    const events = (Array.isArray(value.events) ? value.events : [])
        .filter((event) => event && typeof event === 'object')
        .map((event) => ({
            ...event,
            key: String(event.key || '').trim(),
            type: String(event.type || '').trim()
        }))
        .filter((event) => event.type);
    if (!category || !events.length) return null;
    return { category, events };
}

function mergeMutationChangeContexts(previous, next) {
    const previousContext = normalizeMutationChangeContext(previous);
    const nextContext = normalizeMutationChangeContext(next);
    if (!previousContext) return nextContext;
    if (!nextContext) return previousContext;
    if (previousContext.category !== nextContext.category) return nextContext;

    const events = new Map();
    [...previousContext.events, ...nextContext.events].forEach((event, index) => {
        const key = event.key || `${event.type}:${index}`;
        events.set(key, event);
    });
    return {
        category: nextContext.category,
        events: Array.from(events.values())
    };
}

function syncMutationJournal(record, patch = {}) {
    if (!record?.journalId) return;
    const nextStatus = String(patch.status || record.status || 'pending');
    const quarantineReason = nextStatus === 'quarantined'
        ? String(
            patch.quarantineReason
            || record.quarantineReason
            || patch.error
            || ''
        )
        : '';
    void upsertSyncJournalEntry({
        id: record.journalId,
        ownerUid: record.ownerUid,
        queueKey: record.key,
        kind: 'data',
        title: getDataSyncTitle(record.path, record.operation),
        detail: record.operation === 'batch' ? 'Пакет изменений' : '',
        operation: record.operation,
        path: record.path,
        quarantineReason,
        conflictPaths: Array.isArray(record.conflictPaths) ? record.conflictPaths : [],
        changeSummary: getMutationChangeSummary(record),
        changedFields: record?.data && typeof record.data === 'object'
            ? Object.keys(record.data).filter((field) => !field.startsWith('__'))
            : Array.from(new Set(
                (Array.isArray(record.actions) ? record.actions : [])
                    .flatMap((action) => (
                        action?.data && typeof action.data === 'object'
                            ? Object.keys(action.data)
                            : []
                    ))
                    .filter((field) => !String(field).startsWith('__'))
            )),
        ...patch
    }).catch((error) => {
        console.warn('[durable-mutations] journal update failed:', error);
    });
}

function cancelMutationTimer(key) {
    const normalizedKey = String(key || '');
    const timer = timers.get(normalizedKey);
    if (timer) clearTimeout(timer);
    timers.delete(normalizedKey);
}

function cancelAllMutationTimers() {
    Array.from(timers.keys()).forEach((key) => cancelMutationTimer(key));
}

function cancelAllReconciliationTimers() {
    reconciliationTimers.forEach((timer) => clearTimeout(timer));
    reconciliationTimers.clear();
}

function armQuarantineReconciliation(ownerUid, delayMs = 40, retryAttempt = 0) {
    const uid = String(ownerUid || '').trim();
    if (!uid || !isSessionWriteSyncAllowed(uid)) return;
    const existing = reconciliationTimers.get(uid);
    if (existing) clearTimeout(existing);
    reconciliationTimers.set(uid, setTimeout(() => {
        reconciliationTimers.delete(uid);
        void reconcileQuarantinedDurableFirestoreMutations({
            firestore: activeFirestore,
            ownerUid: uid
        }).then((summary) => {
            if (Number(summary?.failed || 0) <= 0) return;
            const nextAttempt = Math.max(0, Number(retryAttempt) || 0) + 1;
            const retryDelay = RETRY_DELAYS_MS[
                Math.min(nextAttempt - 1, RETRY_DELAYS_MS.length - 1)
            ];
            armQuarantineReconciliation(uid, retryDelay, nextAttempt);
        }).catch((error) => {
            console.warn('[durable-mutations] quarantine reconciliation failed:', error);
            const nextAttempt = Math.max(0, Number(retryAttempt) || 0) + 1;
            const retryDelay = RETRY_DELAYS_MS[
                Math.min(nextAttempt - 1, RETRY_DELAYS_MS.length - 1)
            ];
            armQuarantineReconciliation(uid, retryDelay, nextAttempt);
        });
    }, Math.max(0, Number(delayMs) || 0)));
}

function getRecordRetryMetadata(record = {}) {
    if (typeof record.retryable === 'boolean') {
        return {
            retryable: record.retryable,
            code: String(record.lastErrorCode || '').trim()
        };
    }
    if (!String(record.lastError || '').trim()) {
        return { retryable: true, code: '' };
    }
    return classifyDurableMutationError({
        code: record.lastErrorCode,
        message: record.lastError
    });
}

function getRecordRetryDelayMs(record = {}, options = {}) {
    if (options.retryNow === true) return 0;
    const nextRetryAt = Math.max(0, Number(record.nextRetryAt) || 0);
    if (!nextRetryAt) return 0;
    return Math.max(0, nextRetryAt - Date.now());
}

function createIndexedDbTimeoutError(context = 'request') {
    const error = new Error(`durable_mutation_indexeddb_${context}_timeout`);
    error.code = 'indexeddb/timeout';
    return error;
}

async function applyE2eIndexedDbControl(mode) {
    if (!TD_E2E_MODE || typeof globalThis === 'undefined') return;
    const control = globalThis.__TRAINING_DIARY_E2E_DURABLE_IDB__;
    if (!control || typeof control !== 'object') return;
    if (control.mode && control.mode !== mode && control.mode !== 'any') return;

    const remaining = Number(control.remaining);
    if (Number.isFinite(remaining) && remaining <= 0) return;
    if (Number.isFinite(remaining)) control.remaining = remaining - 1;
    control.calls = Math.max(0, Number(control.calls) || 0) + 1;

    const delayMs = Math.max(0, Number(control.delayMs) || 0);
    if (delayMs > 0) {
        await new Promise(resolve => globalThis.setTimeout(resolve, delayMs));
    }
    if (control.action === 'timeout') {
        throw createIndexedDbTimeoutError('e2e-controlled');
    }
}

function wrapRequest(request, timeoutMs = INDEXED_DB_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(createIndexedDbTimeoutError('request'));
        }, timeoutMs);
        const finish = (callback) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            callback();
        };
        request.onsuccess = () => finish(() => resolve(request.result));
        request.onerror = () => finish(() => reject(
            request.error || new Error('durable_mutation_request_failed')
        ));
    });
}

function invalidateDbConnection(db = null) {
    if (!db || activeDb === db) {
        dbPromise = null;
        activeDb = null;
    }
    try {
        db?.close?.();
    } catch (_) {}
}

function openDb() {
    if (!canUseIndexedDb()) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                resolve(null);
            }, INDEXED_DB_TIMEOUT_MS);
            const finish = (callback) => {
                if (settled) return false;
                settled = true;
                clearTimeout(timer);
                callback();
                return true;
            };
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
                    store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                }
            };
            request.onsuccess = () => {
                const db = request.result;
                if (!finish(() => resolve(db))) {
                    try { db.close(); } catch (_) {}
                    return;
                }
                activeDb = db;
                db.onversionchange = () => invalidateDbConnection(db);
                db.onclose = () => {
                    if (activeDb === db) {
                        dbPromise = null;
                        activeDb = null;
                    }
                };
            };
            request.onerror = () => finish(() => reject(
                request.error || new Error('durable_mutation_db_failed')
            ));
            request.onblocked = () => finish(() => resolve(null));
        }).catch((error) => {
            console.warn('[durable-mutations] IndexedDB unavailable:', error);
            dbPromise = null;
            return null;
        }).then((db) => {
            if (!db) dbPromise = null;
            return db;
        });
    }
    return dbPromise;
}

function canUseFallbackStorage() {
    try {
        return typeof localStorage !== 'undefined';
    } catch (_) {
        return false;
    }
}

function readFallbackMutations() {
    if (!canUseFallbackStorage()) return {};
    try {
        const parsed = JSON.parse(localStorage.getItem(FALLBACK_STORAGE_KEY) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeFallbackMutations(records) {
    if (!canUseFallbackStorage()) return false;
    try {
        const keys = Object.keys(records || {});
        if (keys.length === 0) {
            localStorage.removeItem(FALLBACK_STORAGE_KEY);
        } else {
            localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(records));
        }
        return true;
    } catch (error) {
        console.warn('[durable-mutations] fallback storage unavailable:', error);
        return false;
    }
}

function putFallbackMutation(record) {
    if (!record?.key) return false;
    memoryFallbackMutations.set(String(record.key), record);
    const records = readFallbackMutations();
    records[String(record.key)] = record;
    return writeFallbackMutations(records);
}

function deleteFallbackMutation(key) {
    const normalizedKey = String(key || '');
    if (!normalizedKey) return false;
    memoryFallbackMutations.delete(normalizedKey);
    const records = readFallbackMutations();
    if (!Object.prototype.hasOwnProperty.call(records, normalizedKey)) return true;
    delete records[normalizedKey];
    return writeFallbackMutations(records);
}

function getFallbackMutation(key) {
    const normalizedKey = String(key || '');
    return pickNewestMutation(
        readFallbackMutations()[normalizedKey] || null,
        memoryFallbackMutations.get(normalizedKey) || null
    );
}

function listFallbackMutations() {
    const records = new Map();
    [
        ...Object.values(readFallbackMutations()),
        ...memoryFallbackMutations.values()
    ].forEach((record) => {
        if (!record?.key) return;
        records.set(record.key, pickNewestMutation(records.get(record.key), record));
    });
    return [...records.values()];
}

const PROJECTION_DELETE_FIELD = Symbol('projection-delete-field');

function isPlainProjectionObject(value) {
    return Boolean(
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && (!value.constructor || value.constructor === Object)
    );
}

function cloneProjectionValue(value) {
    if (Array.isArray(value)) return value.map((item) => cloneProjectionValue(item));
    if (!isPlainProjectionObject(value)) return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, cloneProjectionValue(item)])
    );
}

function projectionValuesEqual(left, right) {
    if (Object.is(left, right)) return true;
    if (Array.isArray(left) || Array.isArray(right)) {
        return Array.isArray(left)
            && Array.isArray(right)
            && left.length === right.length
            && left.every((item, index) => projectionValuesEqual(item, right[index]));
    }
    if (!isPlainProjectionObject(left) || !isPlainProjectionObject(right)) return false;
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return leftKeys.length === rightKeys.length
        && leftKeys.every((key, index) => (
            key === rightKeys[index]
            && projectionValuesEqual(left[key], right[key])
        ));
}

function readProjectionPath(source, path) {
    const parts = String(path || '').split('.').filter(Boolean);
    let current = source;
    for (const part of parts) {
        if (!current || typeof current !== 'object') return undefined;
        current = current[part];
    }
    return current;
}

function writeProjectionPath(target, path, value) {
    const parts = String(path || '').split('.').filter(Boolean);
    if (!parts.length) return;
    let current = target;
    for (let index = 0; index < parts.length - 1; index += 1) {
        const part = parts[index];
        if (!isPlainProjectionObject(current[part])) current[part] = {};
        current = current[part];
    }
    const leaf = parts.at(-1);
    if (value === PROJECTION_DELETE_FIELD) {
        delete current[leaf];
    } else {
        current[leaf] = value;
    }
}

function materializeProjectionValue(value, currentValue, mutationAt) {
    if (Array.isArray(value)) {
        return value.map((item, index) => materializeProjectionValue(
            item,
            Array.isArray(currentValue) ? currentValue[index] : undefined,
            mutationAt
        ));
    }
    if (!value || typeof value !== 'object') return value;

    const method = String(value[TRANSFORM_MARKER] || '');
    if (method === 'deleteField') return PROJECTION_DELETE_FIELD;
    if (method === 'serverTimestamp') return new Date(Math.max(0, Number(mutationAt) || Date.now()));
    if (method === 'increment') {
        return (Number(currentValue) || 0) + (Number(value.operand) || 0);
    }
    if (method === 'arrayUnion') {
        const next = Array.isArray(currentValue)
            ? currentValue.map((item) => cloneProjectionValue(item))
            : [];
        (Array.isArray(value.elements) ? value.elements : []).forEach((item) => {
            const materialized = materializeProjectionValue(item, undefined, mutationAt);
            if (!next.some((existing) => projectionValuesEqual(existing, materialized))) {
                next.push(materialized);
            }
        });
        return next;
    }
    if (method === 'arrayRemove') {
        const removals = (Array.isArray(value.elements) ? value.elements : [])
            .map((item) => materializeProjectionValue(item, undefined, mutationAt));
        return (Array.isArray(currentValue) ? currentValue : [])
            .filter((item) => !removals.some((removal) => projectionValuesEqual(item, removal)))
            .map((item) => cloneProjectionValue(item));
    }
    if (value[TIMESTAMP_MARKER] === true || value[DATE_MARKER] === true) {
        return decodeFirestoreValue(value);
    }

    const currentObject = isPlainProjectionObject(currentValue) ? currentValue : {};
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
            key,
            materializeProjectionValue(item, currentObject[key], mutationAt)
        ])
    );
}

function applyProjectionAction(snapshot, action) {
    const operation = String(action?.operation || 'set');
    if (operation === 'delete') {
        return { exists: false, data: null };
    }

    const merge = operation === 'update' || action?.merge === true;
    const source = isPlainProjectionObject(action?.data) ? action.data : {};
    const next = merge && snapshot.exists && isPlainProjectionObject(snapshot.data)
        ? cloneProjectionValue(snapshot.data)
        : {};

    Object.entries(source).forEach(([path, value]) => {
        if (path === '__tdSync') return;
        const currentValue = readProjectionPath(next, path);
        writeProjectionPath(
            next,
            path,
            materializeProjectionValue(value, currentValue, action.mutationAt)
        );
    });
    return { exists: true, data: next };
}

function cloneHistorySnapshotValue(value) {
    if (value === undefined) return cloneActionHistoryValue(ACTION_HISTORY_MISSING_FIELD);
    return encodeFirestoreValue(cloneProjectionValue(value));
}

function collectServerTimestampPaths(value, prefix = '', paths = []) {
    if (!value || typeof value !== 'object') return paths;
    if (String(value[TRANSFORM_MARKER] || '') === 'serverTimestamp') {
        if (prefix) paths.push(prefix);
        return paths;
    }
    if (Array.isArray(value)) {
        value.forEach((item, index) => {
            collectServerTimestampPaths(item, prefix ? `${prefix}.${index}` : String(index), paths);
        });
        return paths;
    }
    Object.entries(value).forEach(([key, item]) => {
        if (key === TRANSFORM_MARKER) return;
        collectServerTimestampPaths(item, prefix ? `${prefix}.${key}` : key, paths);
    });
    return paths;
}

function getActionHistoryContext(beforeSnapshot, afterSnapshot) {
    const source = afterSnapshot?.exists === true
        ? afterSnapshot.data
        : beforeSnapshot?.exists === true
            ? beforeSnapshot.data
            : {};
    const fields = [
        'name',
        'title',
        'programName',
        'exerciseName',
        'date',
        'cycleName',
        'mealId'
    ];
    return Object.fromEntries(fields
        .filter((field) => source?.[field] !== undefined)
        .map((field) => [field, cloneHistorySnapshotValue(source[field])]));
}

function buildActionHistoryTarget(action, providedBaseSnapshot = null) {
    const baseSnapshot = providedBaseSnapshot || action?.baseSnapshot || {};
    const before = {
        captured: baseSnapshot?.captured === true,
        exists: baseSnapshot?.exists === true,
        data: baseSnapshot?.exists === true && baseSnapshot?.data != null
            ? cloneProjectionValue(baseSnapshot.data)
            : null
    };
    const projected = applyProjectionAction(before, {
        operation: action.operation,
        data: action.data,
        merge: action.merge === true,
        mutationAt: action.mutationAt
    });
    const isPatch = action.operation === 'update' || action.merge === true;
    const volatilePaths = collectServerTimestampPaths(action.data || {});
    const volatilePathSet = new Set(volatilePaths);
    const changedPaths = isPatch
        ? Object.keys(action.data || {}).filter((path) => (
            path !== '__tdSync' && !volatilePathSet.has(path)
        ))
        : [];
    const context = getActionHistoryContext(before, projected);

    if (isPatch) {
        const beforeFields = {};
        const afterFields = {};
        changedPaths.forEach((path) => {
            beforeFields[path] = cloneHistorySnapshotValue(
                before.exists ? readProjectionPath(before.data, path) : undefined
            );
            afterFields[path] = cloneHistorySnapshotValue(
                projected.exists ? readProjectionPath(projected.data, path) : undefined
            );
        });
        return {
            path: String(action.path || ''),
            kind: 'patch',
            changedPaths,
            before: {
                captured: before.captured,
                exists: before.exists,
                data: beforeFields
            },
            after: {
                captured: true,
                exists: projected.exists,
                data: afterFields
            },
            volatilePaths,
            context
        };
    }

    return {
        path: String(action.path || ''),
        kind: 'document',
        changedPaths: [],
        before: {
            captured: before.captured,
            exists: before.exists,
            data: before.exists ? cloneHistorySnapshotValue(before.data || {}) : null
        },
        after: {
            captured: true,
            exists: projected.exists,
            data: projected.exists ? cloneHistorySnapshotValue(projected.data || {}) : null,
            writeData: projected.exists
                ? cloneActionHistoryValue(action.data || {})
                : null
        },
        volatilePaths,
        context
    };
}

function buildActionHistoryTargets(record = {}) {
    if (record.operation === 'batch') {
        return (Array.isArray(record.actions) ? record.actions : []).map((action) => (
            buildActionHistoryTarget({
                ...action,
                mutationAt: record.mutationAt
            }, action.baseSnapshot)
        )).filter((target) => target.kind !== 'patch' || target.changedPaths.length > 0);
    }
    return [buildActionHistoryTarget({
        operation: record.operation,
        path: record.path,
        data: record.data,
        merge: record.merge === true,
        mutationAt: record.mutationAt
    }, record.baseSnapshot)].filter((target) => (
        target.kind !== 'patch' || target.changedPaths.length > 0
    ));
}

function isActionHistoryInternalPath(path = '') {
    return /\/private\/activity_[^/]+$/.test(String(path || ''));
}

async function markActionHistoryServerWriteCommitted(record = {}) {
    const match = String(record.path || '').match(/\/private\/(activity_[^/]+)$/);
    if (!match) return;
    await patchActionHistoryEntry(decodeURIComponent(match[1]), {
        syncState: 'synced',
        syncError: ''
    });
}

async function markActionHistorySourceCancelled(record = {}) {
    if (!record?.key || !record.ownerUid) return;
    const entries = await listActionHistoryEntries({ ownerUid: record.ownerUid });
    const affectedEntries = entries.filter((entry) => entry.sourceQueueKey === record.key);
    await Promise.all(affectedEntries.map((entry) => patchActionHistoryEntry(entry.id, {
        syncState: 'error',
        syncError: 'Изменение не отправлено: оставлены данные сервера.',
        undoable: false
    })));

    const dependentHistoryWrites = (await listMutations()).filter((candidate) => (
        isActionHistoryInternalPath(candidate.path)
        && normalizeMutationDependencyKeys(candidate.dependsOnKeys, candidate.key)
            .includes(record.key)
    ));
    await Promise.all(dependentHistoryWrites.map((candidate) => {
        cancelMutationTimer(candidate.key);
        return deleteMutationIfCurrent(candidate.key, candidate.revision);
    }));
}

function createActionHistoryId() {
    revisionCounter = (revisionCounter + 1) % 1000000;
    return `activity_${Date.now().toString(36)}_${revisionCounter.toString(36)}`;
}

function getActionHistoryPrivatePath(sourcePath, entryId, ownerUid = '') {
    const match = String(sourcePath || '').match(/^(.*\/users\/)([^/]+)(?:\/|$)/);
    const owner = String(ownerUid || '').trim();
    return match && owner
        ? `${match[1]}${encodeURIComponent(owner)}/private/${entryId}`
        : '';
}

async function scheduleActionHistoryServerWrite(record, entry, options = {}) {
    const path = getActionHistoryPrivatePath(record.path, entry.id, record.ownerUid);
    if (!path) return false;
    await scheduleDurableFirestoreMutation({
        key: `action-history:${entry.id}`,
        firestore: options.firestore || activeFirestore,
        ownerUid: record.ownerUid,
        operation: 'set',
        path,
        data: serializeActionHistoryEntryForServer({
            ...entry,
            syncState: 'synced'
        }),
        merge: false,
        dependsOnKeys: entry.sourceQueueKey ? [entry.sourceQueueKey] : [],
        delayMs: 0,
        skipActionHistory: true,
        onError: (error) => {
            void patchActionHistoryEntry(entry.id, {
                syncState: 'error',
                syncError: String(error?.message || error || 'history_sync_failed')
            });
        }
    });
    return true;
}

async function persistMutationActionHistory(record, options = {}) {
    if (
        !actionHistoryCaptureEnabled
        ||
        options.skipActionHistory === true
        || !record?.ownerUid
        || isActionHistoryInternalPath(record.path)
        || /\/private\/authSession$/.test(String(record.path || ''))
    ) {
        return null;
    }
    const summary = getMutationChangeSummary(record);
    const targets = buildActionHistoryTargets(record);
    const undoable = options.actionHistoryUndoable !== false
        && targets.length > 0 && targets.every((target) => (
        target.before?.captured === true
        ));
    const entryValue = {
        id: createActionHistoryId(),
        ownerUid: record.ownerUid,
        coalesceKey: String(record.logicalKey || record.path || ''),
        category: summary?.category || 'data',
        sectionTitle: summary?.sectionTitle || 'Данные',
        title: summary?.compactTitle || getDataSyncTitle(record.path, record.operation),
        detail: summary?.compactDetail || '',
        changes: Array.isArray(summary?.lines) ? summary.lines : [],
        targets,
        undoable,
        allowCoalesce: record.operation !== 'delete' && record.operation !== 'batch',
        state: 'done',
        transition: '',
        redoAvailable: false,
        syncState: 'pending',
        createdAt: Number(record.mutationAt || record.createdAt) || Date.now(),
        updatedAt: Date.now(),
        sourceMutationAt: Number(record.mutationAt || record.createdAt) || Date.now(),
        sourceQueueKey: String(record.key || '')
    };

    try {
        const saved = await saveActionHistoryEntry(entryValue);
        const writes = [scheduleActionHistoryServerWrite(record, saved.entry, options)];
        saved.closedRedoEntries.forEach((entry) => {
            writes.push(scheduleActionHistoryServerWrite(record, entry, options));
        });
        saved.evictedIds.forEach((entryId) => {
            const path = getActionHistoryPrivatePath(record.path, entryId, record.ownerUid);
            if (!path) return;
            writes.push(scheduleDurableFirestoreMutation({
                key: `action-history:${entryId}`,
                firestore: options.firestore || activeFirestore,
                ownerUid: record.ownerUid,
                operation: 'delete',
                path,
                delayMs: 0,
                skipActionHistory: true
            }));
        });
        await Promise.allSettled(writes);
        return saved.entry;
    } catch (error) {
        console.warn('[action-history] failed to record mutation:', error);
        return null;
    }
}

function finalizeMutationActionHistory(record, options = {}) {
    if (options.deferActionHistory !== true) {
        return persistMutationActionHistory(record, options);
    }

    // Action history is auxiliary. Once the primary mutation is safely queued,
    // a slow/blocked history IndexedDB must not keep the initiating UI waiting.
    void Promise.resolve()
        .then(() => persistMutationActionHistory(record, options))
        .catch((error) => {
            console.warn('[action-history] deferred record failed:', error);
        });
    return Promise.resolve(null);
}

function isMutationVisibleInProjection(record, ownerUid, gate) {
    if (!record?.key || record.__deleted === true || record.status === 'quarantined') return false;
    if (ownerUid && record.ownerUid && String(record.ownerUid) !== ownerUid) return false;
    if (gate.status === 'unmanaged') return true;

    const recordVersion = Math.max(0, Number(record.sessionVersion) || 0);
    const gateVersion = Math.max(0, Number(gate.sessionVersion) || 0);
    const recordDeviceHash = String(record.originDeviceHash || '').trim();
    const gateDeviceHash = String(gate.deviceHash || '').trim();
    return Boolean(
        recordVersion
        && gateVersion
        && recordVersion === gateVersion
        && recordDeviceHash
        && recordDeviceHash === gateDeviceHash
    );
}

async function listPendingProjectionActions(options = {}) {
    if (isOnlineOnlyWorkMode()) return [];
    const ownerUid = String(
        options.ownerUid
        || activeOwnerUid
        || getSessionWriteGateSnapshot().ownerUid
        || ''
    ).trim();
    const gate = getSessionWriteGateSnapshot();
    const records = (await listMutations())
        .filter((record) => isMutationVisibleInProjection(record, ownerUid, gate))
        .sort((left, right) => (
            Number(left.mutationAt || left.createdAt || 0)
            - Number(right.mutationAt || right.createdAt || 0)
        ));

    return records.flatMap((record) => {
        if (record.operation === 'batch') {
            return (Array.isArray(record.actions) ? record.actions : []).map((action) => ({
                ...action,
                mutationAt: record.mutationAt || record.createdAt || 0,
                queueKey: record.key
            }));
        }
        return [{
            operation: record.operation,
            path: record.path,
            data: record.data,
            merge: record.merge === true,
            mutationAt: record.mutationAt || record.createdAt || 0,
            queueKey: record.key
        }];
    });
}

export async function projectPendingDurableDocumentSnapshot(path, data = null, options = {}) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) {
        return {
            exists: options.exists === true,
            data: options.exists === true ? cloneProjectionValue(data || {}) : null,
            pendingCount: 0
        };
    }

    const actions = (await listPendingProjectionActions(options))
        .filter((action) => String(action.path || '').trim() === normalizedPath);
    let snapshot = {
        exists: options.exists === true || data != null,
        data: data == null ? null : cloneProjectionValue(data)
    };
    actions.forEach((action) => {
        snapshot = applyProjectionAction(snapshot, action);
    });
    return { ...snapshot, pendingCount: actions.length };
}

export async function projectPendingDurableCollectionSnapshot(path, items = [], options = {}) {
    const normalizedPath = String(path || '').replace(/\/+$/, '').trim();
    if (!normalizedPath) return (Array.isArray(items) ? items : []).map(cloneProjectionValue);

    const prefix = `${normalizedPath}/`;
    const actions = (await listPendingProjectionActions(options)).filter((action) => {
        const actionPath = String(action.path || '').trim();
        if (!actionPath.startsWith(prefix)) return false;
        const documentId = actionPath.slice(prefix.length);
        return Boolean(documentId) && !documentId.includes('/');
    });
    const byId = new Map(
        (Array.isArray(items) ? items : [])
            .filter((item) => item?.id != null)
            .map((item) => [String(item.id), cloneProjectionValue(item)])
    );

    actions.forEach((action) => {
        const documentId = String(action.path).slice(prefix.length);
        const previous = byId.get(documentId) || null;
        const projected = applyProjectionAction(
            { exists: Boolean(previous), data: previous },
            action
        );
        if (!projected.exists) {
            byId.delete(documentId);
            return;
        }
        byId.set(documentId, { id: documentId, ...(projected.data || {}) });
    });
    return Array.from(byId.values());
}

function extractOwnerUid(path) {
    const match = String(path || '').match(/\/users\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function createRevision() {
    revisionCounter = (revisionCounter + 1) % 1000000;
    return `${Date.now()}-${revisionCounter}`;
}

function normalizeReconcileMode(options = {}) {
    const explicit = String(options.reconcileMode || '').trim();
    if ([
        'three-way',
        'merge-delete',
        'create-if-absent',
        'manual',
        'manual-health-override'
    ].includes(explicit)) {
        return explicit;
    }
    return options.operation === 'batch' ? 'manual' : 'three-way';
}

function normalizeProvidedBaseSnapshot(baseSnapshot) {
    if (!baseSnapshot || typeof baseSnapshot !== 'object') return null;
    if (baseSnapshot.captured === true) {
        return {
            captured: true,
            exists: baseSnapshot.exists === true,
            data: baseSnapshot.exists === true
                ? encodeFirestoreValue(baseSnapshot.data || {})
                : null,
            capturedAt: Math.max(0, Number(baseSnapshot.capturedAt) || Date.now())
        };
    }
    return {
        captured: true,
        exists: true,
        data: encodeFirestoreValue(baseSnapshot),
        capturedAt: Date.now()
    };
}

function normalizeMutationPrecondition(precondition) {
    if (!precondition || typeof precondition !== 'object') return null;
    const mode = String(precondition.mode || '').trim();
    if (mode === 'document-match') {
        return {
            mode,
            exists: precondition.exists === true,
            data: precondition.exists === true
                ? encodeFirestoreValue(precondition.data || {})
                : null,
            ignoredPaths: (Array.isArray(precondition.ignoredPaths)
                ? precondition.ignoredPaths
                : [])
                .map((path) => String(path || '').trim())
                .filter(Boolean)
        };
    }
    if (mode === 'fields-match') {
        return {
            mode,
            exists: precondition.exists !== false,
            fields: encodeFirestoreValue(
                precondition.fields && typeof precondition.fields === 'object'
                    ? precondition.fields
                    : {}
            )
        };
    }
    return null;
}

function normalizeMutationDependencyKeys(value, ownKey = '') {
    const normalizedOwnKey = String(ownKey || '').trim();
    return Array.from(new Set((Array.isArray(value) ? value : [])
        .map((key) => String(key || '').trim())
        .filter((key) => key && key !== normalizedOwnKey)));
}

async function captureMutationBaseSnapshot(options, firestore, path, previousRecord = null) {
    if (previousRecord?.baseSnapshot?.captured === true) {
        return previousRecord.baseSnapshot;
    }

    const provided = normalizeProvidedBaseSnapshot(options.baseSnapshot);
    if (provided) return provided;
    if (String(options.reconcileMode || '') === 'create-if-absent') {
        return {
            captured: true,
            exists: false,
            data: null,
            capturedAt: Date.now()
        };
    }
    if (!firestore || !path) {
        return { captured: false, exists: false, data: null, capturedAt: Date.now() };
    }

    try {
        const snapshot = await getDocFromCache(doc(firestore, path));
        const exists = snapshot?.exists?.() === true;
        return {
            captured: true,
            exists,
            data: exists ? encodeFirestoreValue(snapshot.data() || {}) : null,
            capturedAt: Date.now()
        };
    } catch (_) {
        if (isOnlineOnlyWorkMode() && !isNetworkOffline()) {
            try {
                const snapshot = await fetchDoc(doc(firestore, path));
                const exists = snapshot?.exists?.() === true;
                return {
                    captured: true,
                    exists,
                    data: exists ? encodeFirestoreValue(snapshot.data() || {}) : null,
                    capturedAt: Date.now()
                };
            } catch (_) {}
        }
        return { captured: false, exists: false, data: null, capturedAt: Date.now() };
    }
}

function getMutationCommitContext(record = {}) {
    const gate = getSessionWriteGateSnapshot();
    return {
        sessionVersion: Math.max(0, Number(gate.sessionVersion || record.sessionVersion) || 0),
        originDeviceHash: String(gate.deviceHash || record.originDeviceHash || '').trim()
    };
}

function decorateMutationData(record, encodedData, action = null) {
    const metadataRecord = action
        ? {
            ...record,
            operation: action.operation,
            merge: action.merge === true,
            data: action.data
        }
        : record;
    const metadata = buildDurableSyncMetadata(
        metadataRecord,
        getMutationCommitContext(record)
    );
    return attachDurableSyncMetadata(encodedData || {}, metadata);
}

function normalizeMutationComparable(value, omitSyncMetadata = false) {
    if (value instanceof Date) return { __tdDate: value.getTime() };
    if (Array.isArray(value)) {
        return value.map((item) => normalizeMutationComparable(item, false));
    }
    if (!value || typeof value !== 'object') return value;
    if (
        value?.constructor?.name === 'Timestamp'
        && Number.isFinite(value.seconds)
        && Number.isFinite(value.nanoseconds)
    ) {
        return {
            __tdTimestamp: true,
            seconds: Number(value.seconds),
            nanoseconds: Number(value.nanoseconds)
        };
    }
    return Object.fromEntries(Object.keys(value)
        .filter((key) => !(omitSyncMetadata && key === '__tdSync'))
        .sort()
        .map((key) => [key, normalizeMutationComparable(value[key], false)]));
}

function mutationValuesEqual(left, right, omitSyncMetadata = false) {
    try {
        return JSON.stringify(normalizeMutationComparable(left, omitSyncMetadata))
            === JSON.stringify(normalizeMutationComparable(right, omitSyncMetadata));
    } catch (_) {
        return false;
    }
}

function omitMutationComparablePaths(value, paths = []) {
    const cloned = cloneProjectionValue(value);
    if (!isPlainProjectionObject(cloned)) return cloned;
    paths.forEach((path) => {
        if (!String(path || '').trim()) return;
        writeProjectionPath(cloned, path, PROJECTION_DELETE_FIELD);
    });
    return cloned;
}

function mutationDocumentsEqual(left, right, ignoredPaths = []) {
    return mutationValuesEqual(
        omitMutationComparablePaths(left, ignoredPaths),
        omitMutationComparablePaths(right, ignoredPaths),
        true
    );
}

function readMutationDocumentPath(source, path) {
    const parts = String(path || '').split('.').filter(Boolean);
    let cursor = source;
    for (const part of parts) {
        if (!cursor || typeof cursor !== 'object' || !(part in cursor)) return undefined;
        cursor = cursor[part];
    }
    return cursor;
}

function createActionHistoryConflictError(path, fields = []) {
    const error = new Error(
        'Отмена не выполнена: данные уже изменились на сервере. Новые данные не были перезаписаны.'
    );
    error.code = 'action-history/conflict';
    error.diagnosticCode = ACTION_HISTORY_CONFLICT_DIAGNOSTIC_CODE;
    error.conflictPath = String(path || '');
    error.conflictFields = fields;
    return error;
}

function assertMutationPrecondition(snapshot, precondition, path) {
    if (!precondition) return;
    const exists = snapshot?.exists?.() === true;
    const currentData = exists ? (snapshot.data() || {}) : null;

    if (precondition.mode === 'document-match') {
        if (exists !== (precondition.exists === true)) {
            throw createActionHistoryConflictError(path);
        }
        if (exists) {
            const expected = decodeFirestoreValue(precondition.data || {});
            if (!mutationDocumentsEqual(
                currentData,
                expected,
                precondition.ignoredPaths || []
            )) {
                throw createActionHistoryConflictError(path);
            }
        }
        return;
    }

    if (precondition.mode === 'fields-match') {
        if (exists !== (precondition.exists !== false)) {
            throw createActionHistoryConflictError(path);
        }
        const conflicts = [];
        const fields = decodeFirestoreValue(precondition.fields || {});
        Object.entries(fields).forEach(([fieldPath, expected]) => {
            const current = exists ? readMutationDocumentPath(currentData, fieldPath) : undefined;
            if (isActionHistoryMissingField(expected)) {
                if (current !== undefined) conflicts.push(fieldPath);
                return;
            }
            if (!mutationValuesEqual(current, expected)) conflicts.push(fieldPath);
        });
        if (conflicts.length) throw createActionHistoryConflictError(path, conflicts);
    }
}

function getMutationExecutionActions(record = {}) {
    if (record.operation === 'batch') {
        return (Array.isArray(record.actions) ? record.actions : []);
    }
    return [{
        operation: record.operation,
        path: record.path,
        data: record.data,
        merge: record.merge === true,
        precondition: record.precondition || null
    }];
}

function applyMutationTransactionWrite(transaction, reference, record, action) {
    const actionData = decodeFirestoreValue(
        action.operation === 'delete'
            ? {}
            : decorateMutationData(record, action.data || {}, action)
    );
    if (action.operation === 'delete') {
        transaction.delete(reference);
    } else if (action.operation === 'update') {
        transaction.update(reference, actionData);
    } else if (action.merge === true) {
        transaction.set(reference, actionData, { merge: true });
    } else {
        transaction.set(reference, actionData);
    }
}

function isManualHealthOverrideMutation(record = {}) {
    if (record.operation === 'batch') return false;
    const pathMatches = /(?:^|\/)healthDaily\/\d{4}-\d{2}-\d{2}(?:$|\/)/.test(
        String(record.path || '')
    );
    if (!pathMatches) return false;
    if (record.reconcileMode === 'manual-health-override') return true;
    return record.data?.source === 'manual'
        && Number(record.data?.importSchemaVersion || 0) === 2;
}

function createManualHealthReconciliationError(outcome = {}) {
    const error = new Error(
        `manual_health_reconciliation_${String(outcome.reason || 'conflict')}`
    );
    error.code = 'failed-precondition';
    error.conflicts = Array.isArray(outcome.conflicts) ? outcome.conflicts : [];
    return error;
}

async function executeManualHealthOverrideRecord(record, firestore) {
    await commitRunTransaction(firestore, async (transaction) => {
        const reference = doc(firestore, record.path);
        const snapshot = await transaction.get(reference);
        const outcome = reconcileDurableMutation(
            record,
            {
                exists: snapshot.exists(),
                data: snapshot.exists() ? snapshot.data() || {} : null
            },
            getMutationCommitContext(record)
        );

        if (outcome.resolution === 'skip') return;
        if (outcome.resolution !== 'apply') {
            throw createManualHealthReconciliationError(outcome);
        }
        applyMutationTransactionWrite(transaction, reference, record, {
            operation: outcome.operation,
            data: outcome.data,
            merge: outcome.merge === true
        });
    });
}

async function executeMutationRecord(record, firestore) {
    if (isManualHealthOverrideMutation(record)) {
        await executeManualHealthOverrideRecord(record, firestore);
        return;
    }

    const actions = getMutationExecutionActions(record);
    const hasPreconditions = actions.some((action) => action.precondition);
    if (hasPreconditions) {
        await commitRunTransaction(firestore, async (transaction) => {
            const references = actions.map((action) => doc(firestore, action.path));
            const snapshots = [];
            for (const reference of references) {
                snapshots.push(await transaction.get(reference));
            }
            actions.forEach((action, index) => {
                assertMutationPrecondition(
                    snapshots[index],
                    action.precondition,
                    action.path
                );
            });
            actions.forEach((action, index) => {
                applyMutationTransactionWrite(
                    transaction,
                    references[index],
                    record,
                    action
                );
            });
        });
        return;
    }

    if (record.operation === 'batch') {
        const batch = createWriteBatch(firestore);
        actions.forEach((action) => {
            const reference = doc(firestore, action.path);
            const actionData = decodeFirestoreValue(
                action.operation === 'delete'
                    ? {}
                    : decorateMutationData(record, action.data || {}, action)
            );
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
        return;
    }

    const action = actions[0];
    const reference = doc(firestore, record.path);
    const actionData = decodeFirestoreValue(
        action.operation === 'delete'
            ? {}
            : decorateMutationData(record, action.data || {}, action)
    );
    if (action.operation === 'delete') {
        await commitDeleteDoc(reference);
    } else if (action.operation === 'update') {
        await commitUpdateDoc(reference, actionData);
    } else if (action.merge === true) {
        await commitSetDoc(reference, actionData, { merge: true });
    } else {
        await commitSetDoc(reference, actionData);
    }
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

async function runIndexedDbRequest(mode, createRequest, retries = 1) {
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        const db = await openDb();
        if (!db) {
            lastError = new Error('durable_mutation_indexeddb_unavailable');
            lastError.code = 'indexeddb/unavailable';
            break;
        }
        try {
            await applyE2eIndexedDbControl(mode);
            const tx = db.transaction(STORE_NAME, mode);
            return await wrapRequest(createRequest(tx.objectStore(STORE_NAME)));
        } catch (error) {
            lastError = error;
            invalidateDbConnection(db);
        }
    }
    if (lastError) throw lastError;
    return null;
}

function pickNewestMutation(left, right) {
    if (!left) return right || null;
    if (!right) return left;
    const leftUpdatedAt = Number(left.updatedAt || left.createdAt || 0);
    const rightUpdatedAt = Number(right.updatedAt || right.createdAt || 0);
    if (rightUpdatedAt !== leftUpdatedAt) return rightUpdatedAt > leftUpdatedAt ? right : left;
    return String(right.revision || '') > String(left.revision || '') ? right : left;
}

async function putMutation(record) {
    try {
        await runIndexedDbRequest('readwrite', (store) => store.put(record));
        deleteFallbackMutation(record?.key);
        emitQueueChange('upserted', record);
        return true;
    } catch (error) {
        console.warn('[durable-mutations] IndexedDB write failed, using fallback:', error);
    }

    const persisted = putFallbackMutation(record);
    emitQueueChange('upserted', record);
    return persisted;
}

async function getMutation(key) {
    let indexedRecord = null;
    try {
        indexedRecord = await runIndexedDbRequest(
            'readonly',
            (store) => store.get(String(key))
        );
    } catch (error) {
        console.warn('[durable-mutations] IndexedDB read failed, using fallback:', error);
    }
    const resolved = pickNewestMutation(indexedRecord, getFallbackMutation(key));
    return resolved?.__deleted === true ? null : resolved;
}

async function listMutations() {
    let indexedRecords = [];
    try {
        indexedRecords = await runIndexedDbRequest('readonly', (store) => store.getAll()) || [];
    } catch (error) {
        console.warn('[durable-mutations] IndexedDB list failed, using fallback:', error);
    }

    const merged = new Map();
    [...indexedRecords, ...listFallbackMutations()].forEach((record) => {
        if (!record?.key) return;
        merged.set(record.key, pickNewestMutation(merged.get(record.key), record));
    });
    return [...merged.values()].filter((record) => record?.__deleted !== true);
}

function mutationTouchesPath(record = {}, path = '') {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) return false;
    if (String(record.path || '').trim() === normalizedPath) return true;
    return (Array.isArray(record.actions) ? record.actions : [])
        .some((action) => String(action?.path || '').trim() === normalizedPath);
}

function getMutationChangedFields(record = {}) {
    if (!record?.data || typeof record.data !== 'object' || Array.isArray(record.data)) {
        return [];
    }
    return Object.keys(record.data).filter((field) => field !== '__tdSync');
}

function isSameDeviceMutationSuccessor(candidate = {}, record = {}, options = {}) {
    if (!candidate?.key || candidate.key === record?.key) return false;
    if (candidate.status === 'quarantined' && options.includeQuarantined !== true) return false;
    if (candidate.status === 'error' && candidate.retryable === false) return false;
    if (String(candidate.ownerUid || '') !== String(record.ownerUid || '')) return false;
    if (String(candidate.path || '') !== String(record.path || '')) return false;
    const logicalKey = String(record.logicalKey || '').trim();
    if (!logicalKey || String(candidate.logicalKey || '').trim() !== logicalKey) return false;

    const recordDeviceHash = String(record.originDeviceHash || '').trim();
    const candidateDeviceHash = String(candidate.originDeviceHash || '').trim();
    if (!recordDeviceHash || recordDeviceHash !== candidateDeviceHash) return false;

    const recordVersion = Math.max(0, Number(record.sessionVersion) || 0);
    const candidateVersion = Math.max(0, Number(candidate.sessionVersion) || 0);
    const recordAt = Math.max(0, Number(record.mutationAt || record.createdAt) || 0);
    const candidateAt = Math.max(0, Number(candidate.mutationAt || candidate.createdAt) || 0);
    if (candidateVersion < recordVersion) return false;
    if (candidateVersion === recordVersion && candidateAt <= recordAt) return false;

    if (candidate.operation === 'delete') return true;
    if (candidate.operation === 'set' && candidate.merge !== true) return true;
    if (!['set', 'update'].includes(candidate.operation)) return false;

    const recordFields = getMutationChangedFields(record);
    const candidateFields = new Set(getMutationChangedFields(candidate));
    return recordFields.length > 0
        && recordFields.every((field) => candidateFields.has(field));
}

function findSameDeviceMutationSuccessor(record, records = [], options = {}) {
    return records
        .filter((candidate) => isSameDeviceMutationSuccessor(candidate, record, options))
        .sort((left, right) => (
            Number(right.sessionVersion || 0) - Number(left.sessionVersion || 0)
            || Number(right.mutationAt || right.createdAt || 0)
                - Number(left.mutationAt || left.createdAt || 0)
        ))[0] || null;
}

async function discardSupersededMutation(record, successor) {
    if (!record || !successor) return false;
    await deleteMutationIfCurrent(record.key, record.revision);
    syncMutationJournal(record, {
        status: 'cancelled',
        error: '',
        detail: 'Заменено более новым изменением с этого устройства'
    });
    return true;
}

function createMutationDependency(record = {}, path = '') {
    if (!record?.key) return null;
    return {
        key: String(record.key || '').trim(),
        revision: String(record.revision || '').trim(),
        path: String(path || record.path || '').trim()
    };
}

export async function getDurableMutationDependencyForPath(path, options = {}) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) return null;
    const ownerUid = String(options.ownerUid || '').trim();
    const records = (await listMutations())
        .filter((record) => !ownerUid || !record.ownerUid || record.ownerUid === ownerUid)
        .filter((record) => mutationTouchesPath(record, normalizedPath))
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
    return records.length ? createMutationDependency(records[0], normalizedPath) : null;
}

export async function getDurableMutationDependencyState(dependency = null, options = {}) {
    const normalizedDependency = dependency && typeof dependency === 'object'
        ? {
            key: String(dependency.key || '').trim(),
            revision: String(dependency.revision || '').trim(),
            path: String(dependency.path || options.path || '').trim()
        }
        : null;
    const fallbackPath = String(options.path || normalizedDependency?.path || '').trim();
    let record = normalizedDependency?.key
        ? await getMutation(normalizedDependency.key)
        : null;

    if (!record && fallbackPath) {
        const latestDependency = await getDurableMutationDependencyForPath(fallbackPath, options);
        if (latestDependency) {
            record = await getMutation(latestDependency.key);
        }
    }

    if (!record) {
        return {
            state: 'settled',
            dependency: normalizedDependency
        };
    }

    const currentDependency = createMutationDependency(record, fallbackPath);
    if (record.status === 'quarantined') {
        return {
            state: 'quarantined',
            dependency: currentDependency,
            reason: String(record.quarantineReason || 'stale-session')
        };
    }

    const retryMetadata = getRecordRetryMetadata(record);
    if (record.lastError && retryMetadata.retryable === false) {
        return {
            state: 'blocked',
            dependency: currentDependency,
            reason: String(record.lastError || record.lastErrorCode || 'durable_mutation_failed')
        };
    }

    return {
        state: 'pending',
        dependency: currentDependency,
        status: String(record.status || 'pending'),
        nextRetryAt: Math.max(0, Number(record.nextRetryAt || 0) || 0)
    };
}

async function deleteMutationIfCurrent(key, revision) {
    const normalizedKey = String(key);
    const current = await getMutation(normalizedKey);
    if (current?.revision !== revision) return;

    let indexedDbDeleted = false;
    try {
        await runIndexedDbRequest('readwrite', (store) => store.delete(normalizedKey));
        indexedDbDeleted = true;
    } catch (error) {
        console.warn('[durable-mutations] IndexedDB delete failed, keeping tombstone:', error);
    }

    if (indexedDbDeleted) {
        deleteFallbackMutation(normalizedKey);
    } else {
        putFallbackMutation({
            key: normalizedKey,
            revision: `deleted-${Date.now()}`,
            __deleted: true,
            createdAt: Number(current.createdAt || 0),
            updatedAt: Date.now()
        });
    }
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
        lastError: String(record.lastError || ''),
        lastErrorCode: String(record.lastErrorCode || ''),
        retryable: typeof record.retryable === 'boolean' ? record.retryable : true,
        retryAttempt: Math.max(0, Number(record.retryAttempt) || 0),
        nextRetryAt: Math.max(0, Number(record.nextRetryAt) || 0)
    };
    await putMutation(next);
    syncMutationJournal(next, {
        status: next.lastError && next.retryable ? 'retrying' : (next.lastError ? 'error' : next.status),
        attempts: next.attempts,
        error: next.lastError,
        retryable: next.retryable,
        nextRetryAt: next.nextRetryAt
    });
    return next;
}

async function getUnresolvedMutationDependencies(record = {}) {
    const dependencyKeys = normalizeMutationDependencyKeys(
        record.dependsOnKeys,
        record.key
    );
    if (!dependencyKeys.length) return [];
    const dependencies = await Promise.all(dependencyKeys.map((key) => getMutation(key)));
    return dependencies.filter(Boolean);
}

async function armMutationDependents(completedKey) {
    const normalizedKey = String(completedKey || '').trim();
    if (!normalizedKey) return;
    const records = await listMutations();
    records.forEach((record) => {
        if (!normalizeMutationDependencyKeys(record.dependsOnKeys, record.key)
            .includes(normalizedKey)) {
            return;
        }
        if (
            record.status !== 'quarantined'
            && isSessionWriteSyncAllowed(record.ownerUid)
        ) {
            armMutation(record.key, 0);
        }
    });
}

async function executeMutation(record, firestore = activeFirestore) {
    if (!record?.path || !firestore) return false;
    if (activeOwnerUid && record.ownerUid && record.ownerUid !== activeOwnerUid) return false;

    const unresolvedDependencies = await getUnresolvedMutationDependencies(record);
    if (unresolvedDependencies.length) {
        await updateMutationAttempt(record, {
            status: 'held',
            lastError: '',
            lastErrorCode: '',
            retryable: true,
            nextRetryAt: 0
        });
        syncMutationJournal(record, {
            status: 'held',
            error: '',
            detail: 'Ожидает исходное действие'
        });
        return false;
    }

    const initialDisposition = evaluateSessionBoundRecord(record);
    if (!initialDisposition.allowed) {
        if (initialDisposition.action === 'quarantine') {
            await updateMutationAttempt(record, {
                status: 'quarantined',
                quarantineReason: initialDisposition.reason,
                quarantinedAt: Date.now(),
                lastError: '',
                lastErrorCode: '',
                retryable: false,
                nextRetryAt: 0
            });
            syncMutationJournal(record, {
                status: 'quarantined',
                error: initialDisposition.reason
            });
        } else {
            await updateMutationAttempt(record, {
                status: 'held',
                lastError: '',
                lastErrorCode: '',
                retryable: true,
                nextRetryAt: 0
            });
            syncMutationJournal(record, {
                status: 'held',
                error: ''
            });
        }
        return false;
    }

    const attempts = Math.max(0, Number(record.attempts) || 0) + 1;
    await updateMutationAttempt(record, {
        status: 'syncing',
        attempts,
        lastAttemptAt: Date.now(),
        lastError: '',
        lastErrorCode: '',
        nextRetryAt: 0
    });
    syncMutationJournal(record, {
        status: 'syncing',
        attempts,
        error: ''
    });

    try {
        const commitDisposition = evaluateSessionBoundRecord(record);
        if (!commitDisposition.allowed) {
            if (commitDisposition.action === 'quarantine') {
                await updateMutationAttempt(record, {
                    status: 'quarantined',
                    quarantineReason: commitDisposition.reason,
                    quarantinedAt: Date.now(),
                    lastError: '',
                    lastErrorCode: '',
                    retryable: false,
                    nextRetryAt: 0
                });
                syncMutationJournal(record, {
                    status: 'quarantined',
                    error: commitDisposition.reason
                });
            } else {
                await updateMutationAttempt(record, {
                    status: 'held',
                    lastError: '',
                    lastErrorCode: '',
                    retryable: true,
                    nextRetryAt: 0
                });
                syncMutationJournal(record, {
                    status: 'held',
                    error: ''
                });
            }
            return false;
        }

        await executeMutationRecord(record, firestore);
        await markActionHistoryServerWriteCommitted(record);

        await deleteMutationIfCurrent(record.key, record.revision);
        await armMutationDependents(record.key);
        syncMutationJournal(record, {
            status: 'success',
            attempts,
            error: ''
        });
        armQuarantineReconciliation(record.ownerUid);
        return true;
    } catch (error) {
        const failure = classifyDurableMutationError(error);
        const message = failure.message || 'sync_failed';
        const failureDisposition = evaluateSessionBoundRecord(record);
        if (!failureDisposition.allowed) {
            const quarantined = failureDisposition.action === 'quarantine'
                || failureDisposition.action === 'legacy';
            await updateMutationAttempt(record, {
                status: quarantined ? 'quarantined' : 'held',
                quarantineReason: quarantined ? failureDisposition.reason : '',
                quarantinedAt: quarantined ? Date.now() : 0,
                attempts,
                lastAttemptAt: Date.now(),
                lastError: '',
                lastErrorCode: '',
                retryable: !quarantined,
                nextRetryAt: 0
            });
            syncMutationJournal(record, {
                status: quarantined ? 'quarantined' : 'held',
                attempts,
                error: quarantined ? failureDisposition.reason : ''
            });
            return false;
        }

        const retryAttempt = failure.retryable
            ? Math.max(0, Number(record.retryAttempt) || 0) + 1
            : 0;
        const retryDelayMs = failure.retryable
            ? getDurableMutationRetryDelayMs(retryAttempt)
            : 0;
        const nextRetryAt = retryDelayMs ? Date.now() + retryDelayMs : 0;
        const updatedRecord = await updateMutationAttempt(record, {
            status: failure.retryable ? 'retry-wait' : 'error',
            attempts,
            lastAttemptAt: Date.now(),
            lastError: message,
            lastErrorCode: failure.code,
            diagnosticCode: String(error?.diagnosticCode || ''),
            retryable: failure.retryable,
            retryAttempt,
            nextRetryAt
        });
        syncMutationJournal(record, {
            status: failure.retryable ? 'retrying' : 'error',
            attempts,
            error: message,
            retryable: failure.retryable,
            nextRetryAt
        });
        if (updatedRecord && failure.retryable) {
            armMutation(updatedRecord.key, retryDelayMs);
        }
        throw error;
    }
}

async function executeKey(key) {
    const normalizedKey = String(key);
    timers.delete(normalizedKey);
    const existingRun = inFlightMutations.get(normalizedKey);
    if (existingRun) return existingRun;

    let executedRevision = '';
    const run = (async () => {
        const record = await getMutation(normalizedKey);
        if (!record) return false;
        executedRevision = String(record.revision || '');

        try {
            return await executeMutation(record);
        } catch (error) {
            const classification = classifyDurableMutationError(error);
            if (classification.retryable) {
                console.warn('[durable-mutations] replay failed:', record.key, error);
            } else {
                console.error('[durable-mutations] replay failed:', record.key, error);
            }
            errorHandlers.get(record.key)?.(error);
            return false;
        }
    })();
    inFlightMutations.set(normalizedKey, run);

    try {
        return await run;
    } finally {
        if (inFlightMutations.get(normalizedKey) === run) {
            inFlightMutations.delete(normalizedKey);
        }
        const latest = await getMutation(normalizedKey);
        if (
            latest
            && executedRevision
            && latest.revision !== executedRevision
            && latest.status !== 'quarantined'
            && isSessionWriteSyncAllowed(latest.ownerUid)
        ) {
            armMutation(normalizedKey, 0);
        }
    }
}

function armMutation(key, delayMs = 0) {
    const normalizedKey = String(key);
    cancelMutationTimer(normalizedKey);
    timers.set(normalizedKey, setTimeout(() => {
        void executeKey(normalizedKey);
    }, Math.max(0, Number(delayMs) || 0)));
}

function resolveMutationOwnerUid(options, path = '') {
    const gateOwnerUid = String(getSessionWriteGateSnapshot().ownerUid || '').trim();
    return String(
        options.ownerUid
        || gateOwnerUid
        || activeOwnerUid
        || extractOwnerUid(path)
        || ''
    ).trim();
}

function buildMutationKey(ownerUid, logicalKey, context) {
    if (!ownerUid) return logicalKey;
    if (context.sessionStatus === 'unmanaged') return `${ownerUid}::${logicalKey}`;
    return `${ownerUid}::session:${buildSessionQueueScope(context)}::${logicalKey}`;
}

function createOnlineOnlyMutationError(message, code) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function assertOnlineOnlyMutationAllowed(firestore, ownerUid, sessionContext) {
    if (!firestore) {
        throw createOnlineOnlyMutationError(
            'Не удалось подключиться к серверу.',
            'offline-work/firestore-missing'
        );
    }
    if (isNetworkOffline()) {
        throw createOnlineOnlyMutationError(
            'Нет интернета. В онлайн-режиме изменение не было сохранено.',
            'offline-work/network-required'
        );
    }
    if (!sessionContext.canSynchronize || sessionContext.shouldQuarantine) {
        throw createOnlineOnlyMutationError(
            'Сессия ещё не подтверждена. Изменение не было сохранено.',
            'offline-work/session-unverified'
        );
    }
    if (ownerUid && !isSessionWriteSyncAllowed(ownerUid)) {
        throw createOnlineOnlyMutationError(
            'Сессия ещё не подтверждена. Изменение не было сохранено.',
            'offline-work/session-unverified'
        );
    }
}

async function executeOnlineOnlyMutation(record, firestore) {
    await executeMutationRecord(record, firestore);
}

function scheduleOnlineOnlyCommit(key, factory) {
    const previousSchedule = mutationScheduleChains.get(key) || Promise.resolve();
    const operation = previousSchedule
        .catch(() => false)
        .then(factory);
    const trackedOperation = operation.finally(() => {
        if (mutationScheduleChains.get(key) === trackedOperation) {
            mutationScheduleChains.delete(key);
        }
    });
    mutationScheduleChains.set(key, trackedOperation);
    return trackedOperation;
}

function buildOnlineOnlyRecord(options, key, ownerUid, sessionContext, actions = null) {
    const operation = actions
        ? 'batch'
        : ['set', 'update', 'delete'].includes(options.operation)
            ? options.operation
            : 'set';
    return {
        key,
        revision: createRevision(),
        ownerUid,
        logicalKey: String(options.key || options.path || key),
        originDeviceId: sessionContext.originDeviceId,
        originDeviceHash: sessionContext.originDeviceHash,
        sessionVersion: sessionContext.sessionVersion,
        originSessionStatus: sessionContext.sessionStatus,
        operation,
        path: actions?.[0]?.path || String(options.path || '').trim(),
        actions,
        baseSnapshot: options.baseSnapshot || {
            captured: false,
            exists: false,
            data: null,
            capturedAt: Date.now()
        },
        data: actions
            ? null
            : options.data === undefined
                ? null
                : encodeFirestoreValue(options.data),
        merge: options.merge === true,
        precondition: normalizeMutationPrecondition(options.precondition),
        dependsOnKeys: normalizeMutationDependencyKeys(options.dependsOnKeys, key),
        changeContext: normalizeMutationChangeContext(options.changeContext),
        createdAt: Date.now(),
        mutationAt: getSessionAdjustedNow(),
        clockTrusted: sessionContext.clockTrusted === true
    };
}

async function commitOnlineOnlyRecord(options, record, firestore, ownerUid) {
    try {
        if (
            ownerUid
            && !isNetworkOffline()
            && !isSessionWriteSyncAllowed(ownerUid)
        ) {
            await waitForSessionWriteAccess(ownerUid, {
                timeoutMs: 6_000,
                requireVerified: true
            });
        }
        const refreshedSessionContext = getSessionWriteRecordContext(ownerUid);
        assertOnlineOnlyMutationAllowed(firestore, ownerUid, refreshedSessionContext);
        const commitRecord = {
            ...record,
            originDeviceId: refreshedSessionContext.originDeviceId,
            originDeviceHash: refreshedSessionContext.originDeviceHash,
            sessionVersion: refreshedSessionContext.sessionVersion,
            originSessionStatus: refreshedSessionContext.sessionStatus,
            mutationAt: getSessionAdjustedNow(),
            clockTrusted: refreshedSessionContext.clockTrusted === true
        };
        await executeOnlineOnlyMutation(commitRecord, firestore);
        await markActionHistoryServerWriteCommitted(commitRecord);
        await finalizeMutationActionHistory(commitRecord, {
            ...options,
            firestore
        });
        return {
            persisted: false,
            committed: true,
            onlineOnly: true,
            key: record.key,
            revision: record.revision
        };
    } catch (error) {
        try {
            options.onError?.(error);
        } catch (_) {}
        throw error;
    }
}

async function commitMutationWithoutDurableStorage(
    options,
    record,
    firestore,
    ownerUid,
    sessionContext,
    previousRecord = null
) {
    if (previousRecord) {
        // Do not let a newer memory-only revision replace an older durable queue item.
        putFallbackMutation(previousRecord);
        const error = createOnlineOnlyMutationError(
            'Не удалось надёжно сохранить изменение на устройстве. Освободите место и повторите.',
            'offline-storage/unavailable'
        );
        try {
            options.onError?.(error);
        } catch (_) {}
        throw error;
    }

    try {
        assertOnlineOnlyMutationAllowed(firestore, ownerUid, sessionContext);
        await executeOnlineOnlyMutation(record, firestore);
        await markActionHistoryServerWriteCommitted(record);
        await deleteMutationIfCurrent(record.key, record.revision);
        syncMutationJournal(record, {
            status: 'success',
            attempts: 1,
            error: '',
            detail: 'Отправлено сразу: локальное хранилище было недоступно'
        });
        return {
            persisted: false,
            committed: true,
            recoveredOnline: true,
            key: record.key,
            revision: record.revision
        };
    } catch (error) {
        await deleteMutationIfCurrent(record.key, record.revision);
        syncMutationJournal(record, {
            status: 'error',
            attempts: 1,
            error: String(error?.message || error || 'write_failed'),
            retryable: false,
            nextRetryAt: 0,
            detail: 'Локальное хранилище было недоступно'
        });
        try {
            options.onError?.(error);
        } catch (_) {}
        throw error;
    }
}

async function scheduleDurableFirestoreMutationInternal(options = {}) {
    const path = String(options.path || '').trim();
    const logicalKey = String(options.key || path).trim();
    if (!path || !logicalKey) throw new Error('durable_mutation_path_missing');

    activeFirestore = options.firestore || activeFirestore;
    const ownerUid = resolveMutationOwnerUid(options, path);
    const sessionContext = getSessionWriteRecordContext(ownerUid);
    const key = buildMutationKey(ownerUid, logicalKey, sessionContext);
    const previousRecord = await getMutation(key);
    const baseSnapshot = await captureMutationBaseSnapshot(
        options,
        activeFirestore,
        path,
        previousRecord
    );
    const preserveJournal = previousRecord && previousRecord.status !== 'syncing';
    const nextRecord = {
        key,
        revision: createRevision(),
        journalId: preserveJournal
            ? (previousRecord.journalId || createSyncJournalId('data', key))
            : createSyncJournalId('data', key),
        ownerUid,
        logicalKey,
        originDeviceId: sessionContext.originDeviceId,
        originDeviceHash: sessionContext.originDeviceHash,
        sessionVersion: sessionContext.sessionVersion,
        originSessionStatus: sessionContext.sessionStatus,
        reconcileMode: normalizeReconcileMode(options),
        baseSnapshot,
        operation: ['set', 'update', 'delete'].includes(options.operation)
            ? options.operation
            : 'set',
        path,
        data: options.data === undefined ? null : encodeFirestoreValue(options.data),
        changeContext: normalizeMutationChangeContext(options.changeContext),
        merge: options.merge === true,
        precondition: normalizeMutationPrecondition(options.precondition),
        dependsOnKeys: normalizeMutationDependencyKeys(options.dependsOnKeys, key),
        createdAt: Date.now(),
        mutationAt: getSessionAdjustedNow(),
        clockTrusted: sessionContext.clockTrusted === true,
        updatedAt: Date.now(),
        status: sessionContext.shouldQuarantine ? 'quarantined' : 'pending',
        quarantineReason: sessionContext.shouldQuarantine ? 'stale-session' : '',
        quarantinedAt: sessionContext.shouldQuarantine ? Date.now() : 0,
        attempts: preserveJournal ? Number(previousRecord.attempts || 0) : 0,
        lastAttemptAt: preserveJournal ? Number(previousRecord.lastAttemptAt || 0) : 0,
        lastError: '',
        lastErrorCode: '',
        retryable: !sessionContext.shouldQuarantine,
        retryAttempt: 0,
        nextRetryAt: 0
    };
    const record = {
        ...coalesceMutation(previousRecord, nextRecord),
        baseSnapshot: previousRecord?.baseSnapshot?.captured === true
            ? previousRecord.baseSnapshot
            : baseSnapshot,
        reconcileMode: previousRecord?.reconcileMode || nextRecord.reconcileMode,
        changeContext: mergeMutationChangeContexts(
            previousRecord?.changeContext,
            nextRecord.changeContext
        ),
        precondition: nextRecord.precondition,
        dependsOnKeys: nextRecord.dependsOnKeys,
        mutationAt: nextRecord.mutationAt,
        clockTrusted: nextRecord.clockTrusted
    };

    if (typeof options.onError === 'function') {
        errorHandlers.set(key, options.onError);
    }

    const persisted = await putMutation(record);
    syncMutationJournal(record, {
        status: record.status === 'quarantined' ? 'quarantined' : 'pending',
        attempts: Number(record.attempts || 0),
        error: record.status === 'quarantined' ? record.quarantineReason : '',
        retryable: record.status !== 'quarantined',
        nextRetryAt: 0
    });
    if (!persisted) {
        const result = await commitMutationWithoutDurableStorage(
            options,
            record,
            activeFirestore,
            ownerUid,
            sessionContext,
            previousRecord
        );
        await finalizeMutationActionHistory(record, options);
        return result;
    }

    await finalizeMutationActionHistory(record, options);

    if (sessionContext.canSynchronize && record.status !== 'quarantined') {
        armMutation(key, options.delayMs);
    }
    return { persisted: true, key, revision: record.revision };
}

export function scheduleDurableFirestoreMutation(options = {}) {
    const path = String(options.path || '').trim();
    const logicalKey = String(options.key || path).trim();
    if (!path || !logicalKey) {
        return Promise.reject(new Error('durable_mutation_path_missing'));
    }

    activeFirestore = options.firestore || activeFirestore;
    const ownerUid = resolveMutationOwnerUid(options, path);
    const sessionContext = getSessionWriteRecordContext(ownerUid);
    const key = buildMutationKey(ownerUid, logicalKey, sessionContext);
    if (isOnlineOnlyWorkMode()) {
        return scheduleOnlineOnlyCommit(key, async () => {
            const baseSnapshot = await captureMutationBaseSnapshot(
                options,
                activeFirestore,
                path
            );
            const record = buildOnlineOnlyRecord(
                { ...options, baseSnapshot },
                key,
                ownerUid,
                sessionContext
            );
            return commitOnlineOnlyRecord(options, record, activeFirestore, ownerUid);
        });
    }
    const previousSchedule = mutationScheduleChains.get(key) || Promise.resolve();
    const operation = previousSchedule
        .catch(() => false)
        .then(() => scheduleDurableFirestoreMutationInternal(options));
    const trackedOperation = operation.finally(() => {
        if (mutationScheduleChains.get(key) === trackedOperation) {
            mutationScheduleChains.delete(key);
        }
    });

    mutationScheduleChains.set(key, trackedOperation);
    return trackedOperation;
}

export async function scheduleDurableFirestoreBatch(options = {}) {
    const rawActions = Array.isArray(options.actions) ? options.actions : [];
    let actions = rawActions
        .map((action) => ({
            operation: ['set', 'update', 'delete'].includes(action?.operation)
                ? action.operation
                : 'set',
            path: String(action?.path || '').trim(),
            data: action?.data === undefined ? null : encodeFirestoreValue(action.data),
            merge: action?.merge === true,
            precondition: normalizeMutationPrecondition(action?.precondition),
            providedBaseSnapshot: action?.baseSnapshot || null
        }))
        .filter((action) => action.path);
    if (!actions.length) throw new Error('durable_mutation_batch_empty');

    const logicalKey = String(
        options.key
        || `batch:${actions.map((action) => action.path).join('|')}`
    ).trim();
    activeFirestore = options.firestore || activeFirestore;
    const ownerUid = resolveMutationOwnerUid(
        options,
        actions.map((action) => action.path).find(Boolean) || ''
    );
    const sessionContext = getSessionWriteRecordContext(ownerUid);
    const key = buildMutationKey(ownerUid, logicalKey, sessionContext);
    const previousRecord = isOnlineOnlyWorkMode() ? null : await getMutation(key);
    actions = await Promise.all(actions.map(async (action) => {
        const previousAction = (Array.isArray(previousRecord?.actions)
            ? previousRecord.actions
            : []).find((candidate) => candidate.path === action.path);
        const baseSnapshot = await captureMutationBaseSnapshot(
            { baseSnapshot: action.providedBaseSnapshot },
            activeFirestore,
            action.path,
            previousAction || null
        );
        const { providedBaseSnapshot, ...rest } = action;
        return { ...rest, baseSnapshot };
    }));
    if (isOnlineOnlyWorkMode()) {
        const record = buildOnlineOnlyRecord(options, key, ownerUid, sessionContext, actions);
        return scheduleOnlineOnlyCommit(key, () => commitOnlineOnlyRecord(
            options,
            record,
            activeFirestore,
            ownerUid
        ));
    }
    const preserveJournal = previousRecord && previousRecord.status !== 'syncing';
    const record = {
        key,
        revision: createRevision(),
        journalId: preserveJournal
            ? (previousRecord.journalId || createSyncJournalId('data', key))
            : createSyncJournalId('data', key),
        ownerUid,
        logicalKey,
        originDeviceId: sessionContext.originDeviceId,
        originDeviceHash: sessionContext.originDeviceHash,
        sessionVersion: sessionContext.sessionVersion,
        originSessionStatus: sessionContext.sessionStatus,
        reconcileMode: 'manual',
        baseSnapshot: {
            captured: false,
            exists: false,
            data: null,
            capturedAt: Date.now()
        },
        operation: 'batch',
        path: actions[0].path,
        actions,
        changeContext: normalizeMutationChangeContext(options.changeContext),
        dependsOnKeys: normalizeMutationDependencyKeys(options.dependsOnKeys, key),
        createdAt: Date.now(),
        mutationAt: getSessionAdjustedNow(),
        clockTrusted: sessionContext.clockTrusted === true,
        updatedAt: Date.now(),
        status: sessionContext.shouldQuarantine ? 'quarantined' : 'pending',
        quarantineReason: sessionContext.shouldQuarantine ? 'stale-session' : '',
        quarantinedAt: sessionContext.shouldQuarantine ? Date.now() : 0,
        attempts: preserveJournal ? Number(previousRecord.attempts || 0) : 0,
        lastAttemptAt: preserveJournal ? Number(previousRecord.lastAttemptAt || 0) : 0,
        lastError: '',
        lastErrorCode: '',
        retryable: !sessionContext.shouldQuarantine,
        retryAttempt: 0,
        nextRetryAt: 0
    };

    if (typeof options.onError === 'function') {
        errorHandlers.set(key, options.onError);
    }

    const persisted = await putMutation(record);
    syncMutationJournal(record, {
        status: record.status === 'quarantined' ? 'quarantined' : 'pending',
        attempts: Number(record.attempts || 0),
        error: record.status === 'quarantined' ? record.quarantineReason : '',
        retryable: record.status !== 'quarantined',
        nextRetryAt: 0
    });
    if (!persisted) {
        const result = await commitMutationWithoutDurableStorage(
            options,
            record,
            activeFirestore,
            ownerUid,
            sessionContext,
            previousRecord
        );
        await finalizeMutationActionHistory(record, options);
        return result;
    }

    await finalizeMutationActionHistory(record, options);

    if (sessionContext.canSynchronize && record.status !== 'quarantined') {
        armMutation(key, options.delayMs);
    }
    return { persisted: true, key, revision: record.revision };
}

async function inspectQuarantinedBatchRecord(record, firestore, sessionContext) {
    const actions = Array.isArray(record?.actions) ? record.actions : [];
    if (!actions.length) {
        return { resolution: 'conflict', reason: 'atomic-batch-empty', conflicts: [] };
    }

    return commitRunTransaction(firestore, async (transaction) => {
        const conflicts = [];
        for (const action of actions) {
            const reference = doc(firestore, action.path);
            const snapshot = await transaction.get(reference);
            const result = reconcileDurableMutation(
                {
                    ...record,
                    operation: action.operation,
                    path: action.path,
                    data: action.data,
                    merge: action.merge === true,
                    reconcileMode: 'manual',
                    baseSnapshot: {
                        captured: false,
                        exists: false,
                        data: null
                    }
                },
                {
                    exists: snapshot.exists(),
                    data: snapshot.exists() ? snapshot.data() || {} : null
                },
                sessionContext
            );
            if (result.resolution !== 'skip') {
                conflicts.push({ path: action.path, reason: result.reason || 'not-applied' });
            }
        }

        if (!conflicts.length) {
            return {
                resolution: 'skip',
                reason: 'atomic-batch-already-reflected',
                conflicts: []
            };
        }
        return {
            resolution: 'conflict',
            reason: 'atomic-batch-requires-review',
            conflicts
        };
    });
}

async function reconcileQuarantinedMutationRecord(record, firestore, sessionContext) {
    if (!record?.key || !record?.path || !firestore) {
        return { resolution: 'conflict', reason: 'reconciliation-input-missing' };
    }

    let outcome = null;
    try {
        if (record.operation === 'batch') {
            outcome = await inspectQuarantinedBatchRecord(
                record,
                firestore,
                sessionContext
            );
        } else {
            await commitRunTransaction(firestore, async (transaction) => {
                const reference = doc(firestore, record.path);
                const snapshot = await transaction.get(reference);
                outcome = reconcileDurableMutation(
                    record,
                    {
                        exists: snapshot.exists(),
                        data: snapshot.exists() ? snapshot.data() || {} : null
                    },
                    sessionContext
                );

                if (outcome.resolution !== 'apply') return;
                if (outcome.operation === 'delete') {
                    transaction.delete(reference);
                    return;
                }

                const decoratedData = decodeFirestoreValue(
                    attachDurableSyncMetadata(
                        outcome.data || {},
                        buildDurableSyncMetadata(record, sessionContext)
                    )
                );
                if (outcome.operation === 'update') {
                    transaction.update(reference, decoratedData);
                } else if (outcome.merge === true) {
                    transaction.set(reference, decoratedData, { merge: true });
                } else {
                    transaction.set(reference, decoratedData);
                }
            });
        }
    } catch (error) {
        return {
            resolution: 'failed',
            reason: String(error?.message || error || 'reconciliation-failed'),
            error
        };
    }

    if (!outcome) {
        return { resolution: 'failed', reason: 'reconciliation-result-missing' };
    }

    if (outcome.resolution === 'apply' || outcome.resolution === 'skip') {
        await markActionHistoryServerWriteCommitted(record);
        await deleteMutationIfCurrent(record.key, record.revision);
        syncMutationJournal(record, {
            status: 'success',
            error: '',
            detail: outcome.resolution === 'apply'
                ? 'Изменения безопасно объединены'
                : [
                    'local-change-already-reflected',
                    'atomic-batch-already-reflected',
                    'already-deleted'
                ].includes(outcome.reason)
                    ? 'Изменение уже сохранено на сервере'
                    : 'Сохранена более новая версия'
        });
        return outcome;
    }

    const conflictPaths = (Array.isArray(outcome.conflicts) ? outcome.conflicts : [])
        .map((item) => String(item?.path || '').trim())
        .filter(Boolean)
        .slice(0, 12);
    const updatedRecord = await updateMutationAttempt(record, {
        status: 'quarantined',
        quarantineReason: outcome.reason || 'content-conflict',
        conflictPaths,
        reconcileAttemptedSessionVersion: Number(sessionContext.sessionVersion || 0),
        reconcileAttemptedSchemaVersion: RECONCILIATION_SCHEMA_VERSION,
        reconcileAttemptedAt: Date.now(),
        retryable: false,
        nextRetryAt: 0
    });
    syncMutationJournal(updatedRecord || record, {
        status: 'quarantined',
        error: outcome.reason || 'content-conflict',
        detail: conflictPaths.length
            ? `Нужно проверить: ${conflictPaths.join(', ')}`
            : 'Требуется ручная проверка'
    });
    return outcome;
}

export async function reconcileQuarantinedDurableFirestoreMutations(options = {}) {
    const firestore = options.firestore || activeFirestore;
    const ownerUid = String(options.ownerUid || activeOwnerUid || '').trim();
    if (!firestore || !ownerUid || !isSessionWriteSyncAllowed(ownerUid)) {
        return { resolved: 0, applied: 0, skipped: 0, conflicts: 0, failed: 0 };
    }

    const sessionContext = getSessionWriteRecordContext(ownerUid);
    const sessionVersion = Number(sessionContext.sessionVersion || 0);
    const allRecords = await listMutations();
    const records = allRecords
        .filter((record) => !record.ownerUid || record.ownerUid === ownerUid)
        .filter((record) => record.status === 'quarantined')
        .filter((record) => (
            options.force === true
            || Number(record.reconcileAttemptedSessionVersion || 0) !== sessionVersion
            || Number(record.reconcileAttemptedSchemaVersion || 0) !== RECONCILIATION_SCHEMA_VERSION
        ))
        .sort((a, b) => Number(a.mutationAt || a.createdAt || 0)
            - Number(b.mutationAt || b.createdAt || 0));

    const summary = {
        resolved: 0,
        applied: 0,
        skipped: 0,
        conflicts: 0,
        failed: 0
    };

    for (const record of records) {
        const successor = findSameDeviceMutationSuccessor(record, allRecords, {
            includeQuarantined: true
        });
        if (successor) {
            await discardSupersededMutation(record, successor);
            summary.resolved += 1;
            summary.skipped += 1;
            continue;
        }
        const hasNewerPendingForPath = allRecords.some((candidate) => (
            candidate?.key !== record.key
            && candidate?.status !== 'quarantined'
            && (!candidate?.ownerUid || candidate.ownerUid === ownerUid)
            && mutationTouchesPath(candidate, record.path)
        ));
        if (hasNewerPendingForPath) continue;

        const result = await reconcileQuarantinedMutationRecord(
            record,
            firestore,
            sessionContext
        );
        if (result.resolution === 'apply') {
            summary.resolved += 1;
            summary.applied += 1;
        } else if (result.resolution === 'skip') {
            summary.resolved += 1;
            summary.skipped += 1;
        } else if (result.resolution === 'conflict') {
            summary.conflicts += 1;
        } else {
            summary.failed += 1;
        }
    }
    return summary;
}

export async function replayDurableFirestoreMutations(options = {}) {
    if (isOnlineOnlyWorkMode()) return { replayed: 0, pending: 0, skipped: 'online-only' };
    activeFirestore = options.firestore || activeFirestore;
    activeOwnerUid = String(options.ownerUid || activeOwnerUid || '').trim();
    if (!activeFirestore || !activeOwnerUid) return { replayed: 0, pending: 0 };
    if (!isSessionWriteSyncAllowed(activeOwnerUid)) {
        cancelAllMutationTimers();
        return { replayed: 0, pending: 0, skipped: 'session-unverified' };
    }

    const reconciliation = options.reconcileQuarantined === false
        ? null
        : await reconcileQuarantinedDurableFirestoreMutations({
            firestore: activeFirestore,
            ownerUid: activeOwnerUid,
            force: options.forceReconciliation === true
        });

    const candidateRecords = (await listMutations())
        .filter((record) => !record.ownerUid || record.ownerUid === activeOwnerUid)
        .sort((a, b) => Number(a.updatedAt || 0) - Number(b.updatedAt || 0));
    const gateContext = getSessionWriteRecordContext(activeOwnerUid);
    const records = [];
    let quarantined = 0;

    for (const candidate of candidateRecords) {
        let record = await ensureMutationJournalRecord(candidate);
        if (!record || record.status === 'quarantined') {
            quarantined += record?.status === 'quarantined' ? 1 : 0;
            continue;
        }

        const disposition = evaluateSessionBoundRecord(record);
        if (disposition.action === 'legacy' && options.adoptLegacy === true) {
            record = await updateMutationAttempt(record, {
                originDeviceId: gateContext.originDeviceId,
                originDeviceHash: gateContext.originDeviceHash,
                sessionVersion: gateContext.sessionVersion,
                status: 'pending',
                quarantineReason: '',
                quarantinedAt: 0,
                lastError: '',
                lastErrorCode: '',
                retryable: true,
                retryAttempt: 0,
                nextRetryAt: 0
            }) || record;
        } else if (!disposition.allowed) {
            if (disposition.action === 'quarantine') {
                await updateMutationAttempt(record, {
                    status: 'quarantined',
                    quarantineReason: disposition.reason,
                    quarantinedAt: Date.now(),
                    lastError: '',
                    lastErrorCode: '',
                    retryable: false,
                    nextRetryAt: 0
                });
                syncMutationJournal(record, {
                    status: 'quarantined',
                    error: disposition.reason
                });
                quarantined += 1;
            }
            continue;
        }
        records.push(record);
    }

    let immediate = 0;
    let scheduled = 0;
    let blocked = 0;
    records.forEach((record) => {
        const retryMetadata = getRecordRetryMetadata(record);
        const hasFailed = Boolean(String(record.lastError || '').trim());
        if (hasFailed && retryMetadata.retryable === false) {
            blocked += 1;
            return;
        }
        const delayMs = getRecordRetryDelayMs(record, options);
        armMutation(record.key, delayMs);
        if (delayMs > 0) scheduled += 1;
        else immediate += 1;
    });
    return {
        replayed: immediate + scheduled,
        immediate,
        scheduled,
        blocked,
        pending: immediate + scheduled,
        quarantined,
        reconciliation
    };
}

export async function listPendingDurableFirestoreMutations(options = {}) {
    if (isOnlineOnlyWorkMode()) return [];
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
                    path: String(action?.path || ''),
                    changedFields: action?.data && typeof action.data === 'object'
                        ? Object.keys(action.data).filter((field) => !field.startsWith('__'))
                        : []
                }))
                : [],
            changedFields: record?.data && typeof record.data === 'object'
                ? Object.keys(record.data).filter((field) => !field.startsWith('__'))
                : [],
            changeSummary: getMutationChangeSummary(record),
            review: getMutationReview(record),
            createdAt: Number(record.createdAt || 0),
            mutationAt: Number(record.mutationAt || 0),
            updatedAt: Number(record.updatedAt || 0),
            status: String(record.status || 'pending'),
            sessionVersion: Number(record.sessionVersion || 0),
            originDeviceHash: String(record.originDeviceHash || ''),
            originSessionStatus: String(record.originSessionStatus || ''),
            quarantineReason: String(record.quarantineReason || ''),
            quarantinedAt: Number(record.quarantinedAt || 0),
            reconcileMode: String(record.reconcileMode || 'manual'),
            dependsOnKeys: normalizeMutationDependencyKeys(
                record.dependsOnKeys,
                record.key
            ),
            baseSnapshotCaptured: record.baseSnapshot?.captured === true,
            conflictPaths: Array.isArray(record.conflictPaths)
                ? record.conflictPaths.map((path) => String(path || '')).filter(Boolean)
                : [],
            attempts: Number(record.attempts || 0),
            lastAttemptAt: Number(record.lastAttemptAt || 0),
            lastError: String(record.lastError || ''),
            lastErrorCode: String(record.lastErrorCode || ''),
            diagnosticCode: String(record.diagnosticCode || ''),
            retryable: getRecordRetryMetadata(record).retryable,
            retryAttempt: Math.max(0, Number(record.retryAttempt) || 0),
            nextRetryAt: Math.max(0, Number(record.nextRetryAt) || 0),
            journalId: String(record.journalId || '')
        }));
}

async function readMutationServerSnapshot(record, firestore, options = {}) {
    if (!record?.path || !firestore) {
        return {
            known: false,
            exists: false,
            data: null,
            source: '',
            checkedAt: 0,
            error: 'firestore-unavailable'
        };
    }

    const reference = doc(firestore, record.path);
    if (options.preferCache === true) {
        try {
            const cachedSnapshot = await getDocFromCache(reference);
            return {
                known: true,
                exists: cachedSnapshot.exists(),
                data: cachedSnapshot.exists() ? cachedSnapshot.data() || {} : null,
                source: 'cache',
                checkedAt: Date.now(),
                error: ''
            };
        } catch (error) {
            return {
                known: false,
                exists: false,
                data: null,
                source: '',
                checkedAt: Date.now(),
                error: String(error?.message || error || 'cache-read-failed')
            };
        }
    }
    try {
        const snapshot = await fetchDoc(reference);
        return {
            known: true,
            exists: snapshot.exists(),
            data: snapshot.exists() ? snapshot.data() || {} : null,
            source: snapshot.metadata?.fromCache === true ? 'cache' : 'server',
            checkedAt: Date.now(),
            error: ''
        };
    } catch (error) {
        try {
            const cachedSnapshot = await getDocFromCache(reference);
            return {
                known: true,
                exists: cachedSnapshot.exists(),
                data: cachedSnapshot.exists() ? cachedSnapshot.data() || {} : null,
                source: 'cache',
                checkedAt: Date.now(),
                error: String(error?.message || error || '')
            };
        } catch (_) {
            return {
                known: false,
                exists: false,
                data: null,
                source: '',
                checkedAt: Date.now(),
                error: String(error?.message || error || 'server-read-failed')
            };
        }
    }
}

export async function inspectDurableFirestoreMutation(key, options = {}) {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return { ok: false, skipped: 'missing-key' };
    const record = await getMutation(normalizedKey);
    if (!record) return { ok: false, skipped: 'missing-record' };

    const serverSnapshot = await readMutationServerSnapshot(
        record,
        options.firestore || activeFirestore,
        options
    );
    return {
        ok: true,
        key: normalizedKey,
        status: String(record.status || 'pending'),
        mutationAt: Number(record.mutationAt || record.createdAt || 0),
        createdAt: Number(record.createdAt || 0),
        quarantinedAt: Number(record.quarantinedAt || 0),
        updatedAt: Number(record.updatedAt || 0),
        review: getMutationReview(record, serverSnapshot),
        serverKnown: serverSnapshot.known === true,
        serverSource: String(serverSnapshot.source || ''),
        serverCheckedAt: Number(serverSnapshot.checkedAt || 0),
        error: String(serverSnapshot.error || '')
    };
}

export async function retryDurableFirestoreMutation(key) {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return { ok: false, skipped: 'missing-key' };
    const record = await getMutation(normalizedKey);
    if (!record) return { ok: false, skipped: 'missing-record' };
    if (record.status === 'quarantined') {
        return { ok: false, skipped: 'quarantined' };
    }
    if (!isSessionWriteSyncAllowed(record.ownerUid)) {
        return { ok: false, skipped: 'session-unverified' };
    }

    cancelMutationTimer(normalizedKey);
    const updatedRecord = await updateMutationAttempt(record, {
        status: 'pending',
        lastError: '',
        lastErrorCode: '',
        retryable: true,
        retryAttempt: 0,
        nextRetryAt: 0,
        updatedAt: Date.now()
    });
    syncMutationJournal(updatedRecord || record, {
        status: 'pending',
        error: '',
        retryable: true,
        nextRetryAt: 0
    });
    const ok = await executeKey(normalizedKey);
    return { ok };
}

export async function resolveQuarantinedDurableMutation(key, resolution) {
    const normalizedKey = String(key || '').trim();
    const normalizedResolution = String(resolution || '').trim();
    if (!normalizedKey) return { ok: false, skipped: 'missing-key' };
    if (!['keep-server', 'apply-local', 'retry-safe'].includes(normalizedResolution)) {
        return { ok: false, skipped: 'invalid-resolution' };
    }

    const record = await getMutation(normalizedKey);
    if (!record) return { ok: false, skipped: 'missing-record' };
    if (record.status !== 'quarantined') {
        return { ok: false, skipped: 'not-quarantined' };
    }

    if (normalizedResolution === 'keep-server') {
        await markActionHistorySourceCancelled(record);
        await deleteMutationIfCurrent(record.key, record.revision);
        syncMutationJournal(record, {
            status: 'cancelled',
            error: '',
            detail: 'Оставлена серверная версия'
        });
        return { ok: true, resolution: normalizedResolution };
    }

    if (!isSessionWriteSyncAllowed(record.ownerUid)) {
        return { ok: false, skipped: 'session-unverified' };
    }

    const successor = findSameDeviceMutationSuccessor(record, await listMutations(), {
        includeQuarantined: true
    });
    if (successor) {
        await discardSupersededMutation(record, successor);
        return {
            ok: true,
            resolution: 'keep-server',
            reason: 'newer-same-device-version',
            superseded: true
        };
    }

    if (normalizedResolution === 'retry-safe') {
        const result = await reconcileQuarantinedMutationRecord(
            record,
            activeFirestore,
            getSessionWriteRecordContext(record.ownerUid)
        );
        return {
            ok: ['apply', 'skip'].includes(result.resolution),
            resolution: result.resolution,
            reason: result.reason || ''
        };
    }

    if (normalizedResolution === 'apply-local') {
        const safeResult = await reconcileQuarantinedMutationRecord(
            record,
            activeFirestore,
            getSessionWriteRecordContext(record.ownerUid)
        );
        if (safeResult.resolution === 'skip') {
            return {
                ok: true,
                resolution: 'keep-server',
                reason: safeResult.reason || 'remote-version-kept',
                superseded: true
            };
        }
        if (safeResult.resolution === 'apply') {
            return {
                ok: true,
                resolution: 'apply-local',
                reason: safeResult.reason || '',
                safelyMerged: true
            };
        }
        if (safeResult.resolution === 'failed') {
            return {
                ok: false,
                resolution: 'failed',
                reason: safeResult.reason || 'reconciliation-failed'
            };
        }
    }

    const sessionContext = getSessionWriteRecordContext(record.ownerUid);
    const updatedRecord = await updateMutationAttempt(record, {
        originDeviceId: sessionContext.originDeviceId,
        originDeviceHash: sessionContext.originDeviceHash,
        sessionVersion: sessionContext.sessionVersion,
        originSessionStatus: sessionContext.sessionStatus,
        status: 'pending',
        quarantineReason: '',
        quarantinedAt: 0,
        conflictPaths: [],
        reconcileAttemptedSessionVersion: 0,
        reconcileAttemptedAt: 0,
        retryable: true,
        retryAttempt: 0,
        nextRetryAt: 0,
        lastError: '',
        lastErrorCode: ''
    });
    syncMutationJournal(updatedRecord || record, {
        status: 'pending',
        error: '',
        detail: 'Выбрана локальная версия'
    });
    const ok = await executeKey(normalizedKey);
    return { ok, resolution: normalizedResolution };
}

function decodeActionHistoryPatch(data = {}) {
    return Object.fromEntries(Object.entries(data || {}).map(([path, value]) => [
        path,
        isActionHistoryMissingField(value)
            ? deleteField()
            : decodeFirestoreValue(value)
    ]));
}

function buildActionHistoryTransitionAction(target, direction) {
    const expected = direction === 'undo' ? target.after : target.before;
    const desired = direction === 'undo' ? target.before : target.after;
    if (!expected || !desired || expected.captured !== true || desired.captured !== true) {
        const error = new Error('Для этого действия не сохранено безопасное состояние документа.');
        error.code = 'action-history/state-unavailable';
        error.diagnosticCode = 'TD-ACT-STATE-001';
        throw error;
    }

    if (target.kind === 'patch') {
        return {
            operation: 'update',
            path: target.path,
            data: decodeActionHistoryPatch(desired.data || {}),
            precondition: {
                mode: 'fields-match',
                exists: expected.exists !== false,
                fields: decodeFirestoreValue(expected.data || {})
            }
        };
    }

    return {
        operation: desired.exists === true ? 'set' : 'delete',
        path: target.path,
        data: desired.exists === true
            ? decodeFirestoreValue(desired.writeData || desired.data || {})
            : null,
        merge: false,
        precondition: {
            mode: 'document-match',
            exists: expected.exists === true,
            data: expected.exists === true
                ? decodeFirestoreValue(expected.data || {})
                : null,
            ignoredPaths: Array.isArray(target.volatilePaths)
                ? target.volatilePaths
                : []
        }
    };
}

export async function scheduleDurableActionHistoryTransition(options = {}) {
    const entry = options.entry && typeof options.entry === 'object' ? options.entry : null;
    const direction = options.direction === 'redo' ? 'redo' : 'undo';
    if (!entry?.id || !Array.isArray(entry.targets) || !entry.targets.length) {
        const error = new Error('Действие не содержит данных для отмены.');
        error.code = 'action-history/entry-invalid';
        throw error;
    }
    const actions = entry.targets.map((target) => (
        buildActionHistoryTransitionAction(target, direction)
    ));
    return scheduleDurableFirestoreBatch({
        key: `action-history-transition:${entry.id}:${direction}`,
        firestore: options.firestore || activeFirestore,
        ownerUid: options.ownerUid || entry.ownerUid,
        actions,
        dependsOnKeys: entry.sourceQueueKey ? [entry.sourceQueueKey] : [],
        delayMs: 0,
        skipActionHistory: true,
        onError: options.onError
    });
}

export function subscribeDurableMutationQueue(listener) {
    queueListeners.add(listener);
    return () => queueListeners.delete(listener);
}

export async function flushDurableFirestoreMutations(options = {}) {
    if (isOnlineOnlyWorkMode()) {
        return { flushed: 0, failed: 0, timedOut: false, skipped: 'online-only' };
    }
    activeFirestore = options.firestore || activeFirestore;
    activeOwnerUid = String(options.ownerUid || activeOwnerUid || '').trim();
    if (!isSessionWriteSyncAllowed(activeOwnerUid)) {
        cancelAllMutationTimers();
        return {
            flushed: 0,
            failed: 0,
            timedOut: false,
            skipped: 'session-unverified'
        };
    }
    const records = (await listMutations())
        .filter((record) => !activeOwnerUid || !record.ownerUid || record.ownerUid === activeOwnerUid)
        .filter((record) => record.status !== 'quarantined');

    records.forEach((record) => {
        cancelMutationTimer(record.key);
    });

    let settledResults = null;
    const commitTask = Promise.allSettled(
        records.map((record) => executeKey(record.key))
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
                ? settledResults.filter((result) => (
                    result.status === 'rejected' || result.value !== true
                )).length
                : 0,
            timedOut
        };
    }

    await commitTask;
    return {
        flushed: records.length,
        failed: settledResults.filter((result) => (
            result.status === 'rejected' || result.value !== true
        )).length,
        timedOut: false
    };
}

export async function quarantineDurableFirestoreMutations(options = {}) {
    const ownerUid = String(options.ownerUid || activeOwnerUid || '').trim();
    const reason = String(options.reason || 'stale-session').trim() || 'stale-session';
    cancelAllMutationTimers();
    const records = (await listMutations())
        .filter((record) => !ownerUid || !record.ownerUid || record.ownerUid === ownerUid)
        .filter((record) => record.status !== 'quarantined');

    await Promise.all(records.map(async (record) => {
        await updateMutationAttempt(record, {
            status: 'quarantined',
            quarantineReason: reason,
            quarantinedAt: Date.now(),
            lastError: '',
            lastErrorCode: '',
            retryable: false,
            nextRetryAt: 0
        });
        syncMutationJournal(record, {
            status: 'quarantined',
            error: reason
        });
    }));
    return { quarantined: records.length };
}

export function clearDurableMutationQueueSession() {
    cancelAllMutationTimers();
    cancelAllReconciliationTimers();
    activeFirestore = null;
    activeOwnerUid = '';
    errorHandlers.clear();
}

subscribeSessionWriteGate((snapshot) => {
    if (snapshot.status !== 'verified' && snapshot.status !== 'unmanaged') {
        cancelAllMutationTimers();
        cancelAllReconciliationTimers();
    }
    if (snapshot.status === 'revoked') {
        void quarantineDurableFirestoreMutations({
            ownerUid: snapshot.ownerUid,
            reason: snapshot.reason || 'stale-session'
        });
    }
});
