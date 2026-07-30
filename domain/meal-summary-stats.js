export function calculateMealMonthStats(dateStrings = [], dailySummary = {}) {
    let totalEaten = 0;
    let totalBurned = 0;
    let eatenDaysCount = 0;
    let burnedDaysCount = 0;
    let goalComparableEaten = 0;
    let totalGoalCalories = 0;
    let goalDaysCount = 0;
    const uniqueDateStrings = [...new Set(
        (Array.isArray(dateStrings) ? dateStrings : [])
            .map((dateStr) => String(dateStr || '').trim())
            .filter(Boolean)
    )];
    const periodDaysCount = uniqueDateStrings.length;

    uniqueDateStrings.forEach((dateStr) => {
        const entry = dailySummary[dateStr] || {};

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
        if (hasFood && Number.isFinite(goalCalories) && goalCalories > 0) {
            goalComparableEaten += eatenCalories;
            totalGoalCalories += goalCalories;
            goalDaysCount += 1;
        }
    });

    const roundedTotalEaten = Math.round(totalEaten);
    const roundedTotalBurned = Math.round(totalBurned);
    const totalDifference = periodDaysCount
        ? roundedTotalEaten - roundedTotalBurned
        : null;

    return {
        totalEaten: roundedTotalEaten,
        averageEaten: periodDaysCount ? Math.round(totalEaten / periodDaysCount) : 0,
        averagePercent: totalGoalCalories > 0
            ? Math.round((goalComparableEaten / totalGoalCalories) * 100)
            : null,
        totalBurned: periodDaysCount ? roundedTotalBurned : null,
        averageBurned: periodDaysCount ? Math.round(totalBurned / periodDaysCount) : null,
        comparisonTotalEaten: periodDaysCount ? roundedTotalEaten : null,
        comparisonTotalBurned: periodDaysCount ? roundedTotalBurned : null,
        totalDifference,
        averageDifference: periodDaysCount ? Math.round(totalDifference / periodDaysCount) : null,
        eatenDaysCount,
        burnedDaysCount,
        completeDaysCount: periodDaysCount,
        periodDaysCount,
        goalDaysCount
    };
}
