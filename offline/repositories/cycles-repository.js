import {
    arrayUnion,
    doc,
    getDoc,
    serverTimestamp,
    setDoc,
    updateDoc,
    deleteDoc,
    writeBatch
} from '../firestore-ops.js';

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
    void setDoc(cycleRef, { ...cycleData }).catch((error) => {
        console.error('[cycle-create] failed:', error);
    });
    return cycleRef;
}

export function updateCycle(cyclesCollection, cycleId, patch) {
    if (!cyclesCollection || !cycleId) return Promise.reject(new Error('cycle_ref_missing'));

    void updateDoc(doc(cyclesCollection, cycleId), { ...patch }).catch((error) => {
        console.error('[cycle-update] failed:', error);
    });
    return Promise.resolve();
}

export function deleteCycle(cyclesCollection, cycleId) {
    if (!cyclesCollection || !cycleId) return Promise.reject(new Error('cycle_ref_missing'));

    void deleteDoc(doc(cyclesCollection, cycleId)).catch((error) => {
        console.error('[cycle-delete] failed:', error);
    });
    return Promise.resolve();
}
