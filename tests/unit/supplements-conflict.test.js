import { describe, expect, it } from 'vitest';
import {
    applySupplementDoseEditsOverlay,
    applySupplementIntakeOverlay,
    resolveLatestSupplementStructurePlan
} from '../../offline/repositories/supplements-repository.js';
import {
    createSupplementStructureCompactionCheckpoint,
    createSupplementEntityId,
    createSupplementStructureOperation,
    ensureSupplementStructureV3Ids,
    resolveSupplementStructureV3
} from '../../offline/repositories/supplements-structure-v3.js';

function timestamp(milliseconds) {
    return { toMillis: () => milliseconds };
}

describe('supplement multi-device merge', () => {
    it('selects the newest server-confirmed dose writer', () => {
        const plan = {
            supplements: [{ name: 'Magnesium' }],
            data: [{ date: '24.07.2026', doses: { Magnesium: '100' } }],
            doseMerges: []
        };
        const merged = applySupplementDoseEditsOverlay(plan, {
            d_24072026: {
                cells: {
                    s_4d61676e657369756d: {
                        writers: {
                            first: {
                                value: '200',
                                clientUpdatedAt: 1000,
                                updatedAt: timestamp(1000)
                            },
                            second: {
                                value: '300',
                                clientUpdatedAt: 2000,
                                updatedAt: timestamp(2000)
                            }
                        }
                    }
                }
            }
        });

        expect(merged.data[0].doses.Magnesium).toBe('300');
    });

    it('selects the latest structural snapshot across devices', () => {
        const fallback = { supplements: [], data: [], doseMerges: [] };
        const resolved = resolveLatestSupplementStructurePlan(fallback, [
            {
                id: 'device-a',
                kind: 'structure-v2',
                plan: { supplements: [{ name: 'A' }], data: [], doseMerges: [] },
                updatedAt: timestamp(1000)
            },
            {
                id: 'device-b',
                kind: 'structure-v2',
                plan: { supplements: [{ name: 'B' }], data: [], doseMerges: [] },
                updatedAt: timestamp(2000)
            }
        ]);

        expect(resolved.supplements[0].name).toBe('B');
    });

    it('merges a rename on one device with an addition on another device', () => {
        const base = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [{ date: '24.07.2026', dayOfWeek: 'пт', doses: { Magnesium: '300' } }],
            doseMerges: []
        });
        const renamed = structuredClone(base);
        renamed.supplements[0].name = 'Magnesium citrate';
        renamed.data[0].doses['Magnesium citrate'] = renamed.data[0].doses.Magnesium;
        delete renamed.data[0].doses.Magnesium;

        const added = structuredClone(base);
        const vitaminId = createSupplementEntityId();
        added.supplements.push({
            id: vitaminId,
            name: 'Vitamin D',
            shortName: 'D',
            archived: false,
            slot: 1
        });
        added.data[0].doses['Vitamin D'] = '';

        const renameOperation = {
            ...createSupplementStructureOperation(base, renamed, {
                deviceId: 'phone',
                operationId: 'rename',
                clientUpdatedAt: 1000
            }),
            updatedAt: timestamp(1000)
        };
        const addOperation = {
            ...createSupplementStructureOperation(base, added, {
                deviceId: 'computer',
                operationId: 'add',
                clientUpdatedAt: 1100
            }),
            updatedAt: timestamp(1100)
        };
        const resolved = resolveSupplementStructureV3(base, [renameOperation, addOperation]);

        expect(resolved.plan.supplements.map((item) => item.name)).toEqual([
            'Magnesium citrate',
            'Vitamin D'
        ]);
        expect(resolved.plan.data[0].doses['Magnesium citrate']).toBe('300');
        expect(resolved.conflicts).toEqual([]);
    });

    it('keeps a localized conflict when two devices rename the same supplement', () => {
        const base = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [{ date: '24.07.2026', doses: { Magnesium: '300' } }],
            doseMerges: []
        });
        const citrate = structuredClone(base);
        citrate.supplements[0].name = 'Magnesium citrate';
        const glycinate = structuredClone(base);
        glycinate.supplements[0].name = 'Magnesium glycinate';
        const first = {
            ...createSupplementStructureOperation(base, citrate, {
                deviceId: 'phone',
                operationId: 'citrate',
                clientUpdatedAt: 1000
            }),
            updatedAt: timestamp(1000)
        };
        const second = {
            ...createSupplementStructureOperation(base, glycinate, {
                deviceId: 'computer',
                operationId: 'glycinate',
                clientUpdatedAt: 1100
            }),
            updatedAt: timestamp(1100)
        };
        const resolved = resolveSupplementStructureV3(base, [first, second]);

        expect(resolved.plan.supplements[0].name).toBe('Magnesium glycinate');
        expect(resolved.conflicts).toHaveLength(1);
        expect(resolved.conflicts[0]).toMatchObject({
            componentType: 'supplement',
            field: 'name',
            previousValue: 'Magnesium citrate',
            incomingValue: 'Magnesium glycinate',
            winnerValue: 'Magnesium glycinate'
        });
    });

    it('removes a resolved conflict on every device without changing the chosen value', () => {
        const base = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [],
            doseMerges: []
        });
        const citrate = structuredClone(base);
        citrate.supplements[0].name = 'Magnesium citrate';
        const glycinate = structuredClone(base);
        glycinate.supplements[0].name = 'Magnesium glycinate';
        const first = {
            ...createSupplementStructureOperation(base, citrate, {
                operationId: 'first',
                clientUpdatedAt: 1000
            }),
            updatedAt: timestamp(1000)
        };
        const second = {
            ...createSupplementStructureOperation(base, glycinate, {
                operationId: 'second',
                clientUpdatedAt: 1100
            }),
            updatedAt: timestamp(1100)
        };
        const conflicted = resolveSupplementStructureV3(base, [first, second]);
        const conflictKey = conflicted.conflicts[0].key;
        const resolution = {
            ...createSupplementStructureOperation(
                conflicted.plan,
                conflicted.plan,
                {
                    operationId: 'resolution',
                    clientUpdatedAt: 1200,
                    resolvedConflictKeys: [conflictKey]
                }
            ),
            updatedAt: timestamp(1200)
        };
        const resolved = resolveSupplementStructureV3(base, [first, second, resolution]);

        expect(resolved.plan.supplements[0].name).toBe('Magnesium glycinate');
        expect(resolved.conflicts).toEqual([]);
    });

    it('keeps and resolves a conflict after its source operations were compacted', () => {
        const base = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [],
            doseMerges: []
        });
        const citrate = structuredClone(base);
        citrate.supplements[0].name = 'Magnesium citrate';
        const glycinate = structuredClone(base);
        glycinate.supplements[0].name = 'Magnesium glycinate';
        const operations = [
            {
                ...createSupplementStructureOperation(base, citrate, {
                    operationId: 'first',
                    clientUpdatedAt: 1000
                }),
                updatedAt: timestamp(1000)
            },
            {
                ...createSupplementStructureOperation(base, glycinate, {
                    operationId: 'second',
                    clientUpdatedAt: 1100
                }),
                updatedAt: timestamp(1100)
            }
        ];
        const checkpoint = createSupplementStructureCompactionCheckpoint(
            base,
            operations,
            {
                baseGeneration: 0,
                minimumOperationCount: 2,
                batchSize: 2
            }
        );

        expect(checkpoint.replayState.conflicts).toHaveLength(1);
        const conflictKey = checkpoint.replayState.conflicts[0].key;
        const resolution = {
            ...createSupplementStructureOperation(
                checkpoint.plan,
                checkpoint.plan,
                {
                    operationId: 'resolution',
                    clientUpdatedAt: 1200,
                    resolvedConflictKeys: [conflictKey]
                }
            ),
            updatedAt: timestamp(1200)
        };
        const resolved = resolveSupplementStructureV3(
            checkpoint.plan,
            [resolution],
            { replayState: checkpoint.replayState }
        );

        expect(resolved.plan.supplements[0].name).toBe('Magnesium glycinate');
        expect(resolved.conflicts).toEqual([]);
        expect(resolved.replayState.conflicts).toEqual([]);
    });

    it('does not partially resurrect a deleted supplement after a stale edit', () => {
        const base = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [{ date: '24.07.2026', doses: { Magnesium: '300' } }],
            doseMerges: []
        });
        const deleted = structuredClone(base);
        deleted.supplements = [];
        deleted.data[0].doses = {};
        const renamed = structuredClone(base);
        renamed.supplements[0].name = 'Magnesium citrate';
        const deleteOperation = {
            ...createSupplementStructureOperation(base, deleted, {
                operationId: 'delete',
                clientUpdatedAt: 1000
            }),
            updatedAt: timestamp(1000)
        };
        const staleRenameOperation = {
            ...createSupplementStructureOperation(base, renamed, {
                operationId: 'stale-rename',
                clientUpdatedAt: 1100
            }),
            updatedAt: timestamp(1100)
        };
        const resolved = resolveSupplementStructureV3(
            base,
            [deleteOperation, staleRenameOperation]
        );

        expect(resolved.plan.supplements).toEqual([]);
        expect(resolved.plan.data[0].doses).toEqual({});
        expect(resolved.conflicts).toHaveLength(1);
        expect(resolved.conflicts[0]).toMatchObject({
            componentType: 'supplement',
            field: 'deleted',
            winnerValue: null
        });
    });

    it('keeps the tombstone when the legacy snapshot already reflects deletion', () => {
        const original = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Magnesium', slot: 0 }],
            data: [],
            doseMerges: []
        });
        const deleted = structuredClone(original);
        deleted.supplements = [];
        const renamed = structuredClone(original);
        renamed.supplements[0].name = 'Magnesium citrate';
        const deleteOperation = createSupplementStructureOperation(original, deleted, {
            operationId: 'delete',
            clientUpdatedAt: 1000
        });
        const staleRename = createSupplementStructureOperation(original, renamed, {
            operationId: 'rename',
            clientUpdatedAt: 1100
        });

        const resolved = resolveSupplementStructureV3(
            deleted,
            [deleteOperation, staleRename]
        );

        expect(resolved.plan.supplements).toEqual([]);
        expect(resolved.conflicts).toHaveLength(1);
    });

    it('uses the same id when two devices add a supplement with the same name', () => {
        const firstId = createSupplementEntityId('Vitamin D');
        const secondId = createSupplementEntityId('vitamin d');

        expect(firstId).toBe(secondId);
    });

    it('keeps dose and intake data attached to the id after a rename', () => {
        const plan = {
            supplements: [{
                id: 'sup1',
                name: 'New name',
                aliases: ['Old name'],
                slot: 0
            }],
            data: [{ date: '24.07.2026', doses: { 'New name': '100' } }],
            doseMerges: []
        };
        const doseState = {
            d_24072026: {
                cells: {
                    i_73757031: {
                        writers: {
                            phone: {
                                value: '250',
                                updatedAt: timestamp(2000)
                            }
                        }
                    }
                }
            }
        };
        const intakeState = {
            d_24072026: {
                i_73757031: { taken: true }
            }
        };
        const withDose = applySupplementDoseEditsOverlay(plan, doseState);
        const withIntake = applySupplementIntakeOverlay(withDose, intakeState);

        expect(withDose.data[0].doses['New name']).toBe('250');
        expect(withIntake.data[0].doses['New name']).toMatchObject({
            dosage: '250',
            taken: true
        });
    });

    it('keeps two different simultaneous additions and assigns unique slots', () => {
        const base = ensureSupplementStructureV3Ids({
            supplements: [{ name: 'Base', slot: 0 }],
            data: [],
            doseMerges: []
        });
        const phonePlan = structuredClone(base);
        phonePlan.supplements.push({
            id: createSupplementEntityId('Vitamin D'),
            name: 'Vitamin D',
            shortName: 'D',
            archived: false,
            slot: 1
        });
        const computerPlan = structuredClone(base);
        computerPlan.supplements.push({
            id: createSupplementEntityId('Omega 3'),
            name: 'Omega 3',
            shortName: 'Omega',
            archived: false,
            slot: 1
        });
        const phoneOperation = createSupplementStructureOperation(base, phonePlan, {
            operationId: 'phone-add',
            clientUpdatedAt: 1000
        });
        const computerOperation = createSupplementStructureOperation(base, computerPlan, {
            operationId: 'computer-add',
            clientUpdatedAt: 1100
        });
        const resolved = resolveSupplementStructureV3(
            base,
            [phoneOperation, computerOperation]
        );

        expect(resolved.plan.supplements.map((item) => item.name).sort()).toEqual([
            'Base',
            'Omega 3',
            'Vitamin D'
        ]);
        expect(new Set(resolved.plan.supplements.map((item) => item.slot)).size).toBe(3);
    });
});
