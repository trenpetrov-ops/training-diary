import {
    MEAL_SEARCH_INDEX_VERSION,
    buildMealSearchTokens,
    normalizeMealSearchText
} from './search-query.js';

export const MEAL_LIBRARY_INDEX_MIGRATION_VERSION = 10;

function searchTokensMatch(current, expected) {
    if (!Array.isArray(current)) return false;
    const currentSet = new Set(current.map(String));
    return expected.length === currentSet.size
        && expected.every(token => currentSet.has(token));
}

function hasFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function buildCommonSortPatch(data = {}) {
    const patch = {};

    if (!hasFiniteNumber(data.createdAt)) patch.createdAt = 0;
    if (!hasFiniteNumber(data.usageCount)) patch.usageCount = 0;
    if (!hasFiniteNumber(data.lastUsedAt)) patch.lastUsedAt = 0;

    return patch;
}

function addOwnershipPatch(patch, data, { ownerUid = '', libraryContextKey = '' } = {}) {
    const normalizedOwnerUid = String(ownerUid || '').trim();
    const normalizedLibraryContextKey = String(libraryContextKey || '').trim();

    if (normalizedOwnerUid && data.libraryOwnerUid !== normalizedOwnerUid) {
        patch.libraryOwnerUid = normalizedOwnerUid;
    }
    if (
        normalizedLibraryContextKey
        && data.libraryContextKey !== normalizedLibraryContextKey
    ) {
        patch.libraryContextKey = normalizedLibraryContextKey;
    }
}

export function buildLocalFoodIndexMigrationPatch(data = {}, context = {}) {
    const patch = buildCommonSortPatch(data);
    const expectedNameLower = normalizeMealSearchText(data.name || '');
    const expectedSearchTokens = buildMealSearchTokens([
        data.name,
        data.description,
        data.brand,
        data.barcode
    ].filter(Boolean).join(' '));

    if (data.nameLower !== expectedNameLower) patch.nameLower = expectedNameLower;
    if (!searchTokensMatch(data.searchTokens, expectedSearchTokens)) {
        patch.searchTokens = expectedSearchTokens;
    }
    if (Number(data.searchTokensVersion || 0) !== MEAL_SEARCH_INDEX_VERSION) {
        patch.searchTokensVersion = MEAL_SEARCH_INDEX_VERSION;
    }

    addOwnershipPatch(patch, data, context);
    return patch;
}

export function buildLocalRecipeIndexMigrationPatch(data = {}, context = {}) {
    const patch = buildCommonSortPatch(data);
    const expectedTitleLower = normalizeMealSearchText(data.title || '');
    const expectedSearchTokens = buildMealSearchTokens([
        data.title,
        data.description
    ].filter(Boolean).join(' '));

    if (data.titleLower !== expectedTitleLower) patch.titleLower = expectedTitleLower;
    if (!searchTokensMatch(data.searchTokens, expectedSearchTokens)) {
        patch.searchTokens = expectedSearchTokens;
    }
    if (Number(data.searchTokensVersion || 0) !== MEAL_SEARCH_INDEX_VERSION) {
        patch.searchTokensVersion = MEAL_SEARCH_INDEX_VERSION;
    }

    addOwnershipPatch(patch, data, context);
    return patch;
}
