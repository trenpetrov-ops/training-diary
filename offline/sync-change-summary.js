const MEAL_KEY_PATTERN = /^meal(\d+)$/;
const MEAL_PATH_PATTERN = /(?:^|\/)meals\/(\d{4}-\d{2}-\d{2})(?:$|\/)/;
const SUPPLEMENT_PATH_PATTERN = /(?:^|\/)supplements(?:\/|$)/;
const MAX_SUMMARY_LINES = 8;

function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeText(value, fallback = '') {
    const normalized = String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    return normalized || fallback;
}

function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    return new Intl.NumberFormat('ru-RU', {
        maximumFractionDigits: 2
    }).format(number);
}

function formatMealDate(dateString) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString || ''));
    return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
}

function formatSupplementDate(dateString) {
    const normalized = normalizeText(dateString);
    if (!normalized) return '';
    if (/^\d{2}\.\d{2}\.\d{4}$/.test(normalized)) return normalized;
    return formatMealDate(normalized);
}

function getMealLabel(mealId) {
    const match = MEAL_KEY_PATTERN.exec(String(mealId || ''));
    return match ? `Приём ${Number(match[1])}` : 'Приём пищи';
}

function getMealItemName(item = {}) {
    if (item.isMealPhoto) return 'Фото приёма пищи';
    if (item.isQuickAdded) return normalizeText(item.name, 'Быстрое добавление');
    if (item.isRecipe) return normalizeText(item.name || item.title, 'Рецепт');
    return normalizeText(item.name || item.title, 'Продукт');
}

function getMealItemKey(item = {}, mealId = '', index = 0) {
    const explicitId = normalizeText(item.id);
    if (explicitId) return explicitId;
    const sourceId = normalizeText(item.foodId || item.recipeId || item.photoUrl);
    if (sourceId) return `${sourceId}:${index}`;
    return `${mealId}:${getMealItemName(item)}:${index}`;
}

function getMealItemAmount(item = {}) {
    if (item.isMealPhoto) return '';
    if (item.isRecipe) {
        const servings = formatNumber(item.servings ?? item.grams ?? 0);
        return servings ? `${servings} порц.` : '';
    }

    const amount = formatNumber(item.grams ?? item.amount ?? item.baseAmount);
    if (!amount) return '';
    const unit = normalizeText(item.baseUnit, 'г');
    return `${amount} ${unit}`;
}

function collectMealItems(snapshot = {}) {
    const result = new Map();
    Object.entries(isObject(snapshot) ? snapshot : {}).forEach(([mealId, items]) => {
        if (!MEAL_KEY_PATTERN.test(mealId) || !Array.isArray(items)) return;
        items.forEach((item, index) => {
            if (!isObject(item)) return;
            const key = getMealItemKey(item, mealId, index);
            result.set(key, { item, mealId, index });
        });
    });
    return result;
}

function appendLine(lines, title, detail = '') {
    lines.push({
        title: normalizeText(title),
        detail: normalizeText(detail)
    });
}

function describeMealItem(item, mealId) {
    return [getMealLabel(mealId), getMealItemAmount(item)]
        .filter(Boolean)
        .join(' · ');
}

function areMealItemsEqual(left = {}, right = {}) {
    const ignored = new Set(['updatedAt', 'lastUsedAt', 'addedAt']);
    const leftKeys = Object.keys(left).filter((key) => !ignored.has(key)).sort();
    const rightKeys = Object.keys(right).filter((key) => !ignored.has(key)).sort();
    if (leftKeys.join('|') !== rightKeys.join('|')) return false;
    return leftKeys.every((key) => JSON.stringify(left[key]) === JSON.stringify(right[key]));
}

function describeMealItemUpdate(before, after, moved) {
    const beforeAmount = getMealItemAmount(before.item);
    const afterAmount = getMealItemAmount(after.item);
    const amountChanged = beforeAmount !== afterAmount;
    const name = getMealItemName(after.item);

    if (moved && amountChanged) {
        return {
            title: `Перенесено и изменено «${name}»`,
            detail: `${getMealLabel(before.mealId)} → ${getMealLabel(after.mealId)} · ${beforeAmount || 'без количества'} → ${afterAmount || 'без количества'}`
        };
    }
    if (moved) {
        return {
            title: `Перенесено «${name}»`,
            detail: `${getMealLabel(before.mealId)} → ${getMealLabel(after.mealId)}${afterAmount ? ` · ${afterAmount}` : ''}`
        };
    }
    if (amountChanged) {
        return {
            title: `Изменено количество «${name}»`,
            detail: `${getMealLabel(after.mealId)} · ${beforeAmount || 'не указано'} → ${afterAmount || 'не указано'}`
        };
    }
    return {
        title: `Изменено «${name}»`,
        detail: describeMealItem(after.item, after.mealId)
    };
}

