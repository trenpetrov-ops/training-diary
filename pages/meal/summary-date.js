export const MEAL_SUMMARY_MONTH_NAMES = [
    'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
    'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'
];
export const MEAL_SUMMARY_MONTH_SHORT_NAMES = [
    'янв.', 'февр.', 'март', 'апр.', 'май', 'июнь',
    'июль', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'
];
export const MEAL_SUMMARY_WEEKDAY_SHORT_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function parseLocalDate(dateString) {
    const [year, month, day] = String(dateString || '').split('-').map(Number);
    return new Date(year, month - 1, day);
}

function formatLocalDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function getMealSummaryMonthKey(monthDate) {
    return `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
}

export function parseMealSummaryMonthKey(monthKey) {
    const match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
    return new Date(year, month - 1, 1);
}

export function formatMealSummaryMonthLabel(monthDate) {
    return `${MEAL_SUMMARY_MONTH_NAMES[monthDate.getMonth()]} ${monthDate.getFullYear()}`;
}

export function formatMealSummaryStubDateLabel(dateString) {
    if (!dateString) return '';
    const date = parseLocalDate(dateString);
    return `${date.getDate()} ${MEAL_SUMMARY_MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

export function getMealSummaryMonthDays(monthDate) {
    const lastDay = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();
    const result = [];
    for (let day = 1; day <= lastDay; day += 1) {
        result.push(formatLocalDate(new Date(monthDate.getFullYear(), monthDate.getMonth(), day)));
    }
    return result;
}
