import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
    getMealIndexedCacheRecordSync,
    reconcileMealCycleDaySnapshots,
    setMealIndexedCacheRecord
} from '../../offline/meal-indexed-cache.js';

describe('meal IndexedDB reconciliation', () => {
    it('removes only server-deleted days from the selected month', async () => {
        await setMealIndexedCacheRecord('day:cycle-a:2026-07-01', { meal1: [{ id: 'keep' }] });
        await setMealIndexedCacheRecord('day:cycle-a:2026-07-02', { meal1: [{ id: 'remove' }] });
        await setMealIndexedCacheRecord('day:cycle-a:2026-08-01', { meal1: [{ id: 'other-month' }] });

        const removed = await reconcileMealCycleDaySnapshots({
            cycleId: 'cycle-a',
            monthKey: '2026-07',
            remoteDateIds: ['2026-07-01']
        });

        expect(removed).toEqual(['2026-07-02']);
        expect(getMealIndexedCacheRecordSync('day:cycle-a:2026-07-01')).toBeTruthy();
        expect(getMealIndexedCacheRecordSync('day:cycle-a:2026-07-02')).toBeNull();
        expect(getMealIndexedCacheRecordSync('day:cycle-a:2026-08-01')).toBeTruthy();
    });

    it('preserves a locally pending day that the server has not acknowledged yet', async () => {
        await setMealIndexedCacheRecord('day:cycle-b:2026-07-04', {
            meal1: [{ id: 'pending-local-food' }]
        });

        const removed = await reconcileMealCycleDaySnapshots({
            cycleId: 'cycle-b',
            monthKey: '2026-07',
            remoteDateIds: [],
            preserveDateIds: ['2026-07-04']
        });

        expect(removed).toEqual([]);
        expect(getMealIndexedCacheRecordSync('day:cycle-b:2026-07-04')).toBeTruthy();
    });
});
