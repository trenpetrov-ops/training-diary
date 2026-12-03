import { describe, expect, it } from 'vitest';
import {
    buildAppleHealthCardSignature,
    buildAppleHealthDataSignature,
    getAppleHealthUpdatedAtMs,
    isAppleHealthSyncFresh,
    selectFreshestAppleHealthDaily,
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

    it('keeps a newer manual value instead of an older Firestore cache response', () => {
        const manual = {
            source: 'manual',
            activeKcal: 700,
            updatedAt: '2026-07-31T12:00:05.000Z'
        };
        const staleServer = {
            source: 'apple_shortcuts',
            activeKcal: 500,
            updatedAt: '2026-07-31T11:58:00.000Z'
        };

        expect(selectFreshestAppleHealthDaily(manual, staleServer)).toBe(manual);
        expect(selectFreshestAppleHealthDaily(staleServer, manual)).toBe(manual);
    });

    it('accepts a server value after it becomes newer than the manual cache', () => {
        const manual = { activeKcal: 700, updatedAt: '2026-07-31T12:00:05.000Z' };
        const synced = { activeKcal: 700, updatedAt: '2026-07-31T12:00:07.000Z' };

        expect(selectFreshestAppleHealthDaily(manual, synced)).toBe(synced);
        expect(getAppleHealthUpdatedAtMs(synced.updatedAt)).toBe(1785499207000);
    });

    it('does not accept an old health document as the result of a new Shortcut run', () => {
        const oldHealthDaily = {
            steps: 5000,
            activeKcal: 400,
            restingKcal: 1600,
            totalBurned: 2000,
            updatedAt: '2026-07-31T11:55:00.000Z'
        };
        const pendingSync = {
            startedAt: new Date('2026-07-31T12:00:00.000Z').getTime(),
            baselineSignature: ''
        };

        expect(isAppleHealthSyncFresh(oldHealthDaily, pendingSync)).toBe(false);
        expect(isAppleHealthSyncFresh({
            ...oldHealthDaily,
            updatedAt: '2026-07-31T12:00:01.000Z'
        }, pendingSync)).toBe(true);
    });

    it('invalidates an active refresh when the user switches to manual entry', () => {
        const guard = createAppleHealthRefreshGuard();
        const first = guard.begin();
        expect(guard.isCurrent(first)).toBe(true);

        guard.cancelCurrent();
        expect(guard.isCurrent(first)).toBe(false);

        const second = guard.begin();
        expect(guard.isCurrent(second)).toBe(true);
    });
});
