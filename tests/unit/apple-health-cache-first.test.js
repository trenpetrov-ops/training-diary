import { describe, expect, it } from 'vitest';
import {
    buildAppleHealthCardSignature,
    buildAppleHealthDataSignature,
    isAppleHealthSyncFresh,
    createAppleHealthRefreshGuard
} from '../../pages/meal/apple-health-cache-first.js';

describe('Apple Health cache-first helpers', () => {
    it('keeps the same signature for an unchanged cached card', () => {
        const healthDaily = {
            steps: 7200,
            activeKcal: 650,
            restingKcal: 1700,
            totalBurned: 2350,
            updatedAt: '2026-07-25T10:00:00.000Z'
        };

        expect(buildAppleHealthCardSignature('2026-07-25', healthDaily, 2100))
            .toBe(buildAppleHealthCardSignature('2026-07-25', { ...healthDaily }, 2100));
        expect(buildAppleHealthCardSignature('2026-07-25', healthDaily, 2200))
            .not.toBe(buildAppleHealthCardSignature('2026-07-25', healthDaily, 2100));
    });

    it('rejects an outdated or disposed background response', () => {
        const guard = createAppleHealthRefreshGuard();
        const first = guard.begin();
        const second = guard.begin();

        expect(guard.isCurrent(first)).toBe(false);
        expect(guard.isCurrent(second)).toBe(true);

        guard.dispose();
        expect(guard.isCurrent(second)).toBe(false);
        expect(guard.begin()).toBe(0);
    });

    it('does not treat unchanged cached Apple Health data as a new sync result', () => {
        const healthDaily = {
            steps: 7200,
            activeKcal: 650,
            restingKcal: 1700,
            totalBurned: 2350,
            updatedAt: '2026-07-25T10:00:00.000Z'
        };
        const pendingSync = {
            baselineSignature: buildAppleHealthDataSignature(healthDaily)
        };

        expect(isAppleHealthSyncFresh({ ...healthDaily }, pendingSync)).toBe(false);
        expect(isAppleHealthSyncFresh({
            ...healthDaily,
            updatedAt: '2026-07-25T10:01:00.000Z'
        }, pendingSync)).toBe(true);
    });

    it('accepts the first Apple Health record when there was no cached baseline', () => {
        expect(isAppleHealthSyncFresh({
            steps: 3500,
            activeKcal: 300,
            restingKcal: 1500,
            totalBurned: 1800,
            updatedAt: '2026-07-25T10:00:00.000Z'
        }, { baselineSignature: '' })).toBe(true);
    });
});
