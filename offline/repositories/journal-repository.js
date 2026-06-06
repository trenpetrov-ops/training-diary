import {
    deleteDoc,
    doc,
    setDoc,
    updateDoc,
    writeBatch
} from '../firestore-ops.js';

export function createJournalRecord(journalCollection, data) {
    if (!journalCollection) return Promise.reject(new Error('journal_collection_missing'));

    const recordRef = doc(journalCollection);
    void setDoc(recordRef, { ...data }).catch((error) => {
        console.error('[journal-create] failed:', error);
    });
    return Promise.resolve(recordRef);
}

export function deleteJournalRecord(journalCollection, recordId) {
    if (!journalCollection || !recordId) return Promise.reject(new Error('journal_ref_missing'));

    void deleteDoc(doc(journalCollection, recordId)).catch((error) => {
        console.error('[journal-delete] failed:', error);
    });
    return Promise.resolve();
}

export function deleteJournalRecordsByIds(firestoreDb, journalCollection, recordIds = []) {
    if (!firestoreDb || !journalCollection) throw new Error('journal_batch_missing');
    const ids = Array.from(new Set((recordIds || []).filter(Boolean)));
    if (!ids.length) return 0;

    const batch = writeBatch(firestoreDb);
    ids.forEach((recordId) => {
        batch.delete(doc(journalCollection, recordId));
    });
    void batch.commit().catch((error) => {
        console.error('[journal-delete-batch] failed:', error);
    });
    return ids.length;
}

export function updateJournalRecord(journalCollection, recordId, patch) {
    if (!journalCollection || !recordId) return Promise.reject(new Error('journal_ref_missing'));

    void updateDoc(doc(journalCollection, recordId), { ...patch }).catch((error) => {
        console.error('[journal-update] failed:', error);
    });
    return Promise.resolve();
}

export function replacePlannedTrainingWithCompleted(firestoreDb, journalCollection, dateStr, trainingRecord, options = {}) {
    if (!firestoreDb || !journalCollection) throw new Error('journal_batch_missing');

    const batch = writeBatch(firestoreDb);
    const plannedRecordIds = Array.from(new Set((options.plannedRecordIds || []).filter(Boolean)));

    plannedRecordIds.forEach((recordId) => {
        batch.delete(doc(journalCollection, recordId));
    });

    const nextRecordRef = doc(journalCollection);
    batch.set(nextRecordRef, {
        ...trainingRecord,
        isPlanned: false
    });

    void batch.commit().catch((error) => {
        console.error('[journal-complete-training] failed:', error);
    });
    return nextRecordRef;
}
