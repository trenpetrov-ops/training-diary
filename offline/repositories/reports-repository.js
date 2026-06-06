import { deleteDoc, doc, setDoc, updateDoc } from '../firestore-ops.js';

export function createReport(reportsCollection, data) {
    if (!reportsCollection) return Promise.reject(new Error('reports_collection_missing'));

    const reportRef = doc(reportsCollection);
    void setDoc(reportRef, { ...data }).catch((error) => {
        console.error('[report-create] failed:', error);
    });
    return Promise.resolve(reportRef);
}

export function updateReport(reportsCollection, reportId, data) {
    if (!reportsCollection || !reportId) return Promise.reject(new Error('report_ref_missing'));

    void updateDoc(doc(reportsCollection, reportId), { ...data }).catch((error) => {
        console.error('[report-update] failed:', error);
    });
    return Promise.resolve();
}

export function deleteReportDocument(reportsCollection, reportId) {
    if (!reportsCollection || !reportId) return Promise.reject(new Error('report_ref_missing'));

    void deleteDoc(doc(reportsCollection, reportId)).catch((error) => {
        console.error('[report-delete] failed:', error);
    });
    return Promise.resolve();
}
