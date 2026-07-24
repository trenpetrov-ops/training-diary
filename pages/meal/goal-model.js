function parseLocalDate(dateString) {
    const [year, month, day] = String(dateString || '').split('-').map(Number);
    return new Date(year, month - 1, day);
}

export function normalizeMealActivityTargets(targets = {}) {
    const activeKcal = Math.max(0, Math.round(Number(targets?.activeKcal || 0) || 0));
    const steps = Math.max(0, Math.round(Number(targets?.steps || 0) || 0));
    const normalized = {};

    if (activeKcal > 0) normalized.activeKcal = activeKcal;
    if (steps > 0) normalized.steps = steps;
    if (targets?.updatedAt) normalized.updatedAt = targets.updatedAt;

    return normalized;
}

export function normalizeMealGoalDays(days = []) {
    return [...new Set(days.map(Number).filter(Boolean))].sort((left, right) => left - right);
}

export function areSameMealGoalDays(left = [], right = []) {
    const normalizedLeft = normalizeMealGoalDays(left);
    const normalizedRight = normalizeMealGoalDays(right);
    if (normalizedLeft.length !== normalizedRight.length) return false;
    return normalizedLeft.every((day, index) => day === normalizedRight[index]);
}

export function haveMealGoalDaysOverlap(left = [], right = []) {
    const rightDays = new Set(normalizeMealGoalDays(right));
    return normalizeMealGoalDays(left).some(day => rightDays.has(day));
}

export function normalizeMealGoal(goal = {}) {
    return {
        calories: Number(goal.calories || 0),
        protein: Number(goal.protein || 0),
        fat: Number(goal.fat || 0),
        carbs: Number(goal.carbs || 0)
    };
}

function getDaysDiff(startDateString, targetDateString) {
    const start = parseLocalDate(startDateString);
    const target = parseLocalDate(targetDateString);
    const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const targetUtc = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
    return Math.floor((targetUtc - startUtc) / 86400000);
}

export function resolveMealIntervalGoal(intervalPreset, dateString) {
    if (!intervalPreset?.startDate) return null;

    const periods = Array.isArray(intervalPreset.periods)
        ? intervalPreset.periods
        : (
            intervalPreset.firstSpanDays && intervalPreset.secondSpanDays
                ? [
                    {
                        days: Number(intervalPreset.firstSpanDays || 0),
                        goal: normalizeMealGoal(intervalPreset.firstGoal || {})
                    },
                    {
                        days: Number(intervalPreset.secondSpanDays || 0),
                        goal: normalizeMealGoal(intervalPreset.secondGoal || {})
                    }
                ]
                : []
        );
    if (!periods.length) return null;

    const normalizedPeriods = periods
        .map(period => ({
            days: Number(period?.days || 0),
            goal: normalizeMealGoal(period?.goal || {})
        }))
        .filter(period => period.days > 0 && Number(period.goal.calories || 0) > 0);
    if (!normalizedPeriods.length) return null;

    const diff = getDaysDiff(intervalPreset.startDate, dateString);
    if (diff < 0) return null;

    const cycleLength = normalizedPeriods.reduce((sum, period) => sum + period.days, 0);
    if (!cycleLength) return null;

    let dayInCycle = diff % cycleLength;
    for (const period of normalizedPeriods) {
        if (dayInCycle < period.days) return normalizeMealGoal(period.goal);
        dayInCycle -= period.days;
    }

    return normalizeMealGoal(normalizedPeriods[0].goal);
}

export function resolveMealWeekdayGoal(weekdayPresets = [], dateString) {
    const date = parseLocalDate(dateString);
    const weekday = date.getDay() === 0 ? 7 : date.getDay();
    const matched = weekdayPresets.find(preset =>
        Array.isArray(preset.days) && preset.days.includes(weekday)
    );
    return matched ? normalizeMealGoal(matched.goal) : null;
}

function clampPercent(value) {
    return Math.max(0, Math.min(100, Number(value || 0)));
}

export function getMealGoalProgress(current, target) {
    const currentNumber = Number(current || 0);
    const targetNumber = Number(target || 0);

    if (!targetNumber) {
        return {
            current: currentNumber,
            target: 0,
            eaten: currentNumber,
            remaining: 0,
            percent: 0
        };
    }

    return {
        current: currentNumber,
        target: targetNumber,
        eaten: currentNumber,
        remaining: Math.max(0, targetNumber - currentNumber),
        percent: clampPercent((currentNumber / targetNumber) * 100)
    };
}