function appendMealNoteChanges(lines, beforeSnapshot, afterSnapshot) {
    const beforeNotes = isObject(beforeSnapshot?.mealNotes) ? beforeSnapshot.mealNotes : {};
    const afterNotes = isObject(afterSnapshot?.mealNotes) ? afterSnapshot.mealNotes : {};
    const mealIds = new Set([...Object.keys(beforeNotes), ...Object.keys(afterNotes)]);

    mealIds.forEach((mealId) => {
        const before = normalizeText(beforeNotes[mealId]);
        const after = normalizeText(afterNotes[mealId]);
        if (before === after) return;
        if (!after) {
            appendLine(lines, `Удалён комментарий к ${getMealLabel(mealId).toLowerCase()}`);
            return;
        }
        appendLine(
            lines,
            `${before ? 'Изменён' : 'Добавлен'} комментарий к ${getMealLabel(mealId).toLowerCase()}`,
            `«${after.slice(0, 120)}${after.length > 120 ? '…' : ''}»`
        );
    });
}

function buildMealSummary({ path, operation, data, baseSnapshot }) {
    const date = MEAL_PATH_PATTERN.exec(String(path || ''))?.[1] || '';
    const beforeKnown = baseSnapshot?.captured === true;
    const beforeSnapshot = beforeKnown && baseSnapshot.exists === true && isObject(baseSnapshot.data)
        ? baseSnapshot.data
        : {};
    const afterSnapshot = operation === 'delete' ? {} : (isObject(data) ? data : {});
    const beforeItems = collectMealItems(beforeSnapshot);
    const afterItems = collectMealItems(afterSnapshot);
    const lines = [];

    if (!beforeKnown) {
        afterItems.forEach(({ item, mealId }) => {
            appendLine(
                lines,
                `Сохранено «${getMealItemName(item)}»`,
                describeMealItem(item, mealId)
            );
        });
        appendMealNoteChanges(lines, {}, afterSnapshot);
    } else {
        beforeItems.forEach((before, key) => {
            const after = afterItems.get(key);
            if (!after) {
                appendLine(
                    lines,
                    `Удалено «${getMealItemName(before.item)}»`,
                    describeMealItem(before.item, before.mealId)
                );
                return;
            }
            const moved = before.mealId !== after.mealId;
            if (!moved && areMealItemsEqual(before.item, after.item)) return;
            const update = describeMealItemUpdate(before, after, moved);
            appendLine(lines, update.title, update.detail);
        });

        afterItems.forEach((after, key) => {
            if (beforeItems.has(key)) return;
            appendLine(
                lines,
                `Добавлено «${getMealItemName(after.item)}»`,
                describeMealItem(after.item, after.mealId)
            );
        });
        appendMealNoteChanges(lines, beforeSnapshot, afterSnapshot);
    }

    if (!lines.length) {
        appendLine(
            lines,
            operation === 'delete' ? 'Удалены данные питания' : 'Сохранены данные питания',
            date ? `За ${formatMealDate(date)}` : ''
        );
    }

    const totalChanges = lines.length;
    const visibleLines = lines.slice(0, MAX_SUMMARY_LINES);
    if (totalChanges > visibleLines.length) {
        appendLine(visibleLines, `И ещё ${totalChanges - visibleLines.length} изменений`);
    }

    return {
        category: 'meal',
        date,
        dateLabel: formatMealDate(date),
        exact: beforeKnown,
        totalChanges,
        lines: visibleLines
    };
}

function getSupplementDoseText(value) {
    if (value == null || value === '') return 'дозировка удалена';
    if (typeof value === 'string' || typeof value === 'number') {
        return normalizeText(value, 'дозировка изменена');
    }
    if (!isObject(value)) return 'дозировка изменена';

    const dosage = normalizeText(
        value.dosage
        ?? value.value
        ?? value.amount
        ?? value.text
    );
    const times = Array.isArray(value.times)
        ? value.times.map((time) => normalizeText(time)).filter(Boolean)
        : [];
    return [dosage, times.length ? times.join(', ') : '']
        .filter(Boolean)
        .join(' · ')
        || 'дозировка изменена';
}

