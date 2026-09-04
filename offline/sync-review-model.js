const MEAL_KEY_PATTERN = /^meal\d+$/;

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue(value) {
    if (Array.isArray(value)) return value.map((item) => cloneValue(item));
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, cloneValue(item)])
    );
}

function normalizeText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeName(value) {
    return normalizeText(value).toLocaleLowerCase('ru-RU');
}

function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(number);
}

function formatDateLabel(date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
}

function getMealLabel(mealId) {
    const match = /^meal(\d+)$/.exec(String(mealId || ''));
    return match ? `Приём ${Number(match[1])}` : 'Приём пищи';
}

function getItemName(item = {}) {
    if (item.isMealPhoto) return 'Фото приёма пищи';
    if (item.isRecipe) return normalizeText(item.name || item.title) || 'Рецепт';
    return normalizeText(item.name || item.title) || 'Продукт';
}

function getItemAmount(item = {}) {
    if (!item || item.isMealPhoto) return '';
    if (item.isRecipe) {
        const servings = formatNumber(item.servings ?? item.grams);
        return servings ? `${servings} порц.` : '';
    }
    const amount = formatNumber(item.grams ?? item.amount ?? item.baseAmount);
    if (!amount) return '';
    return `${amount} ${normalizeText(item.baseUnit) || 'г'}`;
}

function comparableItem(item = {}) {
    const ignored = new Set(['updatedAt', 'lastUsedAt', 'addedAt', '__tdSync']);
    return Object.fromEntries(
        Object.entries(isPlainObject(item) ? item : {})
            .filter(([key]) => !ignored.has(key))
            .sort(([left], [right]) => left.localeCompare(right))
    );
}

function valuesEqual(left, right) {
    try {
        return JSON.stringify(left) === JSON.stringify(right);
    } catch (_) {
        return false;
    }
}

function getItemIdentity(item = {}, mealId = '', index = 0) {
    const itemId = normalizeText(item.id);
    if (itemId) return `id:${itemId}`;
    const recipeId = normalizeText(item.recipeId);
    if (recipeId) return `recipe:${recipeId}:${mealId}:${index}`;
    const foodId = normalizeText(item.foodId);
    if (foodId) return `food:${foodId}:${mealId}:${index}`;
    return `item:${mealId}:${normalizeName(getItemName(item))}:${index}`;
}

function collectMealItems(snapshot = {}) {
    const result = new Map();
    Object.entries(isPlainObject(snapshot) ? snapshot : {}).forEach(([mealId, items]) => {
        if (!MEAL_KEY_PATTERN.test(mealId) || !Array.isArray(items)) return;
        items.forEach((item, index) => {
            if (!isPlainObject(item) || item.isMealPhoto) return;
            const key = getItemIdentity(item, mealId, index);
            result.set(key, {
                key,
                item,
                mealId,
                index,
                itemId: normalizeText(item.id),
                foodId: normalizeText(item.foodId),
                recipeId: normalizeText(item.recipeId),
                name: getItemName(item)
            });
        });
    });
    return result;
}

function parseMutationTarget(path) {
    const parts = String(path || '').split('/').filter(Boolean);
    const mealsIndex = parts.lastIndexOf('meals');
    if (mealsIndex < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[mealsIndex + 1] || '')) {
        return null;
    }
    const cyclesIndex = parts.lastIndexOf('cycles', mealsIndex);
    if (cyclesIndex < 0 || !parts[cyclesIndex + 1]) return null;
    const usersIndex = parts.lastIndexOf('users', cyclesIndex);
    const clientsIndex = parts.lastIndexOf('clients', cyclesIndex);
    return {
        path: parts.join('/'),
        date: parts[mealsIndex + 1],
        dateLabel: formatDateLabel(parts[mealsIndex + 1]),
        cycleId: parts[cyclesIndex + 1],
        userUid: usersIndex >= 0 ? parts[usersIndex + 1] || '' : '',
        clientId: clientsIndex >= 0 && clientsIndex < cyclesIndex
            ? parts[clientsIndex + 1] || ''
            : ''
    };
}

function isDeleteTransform(value) {
    return isPlainObject(value)
        && String(value._methodName || '').toLowerCase().includes('deletefield');
}

