import { createKeyedBackgroundWriter } from '../background-write-queue.js';
import { deleteDoc, doc, setDoc, updateDoc } from '../firestore-ops.js';

const programExercisesWriter = createKeyedBackgroundWriter({ delayMs: 420 });

export function cloneProgramExercisesSnapshot(exercises = []) {
    return JSON.parse(JSON.stringify(Array.isArray(exercises) ? exercises : []));
}

export function scheduleProgramExercisesSave(programsCollection, programId, exercises, options = {}) {
    if (!programsCollection || !programId) return Promise.resolve();

    const snapshot = cloneProgramExercisesSnapshot(exercises);
    const delayMs = Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 420;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const errorMessage = options.errorMessage || 'Не удалось сохранить изменения тренировки';

    return programExercisesWriter.schedule(
        String(programId),
        () => {
            void updateDoc(doc(programsCollection, programId), { exercises: snapshot }).catch((error) => {
                console.error('[program-exercises-save] failed:', error);
                onError?.(error, errorMessage);
            });
            return Promise.resolve();
        },
        { delayMs }
    );
}

export function queueProgramExercisesSave(programsCollection, programId, exercises, options = {}) {
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const errorMessage = options.errorMessage || 'Не удалось сохранить изменения тренировки';

    void scheduleProgramExercisesSave(programsCollection, programId, exercises, options).catch((error) => {
        console.error('[program-save] failed:', error);
        onError?.(error, errorMessage);
    });
}

export function createProgram(programsCollection, data) {
    if (!programsCollection) return Promise.reject(new Error('programs_collection_missing'));

    const programRef = doc(programsCollection);
    void setDoc(programRef, { ...data }).catch((error) => {
        console.error('[program-create] failed:', error);
    });
    return Promise.resolve(programRef);
}

export function updateProgramDocument(programsCollection, programId, patch) {
    if (!programsCollection || !programId) return Promise.reject(new Error('program_ref_missing'));

    void updateDoc(doc(programsCollection, programId), { ...patch }).catch((error) => {
        console.error('[program-update] failed:', error);
    });
    return Promise.resolve();
}

export function deleteProgram(programsCollection, programId) {
    if (!programsCollection || !programId) return Promise.reject(new Error('program_ref_missing'));

    void deleteDoc(doc(programsCollection, programId)).catch((error) => {
        console.error('[program-delete] failed:', error);
    });
    return Promise.resolve();
}