function getSupplementContextEvents(changeContext = {}) {
    if (!isObject(changeContext) || changeContext.category !== 'supplements') return [];
    return (Array.isArray(changeContext.events) ? changeContext.events : [])
        .filter((event) => isObject(event));
}

function decodeHexText(value) {
    const normalized = String(value || '').trim();
    if (!normalized || normalized.length % 2 !== 0 || /[^0-9a-f]/i.test(normalized)) return '';
    try {
        const bytes = new Uint8Array(
            normalized.match(/.{2}/g).map((pair) => Number.parseInt(pair, 16))
        );
        if (typeof TextDecoder === 'function') {
            return new TextDecoder().decode(bytes);
        }
        return Array.from(bytes).map((byte) => String.fromCharCode(byte)).join('');
    } catch (_) {
        return '';
    }
}

function formatSupplementDateKey(value) {
    const match = /^(\d{2})(\d{2})(\d{4})$/.exec(String(value || ''));
    return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
}

function inferSupplementIntakeEvents(data = {}, baseSnapshot = {}) {
    if (!isObject(data)) return [];
    const baseData = baseSnapshot?.exists === true && isObject(baseSnapshot.data)
        ? baseSnapshot.data
        : {};
    const supplements = Array.isArray(baseData?.supplementPlan?.supplements)
        ? baseData.supplementPlan.supplements
        : Array.isArray(data?.supplementPlan?.supplements)
            ? data.supplementPlan.supplements
            : [];
    const namesById = new Map(
        supplements.map((item) => [
            normalizeText(item?.id),
            normalizeText(item?.name, 'Препарат')
        ])
    );
    const events = [];

    Object.entries(data).forEach(([field, value]) => {
        const match = /^supplementIntake\.d_(\d{8})\.([is])_([0-9a-f]+)$/i.exec(field);
        if (!match || !isObject(value)) return;
        const decodedKey = decodeHexText(match[3]);
        const supplementId = match[2].toLowerCase() === 'i' ? decodedKey : '';
        const supplementName = match[2].toLowerCase() === 's'
            ? normalizeText(decodedKey, 'Препарат')
            : normalizeText(namesById.get(supplementId), 'Препарат');
        const dateStr = formatSupplementDateKey(match[1]);
        events.push({
            key: `intake:${dateStr}:${supplementId || supplementName}`,
            type: 'intake',
            dateStr,
            supplementName,
            supplementId,
            taken: value.taken === true
        });
    });
    return events;
}

function appendSupplementContextEvent(lines, event) {
    const type = normalizeText(event.type);
    const name = normalizeText(event.supplementName, 'Препарат');
    const dateLabel = formatSupplementDate(event.dateStr);

    if (type === 'intake') {
        appendLine(
            lines,
            event.taken === true
                ? `Принят «${name}»`
                : `Отменён приём «${name}»`,
            dateLabel ? `Дата: ${dateLabel}` : ''
        );
        return;
    }

    if (type === 'dose') {
        appendLine(
            lines,
            `Изменена дозировка «${name}»`,
            [dateLabel, getSupplementDoseText(event.value)].filter(Boolean).join(' · ')
        );
        return;
    }

    if (type === 'add') {
        appendLine(lines, `Добавлен препарат «${name}»`);
        return;
    }

    if (type === 'remove') {
        appendLine(lines, `Удалён препарат «${name}»`);
        return;
    }

    if (type === 'rename') {
        const previousName = normalizeText(event.previousName);
        appendLine(
            lines,
            `Переименован препарат «${name}»`,
            previousName ? `Было: «${previousName}»` : ''
        );
        return;
    }

    if (type === 'archive') {
        appendLine(
            lines,
            event.archived === true
                ? `Скрыт препарат «${name}»`
                : `Возвращён препарат «${name}»`
        );
        return;
    }

    if (type === 'reorder') {
        appendLine(lines, 'Изменён порядок препаратов');
        return;
    }

    appendLine(lines, 'Обновлён план БАДов');
}

