export function calculateMealMonthStats(dateStrings = [], dailySummary = {}) {
    let totalEaten = 0;
    let totalBurned = 0;
    let eatenDaysCount = 0;
    let burnedDaysCount = 0;
    let completeDaysCount = 0;
    let totalDifference = 0;
    let percentSum = 0;
    let percentCount = 0;

    dateStrings.forEach((dateStr) => {
        const entry = dailySummary[dateStr];
        if (!entry) return;

        const eatenCalories = Number(entry.eatenCalories || 0);
        const hasBurnedCalories = entry.burnedCalories != null
            && Number.isFinite(Number(entry.burnedCalories));
        const burnedCalories = hasBurnedCalories ? Number(entry.burnedCalories) : 0;
        totalEaten += eatenCalories;

        if (entry.hasFood) eatenDaysCount += 1;
        if (hasBurnedCalories) {
            totalBurned += burnedCalories;
            burnedDaysCount += 1;
        }
        if (entry.hasFood && hasBurnedCalories) {
            totalDifference += eatenCalories - burnedCalories;
            completeDaysCount += 1;
        }
        if (Number.isFinite(entry.eatenPercent)) {
            percentSum += Number(entry.eatenPercent || 0);
            percentCount += 1;
        }
    });

    return {
        totalEaten: Math.round(totalEaten),
        averageEaten: eatenDaysCount ? Math.round(totalEaten / eatenDaysCount) : 0,
        averagePercent: percentCount ? Math.round(percentSum / percentCount) : null,
        totalBurned: burnedDaysCount ? Math.round(totalBurned) : null,
        averageBurned: burnedDaysCount ? Math.round(totalBurned / burnedDaysCount) : null,
        totalDifference: completeDaysCount ? Math.round(totalDifference) : null,
        averageDifference: completeDaysCount ? Math.round(totalDifference / completeDaysCount) : null
    };
}
