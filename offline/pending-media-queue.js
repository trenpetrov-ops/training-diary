import {
    createSyncJournalId,
    getMediaSyncTitle,
    upsertSyncJournalEntry
} from './sync-journal.js';
import {
    evaluateSessionBoundRecord,
    getSessionWriteRecordContext
} from './session-write-gate.js';
import { isOfflineWorkEnabled } from './offline-work-policy.js';

const PENDING_MEDIA_DB_NAME = 'training-diary-pending-media-v1';
const PENDING_MEDIA_STORE_NAME = 'uploads';
const PENDING_MEDIA_URL_PREFIX = 'local-media://';
const PENDING_MEDIA_RESOLUTION_KEY = 'trainingDiary:pendingMediaResolution:v1';
const PENDING_MEDIA_RESOLUTION_LIMIT = 1000;
const PENDING_MEDIA_TARGET_RETRY_DELAYS_MS = Object.freeze([
    5_000,
    15_000,
    30_000,
    60_000,
    5 * 60_000,
    15 * 60_000
]);
export const PENDING_MEDIA_STALE_DRAFT_MAX_AGE_MS = 24 * 60 * 60_000;

const pendingMediaObjectUrlCache = new Map();
let pendingMediaResolutionCache = null;
const queueListeners = new Set();
let pendingMediaDbPromise = null;

function emitQueueChange(reason = 'changed', record = null) {
    queueListeners.forEach((listener) => {
        try {
            listener({ reason, record });
        } catch (error) {
            console.warn('[pending-media-queue] listener failed:', error);
        }
    });
}

function syncMediaJournal(record, statusOverride = '') {
    if (!record?.journalId) return;
    const status = statusOverride || (
        record.status === 'quarantined'
            ? 'quarantined'
            : record.status === 'uploading' || record.status === 'uploaded'
                ? 'syncing'
                : record.lastError
                    ? 'error'
                    : 'pending'
    );
    void upsertSyncJournalEntry({
        id: record.journalId,
        ownerUid: record.ownerUid,
        queueKey: record.pendingUrl,
        kind: 'media',
        status,
        title: getMediaSyncTitle(record.targets?.[0] || record.target, record.folder),
        detail: record.fileName || '',
        operation: 'upload',
        path: String(record.targets?.[0]?.docPath || record.target?.docPath || ''),
        quarantineReason: status === 'quarantined'
            ? String(record.quarantineReason || record.lastError || '')
            : '',
        fileName: record.fileName || '',
        fileSize: Math.max(0, Number(record.size || 0) || 0),
        error: status === 'error' ? String(record.lastError || '') : '',
        attempts: Number(record.attempts || 0),
        retryable: record.retryable === true,
        nextRetryAt: Number(record.nextRetryAt || 0)
    }).catch((error) => {
        console.warn('[pending-media-queue] journal update failed:', error);
    });
}

function canUsePendingMediaQueue() {
    return typeof indexedDB !== 'undefined' && typeof Blob !== 'undefined';
}

function wrapRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('indexeddb_request_failed'));
    });
}

function normalizePendingMediaId(idOrUrl) {
    const raw = String(idOrUrl || '').trim();
    if (!raw) return '';
    if (raw.startsWith(PENDING_MEDIA_URL_PREFIX)) {
        return raw.slice(PENDING_MEDIA_URL_PREFIX.length).trim();
    }
    return raw;
}

function createPendingMediaUrl(id) {
    const normalizedId = normalizePendingMediaId(id);
    return normalizedId ? `${PENDING_MEDIA_URL_PREFIX}${normalizedId}` : '';
}

function readPendingMediaResolutionCache() {
    if (!isOfflineWorkEnabled()) return {};
    if (pendingMediaResolutionCache) return pendingMediaResolutionCache;
    if (typeof localStorage === 'undefined') {
        pendingMediaResolutionCache = {};
        return pendingMediaResolutionCache;
    }
    try {
        const parsed = JSON.parse(localStorage.getItem(PENDING_MEDIA_RESOLUTION_KEY) || '{}');
        pendingMediaResolutionCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed
            : {};
    } catch (_) {
        pendingMediaResolutionCache = {};
    }
    return pendingMediaResolutionCache;
}

