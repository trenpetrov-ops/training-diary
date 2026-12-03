export function collectMealHistoryEntries(mealDocs = [], getMealKeysFromData) {
    const foodLast = new Map();
    const foodLastItem = new Map();
    const recipeLast = new Map();
    const recipeLastItem = new Map();
    let sequence = 0;

    const getHistoryScore = (item, fallbackSequence) => {
        const timestamp = Number(item?.addedAt || item?.usedAt || item?.createdAt || 0);
        return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fallbackSequence;
    };
    const rememberLatest = (lastMap, itemMap, id, item, score) => {
        const previousScore = Number(lastMap.get(id) ?? -Infinity);
        if (score >= previousScore) {
            lastMap.set(id, score);
            itemMap.set(id, item);
        }
    };

    const sortedDocs = (Array.isArray(mealDocs) ? mealDocs : [])
        .slice()
        .sort((left, right) => String(left.id).localeCompare(String(right.id)));
    for (const docSnapshot of sortedDocs) {
        const data = docSnapshot.data() || {};
        const mealKeys = getMealKeysFromData(data);
        for (const mealId of mealKeys) {
            const items = data[mealId];
            if (!Array.isArray(items)) continue;
            for (const item of items) {
                if (!item || typeof item !== 'object') continue;
                const historyScore = getHistoryScore(item, sequence);
                if (item.recipeId || item.isRecipe) {
                    const recipeId = String(item.recipeId || '').trim();
                    if (!recipeId) continue;
                    rememberLatest(recipeLast, recipeLastItem, recipeId, item, historyScore);
                } else if (item.foodId) {
                    const foodId = String(item.foodId).trim();
                    if (!foodId) continue;
                    rememberLatest(foodLast, foodLastItem, foodId, item, historyScore);
                }
                sequence += 1;
            }
        }
    }

    return {
        foodLast,
        foodLastItem,
        recipeLast,
        recipeLastItem
    };
}

function hasOwn(object, key) {
    return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function snapshotString(snapshot, key, fallback = '') {
    return hasOwn(snapshot, key)
        ? String(snapshot[key] ?? '')
        : String(fallback ?? '');
}

function snapshotNumber(snapshot, key, fallback = 0) {
    if (hasOwn(snapshot, key)) {
        const value = Number(snapshot[key]);
        if (Number.isFinite(value)) return value;
    }
    const fallbackValue = Number(fallback);
    return Number.isFinite(fallbackValue) ? fallbackValue : 0;
}

export function buildMealHistoryFoodPreview(
    foodId,
    libraryFood = null,
    mealSnapshot = null,
    lastUsedAt = 0
) {
    const meta = libraryFood && typeof libraryFood === 'object' ? libraryFood : {};
    const snapshot = mealSnapshot && typeof mealSnapshot === 'object' ? mealSnapshot : {};
    const snapshotHasProvenance = [
        'source',
        'foodLibraryOwnerUid',
        'foodLibraryContextKey',
        'globalCatalogSourceId',
        'sharedGlobalCatalogId'
    ].some(key => hasOwn(snapshot, key));
    const snapshotGrams = Number(snapshot.grams);
    const defaultAmount = Number.isFinite(snapshotGrams) && snapshotGrams > 0
        ? snapshotGrams
        : snapshotNumber(snapshot, 'defaultAmount', meta.defaultAmount ?? meta.baseAmount ?? 100);

    // A meal is an immutable record of what was actually selected. Prefer its
    // snapshot over a same-id library row, which may have been edited, deleted,
    // imported from another source, or belong to a different signed-in user.
    return {
        ...meta,
        id: String(foodId || ''),
        name: snapshotString(snapshot, 'name', meta.name || 'Продукт') || 'Продукт',
        description: snapshotString(snapshot, 'description', meta.description || ''),
        barcode: snapshotString(snapshot, 'barcode', meta.barcode || ''),
        baseAmount: snapshotNumber(snapshot, 'baseAmount', meta.baseAmount || 100),
        baseUnit: snapshotString(snapshot, 'baseUnit', meta.baseUnit || 'г') || 'г',
        protein: snapshotNumber(snapshot, 'protein', meta.protein || 0),
        fat: snapshotNumber(snapshot, 'fat', meta.fat || 0),
        carbs: snapshotNumber(snapshot, 'carbs', meta.carbs || 0),
        calories: snapshotNumber(snapshot, 'calories', meta.calories || 0),
        defaultAmount,
        source: snapshotString(snapshot, 'source', meta.source || ''),
        libraryOwnerUid: snapshotString(
            snapshot,
            'foodLibraryOwnerUid',
            meta.libraryOwnerUid || ''
        ),
        libraryContextKey: snapshotString(
            snapshot,
            'foodLibraryContextKey',
            meta.libraryContextKey || ''
        ),
        globalCatalogSourceId: snapshotString(
            snapshot,
            'globalCatalogSourceId',
            snapshotHasProvenance ? '' : (meta.globalCatalogSourceId || '')
        ),
        sharedGlobalCatalogId: snapshotString(
            snapshot,
            'sharedGlobalCatalogId',
            snapshotHasProvenance ? '' : (meta.sharedGlobalCatalogId || '')
        ),
        globalCatalogImported: hasOwn(snapshot, 'globalCatalogImported')
            ? snapshot.globalCatalogImported === true
            : (!snapshotHasProvenance && meta.globalCatalogImported === true),
        lastUsedAt: Number(lastUsedAt || 0)
    };
}
