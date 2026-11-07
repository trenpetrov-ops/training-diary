import { collection, getDocs } from './firestore-ops.js';
import {
    flushDurableFirestoreMutations,
    listPendingDurableFirestoreMutations,
    scheduleDurableActionHistoryTransition,
    scheduleDurableFirestoreMutation,
    subscribeDurableMutationQueue
} from './durable-mutation-queue.js';
import {
    deserializeActionHistoryEntryFromServer,
    getActionHistoryControls,
    getActionHistoryRedoCandidate,
    getActionHistoryUndoCandidate,
    normalizeActionHistoryEntry,
    serializeActionHistoryEntryForServer
} from './action-history-model.js';
import {
    listActionHistoryEntries,
    mergeActionHistoryEntriesFromServer,
    patchActionHistoryEntry,
    subscribeActionHistory
} from './action-history-store.js';

function getPrivateCollectionPath(appId, ownerUid) {
    const app = String(appId || '').trim();
    const uid = String(ownerUid || '').trim();
    return app && uid ? `artifacts/${app}/users/${uid}/private` : '';
}

function getActivityDocumentPath(context, entryId) {
    const base = getPrivateCollectionPath(context.appId, context.ownerUid);
    return base && entryId ? `${base}/${entryId}` : '';
}

function stripSyncMetadata(value = {}) {
    const next = { ...(value || {}) };
    delete next.__tdSync;
    return next;
}

export async function syncActionHistoryEntry(context, value) {
    const entry = normalizeActionHistoryEntry(value);
    const path = getActivityDocumentPath(context, entry.id);
    if (!path || !context.firestore) return null;
    const pendingEntry = await patchActionHistoryEntry(entry.id, {
        syncState: 'pending',
        syncError: ''
    }) || entry;
    try {
        const result = await scheduleDurableFirestoreMutation({
            key: `action-history:${entry.id}`,
            firestore: context.firestore,
            ownerUid: context.ownerUid,
            operation: 'set',
            path,
            data: serializeActionHistoryEntryForServer({
                ...pendingEntry,
                syncState: 'synced'
            }),
            merge: false,
            dependsOnKeys: pendingEntry.sourceQueueKey
                ? [pendingEntry.sourceQueueKey]
                : [],
            delayMs: 0,
            skipActionHistory: true,
            onError: (error) => {
                void patchActionHistoryEntry(entry.id, {
                    syncState: 'error',
                    syncError: String(error?.message || error || 'history_sync_failed')
                });
            }
        });
        if (result?.committed === true) {
            await patchActionHistoryEntry(entry.id, {
                syncState: 'synced',
                syncError: ''
            });
        }
        return result;
    } catch (error) {
        await patchActionHistoryEntry(entry.id, {
            syncState: 'error',
            syncError: String(error?.message || error || 'history_sync_failed')
        });
        throw error;
    }
}

async function deleteActionHistoryServerEntry(context, entryId) {
    const path = getActivityDocumentPath(context, entryId);
    if (!path || !context.firestore) return null;
    return scheduleDurableFirestoreMutation({
        key: `action-history:${entryId}`,
        firestore: context.firestore,
        ownerUid: context.ownerUid,
        operation: 'delete',
        path,
        delayMs: 0,
        skipActionHistory: true
    });
}