function writePendingMediaResolutionCache() {
    if (!isOfflineWorkEnabled()) return;
    const entries = Object.entries(readPendingMediaResolutionCache())
        .filter(([pendingUrl, entry]) => (
            isPendingMediaUrl(pendingUrl)
            && String(entry?.remoteUrl || '').trim()
        ))
        .sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
        .slice(0, PENDING_MEDIA_RESOLUTION_LIMIT);
    pendingMediaResolutionCache = Object.fromEntries(entries);
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(PENDING_MEDIA_RESOLUTION_KEY, JSON.stringify(pendingMediaResolutionCache));
    } catch (_) {}
}

function rememberPendingMediaResolution(pendingUrl, remoteUrl) {
    const normalizedPendingUrl = createPendingMediaUrl(pendingUrl);
    const normalizedRemoteUrl = String(remoteUrl || '').trim();
    if (!normalizedPendingUrl || !normalizedRemoteUrl) return;
    readPendingMediaResolutionCache()[normalizedPendingUrl] = {
        remoteUrl: normalizedRemoteUrl,
        updatedAt: Date.now()
    };
    writePendingMediaResolutionCache();
}

export function getPendingMediaResolvedUrlSync(idOrUrl) {
    if (!isOfflineWorkEnabled()) return '';
    const pendingUrl = createPendingMediaUrl(idOrUrl);
    if (!pendingUrl) return '';
    return String(readPendingMediaResolutionCache()[pendingUrl]?.remoteUrl || '').trim();
}

function cloneTarget(target = null) {
    return target && typeof target === 'object'
        ? JSON.parse(JSON.stringify(target))
        : null;
}

function normalizeTargetDependency(dependency = null) {
    if (!dependency || typeof dependency !== 'object') return null;
    const key = String(dependency.key || '').trim();
    if (!key) return null;
    return {
        key,
        revision: String(dependency.revision || '').trim(),
        path: String(dependency.path || '').trim()
    };
}

function createPendingMediaTargetId(target = {}) {
    const explicitId = String(target.id || '').trim();
    if (explicitId) return explicitId;
    return [
        String(target.type || '').trim(),
        String(target.docPath || '').trim(),
        String(target.exerciseId || '').trim(),
        String(target.mealId || '').trim()
    ].join('|');
}

function ensurePendingMediaTarget(target = {}) {
    if (!target || typeof target !== 'object') return null;
    const id = createPendingMediaTargetId(target);
    const type = String(target.type || '').trim();
    const docPath = String(target.docPath || '').trim();
    if (!id || !type || !docPath) return null;

    return {
        ...cloneTarget(target),
        id,
        type,
        docPath,
        exerciseId: String(target.exerciseId || '').trim(),
        mealId: String(target.mealId || '').trim(),
        dependency: normalizeTargetDependency(target.dependency),
        status: String(target.status || 'pending').trim() || 'pending',
        attempts: Math.max(0, Number(target.attempts || 0) || 0),
        lastAttemptAt: Math.max(0, Number(target.lastAttemptAt || 0) || 0),
        nextRetryAt: Math.max(0, Number(target.nextRetryAt || 0) || 0),
        lastError: String(target.lastError || '').trim(),
        retryable: target.retryable !== false,
        appliedAt: Math.max(0, Number(target.appliedAt || 0) || 0),
        cancelledAt: Math.max(0, Number(target.cancelledAt || 0) || 0),
        updatedAt: Math.max(0, Number(target.updatedAt || 0) || 0)
    };
}

function ensurePendingMediaTargets(record = {}) {
    const rawTargets = Array.isArray(record.targets)
        ? record.targets
        : record.target
            ? [record.target]
            : [];
    const byId = new Map();
    rawTargets.forEach((target) => {
        const normalized = ensurePendingMediaTarget(target);
        if (!normalized) return;
        byId.set(normalized.id, normalized);
    });
    return Array.from(byId.values());
}

