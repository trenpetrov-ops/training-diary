export const MEAL_SEARCH_INDEX_VERSION = 1;

export function normalizeMealSearchText(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е').trim();
}

export function getMealSearchWords(value) {
    return normalizeMealSearchText(value)
        .split(/[^a-zа-я0-9]+/iu)
        .map(word => word.trim())
        .filter(word => word.length >= 2);
}

export function buildMealSearchTokens(value) {
    const tokens = new Set();
    getMealSearchWords(value).forEach(word => {
        const maxLen = Math.min(word.length, 32);
        for (let length = 2; length <= maxLen; length += 1) {
            tokens.add(word.slice(0, length));
        }
    });
    return Array.from(tokens).slice(0, 240);
}

export function getMealSearchPrimaryToken(value) {
    return getMealSearchWords(value)
        .sort((left, right) => right.length - left.length || left.localeCompare(right, 'ru'))[0] || '';
}

export function mealSearchTextMatchesQuery(text, queryText) {
    const queryWords = getMealSearchWords(queryText);
    if (!queryWords.length) return true;

    const textWords = getMealSearchWords(text);
    if (!textWords.length) return false;

    return queryWords.every(queryWord =>
        textWords.some(textWord => textWord.startsWith(queryWord))
    );
}

export function filterMealSearchRowsByText(rows, queryText, getText) {
    const queryWords = getMealSearchWords(queryText);
    if (!queryWords.length) return rows;
    return rows.filter(row => mealSearchTextMatchesQuery(getText(row), queryText));
}
