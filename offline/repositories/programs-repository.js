import { doc } from '../firestore-ops.js';
import {
    scheduleDurableFirestoreBatch,
    scheduleDurableFirestoreMutation
} from '../durable-mutation-queue.js';

const notifiedProgramSaveErrors = new WeakSet();

function notifyProgramSaveError(error, onError, errorMessage) {
    if (error && typeof error === 'object') {
        if (notifiedProgramSaveErrors.has(error)) return;
        notifiedProgramSaveErrors.add(error);
    }
    onError?.(error, errorMessage);
}

export function cloneProgramExercisesSnapshot(exercises = []) {
    return JSON.parse(JSON.stringify(Array.isArray(exercises) ? exercises : []));
}

export function scheduleProgramExercisesSave(programsCollection, programId, exercises, options = {}) {
    if (!programsCollection || !programId) return Promise.resolve();

    const snapshot = cloneProgramExercisesSnapshot(exercises);
    const delayMs = Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 420;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const errorMessage = options.errorMessage || 'Не удалось сохранить изменения тренировки';

    const programRef = doc(programsCollection, programId);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${programRef.path}`,
        firestore: programsCollection.firestore,
        operation: 'update',
        path: programRef.path,
        data: { exercises: snapshot },
        delayMs,
        onError: (error) => {
            console.error('[program-exercises-save] failed:', error);
            notifyProgramSaveError(error, onError, errorMessage);
        }
    });
}

export function queueProgramExercisesSave(programsCollection, programId, exercises, options = {}) {
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const errorMessage = options.errorMessage || 'Не удалось сохранить изменения тренировки';

    return scheduleProgramExercisesSave(programsCollection, programId, exercises, options).catch((error) => {
        console.error('[program-save] failed:', error);
        notifyProgramSaveError(error, onError, errorMessage);
        throw error;
    });
}

export function createProgram(programsCollection, data) {
    if (!programsCollection) return Promise.reject(new Error('programs_collection_missing'));

    const programRef = doc(programsCollection);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${programRef.path}`,
        firestore: programRef.firestore,
        operation: 'set',
        path: programRef.path,
        data: { ...data },
        reconcileMode: 'create-if-absent',
        onError: (error) => console.error('[program-create] failed:', error)
    }).then(() => programRef);
}

export function updateProgramDocument(programsCollection, programId, patch) {
    if (!programsCollection || !programId) return Promise.reject(new Error('program_ref_missing'));

    const programRef = doc(programsCollection, programId);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${programRef.path}`,
        firestore: programRef.firestore,
        operation: 'update',
        path: programRef.path,
        data: { ...patch },
        onError: (error) => console.error('[program-update] failed:', error)
    });
}

export function updateProgramOrder(programsCollection, programIds = []) {
    if (!programsCollection) return Promise.reject(new Error('programs_collection_missing'));
    const orderedIds = Array.from(new Set(
        (Array.isArray(programIds) ? programIds : [])
            .map((id) => String(id || '').trim())
            .filter(Boolean)
    ));
    if (!orderedIds.length) return Promise.resolve();

    return scheduleDurableFirestoreBatch({
        key: `program-order:${programsCollection.path}`,
        firestore: programsCollection.firestore,
        actions: orderedIds.map((programId, order) => ({
            operation: 'update',
            path: doc(programsCollection, programId).path,
            data: { order }
        })),
        onError: (error) => console.error('[program-order] failed:', error)
    }).then(() => undefined);
}

export function deleteProgram(programsCollection, programId) {
    if (!programsCollection || !programId) return Promise.reject(new Error('program_ref_missing'));

    const programRef = doc(programsCollection, programId);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${programRef.path}`,
        firestore: programRef.firestore,
        operation: 'delete',
        path: programRef.path,
        onError: (error) => console.error('[program-delete] failed:', error)
    }).then(() => undefined);
}
