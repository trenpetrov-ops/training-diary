import { beforeEach, describe, expect, it, vi } from 'vitest';

const queueMocks = vi.hoisted(() => ({
    mutation: vi.fn(async () => ({ persisted: true })),
    batch: vi.fn(async () => ({ persisted: true }))
}));

vi.mock('../../offline/firestore-ops.js', () => ({
    doc: vi.fn((reference, ...segments) => {
        const normalizedSegments = segments.map((segment) => String(segment || '')).filter(Boolean);
        const id = normalizedSegments.at(-1) || 'generated-id';
        return {
            id,
            path: `${reference.path}/${normalizedSegments.length
                ? normalizedSegments.join('/')
                : id}`,
            firestore: reference.firestore
        };
    }),
    serverTimestamp: vi.fn(() => ({ _methodName: 'serverTimestamp' }))
}));

vi.mock('../../offline/durable-mutation-queue.js', () => ({
    scheduleDurableFirestoreMutation: queueMocks.mutation,
    scheduleDurableFirestoreBatch: queueMocks.batch
}));

import { updateProgramOrder } from '../../offline/repositories/programs-repository.js';
import { updateClient } from '../../offline/repositories/clients-repository.js';
import { queueMealsDataSave } from '../../offline/repositories/meals-repository.js';
import { saveManualHealthDaily } from '../../offline/repositories/health-repository.js';
import {
    queueSupplementPlanSave,
    queueSupplementStructureMigration,
    setSupplementDoseTakenStates
} from '../../offline/repositories/supplements-repository.js';

