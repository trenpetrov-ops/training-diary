import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreMocks = vi.hoisted(() => ({
    doc: vi.fn((firestore, path) => ({ firestore, path })),
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    getDoc: vi.fn(async () => ({
        exists: () => false,
        data: () => ({})
    })),
    getDocFromCache: vi.fn(async () => {
        throw new Error('cache-miss');
    }),
    runTransaction: vi.fn(),
    transactionSet: vi.fn(),
    transactionUpdate: vi.fn(),
    transactionDelete: vi.fn(),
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
let historyStore;
let transactionSnapshot;

beforeAll(async () => {
    [queue, sessionGate, offlinePolicy, historyStore] = await Promise.all([
        import('../../offline/durable-mutation-queue.js'),
        import('../../offline/session-write-gate.js'),
        import('../../offline/offline-work-policy.js'),
        import('../../offline/action-history-store.js')
    ]);
});

function createSnapshot(exists, data = {}) {
    return {
        exists: () => exists,
        data: () => data
    };
}

function holdSession(ownerUid, sessionVersion = 1) {
    verifySession(ownerUid, sessionVersion);
    sessionGate.markSessionWriteGateOffline({
        ownerUid,
        deviceId: 'phone-device'
    });
}

function verifySession(ownerUid, sessionVersion = 1) {
    sessionGate.markSessionWriteGateVerified({
        ownerUid,
        deviceId: 'phone-device',
        deviceHash: 'phone-hash',
        sessionVersion,
        serverNowMs: Date.now()
    });
}

function historyEntry(ownerUid, target, id = 'activity_transition') {
    return {
        id,
        ownerUid,
        title: 'Проверяемое действие',
        targets: [target]
    };
}

async function scheduleAndFlush(ownerUid, entry, direction = 'undo') {
    const firestore = { id: `db-${ownerUid}` };
    holdSession(ownerUid);
    const scheduled = await queue.scheduleDurableActionHistoryTransition({
        firestore,
        ownerUid,
        entry,
        direction
    });
    expect(scheduled.persisted).toBe(true);
    expect(firestoreMocks.runTransaction).not.toHaveBeenCalled();
    verifySession(ownerUid);
    await queue.replayDurableFirestoreMutations({
        firestore,
        ownerUid,
        reconcileQuarantined: false
    });
    const flush = await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
    return { firestore, scheduled, flush };
}

describe('action history durable undo/redo', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        offlinePolicy.setOfflineWorkPreference(true);
        queue.configureDurableActionHistory({ enabled: false });
        transactionSnapshot = createSnapshot(false);
        firestoreMocks.getDoc.mockImplementation(async () => transactionSnapshot);
        firestoreMocks.runTransaction.mockImplementation(async (_firestore, callback) => callback({
            get: vi.fn(async () => transactionSnapshot),
            set: firestoreMocks.transactionSet,
            update: firestoreMocks.transactionUpdate,
            delete: firestoreMocks.transactionDelete
        }));
        await historyStore.resetActionHistoryStoreForTests();
    });

    afterEach(() => {
        queue.configureDurableActionHistory({ enabled: false });
        queue.clearDurableMutationQueueSession();
        sessionGate.clearSessionWriteGate();
        offlinePolicy.setOfflineWorkPreference(true);
        vi.useRealTimers();
    });

    it('creates a detailed history record from a program edit', async () => {
        const ownerUid = `owner-history-record-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/cycles/cycle-1/programs/program-1`;
        const beforeExercises = [{
            id: 'bench',
            name: 'Жим лёжа',
            sets: [{ id: 'set-1', weight: '80', reps: '10', isMain: true }]
        }];
        const afterExercises = [{
            id: 'bench',
            name: 'Жим лёжа',
            sets: [{ id: 'set-1', weight: '85', reps: '10', isMain: true }]
        }];
        transactionSnapshot = createSnapshot(true, {
            name: 'Грудь',
            exercises: beforeExercises
        });
        firestoreMocks.getDocFromCache.mockResolvedValueOnce(transactionSnapshot);
        queue.configureDurableActionHistory({ enabled: true });
        holdSession(ownerUid);

        await queue.scheduleDurableFirestoreMutation({
            key: `program:${path}`,
            firestore: { id: 'history-db' },
            ownerUid,
            operation: 'update',
            path,
            data: {
                exercises: afterExercises,
                updatedAt: { _methodName: 'serverTimestamp' }
            },
            delayMs: 60_000
        });

        const entries = await historyStore.listActionHistoryEntries({ ownerUid });
        expect(entries).toHaveLength(1);
        expect(`${entries[0].title} ${entries[0].detail}`).toContain('Жим лёжа');
        expect(JSON.stringify(entries[0].changes)).toContain('80 → 85 кг');
        expect(entries[0].targets[0].before.data.exercises[0].sets[0].weight).toBe('80');
        expect(entries[0].targets[0].after.data.exercises[0].sets[0].weight).toBe('85');
        expect(entries[0].targets[0].changedPaths).toEqual(['exercises']);
        expect(entries[0].targets[0].volatilePaths).toContain('updatedAt');
    });

    it('records deferred action history after the primary mutation is accepted', async () => {
        const ownerUid = `owner-history-deferred-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/cycles/cycle-1/meals/27.11.2026`;
        queue.configureDurableActionHistory({ enabled: true });
        holdSession(ownerUid);

        const result = await queue.scheduleDurableFirestoreMutation({
            key: `meal:${path}`,
            firestore: { id: 'history-db' },
            ownerUid,
            operation: 'set',
            path,
            data: {
                meal1: [{ id: 'item-1', foodId: 'food-1', grams: 100 }]
            },
            deferActionHistory: true,
            delayMs: 60_000
        });

        expect(result.persisted).toBe(true);
        await vi.waitFor(async () => {
            const entries = await historyStore.listActionHistoryEntries({ ownerUid });
            expect(entries).toHaveLength(1);
        });
    });

    it('stores trainer history in the acting trainer private area', async () => {
        const ownerUid = `trainer-history-${Date.now()}`;
        const clientUid = `client-history-${Date.now()}`;
        const path = `artifacts/app/users/${clientUid}/cycles/cycle-1/programs/program-1`;
        queue.configureDurableActionHistory({ enabled: true });
        holdSession(ownerUid);

        await queue.scheduleDurableFirestoreMutation({
            key: `trainer-program:${path}`,
            firestore: { id: 'trainer-history-db' },
            ownerUid,
            operation: 'set',
            path,
            data: { name: 'Программа клиента', exercises: [] },
            reconcileMode: 'create-if-absent',
            delayMs: 60_000
        });

        const pending = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        const historyRecord = pending.find((record) => (
            record.path.includes('/private/activity_')
        ));
        expect(historyRecord?.path).toContain(`/users/${ownerUid}/private/activity_`);
        expect(historyRecord?.path).not.toContain(`/users/${clientUid}/private/activity_`);
    });

    it('marks local history as synced after its private queue write commits', async () => {
        const ownerUid = `owner-history-sync-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/profile/settings`;
        transactionSnapshot = createSnapshot(true, { displayName: 'До' });
        firestoreMocks.getDocFromCache.mockResolvedValueOnce(transactionSnapshot);
        queue.configureDurableActionHistory({ enabled: true });
        holdSession(ownerUid);

        const source = await queue.scheduleDurableFirestoreMutation({
            key: `profile:${path}`,
            firestore: { id: 'history-sync-db' },
            ownerUid,
            operation: 'update',
            path,
            data: { displayName: 'После' },
            delayMs: 60_000
        });
        let [entry] = await historyStore.listActionHistoryEntries({ ownerUid });
        expect(entry.syncState).toBe('pending');
        const queued = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        const historyWrite = queued.find((record) => record.path.includes('/private/activity_'));
        expect(historyWrite?.dependsOnKeys).toContain(source.key);

        verifySession(ownerUid);
        await queue.flushDurableFirestoreMutations({
            firestore: { id: 'history-sync-db' },
            ownerUid
        });

        await vi.waitFor(async () => {
            [entry] = await historyStore.listActionHistoryEntries({ ownerUid });
            expect(entry.syncState).toBe('synced');
        });
    });

    it('does not publish a successful history entry after keeping server data', async () => {
        const ownerUid = `owner-history-cancel-${Date.now()}`;
        const path = `artifacts/app/users/${ownerUid}/profile/settings`;
        transactionSnapshot = createSnapshot(true, { displayName: 'Сервер' });
        firestoreMocks.getDocFromCache.mockResolvedValueOnce(transactionSnapshot);
        queue.configureDurableActionHistory({ enabled: true });
        holdSession(ownerUid);

        const source = await queue.scheduleDurableFirestoreMutation({
            key: `profile:${path}`,
            firestore: { id: 'history-cancel-db' },
            ownerUid,
            operation: 'update',
            path,
            data: { displayName: 'Локально' },
            delayMs: 60_000
        });
        await queue.quarantineDurableFirestoreMutations({
            ownerUid,
            reason: 'stale-session'
        });
        await queue.resolveQuarantinedDurableMutation(source.key, 'keep-server');

        const [entry] = await historyStore.listActionHistoryEntries({ ownerUid });
        expect(entry).toMatchObject({
            syncState: 'error',
            undoable: false
        });
        expect(entry.syncError).toContain('оставлены данные сервера');
        const pending = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(pending.some((record) => record.path.includes('/private/activity_'))).toBe(false);
    });

    it('undoes a created document', async () => {
        const ownerUid = `owner-undo-create-${Date.now()}`;
        transactionSnapshot = createSnapshot(true, { name: 'Новая тренировка' });
        await scheduleAndFlush(ownerUid, historyEntry(ownerUid, {
            path: `artifacts/app/users/${ownerUid}/journal/training-1`,
            kind: 'document',
            before: { captured: true, exists: false, data: null },
            after: { captured: true, exists: true, data: { name: 'Новая тренировка' } }
        }));

        expect(firestoreMocks.transactionDelete).toHaveBeenCalledOnce();
    });

    it('undoes an updated field', async () => {
        const ownerUid = `owner-undo-update-${Date.now()}`;
        transactionSnapshot = createSnapshot(true, { weight: 85 });
        await scheduleAndFlush(ownerUid, historyEntry(ownerUid, {
            path: `artifacts/app/users/${ownerUid}/programs/program-1`,
            kind: 'patch',
            before: { captured: true, exists: true, data: { weight: 80 } },
            after: { captured: true, exists: true, data: { weight: 85 } }
        }));

        expect(firestoreMocks.transactionUpdate).toHaveBeenCalledOnce();
        expect(firestoreMocks.transactionUpdate.mock.calls[0][1]).toMatchObject({ weight: 80 });
    });

    it('undoes a deleted document', async () => {
        const ownerUid = `owner-undo-delete-${Date.now()}`;
        transactionSnapshot = createSnapshot(false);
        await scheduleAndFlush(ownerUid, historyEntry(ownerUid, {
            path: `artifacts/app/users/${ownerUid}/reports/report-1`,
            kind: 'document',
            before: { captured: true, exists: true, data: { comment: 'До удаления' } },
            after: { captured: true, exists: false, data: null }
        }));

        expect(firestoreMocks.transactionSet).toHaveBeenCalledOnce();
        expect(firestoreMocks.transactionSet.mock.calls[0][1]).toMatchObject({
            comment: 'До удаления'
        });
    });

    it('redoes an undone creation', async () => {
        const ownerUid = `owner-redo-${Date.now()}`;
        transactionSnapshot = createSnapshot(false);
        await scheduleAndFlush(ownerUid, historyEntry(ownerUid, {
            path: `artifacts/app/users/${ownerUid}/journal/training-1`,
            kind: 'document',
            before: { captured: true, exists: false, data: null },
            after: { captured: true, exists: true, data: { name: 'Возвращённая тренировка' } }
        }), 'redo');

        expect(firestoreMocks.transactionSet).toHaveBeenCalledOnce();
        expect(firestoreMocks.transactionSet.mock.calls[0][1]).toMatchObject({
            name: 'Возвращённая тренировка'
        });
    });

    it('keeps an offline undo after the queue runtime is restarted', async () => {
        const ownerUid = `owner-offline-undo-${Date.now()}`;
        const firestore = { id: 'offline-db' };
        transactionSnapshot = createSnapshot(true, { reps: 12 });
        holdSession(ownerUid);
        const scheduled = await queue.scheduleDurableActionHistoryTransition({
            firestore,
            ownerUid,
            entry: historyEntry(ownerUid, {
                path: `artifacts/app/users/${ownerUid}/programs/program-1`,
                kind: 'patch',
                before: { captured: true, exists: true, data: { reps: 10 } },
                after: { captured: true, exists: true, data: { reps: 12 } }
            }),
            direction: 'undo'
        });
        queue.clearDurableMutationQueueSession();

        const restored = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(restored.some((record) => record.key === scheduled.key)).toBe(true);
        verifySession(ownerUid);
        await queue.replayDurableFirestoreMutations({
            firestore,
            ownerUid,
            reconcileQuarantined: false
        });
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });

        expect(firestoreMocks.transactionUpdate).toHaveBeenCalledOnce();
        expect(firestoreMocks.transactionUpdate.mock.calls[0][1]).toMatchObject({ reps: 10 });
    });

    it('sends an offline source action before its queued undo', async () => {
        const ownerUid = `owner-offline-order-${Date.now()}`;
        const firestore = { id: 'offline-order-db' };
        const path = `artifacts/app/users/${ownerUid}/programs/program-1`;
        transactionSnapshot = createSnapshot(true, { weight: 85 });
        holdSession(ownerUid);
        const source = await queue.scheduleDurableFirestoreMutation({
            key: `program:${path}`,
            firestore,
            ownerUid,
            operation: 'update',
            path,
            data: { weight: 85 },
            delayMs: 60_000
        });
        await queue.scheduleDurableActionHistoryTransition({
            firestore,
            ownerUid,
            entry: {
                ...historyEntry(ownerUid, {
                    path,
                    kind: 'patch',
                    before: { captured: true, exists: true, data: { weight: 80 } },
                    after: { captured: true, exists: true, data: { weight: 85 } }
                }),
                sourceQueueKey: source.key
            },
            direction: 'undo'
        });

        verifySession(ownerUid);
        await queue.replayDurableFirestoreMutations({
            firestore,
            ownerUid,
            reconcileQuarantined: false
        });
        await queue.flushDurableFirestoreMutations({ firestore, ownerUid });
        await vi.waitFor(() => {
            expect(firestoreMocks.transactionUpdate).toHaveBeenCalledOnce();
        });

        expect(firestoreMocks.updateDoc).toHaveBeenCalledOnce();
        expect(firestoreMocks.updateDoc.mock.invocationCallOrder[0])
            .toBeLessThan(firestoreMocks.transactionUpdate.mock.invocationCallOrder[0]);
        expect(await queue.listPendingDurableFirestoreMutations({ ownerUid })).toEqual([]);
    });

    it('does not overwrite a document changed after the original action', async () => {
        const ownerUid = `owner-conflict-${Date.now()}`;
        transactionSnapshot = createSnapshot(true, { weight: 90 });
        const result = await scheduleAndFlush(ownerUid, historyEntry(ownerUid, {
            path: `artifacts/app/users/${ownerUid}/programs/program-1`,
            kind: 'patch',
            before: { captured: true, exists: true, data: { weight: 80 } },
            after: { captured: true, exists: true, data: { weight: 85 } }
        }));

        expect(result.flush.failed).toBe(1);
        expect(firestoreMocks.transactionUpdate).not.toHaveBeenCalled();
        const pending = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(pending).toHaveLength(1);
        expect(pending[0]).toMatchObject({
            status: 'error',
            diagnosticCode: queue.ACTION_HISTORY_CONFLICT_DIAGNOSTIC_CODE
        });
    });

    it('quarantines undo created by an older active session', async () => {
        const ownerUid = `owner-stale-session-${Date.now()}`;
        const firestore = { id: 'stale-db' };
        transactionSnapshot = createSnapshot(true, { weight: 85 });
        holdSession(ownerUid, 1);
        const scheduled = await queue.scheduleDurableActionHistoryTransition({
            firestore,
            ownerUid,
            entry: historyEntry(ownerUid, {
                path: `artifacts/app/users/${ownerUid}/programs/program-1`,
                kind: 'patch',
                before: { captured: true, exists: true, data: { weight: 80 } },
                after: { captured: true, exists: true, data: { weight: 85 } }
            }),
            direction: 'undo'
        });
        verifySession(ownerUid, 2);
        await queue.replayDurableFirestoreMutations({
            firestore,
            ownerUid,
            reconcileQuarantined: false
        });

        const pending = await queue.listPendingDurableFirestoreMutations({ ownerUid });
        expect(firestoreMocks.runTransaction).not.toHaveBeenCalled();
        expect(pending.find((record) => record.key === scheduled.key)).toMatchObject({
            status: 'quarantined',
            quarantineReason: 'session-version-mismatch'
        });
    });
});
