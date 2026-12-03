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

    it('clears a manual activity mutation that is already stored on the server', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'set',
                merge: true,
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: {
                    date: '2026-08-02',
                    activeKcal: 640,
                    restingKcal: 1780,
                    steps: 8400,
                    totalBurned: 2420,
                    updatedAt: { __tdFirestoreTransform: 'serverTimestamp' }
                }
            }),
            remote({
                date: '2026-08-02',
                activeKcal: 640,
                restingKcal: 1780,
                steps: 8400,
                totalBurned: 2420,
                updatedAt: { seconds: 1_788_000_000, nanoseconds: 0 }
            })
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'local-change-already-reflected'
        });
    });

    it('keeps a manual activity conflict when the server contains different values', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'set',
                merge: true,
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: {
                    activeKcal: 640,
                    restingKcal: 1780,
                    updatedAt: { __tdFirestoreTransform: 'serverTimestamp' }
                }
            }),
            remote({
                activeKcal: 720,
                restingKcal: 1780,
                updatedAt: { seconds: 1_788_000_000, nanoseconds: 0 }
            })
        );

        expect(result).toMatchObject({
            resolution: 'conflict',
            reason: 'base-snapshot-missing'
        });
    });

    it('applies an offline manual correction over an older Apple Health import', () => {
        const result = reconcileDurableMutation(
            record({
                path: 'artifacts/app/users/owner/healthDaily/2026-08-02',
                operation: 'set',
                merge: false,
                reconcileMode: 'manual-health-override',
                mutationAt: 2_000,
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                changeContext: {
                    category: 'health',
                    events: [{
                        key: '2026-08-02',
                        type: 'manual-health-override',
                        editedAt: 2_000
                    }]
                },
                data: {
                    date: '2026-08-02',
                    activeKcal: 650,
                    restingKcal: 1780,
                    steps: 8400,
                    totalBurned: 2430,
                    exerciseMinutes: 30,
                    distanceKm: 5,
                    heartRateAvg: 110,
                    standHours: 10,
                    source: 'manual',
                    importSchemaVersion: 2,
                    updatedAt: { __tdFirestoreTransform: 'serverTimestamp' }
                }
            }),
            {
                exists: true,
                data: {
                    date: '2026-08-02',
                    activeKcal: 540,
                    restingKcal: 1750,
                    steps: 7200,
                    totalBurned: 2290,
                    exerciseMinutes: 42,
                    distanceKm: 6.4,
                    heartRateAvg: 116,
                    standHours: 12,
                    source: 'apple_shortcuts',
                    importSchemaVersion: 2,
                    importRequestId: 'old-import',
                    importStartedAt: 1_000,
                    legacyUnexpectedField: true
                }
            }
        );

        expect(result).toMatchObject({
            resolution: 'apply',
            operation: 'set',
            merge: false,
            data: {
                activeKcal: 650,
                restingKcal: 1780,
                steps: 8400,
                totalBurned: 2430,
                exerciseMinutes: 42,
                distanceKm: 6.4,
                heartRateAvg: 116,
                standHours: 12,
                source: 'manual',
                importSchemaVersion: 2
            }
        });
        expect(result.data).not.toHaveProperty('importRequestId');
        expect(result.data).not.toHaveProperty('importStartedAt');
        expect(result.data).not.toHaveProperty('legacyUnexpectedField');
    });

    it('keeps an Apple Health import explicitly started after the manual correction', () => {
        const result = reconcileDurableMutation(
            record({
                path: 'artifacts/app/users/owner/healthDaily/2026-08-02',
                reconcileMode: 'manual-health-override',
                mutationAt: 2_000,
                changeContext: {
                    category: 'health',
                    events: [{ type: 'manual-health-override', editedAt: 2_000 }]
                },
                data: {
                    date: '2026-08-02',
                    activeKcal: 650,
                    source: 'manual',
                    importSchemaVersion: 2
                }
            }),
            {
                exists: true,
                data: {
                    date: '2026-08-02',
                    activeKcal: 700,
                    source: 'apple_shortcuts',
                    importSchemaVersion: 2,
                    importRequestId: 'new-import',
                    importStartedAt: 3_000
                }
            }
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'newer-explicit-health-import'
        });
    });

    it('still requires review for two different manual corrections', () => {
        const result = reconcileDurableMutation(
            record({
                path: 'artifacts/app/users/owner/healthDaily/2026-08-02',
                reconcileMode: 'manual-health-override',
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: {
                    date: '2026-08-02',
                    activeKcal: 650,
                    source: 'manual',
                    importSchemaVersion: 2
                }
            }),
            {
                exists: true,
                data: {
                    date: '2026-08-02',
                    activeKcal: 700,
                    source: 'manual',
                    importSchemaVersion: 2
                }
            }
        );

        expect(result).toMatchObject({
            resolution: 'conflict',
            reason: 'base-snapshot-missing'
        });
    });

    it('clears a delete acknowledgement when the document is already absent', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'delete',
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                }
            }),
            { exists: false, data: null }
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'already-deleted'
        });
    });

    it('discards an older snapshot when the same device saved a newer session version', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'update',
                sessionVersion: 7,
                originDeviceHash: 'phone-hash',
                mutationAt: 4_000,
                clockTrusted: false,
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: {
                    exercises: [{ id: 'exercise-1', sets: [{ weight: '70', reps: '10' }] }]
                }
            }),
            remote(
                {
                    exercises: [{ id: 'exercise-1', sets: [{ weight: '90', reps: '8' }] }]
                },
                {
                    mutationAt: 5_000,
                    sessionVersion: 8,
                    originSessionVersion: 8,
                    deviceHash: 'phone-hash',
                    clockTrusted: false,
                    operation: 'update',
                    changedFields: ['exercises']
                }
            )
        );

        expect(result).toMatchObject({
            resolution: 'skip',
            reason: 'newer-same-device-version'
        });
    });

    it('does not discard exercises when the newer same-device write changed another field', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'update',
                sessionVersion: 7,
                originDeviceHash: 'phone-hash',
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: { exercises: [{ id: 'exercise-1' }] }
            }),
            remote(
                { name: 'Новое название', exercises: [] },
                {
                    sessionVersion: 8,
                    originSessionVersion: 8,
                    deviceHash: 'phone-hash',
                    operation: 'update',
                    changedFields: ['name']
                }
            )
        );

        expect(result).toMatchObject({
            resolution: 'conflict',
            reason: 'base-snapshot-missing'
        });
    });

    it('still asks for a decision when an unknown-base change came from another device', () => {
        const result = reconcileDurableMutation(
            record({
                operation: 'update',
                sessionVersion: 7,
                originDeviceHash: 'phone-hash',
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                },
                data: { exercises: [] }
            }),
            remote(
                { exercises: [{ id: 'exercise-from-pc' }] },
                {
                    sessionVersion: 8,
                    originSessionVersion: 8,
                    deviceHash: 'pc-hash'
                }
            )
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
