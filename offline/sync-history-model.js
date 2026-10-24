import { getDataSyncTitle, getMediaSyncTitle } from './sync-journal.js';

const PENDING_STATUSES = new Set(['pending', 'queued', 'retrying', 'syncing']);
const LIVE_QUEUE_STATUSES = new Set([...PENDING_STATUSES, 'error', 'quarantined']);

function getLiveRecordStatus(record = {}, kind = 'data') {
    if (record.status === 'quarantined') return 'quarantined';

    const hasError = Boolean(String(record.lastError || '').trim());
    if (hasError && (record.retryable === true || Number(record.nextRetryAt || 0) > 0)) {
        return 'retrying';
    }
    if (hasError) return 'error';

    if (kind === 'media' && ['uploading', 'uploaded'].includes(record.status)) {
        return 'syncing';
    }
    if (record.status === 'syncing') return 'syncing';
    return 'pending';
}

function createDataEntry(record = {}) {
    return {
        id: String(record.journalId || `live-data:${record.key || ''}`),
        ownerUid: String(record.ownerUid || ''),
        queueKey: String(record.key || ''),
        kind: 'data',
        status: getLiveRecordStatus(record, 'data'),
        title: getDataSyncTitle(record.path, record.operation),
        detail: record.operation === 'batch' ? 'Пакет изменений' : '',
        error: String(record.lastError || ''),
        operation: String(record.operation || ''),
        path: String(record.path || ''),
        quarantineReason: String(record.quarantineReason || ''),
        conflictPaths: Array.isArray(record.conflictPaths) ? record.conflictPaths : [],
        changedFields: Array.isArray(record.changedFields) ? record.changedFields : [],
        changeSummary: record.changeSummary || null,
        review: record.review || null,
        retryable: record.retryable === true,
        nextRetryAt: Number(record.nextRetryAt || 0),
        attempts: Number(record.attempts || 0),
        createdAt: Number(record.createdAt || record.mutationAt || 0),
        mutationAt: Number(record.mutationAt || record.createdAt || 0),
        quarantinedAt: Number(record.quarantinedAt || 0),
        updatedAt: Number(record.updatedAt || record.mutationAt || record.createdAt || Date.now())
    };
}

function createMediaEntry(record = {}) {
    const target = record.targets?.[0] || record.target || null;
    return {
        id: String(record.journalId || `live-media:${record.pendingUrl || record.id || ''}`),
        ownerUid: String(record.ownerUid || ''),
        queueKey: String(record.pendingUrl || ''),
        kind: 'media',
        status: getLiveRecordStatus(record, 'media'),
        title: getMediaSyncTitle(target, record.folder),
        detail: String(record.fileName || ''),
        error: String(record.lastError || ''),
        operation: 'upload',
        path: String(target?.docPath || ''),
        quarantineReason: String(record.quarantineReason || ''),
        conflictPaths: [],
        changedFields: [],
        fileName: String(record.fileName || ''),
        fileSize: Number(record.size || 0),
        retryable: record.retryable === true,
        nextRetryAt: Number(record.nextRetryAt || 0),
        attempts: Number(record.attempts || 0),
        createdAt: Number(record.createdAt || 0),
        updatedAt: Number(record.updatedAt || record.createdAt || Date.now())
    };
}

function overlayLiveEntry(entry, liveEntry) {
    return {
        ...entry,
        ...liveEntry,
        id: entry.id || liveEntry.id,
        title: liveEntry.title || entry.title,
        detail: liveEntry.detail || entry.detail,
        changeSummary: liveEntry.changeSummary || entry.changeSummary || null,
        review: liveEntry.review || entry.review || null,
        createdAt: Number(entry.createdAt || liveEntry.createdAt || 0),
        updatedAt: Math.max(
            Number(entry.updatedAt || 0),
            Number(liveEntry.updatedAt || 0)
        )
    };
}

export function mergeSyncHistoryEntries(options = {}) {
    const journalEntries = Array.isArray(options.journalEntries) ? options.journalEntries : [];
    const dataRecords = Array.isArray(options.dataRecords) ? options.dataRecords : [];
    const mediaRecords = Array.isArray(options.mediaRecords) ? options.mediaRecords : [];
    const entriesById = new Map();
    const entryIdByQueueKey = new Map();
    const liveDataKeys = new Set(dataRecords.map((record) => String(record?.key || '').trim()).filter(Boolean));
    const liveMediaKeys = new Set(mediaRecords.map((record) => String(record?.pendingUrl || '').trim()).filter(Boolean));

    journalEntries.forEach((entry) => {
        const id = String(entry?.id || '').trim();
        if (!id) return;
        const queueKey = String(entry?.queueKey || '').trim();
        const hasLiveRecord = entry?.kind === 'media'
            ? liveMediaKeys.has(queueKey)
            : liveDataKeys.has(queueKey);
        const normalizedEntry = queueKey && LIVE_QUEUE_STATUSES.has(entry?.status) && !hasLiveRecord
            ? {
                ...entry,
                status: 'cancelled',
                retryable: false,
                nextRetryAt: 0,
                error: '',
                detail: entry.detail || 'Запись очереди уже завершена или удалена'
            }
            : { ...entry };
        entriesById.set(id, normalizedEntry);
        if (queueKey) entryIdByQueueKey.set(queueKey, id);
    });

    const mergeLiveRecord = (liveEntry) => {
        const journalId = String(liveEntry.id || '').trim();
        const queueKey = String(liveEntry.queueKey || '').trim();
        const existingId = entriesById.has(journalId)
            ? journalId
            : entryIdByQueueKey.get(queueKey);
        if (existingId) {
            entriesById.set(existingId, overlayLiveEntry(entriesById.get(existingId), liveEntry));
            return;
        }
        entriesById.set(journalId, liveEntry);
        if (queueKey) entryIdByQueueKey.set(queueKey, journalId);
    };

    dataRecords.forEach((record) => mergeLiveRecord(createDataEntry(record)));
    mediaRecords.forEach((record) => mergeLiveRecord(createMediaEntry(record)));

    return Array.from(entriesById.values())
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

export function getSyncHistoryEntryGroup(entry = {}) {
    if (entry.status === 'quarantined') return 'review';
    if (entry.status === 'error') return 'error';
    if (PENDING_STATUSES.has(entry.status)) return 'pending';
    return 'history';
}

export function getSyncHistoryCounts(entries = []) {
    return entries.reduce((counts, entry) => {
        const group = getSyncHistoryEntryGroup(entry);
        if (group in counts) counts[group] += 1;
        return counts;
    }, { pending: 0, error: 0, review: 0 });
}

export function filterSyncHistoryEntries(entries = [], filter = 'all') {
    if (!['pending', 'error', 'review'].includes(filter)) return [...entries];
    return entries.filter((entry) => getSyncHistoryEntryGroup(entry) === filter);
}

export function isNavigableMealSyncReview(review) {
    if (!review || typeof review !== 'object' || Array.isArray(review)) return false;
    return review.category === 'meal'
        && /^\d{4}-\d{2}-\d{2}$/.test(String(review.date || ''))
        && Boolean(String(review.cycleId || '').trim());
}
