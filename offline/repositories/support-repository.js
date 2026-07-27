import { doc } from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';

export function createSupportTicket(supportCollection, data) {
    if (!supportCollection) return Promise.reject(new Error('support_collection_missing'));

    const ticketRef = doc(supportCollection);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${ticketRef.path}`,
        firestore: ticketRef.firestore,
        operation: 'set',
        path: ticketRef.path,
        data: { ...data },
        reconcileMode: 'create-if-absent',
        onError: (error) => {
            console.error('[support-ticket-create] failed:', error);
        }
    }).then(() => ticketRef);
}
