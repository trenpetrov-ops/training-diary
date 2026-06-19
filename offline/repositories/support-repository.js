import { doc, setDoc, updateDoc } from '../firestore-ops.js';

export function createSupportTicket(supportCollection, data) {
    if (!supportCollection) return Promise.reject(new Error('support_collection_missing'));

    const ticketRef = doc(supportCollection);
    void setDoc(ticketRef, { ...data }).catch((error) => {
        console.error('[support-ticket-create] failed:', error);
    });
    return Promise.resolve(ticketRef);
}

export function updateSupportTicket(supportCollection, ticketId, data) {
    if (!supportCollection || !ticketId) return Promise.reject(new Error('support_ticket_ref_missing'));

    void updateDoc(doc(supportCollection, ticketId), { ...data }).catch((error) => {
        console.error('[support-ticket-update] failed:', error);
    });
    return Promise.resolve();
}