function getPendingMediaTargetRetryAt(targets = []) {
    const activeTargets = targets
        .filter((target) => !['applied', 'cancelled'].includes(target.status));
    if (!activeTargets.length) return 0;
    if (activeTargets.some((target) => Number(target.nextRetryAt || 0) <= 0)) return 0;
    const retryTimes = activeTargets
        .map((target) => Number(target.nextRetryAt || 0))
        .filter((value) => value > 0);
    return retryTimes.length ? Math.min(...retryTimes) : 0;
}

export function getPendingMediaTargetRetryDelayMs(attempt) {
    const normalizedAttempt = Math.max(1, Math.floor(Number(attempt) || 1));
    return PENDING_MEDIA_TARGET_RETRY_DELAYS_MS[
        Math.min(normalizedAttempt - 1, PENDING_MEDIA_TARGET_RETRY_DELAYS_MS.length - 1)
    ];
}

function ensurePendingMediaRecord(record = {}) {
    const id = normalizePendingMediaId(record.id || record.pendingUrl);
    if (!id) return null;
    const targets = ensurePendingMediaTargets(record);
    const activeTargets = targets.filter((target) => (
        !['applied', 'cancelled'].includes(target.status)
    ));
    const targetError = targets.find((target) => (
        target.lastError && !['applied', 'cancelled'].includes(target.status)
    ));
    const recordRetryAt = Math.max(0, Number(record.nextRetryAt || 0) || 0);
    const targetRetryAt = getPendingMediaTargetRetryAt(targets);
    const hasImmediateUploadedTarget = Boolean(record.remoteUrl)
        && activeTargets.some((target) => Number(target.nextRetryAt || 0) <= 0);
    const retryCandidates = [recordRetryAt, targetRetryAt].filter((value) => value > 0);
    const nextRetryAt = hasImmediateUploadedTarget
        ? 0
        : retryCandidates.length
            ? Math.min(...retryCandidates)
            : 0;

    return {
        id,
        pendingUrl: createPendingMediaUrl(id),
        journalId: String(record.journalId || `media:${id}:legacy`).trim(),
        ownerUid: String(record.ownerUid || '').trim(),
        originDeviceId: String(record.originDeviceId || '').trim(),
        originDeviceHash: String(record.originDeviceHash || '').trim(),
        sessionVersion: Math.max(0, Number(record.sessionVersion || 0) || 0),
        originSessionStatus: String(record.originSessionStatus || '').trim(),
        storageOwnerUid: String(record.storageOwnerUid || record.ownerUid || '').trim(),
        storageCycleId: String(record.storageCycleId || '').trim(),
        folder: String(record.folder || 'uploads').trim() || 'uploads',
        fileName: String(record.fileName || 'image.jpg').trim() || 'image.jpg',
        mimeType: String(record.mimeType || 'application/octet-stream').trim() || 'application/octet-stream',
        lastModified: Number(record.lastModified || 0) || Date.now(),
        size: Number(record.size || record.fileBlob?.size || 0) || 0,
        fileBlob: record.fileBlob instanceof Blob ? record.fileBlob : null,
        createdAt: Number(record.createdAt || 0) || Date.now(),
        updatedAt: Number(record.updatedAt || 0) || Date.now(),
        status: String(record.status || 'pending').trim() || 'pending',
        quarantineReason: String(record.quarantineReason || '').trim(),
        quarantinedAt: Math.max(0, Number(record.quarantinedAt || 0) || 0),
        remoteUrl: String(record.remoteUrl || '').trim(),
        cacheStatus: String(record.cacheStatus || '').trim(),
        cacheError: String(record.cacheError || '').trim(),
        cacheAttemptAt: Math.max(0, Number(record.cacheAttemptAt || 0) || 0),
        cacheCompletedAt: Math.max(0, Number(record.cacheCompletedAt || 0) || 0),
        targets,
        // Kept as a read-only compatibility alias for older UI/diagnostics code.
        target: targets[0] || null,
        lastError: record.lastError
            ? String(record.lastError).trim()
            : String(targetError?.lastError || '').trim(),
        lastAttemptAt: Number(record.lastAttemptAt || 0) || 0,
        attempts: Math.max(0, Number(record.attempts || 0) || 0),
        retryable: record.retryable !== false && (!targetError || targetError.retryable !== false),
        nextRetryAt,
        completedAt: Math.max(0, Number(record.completedAt || 0) || 0)
    };
}

