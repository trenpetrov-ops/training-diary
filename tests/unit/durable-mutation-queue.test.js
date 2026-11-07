import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreMocks = vi.hoisted(() => ({
    doc: vi.fn((firestore, path) => ({ firestore, path })),
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    getDoc: vi.fn(async () => {
        throw new Error('server-unavailable');
    }),
    getDocFromCache: vi.fn(async () => {
        throw new Error('cache-miss');
    }),
    runTransaction: vi.fn(async (_firestore, callback) => callback({
        get: vi.fn(async () => ({
            exists: () => false,
            data: () => ({})
        })),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
    })),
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
    getDoc: firestoreMocks.getDoc,
    getDocFromCache: firestoreMocks.getDocFromCache,
    runTransaction: firestoreMocks.runTransaction,
    writeBatch: vi.fn(() => ({
        set: firestoreMocks.batchSet,
        update: firestoreMocks.batchUpdate,
        delete: firestoreMocks.batchDelete,
        commit: firestoreMocks.batchCommit
    }))
}));

let queue;
let sessionGate;
let offlinePolicy;

beforeAll(async () => {
    [queue, sessionGate, offlinePolicy] = await Promise.all([
        import('../../offline/durable-mutation-queue.js'),
        import('../../offline/session-write-gate.js'),
        import('../../offline/offline-work-policy.js')
    ]);
});