function writePath(target, path, value) {
    const parts = String(path || '').split('.').filter(Boolean);
    if (!parts.length) return;
    let current = target;
    for (let index = 0; index < parts.length - 1; index += 1) {
        const part = parts[index];
        if (!isPlainObject(current[part])) current[part] = {};
        current = current[part];
    }
    const leaf = parts.at(-1);
    if (isDeleteTransform(value)) delete current[leaf];
    else current[leaf] = cloneValue(value);
}

function materializeLocalSnapshot(record = {}) {
    const base = record.baseSnapshot || {};
    const baseKnown = base.captured === true;
    const baseExists = base.exists === true;
    if (record.operation === 'delete') {
        return { known: true, exists: false, data: null };
    }
    if (record.operation === 'set' && record.merge !== true) {
        return {
            known: isPlainObject(record.data),
            exists: true,
            data: isPlainObject(record.data) ? cloneValue(record.data) : {}
        };
    }
    if (!baseKnown) {
        return {
            known: isPlainObject(record.data),
            exists: true,
            data: isPlainObject(record.data) ? cloneValue(record.data) : {}
        };
    }
    const next = baseExists && isPlainObject(base.data) ? cloneValue(base.data) : {};
    Object.entries(isPlainObject(record.data) ? record.data : {}).forEach(([path, value]) => {
        if (path === '__tdSync') return;
        writePath(next, path, value);
    });
    return { known: true, exists: true, data: next };
}

function findMatchingItem(items, target) {
    const values = Array.from(items.values());
    if (target.itemId) {
        const exactId = values.find((entry) => entry.itemId === target.itemId);
        if (exactId) return exactId;
    }
    const sameMeal = values.filter((entry) => entry.mealId === target.mealId);
    if (target.recipeId) {
        const recipe = sameMeal.find((entry) => entry.recipeId === target.recipeId)
            || values.find((entry) => entry.recipeId === target.recipeId);
        if (recipe) return recipe;
    }
    if (target.foodId) {
        const food = sameMeal.find((entry) => entry.foodId === target.foodId)
            || values.find((entry) => entry.foodId === target.foodId);
        if (food) return food;
    }
    const normalizedName = normalizeName(target.name);
    if (!normalizedName) return null;
    return sameMeal.find((entry) => normalizeName(entry.name) === normalizedName)
        || values.find((entry) => normalizeName(entry.name) === normalizedName)
        || null;
}

function describeVersion(entry, known, absentLabel = 'Нет') {
    if (!known) {
        return { known: false, exists: false, label: 'Не удалось определить' };
    }
    if (!entry) {
        return { known: true, exists: false, label: absentLabel };
    }
    const amount = getItemAmount(entry.item);
    return {
        known: true,
        exists: true,
        label: amount || 'Есть в записи',
        amount,
        mealId: entry.mealId,
        mealLabel: getMealLabel(entry.mealId),
        name: entry.name
    };
}

function getChangeType(before, after) {
    if (!before && after) return 'added';
    if (before && !after) return 'deleted';
    if (before?.mealId !== after?.mealId) return 'moved';
    return 'changed';
}

function buildChangedTargets(baseItems, localItems, baseKnown) {
    if (!baseKnown) {
        const localValues = Array.from(localItems.values());
        return localValues.map((local) => ({
            before: null,
            local,
            exact: localValues.length === 1,
            changeType: 'saved'
        }));
    }

    const keys = new Set([...baseItems.keys(), ...localItems.keys()]);
    const targets = [];
    keys.forEach((key) => {
        const before = baseItems.get(key) || null;
        const local = localItems.get(key) || null;
        const unchanged = before && local
            && before.mealId === local.mealId
            && valuesEqual(comparableItem(before.item), comparableItem(local.item));
        if (unchanged) return;
        targets.push({
            before,
            local,
            exact: true,
            changeType: getChangeType(before, local)
        });
    });
    return targets;
}

