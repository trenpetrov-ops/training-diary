import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import {
    deletePendingMediaUpload,
    getPendingMediaRecord,
    queuePendingMediaFile,
    recoverInterruptedPendingMediaUploads,
    updatePendingMediaState
} from '../../offline/pending-media-queue.js';
import { listSyncJournalEntries } from '../../offline/sync-journal.js';

describe('pending media queue recovery', () => {
    it('returns an interrupted upload without a checkpoint to pending', async () => {
        const ownerUid = `owner-pending-${Date.now()}`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );

        await updatePendingMediaState(queued.pendingUrl, {
            status: 'uploading',
            lastAttemptAt: Date.now()
        });

        await recoverInterruptedPendingMediaUploads({ ownerUid });
        const recovered = await getPendingMediaRecord(queued.pendingUrl);

        expect(recovered.status).toBe('pending');
        expect(recovered.lastError).toBe('upload_interrupted');
    });

    it('continues from the uploaded checkpoint instead of uploading twice', async () => {
        const ownerUid = `owner-uploaded-${Date.now()}`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );

        await updatePendingMediaState(queued.pendingUrl, {
            status: 'uploading',
            remoteUrl: 'https://storage.example/report.jpg'
        });

        await recoverInterruptedPendingMediaUploads({ ownerUid });
        const recovered = await getPendingMediaRecord(queued.pendingUrl);

        expect(recovered.status).toBe('uploaded');
        expect(recovered.remoteUrl).toBe('https://storage.example/report.jpg');
    });

    it('keeps media errors in the journal and marks a successful retry', async () => {
        const ownerUid = `owner-media-journal-${Date.now()}`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );

        await updatePendingMediaState(queued.pendingUrl, {
            status: 'pending',
            attempts: 1,
            lastError: 'network unavailable'
        });
        let entries = await listSyncJournalEntries({ ownerUid });

        expect(entries[0]).toMatchObject({
            kind: 'media',
            status: 'error',
            title: 'Фото отчёта'
        });

        await deletePendingMediaUpload(queued.pendingUrl, { journalStatus: 'success' });
        entries = await listSyncJournalEntries({ ownerUid });

        expect(entries[0].status).toBe('success');
    });
});
