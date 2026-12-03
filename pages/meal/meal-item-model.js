function toFiniteNumber(value, fallback = null) {
    if (value == null || (typeof value === 'string' && !value.trim())) return fallback;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
}

function toPositiveNumber(value, fallback = null) {
    const numeric = toFiniteNumber(value, null);
    return numeric != null && numeric > 0 ? numeric : fallback;
}

function normalizeText(value) {
    return String(value ?? '').trim();
}

function createDefaultItemId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `meal-item-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function getMealItemMatchFingerprint(item = {}) {
    return JSON.stringify({
        foodId: normalizeText(item.foodId),
        recipeId: normalizeText(item.recipeId),
        addedAt: toFiniteNumber(item.addedAt, 0),
        createdAt: toFiniteNumber(item.createdAt, 0),
        name: normalizeText(item.name),
        grams: toFiniteNumber(item.grams, null),
        servings: toFiniteNumber(item.servings, null),
        baseAmount: toFiniteNumber(item.baseAmount, null),
        baseUnit: normalizeText(item.baseUnit),
        protein: toFiniteNumber(item.protein, null),
        fat: toFiniteNumber(item.fat, null),
        carbs: toFiniteNumber(item.carbs, null),
        calories: toFiniteNumber(item.calories, null),
        isQuickAdded: item.isQuickAdded === true,
        isRecipe: item.isRecipe === true
    });
}

export function findMealItemIndex(items = [], options = {}) {
    const source = Array.isArray(items) ? items : [];
    const itemId = normalizeText(options.itemId);
    if (itemId) {
        return source.findIndex((item) => normalizeText(item?.id) === itemId);
    }

    const snapshot = options.snapshot && typeof options.snapshot === 'object'
        ? options.snapshot
        : null;
    if (snapshot) {
        const expectedFingerprint = getMealItemMatchFingerprint(snapshot);
        const matches = source
            .map((item, index) => ({ item, index }))
            .filter(({ item }) => getMealItemMatchFingerprint(item) === expectedFingerprint);
        return matches.length === 1 ? matches[0].index : -1;
    }

    const fallbackIndex = Number(options.fallbackIndex);
    return Number.isInteger(fallbackIndex) && fallbackIndex >= 0 && fallbackIndex < source.length
        ? fallbackIndex
        : -1;
}

export function buildCanonicalMealFoodItem(existingItem = {}, resolvedFood = {}, amount, options = {}) {
    const grams = toPositiveNumber(amount, null);
    if (grams == null) return null;

    const baseAmount = toPositiveNumber(
        resolvedFood.baseAmount,
        toPositiveNumber(existingItem.baseAmount, null)
    );
    const baseUnit = normalizeText(resolvedFood.baseUnit || existingItem.baseUnit);
    const name = normalizeText(resolvedFood.name || existingItem.name);
    const nutrition = {
        protein: toFiniteNumber(resolvedFood.protein, toFiniteNumber(existingItem.protein, null)),
        fat: toFiniteNumber(resolvedFood.fat, toFiniteNumber(existingItem.fat, null)),
        carbs: toFiniteNumber(resolvedFood.carbs, toFiniteNumber(existingItem.carbs, null)),
        calories: toFiniteNumber(resolvedFood.calories, toFiniteNumber(existingItem.calories, null))
    };

    if (
        baseAmount == null
        || !baseUnit
        || !name
        || Object.values(nutrition).some((value) => value == null)
    ) {
        return null;
    }

    const createId = typeof options.createId === 'function'
        ? options.createId
        : createDefaultItemId;
    const itemId = normalizeText(existingItem.id) || normalizeText(createId());
    if (!itemId) return null;

    const foodId = normalizeText(existingItem.foodId || options.foodId || resolvedFood.id);
    const foodLibraryOwnerUid = normalizeText(
        existingItem.foodLibraryOwnerUid
        || resolvedFood.libraryOwnerUid
        || options.libraryOwnerUid
    );
    const foodLibraryContextKey = normalizeText(
        existingItem.foodLibraryContextKey
        || resolvedFood.libraryContextKey
        || options.libraryContextKey
    );
    const barcode = normalizeText(existingItem.barcode || resolvedFood.barcode);

    return {
        ...existingItem,
        id: itemId,
        ...(foodId ? { foodId } : {}),
        grams,
        name,
        description: String(resolvedFood.description ?? existingItem.description ?? ''),
        ...(barcode ? { barcode } : {}),
        baseAmount,
        baseUnit,
        ...nutrition,
        ...(foodLibraryOwnerUid ? { foodLibraryOwnerUid } : {}),
        ...(foodLibraryContextKey ? { foodLibraryContextKey } : {})
    };
}

export function getCompleteMealItemFoodSnapshot(item = {}) {
    const snapshot = {
        name: normalizeText(item.name),
        description: String(item.description ?? ''),
        barcode: normalizeText(item.barcode),
        baseAmount: toPositiveNumber(item.baseAmount, null),
        baseUnit: normalizeText(item.baseUnit),
        protein: toFiniteNumber(item.protein, null),
        fat: toFiniteNumber(item.fat, null),
        carbs: toFiniteNumber(item.carbs, null),
        calories: toFiniteNumber(item.calories, null)
    };

    if (
        !snapshot.name
        || snapshot.baseAmount == null
        || !snapshot.baseUnit
        || [snapshot.protein, snapshot.fat, snapshot.carbs, snapshot.calories]
            .some((value) => value == null)
    ) {
        return null;
    }
    return snapshot;
}