function createReviewTarget(change, pathTarget, queueKey, serverItems, serverKnown) {
    const reference = change.local || change.before;
    const server = reference ? findMatchingItem(serverItems, reference) : null;
    return {
        queueKey,
        path: pathTarget.path,
        date: pathTarget.date,
        dateLabel: pathTarget.dateLabel,
        cycleId: pathTarget.cycleId,
        userUid: pathTarget.userUid,
        clientId: pathTarget.clientId,
        mealId: reference?.mealId || '',
        itemIndex: Number.isInteger(reference?.index) ? reference.index : -1,
        itemId: reference?.itemId || '',
        foodId: reference?.foodId || '',
        recipeId: reference?.recipeId || '',
        name: reference?.name || 'Продукт',
        exact: change.exact === true,
        changeType: change.changeType,
        before: describeVersion(change.before, change.before ? true : change.changeType !== 'saved'),
        device: describeVersion(change.local, true, 'Удалено'),
        server: describeVersion(server, serverKnown, 'Нет на сервере')
    };
}

export function buildDurableMutationReview(record = {}, options = {}) {
    const pathTarget = parseMutationTarget(record.path);
    if (!pathTarget || record.operation === 'batch') return null;

    const baseSnapshot = record.baseSnapshot || {};
    const baseKnown = baseSnapshot.captured === true;
    const localSnapshot = materializeLocalSnapshot(record);
    const serverSnapshot = options.serverSnapshot || {};
    const serverKnown = serverSnapshot.known === true;
    const baseItems = collectMealItems(baseSnapshot.exists === true ? baseSnapshot.data : {});
    const localItems = collectMealItems(localSnapshot.exists === true ? localSnapshot.data : {});
    const serverItems = collectMealItems(serverSnapshot.exists === true ? serverSnapshot.data : {});
    const changedTargets = buildChangedTargets(baseItems, localItems, baseKnown);
    const queueKey = normalizeText(record.key || record.queueKey);
    const targets = changedTargets.map((change) => createReviewTarget(
        change,
        pathTarget,
        queueKey,
        serverItems,
        serverKnown
    ));

    const primaryTarget = targets.find((target) => target.exact) || targets[0] || {
        queueKey,
        ...pathTarget,
        mealId: '',
        itemIndex: -1,
        itemId: '',
        foodId: '',
        recipeId: '',
        name: '',
        exact: false
    };

    return {
        category: 'meal',
        queueKey,
        path: pathTarget.path,
        date: pathTarget.date,
        dateLabel: pathTarget.dateLabel,
        cycleId: pathTarget.cycleId,
        userUid: pathTarget.userUid,
        clientId: pathTarget.clientId,
        target: primaryTarget,
        targets,
        baseKnown,
        localKnown: localSnapshot.known === true,
        serverKnown,
        serverSource: normalizeText(serverSnapshot.source),
        serverCheckedAt: Math.max(0, Number(serverSnapshot.checkedAt) || 0)
    };
}

export function mealSyncReviewTargetMatches(target = {}, context = {}) {
    if (target.exact !== true) return false;
    if (target.date && context.date && target.date !== context.date) return false;
    if (target.cycleId && context.cycleId && target.cycleId !== context.cycleId) return false;
    if (target.mealId && context.mealId && target.mealId !== context.mealId) return false;

    const item = context.item || {};
    const itemId = normalizeText(item.id);
    if (target.itemId && itemId) return target.itemId === itemId;

    const recipeId = normalizeText(item.recipeId);
    if (target.recipeId && recipeId) {
        if (target.recipeId !== recipeId) return false;
        return target.itemIndex < 0 || target.itemIndex === Number(context.index);
    }

    const foodId = normalizeText(item.foodId);
    if (target.foodId && foodId) {
        if (target.foodId !== foodId) return false;
        return target.itemIndex < 0 || target.itemIndex === Number(context.index);
    }

    const itemName = normalizeName(item.name || context.name);
    return Boolean(itemName && itemName === normalizeName(target.name))
        && (target.itemIndex < 0 || target.itemIndex === Number(context.index));
}

export function collectMealSyncReviewTargets(records = [], options = {}) {
    const date = normalizeText(options.date);
    const cycleId = normalizeText(options.cycleId);
    return (Array.isArray(records) ? records : [])
        .filter((record) => record?.status === 'quarantined')
        .flatMap((record) => record?.review?.category === 'meal' ? record.review.targets || [] : [])
        .filter((target) => target.exact === true)
        .filter((target) => !date || target.date === date)
        .filter((target) => !cycleId || target.cycleId === cycleId);
}
