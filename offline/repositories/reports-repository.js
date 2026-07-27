import { doc } from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';

function scheduleReportMutation(reference, operation, data = null, options = {}) {
    return scheduleDurableFirestoreMutation({
        key: `firestore:${reference.path}`,
        firestore: reference.firestore,
        operation,
        path: reference.path,
        data,
        reconcileMode: options.reconcileMode,
        onError: (error) => {
            console.error(`[report-${operation}] failed:`, error);
        }
    });
}

export function createReport(reportsCollection, data) {
    if (!reportsCollection) return Promise.reject(new Error('reports_collection_missing'));

    const reportRef = doc(reportsCollection);
    return scheduleReportMutation(reportRef, 'set', { ...data }, {
        reconcileMode: 'create-if-absent'
    })
        .then(() => reportRef);
}

export function updateReport(reportsCollection, reportId, data) {
    if (!reportsCollection || !reportId) return Promise.reject(new Error('report_ref_missing'));

    return scheduleReportMutation(
        doc(reportsCollection, reportId),
        'update',
        { ...data }
    );
}

export function deleteReportDocument(reportsCollection, reportId) {
    if (!reportsCollection || !reportId) return Promise.reject(new Error('report_ref_missing'));

    return scheduleReportMutation(
        doc(reportsCollection, reportId),
        'delete'
    ).then(() => undefined);
}
