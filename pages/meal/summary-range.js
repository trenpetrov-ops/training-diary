export const MEAL_SUMMARY_RANGE_FILTERS = Object.freeze({
    MONTH: 'month',
    SEVEN_DAYS: '7-days',
    FOURTEEN_DAYS: '14-days',
    CUSTOM: 'custom'
});

function parseIsoDate(dateString) {
    const match = String(dateString || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;

    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    if (
        date.getFullYear() !== Number(match[1])
        || date.getMonth() !== Number(match[2]) - 1
        || date.getDate() !== Number(match[3])
    ) {
        return null;
    }
    return date;
}

function formatIsoDate(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
}

function addDays(date, amount) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    result.setDate(result.getDate() + amount);
    return result;
}

export function getMealSummaryRangeAnchor(visibleMonth, selectedDate, todayDate) {
    const monthStart = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1, 12);
    const selected = parseIsoDate(selectedDate);
    if (
        selected
        && selected.getFullYear() === monthStart.getFullYear()
        && selected.getMonth() === monthStart.getMonth()
    ) {
        return formatIsoDate(selected);
    }

    const today = parseIsoDate(todayDate);
    if (
        today
        && today.getFullYear() === monthStart.getFullYear()
        && today.getMonth() === monthStart.getMonth()
    ) {
        return formatIsoDate(today);
    }

    return formatIsoDate(new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0, 12));
}

export function getMealSummaryFooterRange({
    filter,
    visibleMonth,
    anchorDate,
    customStart,
    customEnd
}) {
    if (filter === MEAL_SUMMARY_RANGE_FILTERS.CUSTOM) {
        const first = parseIsoDate(customStart);
        const second = parseIsoDate(customEnd);
        if (!first || !second) return null;
        return first <= second
            ? { start: formatIsoDate(first), end: formatIsoDate(second) }
            : { start: formatIsoDate(second), end: formatIsoDate(first) };
    }

    if (filter === MEAL_SUMMARY_RANGE_FILTERS.SEVEN_DAYS || filter === MEAL_SUMMARY_RANGE_FILTERS.FOURTEEN_DAYS) {
        const end = parseIsoDate(anchorDate);
        if (!end) return null;
        const dayCount = filter === MEAL_SUMMARY_RANGE_FILTERS.SEVEN_DAYS ? 7 : 14;
        return {
            start: formatIsoDate(addDays(end, -(dayCount - 1))),
            end: formatIsoDate(end)
        };
    }

    const monthStart = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1, 12);
    const monthEnd = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0, 12);
    return {
        start: formatIsoDate(monthStart),
        end: formatIsoDate(monthEnd)
    };
}

export function getMealSummaryRangeDates(startDate, endDate) {
    const start = parseIsoDate(startDate);
    const end = parseIsoDate(endDate);
    if (!start || !end || start > end) return [];

    const result = [];
    for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
        result.push(formatIsoDate(cursor));
    }
    return result;
}

export function getMealSummaryRangeMonthKeys(startDate, endDate) {
    const start = parseIsoDate(startDate);
    const end = parseIsoDate(endDate);
    if (!start || !end || start > end) return [];

    const result = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1, 12);
    const lastMonth = new Date(end.getFullYear(), end.getMonth(), 1, 12);
    while (cursor <= lastMonth) {
        result.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`);
        cursor.setMonth(cursor.getMonth() + 1);
    }
    return result;
}

export function formatMealSummaryRangeLabel(startDate, endDate) {
    const start = parseIsoDate(startDate);
    const end = parseIsoDate(endDate);
    if (!start || !end) return 'Выбрать даты';

    const short = (date, includeYear) => {
        const value = `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}`;
        return includeYear ? `${value}.${String(date.getFullYear()).slice(-2)}` : value;
    };
    const includeYear = start.getFullYear() !== end.getFullYear();
    return `${short(start, includeYear)} — ${short(end, includeYear)}`;
}
