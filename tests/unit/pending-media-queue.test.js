import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import {
    attachPendingMediaTarget,
    completePendingMediaUpload,
    deletePendingMediaUpload,
    getPendingMediaRecord,
    getPendingMediaResolvedUrlSync,
    getPendingMediaTargetRetryDelayMs,
    pruneStalePendingMediaDrafts,
    queuePendingMediaFile,
    recoverInterruptedPendingMediaUploads,
    removePendingMediaTarget,
    removePendingMediaTargetsForDocumentPath,
    updatePendingMediaCacheState,
    updatePendingMediaTargetState,
    updatePendingMediaState
} from '../../offline/pending-media-queue.js';
import { listSyncJournalEntries } from '../../offline/sync-journal.js';

describe('pending media queue recovery', () => {
    it('removes only stale targetless drafts after the safety window', async () => {
        const ownerUid = `owner-stale-draft-${Date.now()}`;
        const now = Date.now();
        const stale = await queuePendingMediaFile(
            new Blob(['stale'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );
        const fresh = await queuePendingMediaFile(
            new Blob(['fresh'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );
        const targeted = await queuePendingMediaFile(
            new Blob(['targeted'], { type: 'image/jpeg' }),
            {
                ownerUid,
                folder: 'reports',
                target: {
                    type: 'report-photo',
                    docPath: `artifacts/app/users/${ownerUid}/reports/report-1`
                }
            }
        );

        await updatePendingMediaState(fresh.pendingUrl, {
            createdAt: now + 47 * 60 * 60_000
        });

        const result = await pruneStalePendingMediaDrafts({
            ownerUid,
            now: now + 48 * 60 * 60_000,
            maxAgeMs: 24 * 60 * 60_000
        });

        expect(result.deleted).toBe(1);
        expect(await getPendingMediaRecord(stale.pendingUrl)).toBeNull();
        expect(await getPendingMediaRecord(fresh.pendingUrl)).not.toBeNull();
        expect(await getPendingMediaRecord(targeted.pendingUrl)).not.toBeNull();
    });

    it('never removes quarantined targetless media automatically', async () => {
        const ownerUid = `owner-quarantined-draft-${Date.now()}`;
        const now = Date.now();
        const queued = await queuePendingMediaFile(
            new Blob(['quarantined'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );
        await updatePendingMediaState(queued.pendingUrl, {
            status: 'quarantined',
            quarantineReason: 'stale-session',
            quarantinedAt: now - 48 * 60 * 60_000,
            createdAt: now - 48 * 60 * 60_000,
            updatedAt: now - 48 * 60 * 60_000
        });

        const result = await pruneStalePendingMediaDrafts({
            ownerUid,
            now: now + 48 * 60 * 60_000,
            maxAgeMs: 24 * 60 * 60_000
        });

        expect(result.deleted).toBe(0);
        expect((await getPendingMediaRecord(queued.pendingUrl))?.status).toBe('quarantined');
    });

    it('migrates a legacy single target to targets without losing the blob', async () => {
        const id = `legacy-target-${Date.now()}`;
        const ownerUid = `owner-${id}`;
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('training-diary-pending-media-v1', 1);
            request.onupgradeneeded = () => {
                const store = request.result.createObjectStore('uploads', { keyPath: 'id' });
                store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                store.createIndex('byStatus', 'status', { unique: false });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        await new Promise((resolve, reject) => {
            const tx = db.transaction('uploads', 'readwrite');
            tx.objectStore('uploads').put({
                id,
                pendingUrl: `local-media://${id}`,
                ownerUid,
                folder: 'reports',
                fileBlob: new Blob(['legacy'], { type: 'image/jpeg' }),
                target: {
                    type: 'report-photo',
                    docPath: `artifacts/app/users/${ownerUid}/reports/report-1`
                },
                status: 'pending',
                createdAt: Date.now(),
                updatedAt: Date.now()
            });
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });

        const migrated = await getPendingMediaRecord(`local-media://${id}`);
        expect(migrated.targets).toHaveLength(1);
        expect(migrated.targets[0]).toMatchObject({
            type: 'report-photo',
            docPath: `artifacts/app/users/${ownerUid}/reports/report-1`
        });
        expect(migrated.fileBlob).toBeInstanceOf(Blob);
    });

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

    it('keeps every document target when one pending photo is copied', async () => {
        const ownerUid = `owner-targets-${Date.now()}`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'training-media' }
        );

        await Promise.all([
            attachPendingMediaTarget(queued.pendingUrl, {
                type: 'program-exercise-photo',
                docPath: `artifacts/app/users/${ownerUid}/programs/program-1`,
                exerciseId: 'exercise-1'
            }),
            attachPendingMediaTarget(queued.pendingUrl, {
                type: 'journal-record-media',
                docPath: `artifacts/app/users/${ownerUid}/journalRecords/record-1`
            })
        ]);

        const record = await getPendingMediaRecord(queued.pendingUrl);
        expect(record.targets).toHaveLength(2);
        expect(record.targets.map((target) => target.type).sort()).toEqual([
            'journal-record-media',
            'program-exercise-photo'
        ]);
    });

    it('updates and removes one target without changing the other target', async () => {
        const ownerUid = `owner-target-state-${Date.now()}`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'reports' }
        );
        const reportTarget = {
            type: 'report-photo',
            docPath: `artifacts/app/users/${ownerUid}/reports/report-1`
        };
        const journalTarget = {
            type: 'journal-record-media',
            docPath: `artifacts/app/users/${ownerUid}/journalRecords/record-1`
        };

        await attachPendingMediaTarget(queued.pendingUrl, reportTarget);
        await attachPendingMediaTarget(queued.pendingUrl, journalTarget);
        let record = await getPendingMediaRecord(queued.pendingUrl);
        const reportTargetId = record.targets.find((target) => target.type === 'report-photo').id;

        await updatePendingMediaTargetState(queued.pendingUrl, reportTargetId, {
            status: 'applied',
            appliedAt: Date.now()
        });
        await removePendingMediaTarget(queued.pendingUrl, journalTarget);
        record = await getPendingMediaRecord(queued.pendingUrl);

        expect(record.targets).toHaveLength(1);
        expect(record.targets[0]).toMatchObject({
            id: reportTargetId,
            status: 'applied'
        });
    });

    it('retains the resolved URL so a later copy can reuse the uploaded file', async () => {
        const ownerUid = `owner-resolution-${Date.now()}`;
        const remoteUrl = 'https://storage.example/training-photo.jpg';
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            {
                ownerUid,
                folder: 'training-media',
                target: {
                    type: 'program-training-media',
                    docPath: `artifacts/app/users/${ownerUid}/programs/program-1`
                }
            }
        );

        await updatePendingMediaState(queued.pendingUrl, {
            status: 'uploaded',
            remoteUrl
        });
        const firstRecord = await getPendingMediaRecord(queued.pendingUrl);
        await updatePendingMediaTargetState(
            queued.pendingUrl,
            firstRecord.targets[0].id,
            { status: 'applied', appliedAt: Date.now() }
        );
        await completePendingMediaUpload(queued.pendingUrl);
        await attachPendingMediaTarget(queued.pendingUrl, {
            type: 'journal-record-media',
            docPath: `artifacts/app/users/${ownerUid}/journalRecords/record-1`
        });

        const revived = await getPendingMediaRecord(queued.pendingUrl);
        expect(revived.status).toBe('uploaded');
        expect(revived.remoteUrl).toBe(remoteUrl);
        expect(revived.fileBlob).toBeNull();
        expect(revived.targets.some((target) => (
            target.type === 'journal-record-media' && target.status === 'pending'
        ))).toBe(true);
        expect(getPendingMediaResolvedUrlSync(queued.pendingUrl)).toBe(remoteUrl);
    });

    it('keeps cloud completion successful when the optional local cache fails', async () => {
        const ownerUid = `owner-cache-failure-${Date.now()}`;
        const remoteUrl = 'https://storage.example/cloud-safe-photo.jpg';
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            {
                ownerUid,
                folder: 'reports',
                target: {
                    type: 'report-photo',
                    docPath: `artifacts/app/users/${ownerUid}/reports/report-1`
                }
            }
        );

        await updatePendingMediaState(queued.pendingUrl, {
            status: 'uploaded',
            remoteUrl
        });
        await updatePendingMediaCacheState(queued.pendingUrl, {
            status: 'failed',
            error: 'filesystem quota exceeded',
            attemptAt: Date.now(),
            completedAt: Date.now()
        });
        const uploaded = await getPendingMediaRecord(queued.pendingUrl);
        await updatePendingMediaTargetState(
            queued.pendingUrl,
            uploaded.targets[0].id,
            { status: 'applied', appliedAt: Date.now() }
        );

        expect(await completePendingMediaUpload(queued.pendingUrl)).toBe(true);
        const completed = await getPendingMediaRecord(queued.pendingUrl);
        const journalEntries = await listSyncJournalEntries({ ownerUid });

        expect(completed).toMatchObject({
            status: 'completed',
            remoteUrl,
            cacheStatus: 'failed',
            cacheError: 'filesystem quota exceeded',
            retryable: false,
            nextRetryAt: 0
        });
        expect(completed.fileBlob).toBeNull();
        expect(journalEntries[0].status).toBe('success');
    });

    it('uses the same bounded retry ladder as durable data writes', () => {
        expect(getPendingMediaTargetRetryDelayMs(1)).toBe(5_000);
        expect(getPendingMediaTargetRetryDelayMs(2)).toBe(15_000);
        expect(getPendingMediaTargetRetryDelayMs(3)).toBe(30_000);
        expect(getPendingMediaTargetRetryDelayMs(4)).toBe(60_000);
        expect(getPendingMediaTargetRetryDelayMs(5)).toBe(300_000);
        expect(getPendingMediaTargetRetryDelayMs(6)).toBe(900_000);
        expect(getPendingMediaTargetRetryDelayMs(20)).toBe(900_000);
    });

    it('does not delay a newly attached target behind an older target backoff', async () => {
        const ownerUid = `owner-target-due-${Date.now()}`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            {
                ownerUid,
                folder: 'training-media',
                target: {
                    type: 'program-training-media',
                    docPath: `artifacts/app/users/${ownerUid}/programs/program-1`
                }
            }
        );
        await updatePendingMediaState(queued.pendingUrl, {
            status: 'uploaded',
            remoteUrl: 'https://storage.example/photo.jpg'
        });
        let record = await getPendingMediaRecord(queued.pendingUrl);
        await updatePendingMediaTargetState(queued.pendingUrl, record.targets[0].id, {
            status: 'retry-wait',
            nextRetryAt: Date.now() + 15 * 60_000,
            lastError: 'missing-doc'
        });
        await attachPendingMediaTarget(queued.pendingUrl, {
            type: 'journal-record-media',
            docPath: `artifacts/app/users/${ownerUid}/journalRecords/record-1`
        });

        record = await getPendingMediaRecord(queued.pendingUrl);
        expect(record.nextRetryAt).toBe(0);
        expect(record.targets.find((target) => target.type === 'journal-record-media').status)
            .toBe('pending');
    });

    it('removes only targets below a deleted document subtree', async () => {
        const ownerUid = `owner-prefix-delete-${Date.now()}`;
        const cyclePath = `artifacts/app/users/${ownerUid}/cycles/cycle-1`;
        const queued = await queuePendingMediaFile(
            new Blob(['image'], { type: 'image/jpeg' }),
            { ownerUid, folder: 'training-media' }
        );
        await attachPendingMediaTarget(queued.pendingUrl, {
            type: 'program-exercise-photo',
            docPath: `${cyclePath}/programs/program-1`,
            exerciseId: 'exercise-1'
        });
        await attachPendingMediaTarget(queued.pendingUrl, {
            type: 'journal-record-media',
            docPath: `artifacts/app/users/${ownerUid}/journal/record-1`
        });

        const removed = await removePendingMediaTargetsForDocumentPath(cyclePath, {
            ownerUid,
            prefix: true
        });
        const record = await getPendingMediaRecord(queued.pendingUrl);

        expect(removed.targets).toBe(1);
        expect(record.targets).toHaveLength(1);
        expect(record.targets[0].type).toBe('journal-record-media');
    });
});
