import { deleteDoc, doc, setDoc, updateDoc } from '../firestore-ops.js';

export function createClient(clientsCollection, data) {
    if (!clientsCollection) return Promise.reject(new Error('clients_collection_missing'));

    const clientRef = doc(clientsCollection);
    void setDoc(clientRef, { ...data }).catch((error) => {
        console.error('[client-create] failed:', error);
    });
    return Promise.resolve(clientRef);
}

export function updateClient(clientsCollection, clientId, patch) {
    if (!clientsCollection || !clientId) return Promise.reject(new Error('client_ref_missing'));

    void updateDoc(doc(clientsCollection, clientId), { ...patch }).catch((error) => {
        console.error('[client-update] failed:', error);
    });
    return Promise.resolve();
}

export function deleteClient(clientsCollection, clientId) {
    if (!clientsCollection || !clientId) return Promise.reject(new Error('client_ref_missing'));

    void deleteDoc(doc(clientsCollection, clientId)).catch((error) => {
        console.error('[client-delete] failed:', error);
    });
    return Promise.resolve();
}
