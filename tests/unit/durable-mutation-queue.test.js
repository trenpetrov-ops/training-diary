import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreMocks = vi.hoisted(() => ({
    doc: vi.fn((firestore, path) => ({ firestore, path })),
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    batchCommit: vi.fn(async () => {}),
    batchSet: vi.fn(),
    batchUpdate: vi.fn(),
    batchDelete: vi.fn()
}));

vi.mock('firebase/firestore', () => ({
    Timestamp: class Timestamp {
        constructor(seconds, nanoseconds) {
            this.seconds = seconds;
            this.nanoseconds = nanoseconds;
        }
    },
    arrayRemove: (...elements) => ({ _methodName: 'arrayRemove', _elements: elements }),
    arrayUnion: (...elements) => ({ _methodName: 'arrayUnion', _elements: elements }),
    deleteField: () => ({ _methodName: 'deleteField' }),
    doc: firestoreMocks.doc,
    increment: (operand) => ({ _methodName: 'increment', _operand: operand }),
    serverTimestamp: () => ({ _methodName: 'serverTimestamp' }),
    setDoc: firestoreMocks.setDoc,
    updateDoc: firestoreMocks.updateDoc,
    deleteDoc: firestoreMocks.deleteDoc,
    writeBatch: vi.fn(() => ({
        set: firestoreMocks.batchSet,
        update: firestoreMocks.batchUpdate,
        delete: firestoreMocks.batchDelete,
        commit: firestoreMocks.batchCommit
    }))
}));

let queue;

beforeAll(async () => {
    queue = await import('../../offline/durable-mutation-queue.js');
});

describe('durable mutation queue', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('persists a delayed mutation and flushes it explicitly', async () => {
        const firestore = { id: 'test-db' };
        await queue.scheduleDurableFirestoreMutation({
            key: 'meal:day',
            firestore,
            ownerUid: 'owner-1',
            operation: 'update',
            path: 'artifacts/app/users/owner-1/cycles/cycle-1',
            data: { value: 42 },
            delayMs: 60000
        });

        expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();
        await queue.flushDurableFirestoreMutations({
            firestore,
            ownerUid: 'owner-1'
        });

        expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
        expect(firestoreMocks.updateDoc.mock.calls[0][0].path)
            .toBe('artifacts/app/users/owner-1/cycles/cycle-1');

        const replay = await queue.replayDurableFirestoreMutations({
            firestore,
            ownerUid: 'owner-1'
        });
        expect(replay.replayed).toBe(0);
    });

    it('persists and commits an atomic batch', async () => {
        const firestore = { id: 'test-db' };
        await queue.scheduleDurableFirestoreBatch({
            key: 'journal:replace',
            firestore,
            ownerUid: 'owner-1',
            actions: [
                {
                    operation: 'delete',
                    path: 'artifacts/app/users/owner-1/journalRecords/planned'
                },
                {
                    operation: 'set',
                    path: 'artifacts/app/users/owner-1/journalRecords/completed',
                    data: { isPlanned: false }
                }
            ],
            delayMs: 60000
        });

        await queue.flushDurableFirestoreMutations({
            firestore,
            ownerUid: 'owner-1'
        });

        expect(firestoreMocks.batchDelete).toHaveBeenCalled();
        expect(firestoreMocks.batchSet).toHaveBeenCalled();
        expect(firestoreMocks.batchCommit).toHaveBeenCalled();
    });

    it('restores Firestore transforms after IndexedDB persistence', async () => {
        const firestore = { id: 'test-db' };
        await queue.scheduleDurableFirestoreMutation({
            key: 'transform',
            firestore,
            ownerUid: 'owner-1',
            operation: 'update',
            path: 'artifacts/app/users/owner-1/cycles/cycle-1',
            data: {
                updatedAt: { _methodName: 'serverTimestamp' },
                removed: { _methodName: 'deleteField' }
            },
            delayMs: 60000
        });

        await queue.flushDurableFirestoreMutations({
            firestore,
            ownerUid: 'owner-1'
        });

        expect(firestoreMocks.updateDoc.mock.calls[0][1]).toEqual({
            updatedAt: { _methodName: 'serverTimestamp' },
            removed: { _methodName: 'deleteField' }
        });
    });

    it('keeps a failed mutation and retries the same queue item', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-retry-${Date.now()}`;
        firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('network unavailable'));

        const queued = await queue.scheduleDurableFirestoreMutation({
            key: 'reports:retry',
            firestore,
            ownerUid,
            operation: 'update',
            path: `artifacts/app/users/${ownerUid}/reports/report-1`,
            data: { weight: 100 },
            delayMs: 60000
        });
        const firstFlush = await queue.flushDurableFirestoreMutations({
            firestore,
            ownerUid
        });
        const failedItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });

        expect(firstFlush.failed).toBe(1);
        expect(failedItems).toHaveLength(1);
        expect(failedItems[0].status).toBe('error');
        expect(failedItems[0].lastError).toContain('network unavailable');

        const retry = await queue.retryDurableFirestoreMutation(queued.key);
        const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });

        expect(retry.ok).toBe(true);
        expect(pendingItems).toHaveLength(0);
    });
});
