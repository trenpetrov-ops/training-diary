export function calculateMealMonthStats(dateStrings = [], dailySummary = {}) {
    let totalEaten = 0;
    let totalBurned = 0;
    let comparisonTotalEaten = 0;
    let comparisonTotalBurned = 0;
    let eatenDaysCount = 0;
    let burnedDaysCount = 0;
    let completeDaysCount = 0;
    let goalComparableEaten = 0;
    let totalGoalCalories = 0;
    let goalDaysCount = 0;

    dateStrings.forEach((dateStr) => {
        const entry = dailySummary[dateStr];
        if (!entry) return;

        const hasFood = entry.hasFood === true;
        const eatenCalories = Number(entry.eatenCalories || 0);
        const hasBurnedCalories = entry.burnedCalories != null
            && Number.isFinite(Number(entry.burnedCalories));
        const burnedCalories = hasBurnedCalories ? Number(entry.burnedCalories) : 0;
        const goalCalories = Number(entry.goalCalories || 0);

        if (hasFood) {
            totalEaten += eatenCalories;
            eatenDaysCount += 1;
        }
        if (hasBurnedCalories) {
            totalBurned += burnedCalories;
            burnedDaysCount += 1;
        }
        if (hasFood && hasBurnedCalories) {
            comparisonTotalEaten += eatenCalories;
            comparisonTotalBurned += burnedCalories;
            completeDaysCount += 1;
        }
        if (hasFood && Number.isFinite(goalCalories) && goalCalories > 0) {
            goalComparableEaten += eatenCalories;
            totalGoalCalories += goalCalories;
            goalDaysCount += 1;
        }
    });

    const roundedTotalEaten = Math.round(totalEaten);
    const roundedTotalBurned = Math.round(totalBurned);
    const roundedComparisonEaten = Math.round(comparisonTotalEaten);
    const roundedComparisonBurned = Math.round(comparisonTotalBurned);
    const totalDifference = completeDaysCount
        ? roundedComparisonEaten - roundedComparisonBurned
        : null;

    return {
        totalEaten: roundedTotalEaten,
        averageEaten: eatenDaysCount ? Math.round(totalEaten / eatenDaysCount) : 0,
        averagePercent: totalGoalCalories > 0
            ? Math.round((goalComparableEaten / totalGoalCalories) * 100)
            : null,
        totalBurned: burnedDaysCount ? roundedTotalBurned : null,
        averageBurned: burnedDaysCount ? Math.round(totalBurned / burnedDaysCount) : null,
        comparisonTotalEaten: completeDaysCount ? roundedComparisonEaten : null,
        comparisonTotalBurned: completeDaysCount ? roundedComparisonBurned : null,
        totalDifference,
        averageDifference: completeDaysCount ? Math.round(totalDifference / completeDaysCount) : null,
        eatenDaysCount,
        burnedDaysCount,
        completeDaysCount,
        goalDaysCount
    };
}