describe('durable mutation queue', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        offlinePolicy.setOfflineWorkPreference(true);
    });

    afterEach(() => {
        offlinePolicy.setOfflineWorkPreference(true);
    });

    it('commits directly and leaves no local queue item in online-only mode', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-online-only-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/reports/report-1`;
        offlinePolicy.setOfflineWorkPreference(false, { ownerUid });

        const result = await queue.scheduleDurableFirestoreMutation({
            key: `firestore:${path}`,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { weight: 105 },
            delayMs: 60_000
        });

        expect(result).toMatchObject({ committed: true, onlineOnly: true, persisted: false });
        expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
        expect(firestoreMocks.updateDoc.mock.calls[0][1]).toMatchObject({ weight: 105 });
        expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toEqual([]);
    });

    it('serializes rapid online-only writes for the same document', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-online-sequence-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/cycles/cycle-1/programs/program-1`;
        let releaseFirst;
        const firstBlocked = new Promise((resolve) => {
            releaseFirst = resolve;
        });
        firestoreMocks.updateDoc
            .mockImplementationOnce(async () => firstBlocked)
            .mockImplementationOnce(async () => {});
        offlinePolicy.setOfflineWorkPreference(false, { ownerUid });

        const first = queue.scheduleDurableFirestoreMutation({
            key: `firestore:${path}`,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { revision: 1 }
        });
        const second = queue.scheduleDurableFirestoreMutation({
            key: `firestore:${path}`,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { revision: 2 }
        });

        await vi.waitFor(() => expect(firestoreMocks.updateDoc).toHaveBeenCalledTimes(1));
        releaseFirst();
        await Promise.all([first, second]);

        expect(firestoreMocks.updateDoc.mock.calls.map((call) => call[1].revision))
            .toEqual([1, 2]);
    });

    it('rejects a failed online-only write instead of preserving it locally', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-online-failure-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/healthDaily/2026-10-24`;
        const onError = vi.fn();
        firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('server unavailable'));
        offlinePolicy.setOfflineWorkPreference(false, { ownerUid });

        await expect(queue.scheduleDurableFirestoreMutation({
            key: `firestore:${path}`,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { activeKcal: 500 },
            onError
        })).rejects.toThrow('server unavailable');

        expect(onError).toHaveBeenCalledOnce();
        expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toEqual([]);
    });

    it('commits directly when a new mutation cannot be stored durably', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-storage-recovery-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/reports/report-1`;
        const originalTransaction = IDBDatabase.prototype.transaction;
        const transactionSpy = vi.spyOn(IDBDatabase.prototype, 'transaction')
            .mockImplementation(function transaction(storeNames, mode, options) {
                if (mode === 'readwrite') throw new Error('storage quota exceeded');
                return Reflect.apply(originalTransaction, this, [storeNames, mode, options]);
            });

        try {
            const result = await queue.scheduleDurableFirestoreMutation({
                key: `firestore:${path}`,
                firestore,
                ownerUid,
                operation: 'update',
                path,
                data: { weight: 107 },
                delayMs: 60_000
            });

            expect(result).toMatchObject({
                committed: true,
                persisted: false,
                recoveredOnline: true
            });
            expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
            expect(firestoreMocks.updateDoc.mock.calls[0][1]).toMatchObject({ weight: 107 });
            expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toEqual([]);
        } finally {
            transactionSpy.mockRestore();
        }
    });

    it('rejects instead of reporting success when neither storage nor server is available', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-storage-server-failure-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/reports/report-1`;
        const originalTransaction = IDBDatabase.prototype.transaction;
        const transactionSpy = vi.spyOn(IDBDatabase.prototype, 'transaction')
            .mockImplementation(function transaction(storeNames, mode, options) {
                if (mode === 'readwrite') throw new Error('storage quota exceeded');
                return Reflect.apply(originalTransaction, this, [storeNames, mode, options]);
            });
        firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('server unavailable'));

        try {
            await expect(queue.scheduleDurableFirestoreMutation({
                key: `firestore:${path}`,
                firestore,
                ownerUid,
                operation: 'update',
                path,
                data: { weight: 108 },
                delayMs: 60_000
            })).rejects.toThrow('server unavailable');

            expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
            expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toEqual([]);
        } finally {
            transactionSpy.mockRestore();
        }
    });

    it('does not replace an existing durable item with a memory-only revision', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-storage-preserve-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/reports/report-1`;
        const key = `firestore:${path}`;

        await queue.scheduleDurableFirestoreMutation({
            key,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { weight: 100 },
            delayMs: 60_000
        });

        const originalTransaction = IDBDatabase.prototype.transaction;
        const transactionSpy = vi.spyOn(IDBDatabase.prototype, 'transaction')
            .mockImplementation(function transaction(storeNames, mode, options) {
                if (mode === 'readwrite') throw new Error('storage quota exceeded');
                return Reflect.apply(originalTransaction, this, [storeNames, mode, options]);
            });

        try {
            await expect(queue.scheduleDurableFirestoreMutation({
                key,
                firestore,
                ownerUid,
                operation: 'update',
                path,
                data: { weight: 110 },
                delayMs: 60_000
            })).rejects.toMatchObject({ code: 'offline-storage/unavailable' });
        } finally {
            transactionSpy.mockRestore();
        }

        const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(pendingItems).toHaveLength(1);
        expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();

        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
        expect(firestoreMocks.updateDoc.mock.calls[0][1]).toMatchObject({ weight: 100 });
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

    it('keeps the newest snapshot when the same document is changed rapidly', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-rapid-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/cycles/cycle-1/programs/program-1`;

        await Promise.all(Array.from({ length: 12 }, (_item, index) => (
            queue.scheduleDurableFirestoreMutation({
                key: `firestore:${path}`,
                firestore,
                ownerUid,
                operation: 'update',
                path,
                data: {
                    exercises: [{
                        id: 'exercise-1',
                        sets: Array.from({ length: index + 1 }, (_set, setIndex) => ({
                            weight: String(setIndex + 1),
                            reps: '10'
                        }))
                    }]
                },
                delayMs: 60_000
            })
        )));

        const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(pendingItems).toHaveLength(1);

        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        const savedExercises = firestoreMocks.updateDoc.mock.calls.at(-1)[1].exercises;
        expect(savedExercises[0].sets).toHaveLength(12);
    });

    it('keeps immediate exercise edits when a new program has not been uploaded yet', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-new-program-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/cycles/cycle-1/programs/program-new`;
        const key = `firestore:${path}`;

        await queue.scheduleDurableFirestoreMutation({
            key,
            firestore,
            ownerUid,
            operation: 'set',
            path,
            data: {
                name: 'New training',
                exercises: []
            },
            reconcileMode: 'create-if-absent',
            delayMs: 60_000
        });
        await queue.scheduleDurableFirestoreMutation({
            key,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: {
                exercises: [{
                    id: 'exercise-1',
                    sets: [{ weight: '100', reps: '10' }]
                }]
            },
            delayMs: 60_000
        });

        const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(pendingItems).toHaveLength(1);
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        expect(firestoreMocks.setDoc).toHaveBeenCalledOnce();
        expect(firestoreMocks.setDoc.mock.calls[0][1]).toMatchObject({
            name: 'New training',
            exercises: [{
                id: 'exercise-1',
                sets: [{ weight: '100', reps: '10' }]
            }]
        });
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
        expect(firestoreMocks.batchSet.mock.calls[0][1].__tdSync).toMatchObject({
            operation: 'set',
            merge: false,
            changedFields: ['isPlanned']
        });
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

        expect(firestoreMocks.updateDoc.mock.calls[0][1]).toMatchObject({
            updatedAt: { _methodName: 'serverTimestamp' },
            removed: { _methodName: 'deleteField' }
        });
        expect(firestoreMocks.updateDoc.mock.calls[0][1].__tdSync)
            .toMatchObject({ schemaVersion: 1 });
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
        expect(failedItems[0].status).toBe('retry-wait');
        expect(failedItems[0].retryable).toBe(true);
        expect(failedItems[0].retryAttempt).toBe(1);
        expect(failedItems[0].nextRetryAt).toBeGreaterThan(Date.now());
        expect(failedItems[0].lastError).toContain('network unavailable');

        const retry = await queue.retryDurableFirestoreMutation(queued.key);
        const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });

        expect(retry.ok).toBe(true);
        expect(pendingItems).toHaveLength(0);
    });

    it('uses the requested retry ladder and caps it at fifteen minutes', () => {
        expect(queue.getDurableMutationRetryDelayMs(1, () => 0.5)).toBe(5_000);
        expect(queue.getDurableMutationRetryDelayMs(2, () => 0.5)).toBe(15_000);
        expect(queue.getDurableMutationRetryDelayMs(3, () => 0.5)).toBe(30_000);
        expect(queue.getDurableMutationRetryDelayMs(4, () => 0.5)).toBe(60_000);
        expect(queue.getDurableMutationRetryDelayMs(5, () => 0.5)).toBe(300_000);
        expect(queue.getDurableMutationRetryDelayMs(6, () => 0.5)).toBe(900_000);
        expect(queue.getDurableMutationRetryDelayMs(20, () => 0.5)).toBe(900_000);
    });

    it('does not automatically retry a permanent Firestore error', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-permanent-${Date.now()}`;
        const error = new Error('Missing or insufficient permissions');
        error.code = 'permission-denied';
        firestoreMocks.updateDoc.mockRejectedValueOnce(error);

        await queue.scheduleDurableFirestoreMutation({
            key: 'reports:permanent',
            firestore,
            ownerUid,
            operation: 'update',
            path: `artifacts/app/users/${ownerUid}/reports/report-1`,
            data: { weight: 101 },
            delayMs: 60_000
        });
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        const failedItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        const replay = await queue.replayDurableFirestoreMutations({
            firestore,
            ownerUid,
            retryNow: true
        });

        expect(failedItems).toHaveLength(1);
        expect(failedItems[0]).toMatchObject({
            status: 'error',
            retryable: false,
            nextRetryAt: 0,
            lastErrorCode: 'permission-denied'
        });
        expect(replay.blocked).toBe(1);
        expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
    });

    it('retries a temporary failure when the queue is woken after reconnect', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-auto-retry-${Date.now()}`;
        firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('network unavailable'));

        await queue.scheduleDurableFirestoreMutation({
            key: 'reports:auto-retry',
            firestore,
            ownerUid,
            operation: 'update',
            path: `artifacts/app/users/${ownerUid}/reports/report-1`,
            data: { weight: 102 },
            delayMs: 60_000
        });
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        const replay = await queue.replayDurableFirestoreMutations({
            firestore,
            ownerUid,
            retryNow: true
        });
        let pendingItems = [];
        await vi.waitFor(async () => {
            pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });
            expect(pendingItems).toHaveLength(0);
        }, { timeout: 1_000, interval: 5 });

        expect(replay.immediate).toBe(1);
        expect(firestoreMocks.updateDoc).toHaveBeenCalledTimes(2);
    });

    it('resets retry backoff when the user saves a newer revision', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-new-revision-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/reports/report-1`;
        firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('network unavailable'));

        await queue.scheduleDurableFirestoreMutation({
            key: 'reports:new-revision',
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { weight: 100 },
            delayMs: 60_000
        });
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        await queue.scheduleDurableFirestoreMutation({
            key: 'reports:new-revision',
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { weight: 103 },
            delayMs: 60_000
        });
        const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });

        expect(pendingItems).toHaveLength(1);
        expect(pendingItems[0]).toMatchObject({
            status: 'pending',
            retryAttempt: 0,
            nextRetryAt: 0,
            lastError: ''
        });

        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
        expect(firestoreMocks.updateDoc.mock.calls.at(-1)[1]).toMatchObject({ weight: 103 });
    });

    it('does not restore an old quarantined program snapshot over a newer same-device version', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-program-successor-${Date.now()}`;
        const device = {
            ownerUid,
            deviceId: 'phone-device',
            deviceHash: 'phone-hash',
            serverNowMs: Date.now()
        };
        const path = `artifacts/app/users/${ownerUid}/cycles/cycle-1/programs/program-1`;
        const logicalKey = `firestore:${path}`;

        try {
            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 7 });
            const oldSnapshot = await queue.scheduleDurableFirestoreMutation({
                key: logicalKey,
                firestore,
                ownerUid,
                operation: 'update',
                path,
                data: {
                    exercises: [{ id: 'exercise-1', sets: [{ weight: '70', reps: '10' }] }]
                },
                delayMs: 60_000
            });

            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 8 });
            await queue.replayDurableFirestoreMutations({
                firestore,
                ownerUid,
                reconcileQuarantined: false
            });

            await queue.scheduleDurableFirestoreMutation({
                key: logicalKey,
                firestore,
                ownerUid,
                operation: 'update',
                path,
                data: {
                    exercises: [{ id: 'exercise-1', sets: [{ weight: '90', reps: '8' }] }]
                },
                delayMs: 60_000
            });

            const resolution = await queue.resolveQuarantinedDurableMutation(
                oldSnapshot.key,
                'apply-local'
            );
            expect(resolution).toMatchObject({
                ok: true,
                resolution: 'keep-server',
                reason: 'newer-same-device-version',
                superseded: true
            });
            expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();

            await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
            expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
            expect(firestoreMocks.updateDoc.mock.calls[0][1].exercises).toEqual([
                { id: 'exercise-1', sets: [{ weight: '90', reps: '8' }] }
            ]);
            expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toHaveLength(0);
        } finally {
            queue.clearDurableMutationQueueSession();
            sessionGate.clearSessionWriteGate();
        }
    });

    it('collapses repeated quarantined snapshots from the same device to the newest one', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-quarantined-successor-${Date.now()}`;
        const device = {
            ownerUid,
            deviceId: 'phone-device',
            deviceHash: 'phone-hash',
            serverNowMs: Date.now()
        };
        const path = `artifacts/app/users/${ownerUid}/healthDaily/2026-08-02`;
        const logicalKey = `firestore:${path}`;

        try {
            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 7 });
            await queue.scheduleDurableFirestoreMutation({
                key: logicalKey,
                firestore,
                ownerUid,
                operation: 'set',
                merge: true,
                path,
                data: { activeKcal: 600, restingKcal: 1700 },
                delayMs: 60_000
            });

            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 8 });
            await queue.replayDurableFirestoreMutations({
                firestore,
                ownerUid,
                reconcileQuarantined: false
            });
            await queue.scheduleDurableFirestoreMutation({
                key: logicalKey,
                firestore,
                ownerUid,
                operation: 'set',
                merge: true,
                path,
                data: { activeKcal: 640, restingKcal: 1780 },
                delayMs: 60_000
            });

            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 9 });
            await queue.replayDurableFirestoreMutations({
                firestore,
                ownerUid,
                reconcileQuarantined: false
            });

            const result = await queue.reconcileQuarantinedDurableFirestoreMutations({
                firestore,
                ownerUid,
                force: true
            });
            const remaining = await queue.listPendingDurableFirestoreMutations({ ownerUid });

            expect(result).toMatchObject({ resolved: 1, skipped: 1, conflicts: 1 });
            expect(remaining).toHaveLength(1);
            expect(remaining[0]).toMatchObject({
                sessionVersion: 8,
                status: 'quarantined',
                changedFields: ['activeKcal', 'restingKcal']
            });
        } finally {
            queue.clearDurableMutationQueueSession();
            sessionGate.clearSessionWriteGate();
        }
    });

    it('projects current-device offline mutations over a stale collection snapshot', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-projection-${Date.now()}`;
        const device = {
            ownerUid,
            deviceId: 'phone-device',
            deviceHash: 'phone-hash',
            sessionVersion: 12,
            serverNowMs: Date.now()
        };
        const collectionPath = `artifacts/app/users/${ownerUid}/cycles`;

        try {
            sessionGate.markSessionWriteGateVerified(device);
            await queue.scheduleDurableFirestoreMutation({
                key: 'projection:update',
                firestore,
                ownerUid,
                operation: 'update',
                path: `${collectionPath}/cycle-1`,
                data: { name: 'Локальное название' },
                delayMs: 60_000
            });
            await queue.scheduleDurableFirestoreMutation({
                key: 'projection:create',
                firestore,
                ownerUid,
                operation: 'set',
                path: `${collectionPath}/cycle-2`,
                data: { name: 'Новый цикл' },
                delayMs: 60_000
            });
            await queue.scheduleDurableFirestoreMutation({
                key: 'projection:delete',
                firestore,
                ownerUid,
                operation: 'delete',
                path: `${collectionPath}/cycle-3`,
                delayMs: 60_000
            });
            sessionGate.markSessionWriteGateOffline(device);

            const projected = await queue.projectPendingDurableCollectionSnapshot(
                collectionPath,
                [
                    { id: 'cycle-1', name: 'Старое название' },
                    { id: 'cycle-3', name: 'Удаляемый цикл' }
                ],
                { ownerUid }
            );

            expect(projected).toEqual([
                { id: 'cycle-1', name: 'Локальное название' },
                { id: 'cycle-2', name: 'Новый цикл' }
            ]);
        } finally {
            queue.clearDurableMutationQueueSession();
            sessionGate.clearSessionWriteGate();
        }
    });

    it('clears an acknowledged atomic batch after a session change', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-batch-ack-${Date.now()}`;
        const device = {
            ownerUid,
            deviceId: 'phone-device',
            deviceHash: 'phone-hash',
            serverNowMs: Date.now()
        };
        const updatedPath = `artifacts/app/users/${ownerUid}/journal/completed`;
        const deletedPath = `artifacts/app/users/${ownerUid}/journal/planned`;

        try {
            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 4 });
            await queue.scheduleDurableFirestoreBatch({
                key: 'batch:acknowledged',
                firestore,
                ownerUid,
                actions: [
                    { operation: 'update', path: updatedPath, data: { isPlanned: false } },
                    { operation: 'delete', path: deletedPath }
                ],
                delayMs: 60_000
            });
            sessionGate.markSessionWriteGateVerified({ ...device, sessionVersion: 5 });
            await queue.replayDurableFirestoreMutations({
                firestore,
                ownerUid,
                reconcileQuarantined: false
            });

            firestoreMocks.runTransaction.mockImplementationOnce(async (_db, callback) => callback({
                get: vi.fn(async (reference) => (
                    reference.path === updatedPath
                        ? {
                            exists: () => true,
                            data: () => ({ isPlanned: false })
                        }
                        : {
                            exists: () => false,
                            data: () => ({})
                        }
                )),
                set: vi.fn(),
                update: vi.fn(),
                delete: vi.fn()
            }));

            const result = await queue.reconcileQuarantinedDurableFirestoreMutations({
                firestore,
                ownerUid,
                force: true
            });

            expect(result).toMatchObject({ resolved: 1, skipped: 1, conflicts: 0 });
            expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toHaveLength(0);
        } finally {
            queue.clearDurableMutationQueueSession();
            sessionGate.clearSessionWriteGate();
        }
    });

    it('runs the first automatic retry without a restart or manual action', async () => {
        vi.useFakeTimers({
            toFake: ['setTimeout', 'clearTimeout', 'Date']
        });
        try {
            const firestore = { id: 'test-db' };
            const ownerUid = 'owner-timer-retry';
            firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('network unavailable'));

            await queue.scheduleDurableFirestoreMutation({
                key: 'reports:timer-retry',
                firestore,
                ownerUid,
                operation: 'update',
                path: `artifacts/app/users/${ownerUid}/reports/report-1`,
                data: { weight: 104 },
                delayMs: 60_000
            });
            await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
            expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();

            await vi.advanceTimersByTimeAsync(6_000);
            for (let index = 0; index < 5; index += 1) {
                await new Promise((resolve) => setImmediate(resolve));
            }

            const pendingItems = await queue.listPendingDurableFirestoreMutations({ ownerUid });
            expect(firestoreMocks.updateDoc).toHaveBeenCalledTimes(2);
            expect(pendingItems).toHaveLength(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('exposes a document dependency until its durable write is committed', async () => {
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-dependency-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/reports/report-1`;

        await queue.scheduleDurableFirestoreMutation({
            key: 'reports:dependency',
            firestore,
            ownerUid,
            operation: 'set',
            path,
            data: { photos: ['local-media://photo-1'] },
            delayMs: 60_000
        });

        const dependency = await queue.getDurableMutationDependencyForPath(path, { ownerUid });
        const pendingState = await queue.getDurableMutationDependencyState(dependency, {
            path,
            ownerUid
        });
        expect(dependency).toMatchObject({ path });
        expect(pendingState.state).toBe('pending');

        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
        const settledState = await queue.getDurableMutationDependencyState(dependency, {
            path,
            ownerUid
        });
        expect(settledState.state).toBe('settled');
    });

    it('keeps a mutation in fallback storage when IndexedDB is temporarily unavailable', async () => {
        const storageValues = new Map();
        vi.stubGlobal('localStorage', {
            getItem: vi.fn((key) => storageValues.get(String(key)) ?? null),
            setItem: vi.fn((key, value) => storageValues.set(String(key), String(value))),
            removeItem: vi.fn((key) => storageValues.delete(String(key)))
        });
        const transactionSpy = vi.spyOn(IDBDatabase.prototype, 'transaction')
            .mockImplementation(() => {
                throw new Error('database connection is closing');
            });
        const firestore = { id: 'test-db' };
        const ownerUid = `owner-idb-fallback-${Date.now()}`;

        try {
            const queued = await queue.scheduleDurableFirestoreMutation({
                key: 'meals:idb-fallback',
                firestore,
                ownerUid,
                operation: 'set',
                path: `artifacts/app/users/${ownerUid}/cycles/cycle-1/meals/2026-09-02`,
                data: { mealNotes: { meal1: '16.00' } },
                delayMs: 60_000
            });

            expect(queued.persisted).toBe(true);
            expect([...storageValues.values()].join('')).toContain('meals:idb-fallback');
        } finally {
            transactionSpy.mockRestore();
        }

        const pending = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(pending).toHaveLength(1);
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
        expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toHaveLength(0);
        vi.unstubAllGlobals();
    });
});
