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

function normalizeJournalIdentityPart(value) {
    return String(value || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLocaleLowerCase('ru-RU');
}

export function journalRecordsReferToSameTraining(leftRecord = {}, rightRecord = {}) {
    const leftProgramId = String(leftRecord.programId || '').trim();
    const rightProgramId = String(rightRecord.programId || '').trim();
    const leftProgramName = normalizeJournalIdentityPart(leftRecord.programName);
    const rightProgramName = normalizeJournalIdentityPart(rightRecord.programName);

    const sameProgram = leftProgramId && rightProgramId
        ? leftProgramId === rightProgramId
        : Boolean(leftProgramName && rightProgramName && leftProgramName === rightProgramName);
    if (!sameProgram) return false;

    const leftCycleId = String(leftRecord.cycleId || '').trim();
    const rightCycleId = String(rightRecord.cycleId || '').trim();
    if (leftCycleId && rightCycleId) return leftCycleId === rightCycleId;

    const leftCycleName = normalizeJournalIdentityPart(leftRecord.cycleName || leftRecord.category);
    const rightCycleName = normalizeJournalIdentityPart(rightRecord.cycleName || rightRecord.category);
    if (leftCycleName && rightCycleName) return leftCycleName === rightCycleName;

    // Legacy records can have no cycle identity at all. Do not match when only
    // one side has cycle data because that could remove a plan from another cycle.
    return !leftCycleId && !rightCycleId && !leftCycleName && !rightCycleName;
}

export function findMatchingPlannedJournalRecordIds(records = [], completedRecord = {}, targetDate = '') {
    const completedId = String(completedRecord.id || '').trim();
    const normalizedTargetDate = String(targetDate || '').trim();

    return Array.from(new Set((records || [])
        .filter((record) => (
            record?.isPlanned === true
            && String(record.id || '').trim()
            && String(record.id || '').trim() !== completedId
            && String(record.date || '').trim() === normalizedTargetDate
            && journalRecordsReferToSameTraining(record, completedRecord)
        ))
        .map((record) => String(record.id).trim())));
}

export async function moveCompletedJournalRecordToDate(
    firestoreDb,
    journalCollection,
    recordId,
    dateStr,
    options = {}
) {
    if (!firestoreDb || !journalCollection || !recordId) throw new Error('journal_move_ref_missing');

    const replacementIds = Array.from(new Set((options.replacePlannedRecordIds || [])
        .map((id) => String(id || '').trim())
        .filter((id) => id && id !== recordId)));
    const recordRef = doc(journalCollection, recordId);

    await scheduleDurableFirestoreBatch({
        key: `journal-move:${recordRef.path}:${dateStr}`,
        firestore: firestoreDb,
        actions: [
            ...replacementIds.map((plannedRecordId) => ({
                operation: 'delete',
                path: doc(journalCollection, plannedRecordId).path
            })),
            {
                operation: 'update',
                path: recordRef.path,
                data: {
                    date: dateStr,
                    isPlanned: false
                }
            }
        ],
        changeContext: {
            category: 'journal',
            action: 'move-completed-training',
            programName: String(options.programName || '').trim(),
            date: dateStr,
            replacedPlannedCount: replacementIds.length
        },
        onError: (error) => {
            console.error('[journal-move-completed-training] failed:', error);
        }
    });

    return { replacedPlannedRecordIds: replacementIds };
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