describe('repository save contracts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('queues manual activity as a replacement with the displayed base snapshot', async () => {
        const healthRef = {
            path: 'artifacts/app/users/user-1/healthDaily/2026-12-03',
            firestore: { id: 'db' }
        };
        const existing = {
            date: '2026-12-03',
            activeKcal: 500,
            restingKcal: 1700,
            steps: 7000,
            source: 'apple_shortcuts'
        };

        await saveManualHealthDaily(
            healthRef,
            '2026-12-03',
            { activeKcal: 650, restingKcal: 1780, steps: 8400 },
            existing,
            {
                editedAt: 2_000,
                supersededImport: { requestId: 'old-import', startedAt: 1_000 }
            }
        );

        expect(queueMocks.mutation).toHaveBeenCalledOnce();
        expect(queueMocks.mutation.mock.calls[0][0]).toMatchObject({
            key: `firestore:${healthRef.path}`,
            operation: 'set',
            path: healthRef.path,
            merge: false,
            reconcileMode: 'manual-health-override',
            baseSnapshot: {
                captured: true,
                exists: true,
                data: existing
            },
            changeContext: {
                category: 'health',
                events: [{
                    type: 'manual-health-override',
                    editedAt: 2_000,
                    supersededImportRequestId: 'old-import',
                    supersededImportStartedAt: 1_000
                }]
            }
        });
    });

    it('can defer meal action history without changing the durable save contract', async () => {
        const cycleRef = {
            path: 'artifacts/app/users/user-1/cycles/cycle-1',
            firestore: { id: 'db' }
        };

        await queueMealsDataSave(cycleRef, '27.11.2026', {
            meal1: [{ id: 'item-1', foodId: 'food-1', grams: 100 }]
        }, {
            deferActionHistory: true,
            delayMs: 260
        });

        expect(queueMocks.mutation).toHaveBeenCalledOnce();
        expect(queueMocks.mutation.mock.calls[0][0]).toMatchObject({
            key: `firestore:${cycleRef.path}/meals/27.11.2026`,
            operation: 'set',
            path: `${cycleRef.path}/meals/27.11.2026`,
            deferActionHistory: true,
            delayMs: 260
        });
    });

    it('stores the complete program order as one atomic queued batch', async () => {
        const programsCollection = {
            path: 'artifacts/app/users/user-1/cycles/cycle-1/programs',
            firestore: { id: 'db' }
        };

        await updateProgramOrder(programsCollection, ['program-2', 'program-1', 'program-2']);

        expect(queueMocks.batch).toHaveBeenCalledOnce();
        expect(queueMocks.batch.mock.calls[0][0]).toMatchObject({
            key: `program-order:${programsCollection.path}`,
            actions: [
                {
                    operation: 'update',
                    path: `${programsCollection.path}/program-2`,
                    data: { order: 0 }
                },
                {
                    operation: 'update',
                    path: `${programsCollection.path}/program-1`,
                    data: { order: 1 }
                }
            ]
        });
    });

    it('stores multiple supplement intake marks in one document mutation', async () => {
        const cycleRef = {
            path: 'artifacts/app/users/user-1/cycles/cycle-1',
            firestore: { id: 'db' }
        };

        await setSupplementDoseTakenStates(cycleRef, [
            {
                dateStr: '24.10.2026',
                supplementName: 'Omega 3',
                supplementId: 'omega-id',
                taken: true
            },
            {
                dateStr: '24.10.2026',
                supplementName: 'Magnesium',
                supplementId: 'magnesium-id',
                taken: false
            }
        ]);

        expect(queueMocks.mutation).toHaveBeenCalledOnce();
        const options = queueMocks.mutation.mock.calls[0][0];
        expect(options).toMatchObject({
            key: `firestore:${cycleRef.path}`,
            operation: 'update',
            path: cycleRef.path
        });
        expect(Object.keys(options.data)).toHaveLength(2);
        expect(options.changeContext.events).toHaveLength(2);
        expect(options.changeContext.events.map((event) => event.taken)).toEqual([true, false]);
    });

    it('stores a structural supplement edit as one undoable atomic batch', async () => {
        const cycleRef = {
            path: 'artifacts/app/users/user-1/cycles/cycle-1',
            firestore: { id: 'db' }
        };
        const previousPlan = { supplements: [], data: [], doseMerges: [] };
        const nextPlan = {
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [],
            doseMerges: []
        };

        await queueSupplementPlanSave(cycleRef, nextPlan, {
            previousPlan,
            flushNow: true
        });

        expect(queueMocks.batch).toHaveBeenCalledOnce();
        expect(queueMocks.mutation).not.toHaveBeenCalled();
        const options = queueMocks.batch.mock.calls[0][0];
        expect(options.actions).toHaveLength(3);
        expect(options.actions.at(-1)).toMatchObject({
            operation: 'update',
            path: cycleRef.path
        });
        expect(options.changeContext.events).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'add', supplementName: 'Magnesium' })
        ]));
    });

    it('keeps automatic supplement migration out of user action history', async () => {
        const cycleRef = {
            path: 'artifacts/app/users/user-1/cycles/cycle-1',
            firestore: { id: 'db' }
        };

        await queueSupplementStructureMigration(cycleRef, {
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [],
            doseMerges: []
        });

        expect(queueMocks.mutation).toHaveBeenCalledTimes(2);
        queueMocks.mutation.mock.calls.forEach(([options]) => {
            expect(options.skipActionHistory).toBe(true);
        });
        expect(queueMocks.batch).not.toHaveBeenCalled();
    });

    it('can keep automatic client-card reconciliation out of action history', async () => {
        const clientsCollection = {
            path: 'artifacts/app/users/trainer-1/clients',
            firestore: { id: 'db' }
        };

        await updateClient(
            clientsCollection,
            'client-1',
            { linkStatus: 'active' },
            { skipActionHistory: true }
        );

        expect(queueMocks.mutation).toHaveBeenCalledWith(expect.objectContaining({
            path: `${clientsCollection.path}/client-1`,
            skipActionHistory: true
        }));
    });

    it('propagates an atomic repository failure to the UI handler', async () => {
        const programsCollection = {
            path: 'artifacts/app/users/user-1/cycles/cycle-1/programs',
            firestore: { id: 'db' }
        };
        queueMocks.batch.mockRejectedValueOnce(new Error('storage unavailable'));

        await expect(updateProgramOrder(programsCollection, ['program-1']))
            .rejects.toThrow('storage unavailable');
    });
});
