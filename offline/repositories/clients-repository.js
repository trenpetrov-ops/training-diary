import { doc } from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';

function scheduleClientMutation(reference, operation, data = null, options = {}) {
    return scheduleDurableFirestoreMutation({
        key: `firestore:${reference.path}`,
        firestore: reference.firestore,
        operation,
        path: reference.path,
        data,
        reconcileMode: options.reconcileMode,
        skipActionHistory: options.skipActionHistory === true,
        onError: (error) => {
            console.error(`[client-${operation}] failed:`, error);
        }
    });
}

export function createClient(clientsCollection, data) {
    if (!clientsCollection) return Promise.reject(new Error('clients_collection_missing'));

    const clientRef = doc(clientsCollection);
    return scheduleClientMutation(clientRef, 'set', { ...data }, {
        reconcileMode: 'create-if-absent'
    })
        .then(() => clientRef);
}

export function updateClient(clientsCollection, clientId, patch, options = {}) {
    if (!clientsCollection || !clientId) return Promise.reject(new Error('client_ref_missing'));

    return scheduleClientMutation(
        doc(clientsCollection, clientId),
        'update',
        { ...patch },
        options
    ).then(() => undefined);
}

export function deleteClient(clientsCollection, clientId, options = {}) {
    if (!clientsCollection || !clientId) return Promise.reject(new Error('client_ref_missing'));

    return scheduleClientMutation(
        doc(clientsCollection, clientId),
        'delete',
        null,
        options
    ).then(() => undefined);
}