export async function hydrateActionHistoryFromServer(context = {}) {
    const privatePath = getPrivateCollectionPath(context.appId, context.ownerUid);
    if (!privatePath || !context.firestore) return { entries: [], skipped: 'missing-context' };
    let serverError = null;
    let mergedEntries = await listActionHistoryEntries({ ownerUid: context.ownerUid });
    try {
        const snapshot = await getDocs(collection(context.firestore, privatePath));
        const serverEntries = snapshot.docs
            .filter((item) => String(item.id || '').startsWith('activity_'))
            .map((item) => deserializeActionHistoryEntryFromServer({
                ...stripSyncMetadata(item.data() || {}),
                id: item.id,
                ownerUid: context.ownerUid
            }));
        const merged = await mergeActionHistoryEntriesFromServer(
            context.ownerUid,
            serverEntries
        );
        await Promise.allSettled(
            merged.evictedIds.map((entryId) => deleteActionHistoryServerEntry(context, entryId))
        );
        mergedEntries = merged.entries;
    } catch (error) {
        serverError = error;
    }

    const pendingRecords = await listPendingDurableFirestoreMutations({
        ownerUid: context.ownerUid
    });
    const unscheduled = mergedEntries.filter((entry) => {
        if (entry.syncState !== 'pending') return false;
        const path = getActivityDocumentPath(context, entry.id);
        return !pendingRecords.some((record) => record.path === path);
    });
    await Promise.allSettled(
        unscheduled.map((entry) => syncActionHistoryEntry(context, entry))
    );
    return {
        entries: await listActionHistoryEntries({ ownerUid: context.ownerUid }),
        skipped: serverError ? 'server-unavailable' : '',
        error: serverError
    };
}

function findTransitionRecord(pendingRecords, entryId, direction = '') {
    const marker = `action-history-transition:${entryId}:`;
    return pendingRecords.find((record) => {
        const key = String(record.key || '');
        if (!key.includes(marker)) return false;
        return !direction || key.includes(`${marker}${direction}`);
    }) || null;
}

async function reconcileActionHistoryTransitions(context, entries, pendingRecords) {
    const changed = [];
    for (const entry of entries) {
        const inferred = findTransitionRecord(pendingRecords, entry.id);
        const direction = entry.transition
            || (String(inferred?.key || '').includes(`:${entry.id}:redo`) ? 'redo' : inferred ? 'undo' : '');
        if (!direction) continue;
        const record = inferred || pendingRecords.find((item) => item.key === entry.transitionQueueKey);
        if (record) {
            if (['error', 'quarantined'].includes(record.status)) {
                const next = await patchActionHistoryEntry(entry.id, {
                    state: 'undo-error',
                    transition: '',
                    transitionQueueKey: '',
                    errorCode: record.lastErrorCode || 'action-history/transition-failed',
                    diagnosticCode: record.diagnosticCode || '',
                    errorMessage: record.lastError || 'Не удалось применить изменение.'
                });
                if (next) changed.push(next);
            } else if (!entry.transition || entry.transitionQueueKey !== record.key) {
                const next = await patchActionHistoryEntry(entry.id, {
                    transition: direction,
                    transitionQueueKey: record.key
                });
                if (next) changed.push(next);
            }
            continue;
        }

        const next = await patchActionHistoryEntry(entry.id, direction === 'undo'
            ? {
                state: 'undone',
                transition: '',
                transitionQueueKey: '',
                redoAvailable: true,
                lastTransitionAt: Date.now(),
                errorCode: '',
                diagnosticCode: '',
                errorMessage: ''
            }
            : {
                state: 'done',
                transition: '',
                transitionQueueKey: '',
                redoAvailable: false,
                lastTransitionAt: Date.now(),
                errorCode: '',
                diagnosticCode: '',
                errorMessage: ''
            });
        if (next) changed.push(next);
    }
    await Promise.allSettled(changed.map((entry) => syncActionHistoryEntry(context, entry)));
    return changed;
}

function getEntrySyncState(context, entry, pendingRecords) {
    const path = getActivityDocumentPath(context, entry.id);
    const historyRecord = pendingRecords.find((item) => item.path === path);
    const sourceRecord = entry.sourceQueueKey
        ? pendingRecords.find((item) => item.key === entry.sourceQueueKey)
        : null;
    const relatedRecords = [sourceRecord, historyRecord].filter(Boolean);
    const failedRecord = relatedRecords.find((record) => (
        ['error', 'quarantined'].includes(record.status)
    ));
    if (failedRecord) {
        return {
            state: 'error',
            error: failedRecord.lastError || failedRecord.quarantineReason || ''
        };
    }
    if (relatedRecords.length > 0) {
        return { state: 'pending', error: '' };
    }
    if (entry.syncState === 'error') {
        return { state: 'error', error: entry.syncError || '' };
    }
    return {
        state: entry.syncState === 'pending' ? 'pending' : 'synced',
        error: ''
    };
}

