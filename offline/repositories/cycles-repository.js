import {
    arrayUnion,
    doc,
    getDoc,
    serverTimestamp
} from '../firestore-ops.js';
import {
    scheduleDurableFirestoreBatch,
    scheduleDurableFirestoreMutation
} from '../durable-mutation-queue.js';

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
        const cycleRef = doc(cyclesCollection);
        const linkedSnap = await getDoc(linkedTrainerAccessRef);
        const actions = [{
            operation: 'set',
            path: cycleRef.path,
            data: { ...cycleData },
            baseSnapshot: { captured: true, exists: false, data: null }
        }];
        if (linkedSnap.exists() && linkedSnap.data()?.fullCycleAccess !== true) {
            actions.push({
                operation: 'update',
                path: linkedTrainerAccessRef.path,
                data: {
                    allowedCycleIds: arrayUnion(cycleRef.id),
                    accessUpdatedAt: serverTimestamp()
                },
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: linkedSnap.data() || {}
                }
            });
        }

        await scheduleDurableFirestoreBatch({
            key: `cycle:create-linked:${cycleRef.path}`,
            firestore: firestoreDb,
            actions,
            actionHistoryUndoable: false,
            changeContext: {
                category: 'cycle',
                events: [{
                    key: cycleRef.id,
                    type: 'cycle-created',
                    cycleName: String(cycleData?.name || '').trim()
                }]
            }
        });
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