function openPendingMediaDb() {
    if (!isOfflineWorkEnabled()) return Promise.resolve(null);
    if (!canUsePendingMediaQueue()) {
        return Promise.resolve(null);
    }

    if (!pendingMediaDbPromise) {
        pendingMediaDbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(PENDING_MEDIA_DB_NAME, 1);

            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(PENDING_MEDIA_STORE_NAME)) {
                    const store = db.createObjectStore(PENDING_MEDIA_STORE_NAME, { keyPath: 'id' });
                    store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                    store.createIndex('byStatus', 'status', { unique: false });
                }
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('indexeddb_open_failed'));
        }).catch((error) => {
            console.warn('[pending-media-queue] db open failed:', error);
            pendingMediaDbPromise = null;
            return null;
        });
    }

    return pendingMediaDbPromise;
}

async function readPendingMediaRecord(idOrUrl) {
    const id = normalizePendingMediaId(idOrUrl);
    if (!id) return null;

    const db = await openPendingMediaDb();
    if (!db) return null;

    const tx = db.transaction(PENDING_MEDIA_STORE_NAME, 'readonly');
    return wrapRequest(tx.objectStore(PENDING_MEDIA_STORE_NAME).get(id)).catch(() => null);
}

async function writePendingMediaRecord(record) {
    const normalized = ensurePendingMediaRecord(record);
    if (!normalized) return false;

    const db = await openPendingMediaDb();
    if (!db) return false;

    const tx = db.transaction(PENDING_MEDIA_STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(PENDING_MEDIA_STORE_NAME).put(normalized));
    if (normalized.remoteUrl) {
        rememberPendingMediaResolution(normalized.pendingUrl, normalized.remoteUrl);
    }
    syncMediaJournal(normalized);
    emitQueueChange('upserted', normalized);
    return true;
}

async function mutatePendingMediaRecord(idOrUrl, mutator) {
    const id = normalizePendingMediaId(idOrUrl);
    if (!id || typeof mutator !== 'function') return null;

    const db = await openPendingMediaDb();
    if (!db) return null;

    const tx = db.transaction(PENDING_MEDIA_STORE_NAME, 'readwrite');
    const store = tx.objectStore(PENDING_MEDIA_STORE_NAME);
    const existingRaw = await wrapRequest(store.get(id)).catch(() => null);
    const existing = existingRaw ? ensurePendingMediaRecord(existingRaw) : null;
    if (!existing) return null;

    const mutated = mutator(existing);
    if (!mutated) return existing;
    const normalized = ensurePendingMediaRecord({
        ...mutated,
        id: existing.id,
        pendingUrl: existing.pendingUrl,
        updatedAt: Date.now()
    });
    if (!normalized) return existing;

    await wrapRequest(store.put(normalized));
    if (normalized.remoteUrl) {
        rememberPendingMediaResolution(normalized.pendingUrl, normalized.remoteUrl);
    }
    syncMediaJournal(normalized);
    emitQueueChange('upserted', normalized);
    return normalized;
}

function revokePendingMediaObjectUrl(url) {
    const normalized = String(url || '').trim();
    const cached = pendingMediaObjectUrlCache.get(normalized);
    if (!cached) return;
    try {
        URL.revokeObjectURL(cached);
    } catch (_) {}
    pendingMediaObjectUrlCache.delete(normalized);
}

