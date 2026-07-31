import { describe, expect, it } from 'vitest';
import { normalizeManualHealthDailyPayload } from '../../offline/repositories/health-repository.js';

describe('manual health repository', () => {
    it('normalizes manual activity and derives total burned calories', () => {
        expect(normalizeManualHealthDailyPayload(
            '2026-07-31',
            { restingKcal: '1780.25', activeKcal: '639.96', steps: '8400.4' },
            { exerciseMinutes: 35, distanceKm: 6.25, heartRateAvg: 118, standHours: 12 }
        )).toEqual({
            date: '2026-07-31',
            steps: 8400,
            activeKcal: 640,
            restingKcal: 1780.3,
            totalBurned: 2420.3,
            exerciseMinutes: 35,
            distanceKm: 6.25,
            heartRateAvg: 118,
            standHours: 12,
            source: 'manual',
            importSchemaVersion: 2
        });
    });

    it('uses safe empty values for a day without Apple Health data', () => {
        const payload = normalizeManualHealthDailyPayload(
            '2026-07-31',
            { restingKcal: '', activeKcal: '', steps: '' }
        );

        expect(payload.totalBurned).toBe(0);
        expect(payload.steps).toBe(0);
        expect(payload.standHours).toBeNull();
        expect(payload.source).toBe('manual');
    });
});
