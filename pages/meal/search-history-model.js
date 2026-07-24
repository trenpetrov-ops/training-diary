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