export function isPendingMediaUrl(url) {
    return String(url || '').trim().startsWith(PENDING_MEDIA_URL_PREFIX);
}

export async function queuePendingMediaFile(file, options = {}) {
    if (!isOfflineWorkEnabled()) {
        const error = new Error('Офлайн-очередь отключена. Подключитесь к интернету и повторите загрузку.');
        error.code = 'offline-work/queue-disabled';
        throw error;
    }
    const blob = file instanceof Blob ? file : null;
    if (!blob) {
        throw new Error('pending_media_file_missing');
    }

    const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pending-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    const now = Date.now();
    const sessionContext = getSessionWriteRecordContext(options.ownerUid);
    const record = ensurePendingMediaRecord({
        id,
        journalId: createSyncJournalId('media', id),
        ownerUid: options.ownerUid,
        originDeviceId: sessionContext.originDeviceId,
        originDeviceHash: sessionContext.originDeviceHash,
        sessionVersion: sessionContext.sessionVersion,
        originSessionStatus: sessionContext.sessionStatus,
        storageOwnerUid: options.storageOwnerUid || options.ownerUid,
        storageCycleId: options.storageCycleId,
        folder: options.folder || 'uploads',
        fileName: String(file.name || options.fileName || 'image.jpg').trim() || 'image.jpg',
        mimeType: String(file.type || options.mimeType || blob.type || 'application/octet-stream').trim() || 'application/octet-stream',
        lastModified: Number(file.lastModified || options.lastModified || 0) || now,
        size: Number(blob.size || 0) || 0,
        fileBlob: blob,
        createdAt: now,
        updatedAt: now,
        status: sessionContext.shouldQuarantine ? 'quarantined' : 'pending',
        cacheStatus: 'not-started',
        cacheError: '',
        cacheAttemptAt: 0,
        cacheCompletedAt: 0,
        quarantineReason: sessionContext.shouldQuarantine ? 'stale-session' : '',
        quarantinedAt: sessionContext.shouldQuarantine ? now : 0,
        targets: Array.isArray(options.targets)
            ? options.targets
            : options.target
                ? [options.target]
                : []
    });

    const ok = await writePendingMediaRecord(record);
    if (!ok) {
        throw new Error('pending_media_queue_unavailable');
    }

    return {
        id: record.id,
        pendingUrl: record.pendingUrl,
        status: record.status
    };
}

export async function getPendingMediaRecord(idOrUrl) {
    const record = await readPendingMediaRecord(idOrUrl);
    const normalized = record ? ensurePendingMediaRecord(record) : null;
    if (normalized?.remoteUrl) {
        rememberPendingMediaResolution(normalized.pendingUrl, normalized.remoteUrl);
    }
    return normalized;
}

export async function attachPendingMediaTarget(idOrUrl, target = null) {
    const normalizedTarget = ensurePendingMediaTarget(target);
    if (!normalizedTarget) return false;

    const updated = await mutatePendingMediaRecord(idOrUrl, (existing) => {
        const targets = Array.isArray(existing.targets) ? [...existing.targets] : [];
        const targetIndex = targets.findIndex((item) => item.id === normalizedTarget.id);
        const previous = targetIndex >= 0 ? targets[targetIndex] : null;
        const nextTarget = ensurePendingMediaTarget({
            ...previous,
            ...normalizedTarget,
            dependency: normalizedTarget.dependency || previous?.dependency || null,
            status: 'pending',
            attempts: 0,
            lastAttemptAt: 0,
            nextRetryAt: 0,
            lastError: '',
            retryable: true,
            appliedAt: 0,
            cancelledAt: 0,
            updatedAt: Date.now()
        });
        if (targetIndex >= 0) targets[targetIndex] = nextTarget;
        else targets.push(nextTarget);
        return {
            ...existing,
            targets,
            status: existing.remoteUrl ? 'uploaded' : 'pending',
            completedAt: 0,
            lastError: '',
            retryable: true,
            nextRetryAt: 0
        };
    });
    return Boolean(updated);
}

