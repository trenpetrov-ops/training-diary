import {
    arrayUnion,
    doc,
    getDoc,
    serverTimestamp,
    writeBatch
} from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';

function scheduleCycleMutation(reference, operation, data = null, options = {}) {
    return scheduleDurableFirestoreMutation({
        key: `firestore:${reference.path}`,
        firestore: reference.firestore,
        operation,
        path: reference.path,
        data,
        reconcileMode: options.reconcileMode,
        onError: (error) => {
            console.error(`[cycle-${operation}] failed:`, error);
        }
    });
}

export async function createCycle(firestoreDb, cyclesCollection, cycleData, options = {}) {
    if (!cyclesCollection) throw new Error('cycles_collection_missing');

    const linkedTrainerAccessRef = options.linkedTrainerAccessRef || null;
    if (firestoreDb && linkedTrainerAccessRef) {
        const batch = writeBatch(firestoreDb);
        const cycleRef = doc(cyclesCollection);
        batch.set(cycleRef, { ...cycleData });

        const linkedSnap = await getDoc(linkedTrainerAccessRef);
        if (linkedSnap.exists() && linkedSnap.data()?.fullCycleAccess !== true) {
            batch.update(linkedTrainerAccessRef, {
                allowedCycleIds: arrayUnion(cycleRef.id),
                accessUpdatedAt: serverTimestamp()
            });
        }

        await batch.commit();
        return cycleRef;
    }

    const cycleRef = doc(cyclesCollection);
    await scheduleCycleMutation(cycleRef, 'set', { ...cycleData }, {
        reconcileMode: 'create-if-absent'
    });
    return cycleRef;
}

export function updateCycle(cyclesCollection, cycleId, patch) {
    if (!cyclesCollection || !cycleId) return Promise.reject(new Error('cycle_ref_missing'));

    return scheduleCycleMutation(
        doc(cyclesCollection, cycleId),
        'update',
        { ...patch }
    ).then(() => undefined);
}

export function deleteCycle(cyclesCollection, cycleId) {
    if (!cyclesCollection || !cycleId) return Promise.reject(new Error('cycle_ref_missing'));

    return scheduleCycleMutation(
        doc(cyclesCollection, cycleId),
        'delete'
    ).then(() => undefined);
}
