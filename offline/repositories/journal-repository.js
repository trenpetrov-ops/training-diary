import { doc } from '../firestore-ops.js';
import {
    scheduleDurableFirestoreBatch,
    scheduleDurableFirestoreMutation
} from '../durable-mutation-queue.js';

function scheduleJournalMutation(reference, operation, data = null, options = {}) {
    return scheduleDurableFirestoreMutation({
        key: `firestore:${reference.path}`,
        firestore: reference.firestore,
        operation,
        path: reference.path,
        data,
        reconcileMode: options.reconcileMode,
        onError: (error) => {
            console.error(`[journal-${operation}] failed:`, error);
        }
    });
}

export function createJournalRecord(journalCollection, data) {
    if (!journalCollection) return Promise.reject(new Error('journal_collection_missing'));

    const recordRef = doc(journalCollection);
    return scheduleJournalMutation(recordRef, 'set', { ...data }, {
        reconcileMode: 'create-if-absent'
    })
        .then(() => recordRef);
}

export function deleteJournalRecord(journalCollection, recordId) {
    if (!journalCollection || !recordId) return Promise.reject(new Error('journal_ref_missing'));

    return scheduleJournalMutation(
        doc(journalCollection, recordId),
        'delete'
    ).then(() => undefined);
}

export function deleteJournalRecordsByIds(firestoreDb, journalCollection, recordIds = []) {
    if (!firestoreDb || !journalCollection) throw new Error('journal_batch_missing');
    const ids = Array.from(new Set((recordIds || []).filter(Boolean)));
    if (!ids.length) return 0;

    void scheduleDurableFirestoreBatch({
        key: `journal-delete:${journalCollection.path}:${ids.slice().sort().join(',')}`,
        firestore: firestoreDb,
        actions: ids.map((recordId) => ({
            operation: 'delete',
            path: doc(journalCollection, recordId).path
        }))
    }).catch((error) => {
        console.error('[journal-delete-batch] failed:', error);
    });
    return ids.length;
}

export function updateJournalRecord(journalCollection, recordId, patch) {
    if (!journalCollection || !recordId) return Promise.reject(new Error('journal_ref_missing'));

    return scheduleJournalMutation(
        doc(journalCollection, recordId),
        'update',
        { ...patch }
    ).then(() => undefined);
}

export async function replacePlannedTrainingWithCompleted(firestoreDb, journalCollection, dateStr, trainingRecord, options = {}) {
    if (!firestoreDb || !journalCollection) throw new Error('journal_batch_missing');

    const recordIdsToReplace = Array.from(new Set((
        options.replaceRecordIds || options.plannedRecordIds || []
    ).filter(Boolean)));

    const nextRecordRef = doc(journalCollection);
    await scheduleDurableFirestoreBatch({
        key: `journal-complete:${nextRecordRef.path}`,
        firestore: firestoreDb,
        actions: [
            ...recordIdsToReplace.map((recordId) => ({
                operation: 'delete',
                path: doc(journalCollection, recordId).path
            })),
            {
                operation: 'set',
                path: nextRecordRef.path,
                data: {
                    ...trainingRecord,
                    isPlanned: false
                }
            }
        ],
        onError: (error) => {
            console.error('[journal-complete-training] failed:', error);
        }
    });
    return nextRecordRef;
}
