import { describe, expect, it } from 'vitest';
import {
    ACTION_HISTORY_LIMIT,
    closeActionHistoryRedoBranch,
    findCoalescibleActionHistoryEntry,
    getActionHistoryControls,
    mergeCoalescedActionHistoryEntry,
    normalizeActionHistoryEntry,
    deserializeActionHistoryEntryFromServer,
    serializeActionHistoryEntryForServer,
    trimActionHistoryEntries
} from '../../offline/action-history-model.js';

function createEntry(overrides = {}) {
    return normalizeActionHistoryEntry({
        id: overrides.id || 'activity_1',
        ownerUid: 'owner-1',
        coalesceKey: 'program:exercise:set-3',
        category: 'programs',
        sectionTitle: 'Тренировки',
        title: 'Изменён вес в подходе 3 упражнения «Жим лёжа»',
        detail: '80 → 85 кг',
        changes: [{
            title: 'Изменён вес в подходе 3 упражнения «Жим лёжа»',
            detail: '80 → 85 кг'
        }],
        targets: [{
            path: 'artifacts/app/users/owner-1/cycles/cycle-1/programs/program-1',
            kind: 'patch',
            before: { captured: true, exists: true, data: { weight: 80 } },
            after: { captured: true, exists: true, data: { weight: 85 } }
        }],
        createdAt: 1_000,
        updatedAt: 1_000,
        ...overrides
    });
}

describe('action history model', () => {
    it('creates a detailed undoable history entry', () => {
        const entry = createEntry();

        expect(entry).toMatchObject({
            sectionTitle: 'Тренировки',
            title: 'Изменён вес в подходе 3 упражнения «Жим лёжа»',
            detail: '80 → 85 кг',
            undoable: true,
            state: 'done'
        });
        expect(entry.changes).toEqual([{
            title: 'Изменён вес в подходе 3 упражнения «Жим лёжа»',
            detail: '80 → 85 кг'
        }]);
    });

    it('coalesces rapid input into one logical value change', () => {
        const first = createEntry();
        const last = createEntry({
            id: 'activity_2',
            detail: '80 → 87 кг',
            updatedAt: 2_000,
            targets: [{
                path: 'artifacts/app/users/owner-1/cycles/cycle-1/programs/program-1',
                kind: 'patch',
                before: { captured: true, exists: true, data: { weight: 85 } },
                after: { captured: true, exists: true, data: { weight: 87 } }
            }]
        });

        expect(findCoalescibleActionHistoryEntry([first], last, 2_100)?.id)
            .toBe(first.id);
        const merged = mergeCoalescedActionHistoryEntry(first, last, 2_100);
        expect(merged.id).toBe(first.id);
        expect(merged.targets[0].before.data.weight).toBe(80);
        expect(merged.targets[0].after.data.weight).toBe(87);
        expect(merged.detail).toBe('80 → 87 кг');
    });

    it('keeps only the latest 50 actions', () => {
        const entries = Array.from({ length: ACTION_HISTORY_LIMIT + 5 }, (_, index) => (
            createEntry({
                id: `activity_${index}`,
                createdAt: index + 1,
                updatedAt: index + 1
            })
        ));
        const trimmed = trimActionHistoryEntries(entries);

        expect(trimmed.kept).toHaveLength(50);
        expect(trimmed.evicted).toHaveLength(5);
        expect(trimmed.kept[0].id).toBe('activity_54');
        expect(trimmed.kept.at(-1).id).toBe('activity_5');
    });

    it('closes redo after a new action branch is started', () => {
        const undone = createEntry({
            state: 'undone',
            redoAvailable: true,
            lastTransitionAt: 2_000
        });
        expect(getActionHistoryControls([undone])).toEqual({ canUndo: false, canRedo: true });

        const closed = closeActionHistoryRedoBranch([undone], 3_000);
        expect(closed.changed).toHaveLength(1);
        expect(closed.entries[0].redoAvailable).toBe(false);
        expect(getActionHistoryControls(closed.entries)).toEqual({
            canUndo: false,
            canRedo: false
        });
    });

    it('does not skip a newer action that cannot be undone', () => {
        const older = createEntry({ id: 'activity_older', createdAt: 1_000 });
        const newer = createEntry({
            id: 'activity_newer',
            createdAt: 2_000,
            targets: [],
            undoable: false
        });

        expect(getActionHistoryControls([older, newer]).canUndo).toBe(false);
    });

    it('allows retrying the latest failed undo instead of skipping it', () => {
        const older = createEntry({ id: 'activity_older', createdAt: 1_000 });
        const failed = createEntry({
            id: 'activity_failed',
            createdAt: 2_000,
            state: 'undo-error'
        });

        expect(getActionHistoryControls([older, failed]).canUndo).toBe(true);
    });

    it('round-trips Firestore transform markers without executing them', () => {
        const entry = createEntry({
            targets: [{
                path: 'artifacts/app/users/owner-1/reports/report-1',
                kind: 'document',
                before: { captured: true, exists: false, data: null },
                after: {
                    captured: true,
                    exists: true,
                    data: { title: 'Отчёт' },
                    writeData: {
                        title: 'Отчёт',
                        updatedAt: { __tdFirestoreTransform: 'serverTimestamp' }
                    }
                },
                volatilePaths: ['updatedAt']
            }]
        });

        const serialized = serializeActionHistoryEntryForServer(entry);
        expect(serialized.targets).toBeUndefined();
        expect(serialized.targetsJson).toContain('__tdFirestoreTransform');

        const restored = deserializeActionHistoryEntryFromServer(serialized);
        expect(restored.targets).toEqual(entry.targets);
    });
});
