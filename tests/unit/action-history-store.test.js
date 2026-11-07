import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
    closeActionHistoryStoreForTests,
    listActionHistoryEntries,
    mergeActionHistoryEntriesFromServer,
    resetActionHistoryStoreForTests,
    saveActionHistoryEntry
} from '../../offline/action-history-store.js';

function createEntry(index, overrides = {}) {
    return {
        id: `activity_${index}`,
        ownerUid: 'owner-store',
        coalesceKey: `action:${index}`,
        title: `Действие ${index}`,
        targets: [{
            path: `artifacts/app/users/owner-store/reports/report-${index}`,
            kind: 'document',
            before: { captured: true, exists: false, data: null },
            after: { captured: true, exists: true, data: { index } }
        }],
        createdAt: index + 1,
        updatedAt: index + 1,
        ...overrides
    };
}

describe('action history IndexedDB store', () => {
    beforeEach(async () => {
        await resetActionHistoryStoreForTests();
    });

    it('survives reopening the local database', async () => {
        await saveActionHistoryEntry(createEntry(1), { now: 1 });
        await closeActionHistoryStoreForTests();

        const restored = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(restored).toHaveLength(1);
        expect(restored[0]).toMatchObject({
            id: 'activity_1',
            title: 'Действие 1'
        });
    });

    it('persists a maximum of 50 actions and reports evicted ids', async () => {
        let lastResult;
        for (let index = 0; index < 51; index += 1) {
            lastResult = await saveActionHistoryEntry(createEntry(index), { now: index + 1 });
        }

        const entries = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(entries).toHaveLength(50);
        expect(entries[0].id).toBe('activity_50');
        expect(entries.at(-1).id).toBe('activity_1');
        expect(lastResult.evictedIds).toEqual(['activity_0']);
    });

    it('coalesces fast edits while keeping the original before state', async () => {
        await saveActionHistoryEntry(createEntry(1, {
            coalesceKey: 'set:weight',
            targets: [{
                path: 'artifacts/app/users/owner-store/programs/program-1',
                kind: 'patch',
                before: { captured: true, exists: true, data: { weight: 80 } },
                after: { captured: true, exists: true, data: { weight: 8 } }
            }]
        }), { now: 1_000 });
        const result = await saveActionHistoryEntry(createEntry(2, {
            coalesceKey: 'set:weight',
            detail: '80 → 85 кг',
            targets: [{
                path: 'artifacts/app/users/owner-store/programs/program-1',
                kind: 'patch',
                before: { captured: true, exists: true, data: { weight: 8 } },
                after: { captured: true, exists: true, data: { weight: 85 } }
            }]
        }), { now: 1_400 });

        const entries = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(result.coalesced).toBe(true);
        expect(entries).toHaveLength(1);
        expect(entries[0].targets[0].before.data.weight).toBe(80);
        expect(entries[0].targets[0].after.data.weight).toBe(85);
    });

    it('accepts a server sync confirmation with the same revision timestamp', async () => {
        await saveActionHistoryEntry(createEntry(3, {
            syncState: 'pending'
        }), { now: 2_000 });
        const [local] = await listActionHistoryEntries({ ownerUid: 'owner-store' });

        await mergeActionHistoryEntriesFromServer('owner-store', [{
            ...local,
            syncState: 'synced'
        }]);

        const [entry] = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(entry.syncState).toBe('synced');
    });
});
