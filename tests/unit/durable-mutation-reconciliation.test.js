import { describe, expect, it } from 'vitest';
import {
    attachDurableSyncMetadata,
    reconcileDurableMutation
} from '../../offline/durable-mutation-reconciliation.js';

function record(overrides = {}) {
    return {
        key: 'owner::meal-day',
        revision: 'local-op-1',
        operation: 'set',
        merge: false,
        sessionVersion: 1,
        mutationAt: 1_000,
        clockTrusted: true,
        reconcileMode: 'three-way',
        baseSnapshot: {
            captured: true,
            exists: true,
            data: {},
            capturedAt: 900
        },
        data: {},
        ...overrides
    };
}

function remote(data, metadata = {}) {
    return {
        exists: true,
        data: attachDurableSyncMetadata(data, {
            schemaVersion: 1,
            operationId: 'remote-op',
            mutationAt: 2_000,
            sessionVersion: 2,
            clockTrusted: true,
            ...metadata
        })
    };
}

describe('durable mutation reconciliation', () => {
    it('keeps independent meal items added on different devices', () => {
        const localChicken = { id: 'chicken', foodId: 'food-chicken', grams: 70 };
        const remoteRice = { id: 'rice', foodId: 'food-rice', grams: 50 };
        const result = reconcileDurableMutation(
            record({
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { meal1: [] }
                },
                data: { meal1: [localChicken] }
            }),
            remote({ meal1: [remoteRice] })
        );

        expect(result.resolution).toBe('apply');
        expect(result.data.meal1).toEqual([remoteRice, localChicken]);
    });

    it('treats the same concurrently added food as one item and keeps the newer amount', () => {
        const localChicken = {
            id: 'phone-chicken',
            foodId: 'food-chicken',
            grams: 70
        };
        const remoteChicken = {
            id: 'pc-chicken',
            foodId: 'food-chicken',
            grams: 80
        };
        const remoteRice = {
            id: 'pc-rice',
            foodId: 'food-rice',
            grams: 50
        };
        const result = reconcileDurableMutation(
            record({
                mutationAt: 1_000,
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { meal1: [] }
                },
                data: { meal1: [localChicken] }
            }),
            remote(
                { meal1: [remoteChicken, remoteRice] },
                { mutationAt: 4_000, sessionVersion: 2 }
            )
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'remote-version-kept'
        });
    });

    it('does not collapse two intentionally duplicated foods on one device', () => {
        const firstChicken = {
            id: 'phone-chicken-1',
            foodId: 'food-chicken',
            grams: 70
        };
        const secondChicken = {
            id: 'phone-chicken-2',
            foodId: 'food-chicken',
            grams: 30
        };
        const remoteChicken = {
            id: 'pc-chicken',
            foodId: 'food-chicken',
            grams: 80
        };
        const result = reconcileDurableMutation(
            record({
                mutationAt: 4_000,
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { meal1: [] }
                },
                data: { meal1: [firstChicken, secondChicken] }
            }),
            remote(
                { meal1: [remoteChicken] },
                { mutationAt: 1_000, sessionVersion: 2 }
            )
        );

        expect(result.resolution).toBe('apply');
        expect(result.data.meal1).toEqual([
            remoteChicken,
            firstChicken,
            secondChicken
        ]);
    });

    it('keeps the newer remote value for the same item and preserves another item', () => {
        const baseChicken = { id: 'chicken', foodId: 'food-chicken', grams: 50 };
        const localChicken = { ...baseChicken, grams: 70 };
        const remoteChicken = { ...baseChicken, grams: 80 };
        const remoteRice = { id: 'rice', foodId: 'food-rice', grams: 50 };
        const result = reconcileDurableMutation(
            record({
                mutationAt: 1_000,
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { meal1: [baseChicken] }
                },
                data: { meal1: [localChicken] }
            }),
            remote(
                { meal1: [remoteChicken, remoteRice] },
                { mutationAt: 2_000, sessionVersion: 2 }
            )
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'remote-version-kept'
        });
    });

    it('keeps the newer local value while retaining independent remote additions', () => {
        const baseChicken = { id: 'chicken', foodId: 'food-chicken', grams: 50 };
        const localChicken = { ...baseChicken, grams: 80 };
        const remoteChicken = { ...baseChicken, grams: 70 };
        const remoteRice = { id: 'rice', foodId: 'food-rice', grams: 50 };
        const result = reconcileDurableMutation(
            record({
                mutationAt: 4_000,
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { meal1: [baseChicken] }
                },
                data: { meal1: [localChicken] }
            }),
            remote(
                { meal1: [remoteChicken, remoteRice] },
                { mutationAt: 1_000, sessionVersion: 2 }
            )
        );

        expect(result.resolution).toBe('apply');
        expect(result.data.meal1).toEqual([localChicken, remoteRice]);
    });

    it('merges independent update fields without replacing the document', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'update',
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { weight: 100, comment: '' }
                },
                data: { comment: 'Локальный комментарий' }
            }),
            remote(
                { weight: 101, comment: '' },
                { mutationAt: 2_000, sessionVersion: 2 }
            )
        );

        expect(result).toMatchObject({
            resolution: 'apply',
            operation: 'update',
            data: { comment: 'Локальный комментарий' }
        });
    });

    it('keeps a newer remote document instead of applying an older deletion', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'delete',
                mutationAt: 1_000,
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { name: 'Отчёт', weight: 100 }
                },
                data: null
            }),
            remote(
                { name: 'Отчёт', weight: 101 },
                { mutationAt: 3_000, sessionVersion: 2 }
            )
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'remote-delete-conflict-won'
        });
    });

    it('removes a local meal item without deleting an independently added remote item', () => {
        const chicken = { id: 'chicken', foodId: 'food-chicken', grams: 70 };
        const rice = { id: 'rice', foodId: 'food-rice', grams: 50 };
        const result = reconcileDurableMutation(
            record({
                operation: 'delete',
                reconcileMode: 'merge-delete',
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: { meal1: [chicken] }
                },
                data: null
            }),
            remote(
                { meal1: [chicken, rice] },
                { mutationAt: 2_000, sessionVersion: 2 }
            )
        );

        expect(result).toMatchObject({
            resolution: 'apply',
            operation: 'set',
            data: { meal1: [rice] }
        });
    });

    it('does not guess when the original document snapshot is unavailable', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'update',
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: { weight: 105 }
            }),
            remote({ weight: 100 })
        );

        expect(result).toMatchObject({
            resolution: 'conflict',
            reason: 'base-snapshot-missing'
        });
    });

    it('safely creates a generated document only when it does not exist', () => {
        const mutation = record({
            reconcileMode: 'create-if-absent',
            baseSnapshot: {
                captured: true,
                exists: false,
                data: null
            },
            data: { weight: 100 }
        });

        expect(reconcileDurableMutation(mutation, { exists: false, data: null }))
            .toMatchObject({ resolution: 'apply', operation: 'set' });
        expect(reconcileDurableMutation(mutation, remote({ weight: 101 })))
            .toMatchObject({ resolution: 'skip', reason: 'remote-document-exists' });
    });
});