function getStructureEntityName(changeSet = {}) {
    const namePatch = changeSet?.fields?.name;
    return normalizeText(
        namePatch?.value
        ?? namePatch?.before
        ?? changeSet?.before?.name
    );
}

function appendSupplementStructureChanges(lines, data = {}) {
    const entityChanges = data?.changes?.entities;
    if (!isObject(entityChanges)) return;

    (Array.isArray(entityChanges.upserts) ? entityChanges.upserts : []).forEach((changeSet) => {
        const fields = isObject(changeSet?.fields) ? changeSet.fields : {};
        const namePatch = fields.name;
        const name = getStructureEntityName(changeSet) || 'Препарат';
        if (namePatch && !normalizeText(namePatch.before) && normalizeText(namePatch.value)) {
            appendLine(lines, `Добавлен препарат «${name}»`);
            return;
        }
        if (
            namePatch
            && normalizeText(namePatch.before)
            && normalizeText(namePatch.value)
            && normalizeText(namePatch.before) !== normalizeText(namePatch.value)
        ) {
            appendLine(
                lines,
                `Переименован препарат «${normalizeText(namePatch.value)}»`,
                `Было: «${normalizeText(namePatch.before)}»`
            );
            return;
        }
        if (fields.archived) {
            appendLine(
                lines,
                fields.archived.value === true
                    ? `Скрыт препарат «${name}»`
                    : `Возвращён препарат «${name}»`
            );
            return;
        }
        if (fields.slot) {
            appendLine(lines, 'Изменён порядок препаратов');
        }
    });

    (Array.isArray(entityChanges.deletes) ? entityChanges.deletes : []).forEach((changeSet) => {
        appendLine(
            lines,
            `Удалён препарат «${normalizeText(changeSet?.before?.name, 'Препарат')}»`
        );
    });
}

function buildSupplementSummary({ path, data, changeContext, baseSnapshot }) {
    const contextEvents = getSupplementContextEvents(changeContext);
    const events = contextEvents.length
        ? contextEvents
        : inferSupplementIntakeEvents(data, baseSnapshot);
    const lines = [];
    events.forEach((event) => appendSupplementContextEvent(lines, event));

    if (!lines.length && data?.kind === 'structure-op-v3') {
        appendSupplementStructureChanges(lines, data);
    }
    if (!lines.length && data?.kind === 'dose-day-v2') {
        appendLine(lines, 'Обновлены дозировки БАДов', formatSupplementDate(data.dateStr));
    }
    if (!lines.length && isObject(data?.supplementPlan)) {
        appendLine(lines, 'Обновлён план БАДов');
    }
    if (!lines.length && SUPPLEMENT_PATH_PATTERN.test(String(path || ''))) {
        appendLine(lines, 'Синхронизированы данные БАДов');
    }
    if (!lines.length) return null;

    const totalChanges = lines.length;
    const visibleLines = lines.slice(0, MAX_SUMMARY_LINES);
    if (totalChanges > visibleLines.length) {
        appendLine(visibleLines, `И ещё ${totalChanges - visibleLines.length} изменений`);
    }

    const firstEvent = events[0] || null;
    const firstLine = visibleLines[0] || null;
    const dateLabel = formatSupplementDate(firstEvent?.dateStr);
    return {
        category: 'supplements',
        sectionTitle: 'БАДы',
        compactTitle: totalChanges === 1
            ? normalizeText(firstLine?.title, 'Изменение БАДов')
            : `Изменения БАДов: ${totalChanges}`,
        compactDetail: totalChanges === 1
            ? normalizeText(firstLine?.detail)
            : normalizeText(firstLine?.title),
        date: normalizeText(firstEvent?.dateStr),
        dateLabel,
        exact: events.length > 0 || data?.kind === 'structure-op-v3',
        totalChanges,
        lines: visibleLines
    };
}

export function buildDurableMutationChangeSummary(record = {}) {
    const path = String(record.path || '');
    if (MEAL_PATH_PATTERN.test(path)) {
        return buildMealSummary({
            path,
            operation: String(record.operation || 'set'),
            data: record.data,
            baseSnapshot: record.baseSnapshot
        });
    }
    const supplementSummary = buildSupplementSummary({
        path,
        data: isObject(record.data) ? record.data : {},
        changeContext: record.changeContext,
        baseSnapshot: record.baseSnapshot
    });
    if (supplementSummary) return supplementSummary;
    return null;
}