export async function getActionHistoryView(context = {}) {
    const ownerUid = String(context.ownerUid || '').trim();
    let entries = await listActionHistoryEntries({ ownerUid });
    const pendingRecords = await listPendingDurableFirestoreMutations({ ownerUid });
    const changed = await reconcileActionHistoryTransitions(context, entries, pendingRecords);
    if (changed.length) entries = await listActionHistoryEntries({ ownerUid });
    const decorated = entries.map((entry) => {
        const sync = getEntrySyncState(context, entry, pendingRecords);
        return { ...entry, syncState: sync.state, syncError: sync.error };
    });
    return {
        entries: decorated,
        controls: getActionHistoryControls(decorated)
    };
}

async function performActionHistoryTransition(context, direction) {
    const ownerUid = String(context.ownerUid || '').trim();
    if (!ownerUid || !context.firestore) {
        throw new Error('Не удалось определить активного пользователя.');
    }
    const entries = await listActionHistoryEntries({ ownerUid });
    const entry = direction === 'redo'
        ? getActionHistoryRedoCandidate(entries)
        : getActionHistoryUndoCandidate(entries);
    if (!entry) return { ok: false, skipped: 'empty' };

    await flushDurableFirestoreMutations({
        firestore: context.firestore,
        ownerUid,
        timeoutMs: 12_000
    });

    const pendingEntry = await patchActionHistoryEntry(entry.id, {
        transition: direction,
        transitionQueueKey: '',
        state: direction === 'redo' ? 'undone' : entry.state,
        errorCode: '',
        diagnosticCode: '',
        errorMessage: ''
    });
    try {
        const scheduled = await scheduleDurableActionHistoryTransition({
            firestore: context.firestore,
            ownerUid,
            entry,
            direction
        });
        const next = await patchActionHistoryEntry(entry.id, {
            transition: direction,
            transitionQueueKey: scheduled?.key || '',
            lastTransitionAt: Date.now()
        });
        if (next) await syncActionHistoryEntry(context, next);
        if (scheduled?.committed === true || scheduled?.onlineOnly === true) {
            const completed = await patchActionHistoryEntry(entry.id, direction === 'undo'
                ? {
                    state: 'undone',
                    transition: '',
                    transitionQueueKey: '',
                    redoAvailable: true,
                    lastTransitionAt: Date.now()
                }
                : {
                    state: 'done',
                    transition: '',
                    transitionQueueKey: '',
                    redoAvailable: false,
                    lastTransitionAt: Date.now()
                });
            if (completed) await syncActionHistoryEntry(context, completed);
            return { ok: true, entry: completed, scheduled };
        }
        return { ok: true, entry: next || pendingEntry, scheduled };
    } catch (error) {
        const failed = await patchActionHistoryEntry(entry.id, {
            state: 'undo-error',
            transition: '',
            transitionQueueKey: '',
            errorCode: String(error?.code || 'action-history/transition-failed'),
            diagnosticCode: String(error?.diagnosticCode || ''),
            errorMessage: String(error?.message || 'Не удалось применить изменение.')
        });
        if (failed) await syncActionHistoryEntry(context, failed).catch(() => false);
        throw error;
    }
}

export function undoLatestActionHistoryEntry(context = {}) {
    return performActionHistoryTransition(context, 'undo');
}

export function redoLatestActionHistoryEntry(context = {}) {
    return performActionHistoryTransition(context, 'redo');
}

export function subscribeActionHistoryView(listener) {
    const stopStore = subscribeActionHistory(listener);
    const stopQueue = subscribeDurableMutationQueue(listener);
    return () => {
        stopStore();
        stopQueue();
    };
}
