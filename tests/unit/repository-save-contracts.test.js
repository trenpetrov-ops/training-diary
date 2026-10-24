import { beforeEach, describe, expect, it, vi } from 'vitest';

const queueMocks = vi.hoisted(() => ({
    mutation: vi.fn(async () => ({ persisted: true })),
    batch: vi.fn(async () => ({ persisted: true }))
}));

vi.mock('../../offline/firestore-ops.js', () => ({
    doc: vi.fn((collectionRef, id) => ({
        id: String(id || 'generated-id'),
        path: id ? `${collectionRef.path}/${id}` : `${collectionRef.path}/generated-id`,
        firestore: collectionRef.firestore
    })),
    serverTimestamp: vi.fn(() => ({ _methodName: 'serverTimestamp' }))
}));

vi.mock('../../offline/durable-mutation-queue.js', () => ({
    scheduleDurableFirestoreMutation: queueMocks.mutation,
    scheduleDurableFirestoreBatch: queueMocks.batch
}));

import { updateProgramOrder } from '../../offline/repositories/programs-repository.js';
import { setSupplementDoseTakenStates } from '../../offline/repositories/supplements-repository.js';

describe('repository save contracts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