export async function updatePendingMediaTargetState(idOrUrl, targetId, patch = {}) {
    const normalizedTargetId = String(targetId || '').trim();
    if (!normalizedTargetId) return false;

    const updated = await mutatePendingMediaRecord(idOrUrl, (existing) => {
        const targets = Array.isArray(existing.targets) ? [...existing.targets] : [];
        const targetIndex = targets.findIndex((target) => target.id === normalizedTargetId);
        if (targetIndex < 0) return existing;
        targets[targetIndex] = ensurePendingMediaTarget({
            ...targets[targetIndex],
            ...patch,
            id: normalizedTargetId,
            updatedAt: Date.now()
        });
        return {
            ...existing,
            targets,
            lastError: '',
            nextRetryAt: 0
        };
    });
    return Boolean(updated);
}

export async function removePendingMediaTarget(idOrUrl, target = null) {
    const targetId = typeof target === 'string'
        ? String(target).trim()
        : createPendingMediaTargetId(target || {});
    if (!targetId) return false;

    const updated = await mutatePendingMediaRecord(idOrUrl, (existing) => {
        const targets = (Array.isArray(existing.targets) ? existing.targets : [])
            .filter((item) => item.id !== targetId);
        return {
            ...existing,
            targets,
            lastError: '',
            nextRetryAt: 0
        };
    });
    return Boolean(updated);
}

export async function removePendingMediaTargetsForDocumentPath(docPath, options = {}) {
    const normalizedPath = String(docPath || '').trim();
    if (!normalizedPath) return { records: 0, targets: 0 };
    const ownerUid = String(options.ownerUid || '').trim();
    const prefix = options.prefix === true;
    const records = await listPendingMediaUploads({
        ownerUid,
        includeCompleted: true
    });
    let changedRecords = 0;
    let removedTargets = 0;

    for (const record of records) {
        const matchingTargets = (Array.isArray(record.targets) ? record.targets : [])
            .filter((target) => (
                prefix
                    ? target.docPath === normalizedPath
                        || target.docPath.startsWith(`${normalizedPath}/`)
                    : target.docPath === normalizedPath
            ));
        if (!matchingTargets.length) continue;
        for (const target of matchingTargets) {
            await removePendingMediaTarget(record.pendingUrl, target.id);
            removedTargets += 1;
        }
        const latest = await getPendingMediaRecord(record.pendingUrl);
        const activeTargets = (Array.isArray(latest?.targets) ? latest.targets : [])
            .filter((target) => !['applied', 'cancelled'].includes(target.status));
        if (activeTargets.length === 0) {
            if (latest?.remoteUrl) {
                await completePendingMediaUpload(record.pendingUrl);
            } else {
                await deletePendingMediaUpload(record.pendingUrl);
            }
        }
        changedRecords += 1;
    }

    return { records: changedRecords, targets: removedTargets };
}

export async function completePendingMediaUpload(idOrUrl) {
    const updated = await mutatePendingMediaRecord(idOrUrl, (existing) => {
        const hasActiveTargets = (Array.isArray(existing.targets) ? existing.targets : [])
            .some((target) => !['applied', 'cancelled'].includes(target.status));
        if (hasActiveTargets) return existing;
        return {
            ...existing,
            status: 'completed',
            fileBlob: null,
            size: 0,
            lastError: '',
            retryable: false,
            nextRetryAt: 0,
            completedAt: Date.now()
        };
    });
    if (updated?.status === 'completed') {
        syncMediaJournal(updated, 'success');
        revokePendingMediaObjectUrl(updated.pendingUrl);
        return true;
    }
    return false;
}

export async function updatePendingMediaState(idOrUrl, patch = {}) {
    const updated = await mutatePendingMediaRecord(idOrUrl, (existing) => {
        const nextPatch = { ...patch };
        delete nextPatch.target;
        delete nextPatch.targets;
        return {
            ...existing,
            ...nextPatch,
            targets: existing.targets
        };
    });
    return Boolean(updated);
}

