import { describe, expect, it } from 'vitest';
import { calculateMealMonthStats } from '../../domain/meal-summary-stats.js';

describe('calculateMealMonthStats', () => {
    it('counts every calendar day and treats missing values as zero', () => {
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

        expect(result.averageEaten).toBe(1267);
        expect(result.averageBurned).toBe(1600);
        expect(result.totalDifference).toBe(-1000);
        expect(result.averageDifference).toBe(-333);
        expect(result.comparisonTotalEaten).toBe(3800);
        expect(result.comparisonTotalBurned).toBe(4800);
        expect(result.eatenDaysCount).toBe(2);
        expect(result.burnedDaysCount).toBe(2);
        expect(result.completeDaysCount).toBe(3);
        expect(result.periodDaysCount).toBe(3);
    });

    it('uses zero activity when a period day has no health data', () => {
        const result = calculateMealMonthStats(['2026-07-01'], {
            '2026-07-01': {
                hasFood: true,
                eatenCalories: 1900,
                burnedCalories: null
            }
        });

        expect(result.totalBurned).toBe(0);
        expect(result.averageBurned).toBe(0);
        expect(result.totalDifference).toBe(1900);
    });

    it('compares the exact totals displayed for the whole period', () => {
        const result = calculateMealMonthStats(
            ['2026-07-01', '2026-07-02', '2026-07-03'],
            {
                '2026-07-01': {
                    hasFood: true,
                    eatenCalories: 2000,
                    burnedCalories: 2500,
                    goalCalories: 2200
                },
                '2026-07-02': {
                    hasFood: true,
                    eatenCalories: 1800,
                    burnedCalories: null,
                    goalCalories: 2000
                },
                '2026-07-03': {
                    hasFood: false,
                    eatenCalories: 0,
                    burnedCalories: 2300,
                    goalCalories: 0
                }
            }
        );

        expect(result.totalEaten).toBe(3800);
        expect(result.totalBurned).toBe(4800);
        expect(result.comparisonTotalEaten).toBe(3800);
        expect(result.comparisonTotalBurned).toBe(4800);
        expect(result.totalDifference).toBe(-1000);
    });

    it('calculates the reported monthly deficit from displayed totals', () => {
        const dateStrings = Array.from(
            { length: 29 },
            (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`
        );
        const result = calculateMealMonthStats(dateStrings, {
            '2026-07-03': {
                hasFood: true,
                eatenCalories: 75029,
                burnedCalories: 3000
            },
            '2026-07-04': {
                hasFood: false,
                eatenCalories: 0,
                burnedCalories: 86972
            }
        });

        expect(result.totalEaten).toBe(75029);
        expect(result.totalBurned).toBe(89972);
        expect(result.totalDifference).toBe(-14943);
        expect(result.averageEaten).toBe(2587);
        expect(result.averageBurned).toBe(3102);
        expect(result.averageDifference).toBe(-515);
        expect(result.periodDaysCount).toBe(29);
    });

    it('calculates goal progress from exact totals instead of averaging rounded day percentages', () => {
        const result = calculateMealMonthStats(
            ['2026-07-01', '2026-07-02'],
            {
                '2026-07-01': {
                    hasFood: true,
                    eatenCalories: 2000,
                    goalCalories: 2000,
                    eatenPercent: 100
                },
                '2026-07-02': {
                    hasFood: true,
                    eatenCalories: 2000,
                    goalCalories: 3000,
                    eatenPercent: 67
                }
            }
        );

        expect(result.averagePercent).toBe(80);
        expect(result.goalDaysCount).toBe(2);
    });
});
