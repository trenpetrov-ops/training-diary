import { describe, expect, it } from 'vitest';
import { calculateMealMonthStats } from '../../domain/meal-summary-stats.js';

describe('calculateMealMonthStats', () => {
    it('uses health days rather than food days for burned averages', () => {
        const result = calculateMealMonthStats(
            ['2026-07-01', '2026-07-02', '2026-07-03'],
            {
                '2026-07-01': {
                    hasFood: true,
                    eatenCalories: 2000,
                    burnedCalories: 2500,
                    eatenPercent: 80
                },
                '2026-07-02': {
                    hasFood: true,
                    eatenCalories: 1800,
                    burnedCalories: null,
                    eatenPercent: 72
                },
                '2026-07-03': {
                    hasFood: false,
                    eatenCalories: 0,
                    burnedCalories: 2300,
                    eatenPercent: null
                }
            }
        );

        expect(result.averageEaten).toBe(1900);
        expect(result.averageBurned).toBe(2400);
        expect(result.totalDifference).toBe(-500);
        expect(result.averageDifference).toBe(-500);
    });

    it('does not manufacture zero health data when no health day exists', () => {
        const result = calculateMealMonthStats(['2026-07-01'], {
            '2026-07-01': {
                hasFood: true,
                eatenCalories: 1900,
                burnedCalories: null
            }
        });

        expect(result.totalBurned).toBeNull();
        expect(result.averageBurned).toBeNull();
        expect(result.totalDifference).toBeNull();
    });
});