export async function updatePendingMediaCacheState(idOrUrl, patch = {}) {
    const updated = await mutatePendingMediaRecord(idOrUrl, (existing) => ({
        ...existing,
        cacheStatus: String(
            Object.prototype.hasOwnProperty.call(patch, 'status')
                ? patch.status
                : existing.cacheStatus
        ).trim(),
        cacheError: String(
            Object.prototype.hasOwnProperty.call(patch, 'error')
                ? patch.error
                : existing.cacheError
        ).trim(),
        cacheAttemptAt: Object.prototype.hasOwnProperty.call(patch, 'attemptAt')
            ? Math.max(0, Number(patch.attemptAt || 0) || 0)
            : existing.cacheAttemptAt,
        cacheCompletedAt: Object.prototype.hasOwnProperty.call(patch, 'completedAt')
            ? Math.max(0, Number(patch.completedAt || 0) || 0)
            : existing.cacheCompletedAt
    }));
    return Boolean(updated);
}

export async function listPendingMediaUploads(options = {}) {
    if (!isOfflineWorkEnabled()) return [];
    const db = await openPendingMediaDb();
    if (!db) return [];

    const ownerUid = String(options.ownerUid || '').trim();
    const statusFilter = String(options.status || '').trim();
    const requireTarget = options.requireTarget === true;
    const includeCompleted = options.includeCompleted === true || statusFilter === 'completed';

    const tx = db.transaction(PENDING_MEDIA_STORE_NAME, 'readonly');
    const records = await wrapRequest(tx.objectStore(PENDING_MEDIA_STORE_NAME).getAll()).catch(() => []);

    return (Array.isArray(records) ? records : [])
        .map((record) => ensurePendingMediaRecord(record))
        .filter(Boolean)
        .filter((record) => !ownerUid || record.ownerUid === ownerUid)
        .filter((record) => includeCompleted || record.status !== 'completed')
        .filter((record) => !statusFilter || record.status === statusFilter)
        .filter((record) => !requireTarget || record.targets.length > 0)
        .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

export async function recoverInterruptedPendingMediaUploads(options = {}) {
    const ownerUid = String(options.ownerUid || '').trim();
    const records = await listPendingMediaUploads({ ownerUid });
    const interrupted = records.filter((record) => record.status === 'uploading');
    if (!interrupted.length) return 0;

    await Promise.all(interrupted.map((record) => updatePendingMediaState(record.pendingUrl, {
        status: record.remoteUrl ? 'uploaded' : 'pending',
        lastError: 'upload_interrupted',
        attempts: Number(record.attempts || 0)
    })));
    return interrupted.length;
}

export async function pruneStalePendingMediaDrafts(options = {}) {
    const ownerUid = String(options.ownerUid || '').trim();
    const now = Math.max(0, Number(options.now || Date.now()) || Date.now());
    const maxAgeMs = Math.max(
        60_000,
        Number(options.maxAgeMs || PENDING_MEDIA_STALE_DRAFT_MAX_AGE_MS)
            || PENDING_MEDIA_STALE_DRAFT_MAX_AGE_MS
    );
    const staleBefore = now - maxAgeMs;
    const records = await listPendingMediaUploads({
        ownerUid,
        includeCompleted: true
    });
    const staleDrafts = records.filter((record) => {
        if (!record || record.status === 'quarantined' || record.status === 'completed') {
            return false;
        }
        if ((Array.isArray(record.targets) ? record.targets : []).length > 0) {
            return false;
        }
        if (record.status === 'uploading') {
            return false;
        }
        const lastActivityAt = Math.max(
            Number(record.createdAt || 0),
            Number(record.updatedAt || 0),
            Number(record.lastAttemptAt || 0),
            Number(record.cacheAttemptAt || 0)
        );
        return lastActivityAt > 0 && lastActivityAt <= staleBefore;
    });

    let deleted = 0;
    for (const record of staleDrafts) {
        const removed = await deletePendingMediaUpload(record.pendingUrl, {
            journalStatus: 'cancelled'
        });
        if (removed) deleted += 1;
    }

    return {
        checked: records.length,
        deleted,
        retained: records.length - deleted
    };
}

export async function preparePendingMediaUploadsForVerifiedSession(options = {}) {
    const ownerUid = String(options.ownerUid || '').trim();
    const sessionContext = getSessionWriteRecordContext(ownerUid);
    const records = await listPendingMediaUploads({ ownerUid });
    let ready = 0;
    let quarantined = 0;

    for (const record of records) {
        if (record.status === 'quarantined') {
            quarantined += 1;
            continue;
        }
        const disposition = evaluateSessionBoundRecord(record);
        if (disposition.action === 'legacy' && options.adoptLegacy === true) {
            await updatePendingMediaState(record.pendingUrl, {
                originDeviceId: sessionContext.originDeviceId,
                originDeviceHash: sessionContext.originDeviceHash,
                sessionVersion: sessionContext.sessionVersion,
                originSessionStatus: sessionContext.sessionStatus,
                status: record.remoteUrl ? 'uploaded' : 'pending',
                quarantineReason: '',
                quarantinedAt: 0
            });
            ready += 1;
            continue;
        }
        if (!disposition.allowed) {
            if (disposition.action === 'quarantine' || disposition.action === 'legacy') {
                await updatePendingMediaState(record.pendingUrl, {
                    status: 'quarantined',
                    quarantineReason: disposition.reason,
                    quarantinedAt: Date.now(),
                    lastError: ''
                });
                quarantined += 1;
            }
            continue;
        }
        ready += 1;
    }
    return { ready, quarantined };
}

export async function quarantinePendingMediaUploads(options = {}) {
    const ownerUid = String(options.ownerUid || '').trim();
    const reason = String(options.reason || 'stale-session').trim() || 'stale-session';
    const records = (await listPendingMediaUploads({ ownerUid }))
        .filter((record) => record.status !== 'quarantined');

    await Promise.all(records.map((record) => updatePendingMediaState(record.pendingUrl, {
        status: 'quarantined',
        quarantineReason: reason,
        quarantinedAt: Date.now(),
        lastError: ''
    })));
    return { quarantined: records.length };
}

export async function deletePendingMediaUpload(idOrUrl, options = {}) {
    const record = await getPendingMediaRecord(idOrUrl);
    if (!record) return false;

    const db = await openPendingMediaDb();
    if (!db) return false;

    const tx = db.transaction(PENDING_MEDIA_STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(PENDING_MEDIA_STORE_NAME).delete(record.id));
    revokePendingMediaObjectUrl(record.pendingUrl);
    syncMediaJournal(record, String(options.journalStatus || 'cancelled'));
    emitQueueChange('deleted', record);
    return true;
}

export function subscribePendingMediaQueue(listener) {
    queueListeners.add(listener);
    return () => queueListeners.delete(listener);
}

export async function getPendingMediaObjectUrl(idOrUrl) {
    const pendingUrl = createPendingMediaUrl(idOrUrl);
    if (!pendingUrl) return null;

    if (pendingMediaObjectUrlCache.has(pendingUrl)) {
        return pendingMediaObjectUrlCache.get(pendingUrl);
    }

    const record = await getPendingMediaRecord(idOrUrl);
    if (!record?.fileBlob) return null;

    const objectUrl = URL.createObjectURL(record.fileBlob);
    pendingMediaObjectUrlCache.set(pendingUrl, objectUrl);
    return objectUrl;
}

export function getPendingMediaObjectUrlSync(idOrUrl) {
    const pendingUrl = createPendingMediaUrl(idOrUrl);
    if (!pendingUrl) return null;
    return pendingMediaObjectUrlCache.get(pendingUrl) || null;
}

export function releasePendingMediaObjectUrls() {
    Array.from(pendingMediaObjectUrlCache.keys()).forEach((key) => revokePendingMediaObjectUrl(key));
}

if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
        releasePendingMediaObjectUrls();
    });
}
