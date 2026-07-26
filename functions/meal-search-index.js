const MEAL_SEARCH_INDEX_VERSION = 1;
const MEAL_SEARCH_TOKEN_LIMIT = 240;
const MEAL_SEARCH_WORD_MAX_LENGTH = 32;

function normalizeMealSearchText(value) {
  return String(value || '').toLowerCase().replace(/ё/g, 'е').trim();
}

function getMealSearchWords(value) {
  return normalizeMealSearchText(value)
    .split(/[^a-zа-я0-9]+/iu)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2);
}

function buildMealSearchTokens(value) {
  const tokens = new Set();
  getMealSearchWords(value).forEach((word) => {
    const maxLength = Math.min(word.length, MEAL_SEARCH_WORD_MAX_LENGTH);
    for (let length = 2; length <= maxLength; length += 1) {
      tokens.add(word.slice(0, length));
    }
  });
  return Array.from(tokens).slice(0, MEAL_SEARCH_TOKEN_LIMIT);
}

function haveSameSearchTokens(currentTokens, expectedTokens) {
  if (!Array.isArray(currentTokens) || currentTokens.length !== expectedTokens.length) {
    return false;
  }
  const currentSet = new Set(currentTokens.map((token) => String(token)));
  return (
    currentSet.size === expectedTokens.length
    && expectedTokens.every((token) => currentSet.has(token))
  );
}

function buildGlobalFoodSearchIndexPatch(food = {}) {
  const nameLower = normalizeMealSearchText(food.name);
  const tokenSource = [
    food.name,
    food.description,
    food.brand,
    food.barcode
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
  const searchTokens = buildMealSearchTokens(tokenSource);
  const patch = {};

  if (String(food.nameLower || '') !== nameLower) {
    patch.nameLower = nameLower;
  }
  if (
    Number(food.searchTokensVersion || 0) !== MEAL_SEARCH_INDEX_VERSION
    || !haveSameSearchTokens(food.searchTokens, searchTokens)
  ) {
    patch.searchTokens = searchTokens;
    patch.searchTokensVersion = MEAL_SEARCH_INDEX_VERSION;
  }

  return patch;
}

module.exports = {
  MEAL_SEARCH_INDEX_VERSION,
  buildGlobalFoodSearchIndexPatch,
  buildMealSearchTokens,
  getMealSearchWords,
  haveSameSearchTokens,
  normalizeMealSearchText
};
