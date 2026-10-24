import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    areMealSnapshotsEqual,
    clearOptimisticMealSnapshot,
    rememberOptimisticMealSnapshot,
    resolveIncomingMealSnapshot
} from '../../offline/meal-write-coordinator.js';

describe('meal optimistic write coordinator', () => {
    const path = 'artifacts/app/users/u1/cycles/c1/meals/2026-09-02';

    beforeEach(() => {
        vi.useRealTimers();
        clearOptimisticMealSnapshot(path);
    });

    it('keeps a newly added local product when a stale listener snapshot arrives', () => {
        const local = {
            meal1: [{ id: 'new-item', foodId: 'chicken', grams: 70 }]
        };
        rememberOptimisticMealSnapshot(path, local);

        const resolved = resolveIncomingMealSnapshot(path, { meal1: [] });

        expect(resolved.pending).toBe(true);
        expect(resolved.data).toEqual(local);
    });

    it('accepts and clears the optimistic snapshot after Firestore confirms it', () => {
        const local = {
            mealNotes: { meal1: '16.00' },
            meal1: [{ id: 'existing-item', foodId: 'rice', grams: 60 }]
        };
        rememberOptimisticMealSnapshot(path, local);

        const acknowledged = resolveIncomingMealSnapshot(path, {
            meal1: [{ grams: 60, foodId: 'rice', id: 'existing-item' }],
            mealNotes: { meal1: '16.00' }
        });
        const nextRemote = resolveIncomingMealSnapshot(path, { meal1: [] });

        expect(acknowledged).toMatchObject({ pending: false, acknowledged: true });
        expect(nextRemote).toMatchObject({ pending: false, acknowledged: false });
        expect(nextRemote.data).toEqual({ meal1: [] });
    });

    it('compares snapshots independently of object key order', () => {
        expect(areMealSnapshotsEqual(
            { meal1: [{ id: '1', grams: 100 }], mealNotes: { meal1: 'утро' } },
            { mealNotes: { meal1: 'утро' }, meal1: [{ grams: 100, id: '1' }] }
        )).toBe(true);
    });

    it('does not let a failed older write clear a newer optimistic snapshot', () => {
        const older = { meal1: [{ id: 'rice', grams: 100 }] };
        const newer = { meal1: [{ id: 'rice', grams: 150 }] };
        rememberOptimisticMealSnapshot(path, older);
        rememberOptimisticMealSnapshot(path, newer);

        expect(clearOptimisticMealSnapshot(path, older)).toBe(false);
        expect(resolveIncomingMealSnapshot(path, {})).toMatchObject({
            data: newer,
            pending: true
        });
    });

    it('expires an orphan optimistic snapshot instead of masking the server forever', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-10-24T10:00:00Z'));
        rememberOptimisticMealSnapshot(path, { meal1: [{ id: 'local' }] });
        vi.advanceTimersByTime(15 * 60_000 + 1);

        const incoming = { meal1: [{ id: 'server' }] };
        expect(resolveIncomingMealSnapshot(path, incoming)).toMatchObject({
            data: incoming,
            pending: false,
            expired: true
        });
    });
});
