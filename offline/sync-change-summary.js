const MEAL_KEY_PATTERN = /^meal(\d+)$/;
const MEAL_PATH_PATTERN = /(?:^|\/)meals\/(\d{4}-\d{2}-\d{2})(?:$|\/)/;
const HEALTH_DAILY_PATH_PATTERN = /(?:^|\/)healthDaily\/(\d{4}-\d{2}-\d{2})(?:$|\/)/;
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
    const afterSnapshot = operation === 'delete'
        ? {}
        : operation === 'update'
            ? applySummaryPatch(beforeSnapshot, data)
            : (isObject(data) ? data : {});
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

    const firstLine = visibleLines[0] || null;
    return {
        category: 'meal',
        sectionTitle: 'Питание',
        compactTitle: totalChanges === 1
            ? normalizeText(firstLine?.title, 'Изменение питания')
            : `Изменения питания: ${totalChanges}`,
        compactDetail: totalChanges === 1
            ? [normalizeText(firstLine?.detail), formatMealDate(date)].filter(Boolean).join(' · ')
            : [normalizeText(firstLine?.title), formatMealDate(date)].filter(Boolean).join(' · '),
        date,
        dateLabel: formatMealDate(date),
        exact: beforeKnown,
        totalChanges,
        lines: visibleLines
    };
}

function isDeleteTransform(value) {
    return isObject(value) && String(value._methodName || '').toLowerCase().includes('deletefield');
}

function applySummaryPatch(base = {}, patch = {}) {
    const result = isObject(base) ? { ...base } : {};
    if (!isObject(patch)) return result;
    Object.entries(patch).forEach(([key, value]) => {
        if (isDeleteTransform(value)) {
            delete result[key];
            return;
        }
        if (!key.includes('.')) {
            result[key] = value;
            return;
        }
        const parts = key.split('.').filter(Boolean);
        let cursor = result;
        parts.forEach((part, index) => {
            if (index === parts.length - 1) {
                if (isDeleteTransform(value)) delete cursor[part];
                else cursor[part] = value;
                return;
            }
            cursor[part] = isObject(cursor[part]) ? { ...cursor[part] } : {};
            cursor = cursor[part];
        });
    });
    return result;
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
    const isStandalonePlanChange = isObject(data?.supplementPlan)
        && !normalizeText(data?.name)
        && !Object.prototype.hasOwnProperty.call(data, 'startDate');
    if (!lines.length && isStandalonePlanChange) {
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

function formatAnyDate(value) {
    const normalized = normalizeText(value);
    if (!normalized) return '';
    if (/^\d{2}\.\d{2}\.\d{4}$/.test(normalized)) return normalized;
    const isoDate = formatMealDate(normalized.slice(0, 10));
    if (isoDate) return isoDate;
    const timestamp = Number(value);
    if (Number.isFinite(timestamp) && timestamp > 0) {
        return new Date(timestamp).toLocaleDateString('ru-RU');
    }
    return normalized;
}

function getBaseData(baseSnapshot = {}) {
    return baseSnapshot?.captured === true
        && baseSnapshot?.exists === true
        && isObject(baseSnapshot.data)
        ? baseSnapshot.data
        : {};
}

function quote(value, fallback) {
    return `«${normalizeText(value, fallback)}»`;
}

function limitSummaryLines(lines) {
    const totalChanges = lines.length;
    const visibleLines = lines.slice(0, MAX_SUMMARY_LINES);
    if (totalChanges > visibleLines.length) {
        appendLine(visibleLines, `И ещё ${totalChanges - visibleLines.length} изменений`);
    }
    return { totalChanges, visibleLines };
}

function createActionSummary({
    category,
    sectionTitle,
    lines,
    date = '',
    exact = true
}) {
    if (!Array.isArray(lines) || !lines.length) return null;
    const { totalChanges, visibleLines } = limitSummaryLines(lines);
    const firstLine = visibleLines[0] || {};
    return {
        category,
        sectionTitle,
        compactTitle: totalChanges === 1
            ? normalizeText(firstLine.title, sectionTitle)
            : `${sectionTitle}: ${totalChanges} изменений`,
        compactDetail: totalChanges === 1
            ? normalizeText(firstLine.detail)
            : normalizeText(firstLine.title),
        date: normalizeText(date),
        dateLabel: formatAnyDate(date),
        exact,
        totalChanges,
        lines: visibleLines
    };
}

function getRecordDataAfter(record) {
    if (record.operation === 'delete') return {};
    if (record.operation === 'update') {
        return applySummaryPatch(getBaseData(record.baseSnapshot), record.data);
    }
    return isObject(record.data) ? record.data : {};
}

function getTrainingName(data = {}) {
    return normalizeText(data.programName || data.name, 'Тренировка');
}

function buildJournalSummary(record = {}) {
    const path = String(record.path || '');
    const actions = Array.isArray(record.actions) ? record.actions : [];
    if (record.operation === 'batch' && actions.length) {
        const journalActions = actions.filter((action) => /(?:^|\/)journal(?:\/|$)/.test(String(action.path || '')));
        if (!journalActions.length) return null;
        const completedAction = journalActions.find((action) => (
            action.operation === 'set'
            && isObject(action.data)
            && action.data.isPlanned !== true
        ));
        if (completedAction) {
            const data = completedAction.data;
            const date = formatAnyDate(data.date);
            const detail = [
                date ? `Дата: ${date}` : '',
                normalizeText(data.cycleName) ? `Цикл: ${normalizeText(data.cycleName)}` : ''
            ].filter(Boolean).join(' · ');
            return createActionSummary({
                category: 'journal',
                sectionTitle: 'Журнал',
                date: data.date,
                lines: [{
                    title: `Завершена тренировка ${quote(getTrainingName(data), 'Тренировка')}`,
                    detail
                }]
            });
        }
        const deletedCount = journalActions.filter((action) => action.operation === 'delete').length;
        if (deletedCount) {
            return createActionSummary({
                category: 'journal',
                sectionTitle: 'Журнал',
                exact: false,
                lines: [{
                    title: deletedCount === 1
                        ? 'Удалена тренировка'
                        : `Удалены тренировки: ${deletedCount}`,
                    detail: 'Удаление из календаря'
                }]
            });
        }
    }

    if (!/(?:^|\/)journal(?:\/|$)/.test(path)) return null;
    const before = getBaseData(record.baseSnapshot);
    const after = getRecordDataAfter(record);
    const source = record.operation === 'delete' ? before : after;
    const name = getTrainingName(source);
    const date = formatAnyDate(source.date);
    const isPlanned = source.isPlanned === true;
    const detail = [
        date ? `Дата: ${date}` : '',
        normalizeText(source.cycleName) ? `Цикл: ${normalizeText(source.cycleName)}` : ''
    ].filter(Boolean).join(' · ');
    let title = '';

    if (record.operation === 'delete') {
        title = `Удалена ${isPlanned ? 'запланированная' : 'завершённая'} тренировка ${quote(name, 'Тренировка')}`;
    } else if (
        record.operation === 'update'
        && normalizeText(before.date)
        && normalizeText(before.date) !== normalizeText(after.date)
    ) {
        title = `Перенесена тренировка ${quote(name, 'Тренировка')}`;
        return createActionSummary({
            category: 'journal',
            sectionTitle: 'Журнал',
            date: after.date,
            exact: record.baseSnapshot?.captured === true,
            lines: [{
                title,
                detail: `${formatAnyDate(before.date)} → ${formatAnyDate(after.date)}`
            }]
        });
    } else if (isPlanned) {
        title = `Запланирована тренировка ${quote(name, 'Тренировка')}`;
    } else {
        title = `Завершена тренировка ${quote(name, 'Тренировка')}`;
    }

    return createActionSummary({
        category: 'journal',
        sectionTitle: 'Журнал',
        date: source.date,
        exact: record.operation !== 'delete' || record.baseSnapshot?.captured === true,
        lines: [{ title, detail }]
    });
}

function getExerciseKey(exercise = {}, index = 0) {
    return normalizeText(exercise.id || exercise.name || exercise.title, `exercise-${index}`);
}

function getExerciseName(exercise = {}) {
    return normalizeText(exercise.name || exercise.title, 'Упражнение');
}

function getSetApproachOrdinal(sets = [], index = 0) {
    let ordinal = 0;
    for (let cursor = 0; cursor <= index; cursor += 1) {
        if (cursor === 0 || sets[cursor]?.continuation !== true) ordinal += 1;
    }
    return Math.max(1, ordinal);
}

function appendExerciseSetChanges(lines, beforeExercise = {}, afterExercise = {}) {
    const beforeSets = Array.isArray(beforeExercise.sets) ? beforeExercise.sets : [];
    const afterSets = Array.isArray(afterExercise.sets) ? afterExercise.sets : [];
    const exerciseName = getExerciseName(afterExercise);
    const total = Math.max(beforeSets.length, afterSets.length);

    for (let index = 0; index < total; index += 1) {
        const before = beforeSets[index];
        const after = afterSets[index];
        const ordinal = getSetApproachOrdinal(afterSets.length ? afterSets : beforeSets, index);
        const target = `подходе ${ordinal} упражнения ${quote(exerciseName, 'Упражнение')}`;
        if (!before && after) {
            appendLine(
                lines,
                after.continuation === true
                    ? `Добавлен дроп-сет в ${target}`
                    : `Добавлен подход в упражнение ${quote(exerciseName, 'Упражнение')}`,
                [normalizeText(after.weight) ? `${normalizeText(after.weight)} кг` : '', normalizeText(after.reps) ? `${normalizeText(after.reps)} повт.` : '']
                    .filter(Boolean)
                    .join(' × ')
            );
            continue;
        }
        if (before && !after) {
            appendLine(
                lines,
                before.continuation === true
                    ? `Удалён дроп-сет из ${target}`
                    : `Удалён подход из упражнения ${quote(exerciseName, 'Упражнение')}`
            );
            continue;
        }
        if (!before || !after) continue;

        const beforeWeight = normalizeText(before.weight);
        const afterWeight = normalizeText(after.weight);
        if (beforeWeight !== afterWeight) {
            appendLine(
                lines,
                `Изменён вес в ${target}`,
                `${beforeWeight || 'не указан'} → ${afterWeight || 'не указан'} кг`
            );
        }
        const beforeReps = normalizeText(before.reps);
        const afterReps = normalizeText(after.reps);
        if (beforeReps !== afterReps) {
            appendLine(
                lines,
                `Изменены повторения в ${target}`,
                `${beforeReps || 'не указаны'} → ${afterReps || 'не указаны'}`
            );
        }
        if (before.isMain !== after.isMain) {
            appendLine(
                lines,
                after.isMain === true
                    ? `Рабочим отмечен подход ${ordinal} упражнения ${quote(exerciseName, 'Упражнение')}`
                    : `Снята отметка рабочего подхода ${ordinal} упражнения ${quote(exerciseName, 'Упражнение')}`
            );
        }
        if (before.continuation !== after.continuation) {
            appendLine(
                lines,
                after.continuation === true
                    ? `Подход ${ordinal} преобразован в дроп-сет`
                    : `Дроп-сет ${ordinal} преобразован в отдельный подход`,
                `Упражнение ${quote(exerciseName, 'Упражнение')}`
            );
        }
    }
}

function appendExerciseChanges(lines, beforeExercises = [], afterExercises = []) {
    const beforeMap = new Map(
        (Array.isArray(beforeExercises) ? beforeExercises : [])
            .map((exercise, index) => [getExerciseKey(exercise, index), exercise])
    );
    const afterMap = new Map(
        (Array.isArray(afterExercises) ? afterExercises : [])
            .map((exercise, index) => [getExerciseKey(exercise, index), exercise])
    );
    beforeMap.forEach((exercise, key) => {
        if (!afterMap.has(key)) {
            appendLine(lines, `Удалено упражнение ${quote(getExerciseName(exercise), 'Упражнение')}`);
            return;
        }
        const nextExercise = afterMap.get(key);
        if (JSON.stringify(exercise) !== JSON.stringify(nextExercise)) {
            const details = [];
            const lineCountBeforeSets = lines.length;
            if (getExerciseName(exercise) !== getExerciseName(nextExercise)) {
                details.push(`Было: ${quote(getExerciseName(exercise), 'Упражнение')}`);
            }
            if (Array.isArray(exercise.sets) || Array.isArray(nextExercise.sets)) {
                const beforeSets = Array.isArray(exercise.sets) ? exercise.sets.length : 0;
                const afterSets = Array.isArray(nextExercise.sets) ? nextExercise.sets.length : 0;
                if (beforeSets !== afterSets) details.push(`Подходы: ${beforeSets} → ${afterSets}`);
                appendExerciseSetChanges(lines, exercise, nextExercise);
            }
            if (normalizeText(exercise.note) !== normalizeText(nextExercise.note)) {
                details.push(normalizeText(nextExercise.note) ? 'изменён комментарий' : 'удалён комментарий');
            }
            if (JSON.stringify(exercise.media || []) !== JSON.stringify(nextExercise.media || [])) {
                details.push(`фото комментария: ${(nextExercise.media || []).length}`);
            }
            if (JSON.stringify(exercise.photo || null) !== JSON.stringify(nextExercise.photo || null)) {
                details.push(normalizeText(nextExercise.photo?.url || nextExercise.photo)
                    ? 'изменено фото упражнения'
                    : 'удалено фото упражнения');
            }
            if (details.length || lines.length === lineCountBeforeSets) {
                appendLine(
                    lines,
                    `Изменено упражнение ${quote(getExerciseName(nextExercise), 'Упражнение')}`,
                    details.join(' · ')
                );
            }
        }
    });
    afterMap.forEach((exercise, key) => {
        if (!beforeMap.has(key)) {
            appendLine(lines, `Добавлено упражнение ${quote(getExerciseName(exercise), 'Упражнение')}`);
        }
    });
}

function buildProgramSummary(record = {}) {
    if (!/(?:^|\/)programs(?:\/|$)/.test(String(record.path || ''))) return null;
    const before = getBaseData(record.baseSnapshot);
    const after = getRecordDataAfter(record);
    const source = record.operation === 'delete' ? before : after;
    const name = normalizeText(source.name || before.name, 'Программа');
    const lines = [];

    if (record.operation === 'set' && record.baseSnapshot?.exists !== true) {
        appendLine(lines, `Создана программа ${quote(name, 'Программа')}`, `Упражнений: ${Array.isArray(after.exercises) ? after.exercises.length : 0}`);
    } else if (record.operation === 'delete') {
        appendLine(lines, `Удалена программа ${quote(name, 'Программа')}`);
    } else {
        if (normalizeText(before.name) && normalizeText(before.name) !== normalizeText(after.name)) {
            appendLine(lines, `Переименована программа ${quote(after.name, 'Программа')}`, `Было: ${quote(before.name, 'Программа')}`);
        }
        if (Array.isArray(record.data?.exercises)) {
            appendExerciseChanges(lines, before.exercises, after.exercises);
        }
        if ('trainingNote' in (record.data || {}) && normalizeText(before.trainingNote) !== normalizeText(after.trainingNote)) {
            appendLine(lines, normalizeText(after.trainingNote)
                ? `Изменён комментарий к программе ${quote(name, 'Программа')}`
                : `Удалён комментарий к программе ${quote(name, 'Программа')}`);
        }
        if ('trainingMedia' in (record.data || {}) && JSON.stringify(before.trainingMedia || []) !== JSON.stringify(after.trainingMedia || [])) {
            appendLine(lines, `Изменены фото комментария к программе ${quote(name, 'Программа')}`, `Фото: ${(after.trainingMedia || []).length}`);
        }
        if ('order' in (record.data || {})) {
            appendLine(lines, `Изменён порядок программы ${quote(name, 'Программа')}`);
        }
    }

    if (!lines.length) appendLine(lines, `Обновлена программа ${quote(name, 'Программа')}`);
    return createActionSummary({
        category: 'program',
        sectionTitle: 'Тренировки',
        exact: record.operation !== 'delete' || record.baseSnapshot?.captured === true,
        lines
    });
}

function getReportMetricMap(report = {}) {
    return new Map(
        (Array.isArray(report.metrics) ? report.metrics : [])
            .map((metric) => [normalizeText(metric?.name), normalizeText(metric?.value)])
            .filter(([name]) => name)
    );
}

function buildReportSummary(record = {}) {
    if (!/(?:^|\/)reports(?:\/|$)/.test(String(record.path || ''))) return null;
    const before = getBaseData(record.baseSnapshot);
    const after = getRecordDataAfter(record);
    const source = record.operation === 'delete' ? before : after;
    const reportDate = formatAnyDate(source.date);
    const reportLabel = reportDate ? ` за ${reportDate}` : '';
    const lines = [];

    if (record.operation === 'set' && record.baseSnapshot?.exists !== true) {
        const metrics = getReportMetricMap(after);
        appendLine(
            lines,
            `Создан отчёт${reportLabel}`,
            [metrics.get('Вес') ? `Вес: ${metrics.get('Вес')} кг` : '', (after.photos || []).length ? `Фото: ${after.photos.length}` : '']
                .filter(Boolean)
                .join(' · ')
        );
    } else if (record.operation === 'delete') {
        appendLine(lines, `Удалён отчёт${reportLabel}`);
    } else {
        if (normalizeText(before.date) !== normalizeText(after.date)) {
            appendLine(lines, 'Изменена дата отчёта', `${formatAnyDate(before.date)} → ${formatAnyDate(after.date)}`);
        }
        const beforeMetrics = getReportMetricMap(before);
        const afterMetrics = getReportMetricMap(after);
        new Set([...beforeMetrics.keys(), ...afterMetrics.keys()]).forEach((metricName) => {
            const previousValue = beforeMetrics.get(metricName) || '';
            const nextValue = afterMetrics.get(metricName) || '';
            if (previousValue === nextValue) return;
            appendLine(
                lines,
                `${nextValue ? 'Изменён' : 'Удалён'} показатель «${metricName}»`,
                nextValue ? `${previousValue || 'не указан'} → ${nextValue}` : `Было: ${previousValue}`
            );
        });
        if (normalizeText(before.comment) !== normalizeText(after.comment)) {
            appendLine(lines, normalizeText(after.comment) ? 'Изменён комментарий к отчёту' : 'Удалён комментарий из отчёта');
        }
        if (JSON.stringify(before.photos || []) !== JSON.stringify(after.photos || [])) {
            appendLine(lines, 'Изменены фотографии отчёта', `Фото: ${(before.photos || []).length} → ${(after.photos || []).length}`);
        }
    }

    if (!lines.length) appendLine(lines, `Обновлён отчёт${reportLabel}`);
    return createActionSummary({
        category: 'report',
        sectionTitle: 'Отчёты',
        date: source.date,
        exact: record.operation !== 'delete' || record.baseSnapshot?.captured === true,
        lines
    });
}

function buildLibrarySummary(record = {}) {
    const path = String(record.path || '');
    const isFood = /(?:^|\/)mealLibraryFoods(?:\/|$)/.test(path);
    const isRecipe = /(?:^|\/)mealLibraryRecipes(?:\/|$)/.test(path);
    if (!isFood && !isRecipe) return null;
    const before = getBaseData(record.baseSnapshot);
    const after = getRecordDataAfter(record);
    const source = record.operation === 'delete' ? before : after;
    const entity = isFood ? 'продукт' : 'рецепт';
    const name = normalizeText(source.name || source.title || before.name || before.title, isFood ? 'Продукт' : 'Рецепт');
    const lines = [];
    if (record.operation === 'set' && record.baseSnapshot?.exists !== true) {
        appendLine(lines, `Создан ${entity} ${quote(name, isFood ? 'Продукт' : 'Рецепт')}`, isFood && normalizeText(after.brand) ? `Бренд: ${normalizeText(after.brand)}` : '');
    } else if (record.operation === 'delete') {
        appendLine(lines, `Удалён ${entity} ${quote(name, isFood ? 'Продукт' : 'Рецепт')}`);
    } else if (
        normalizeText(before.name || before.title)
        && normalizeText(before.name || before.title) !== normalizeText(after.name || after.title)
    ) {
        appendLine(lines, `Переименован ${entity} ${quote(name, isFood ? 'Продукт' : 'Рецепт')}`, `Было: ${quote(before.name || before.title, isFood ? 'Продукт' : 'Рецепт')}`);
    } else {
        const changed = Object.keys(record.data || {})
            .filter((key) => !['updatedAt', 'searchTokens', 'searchText'].includes(key));
        const fieldLabels = {
            name: 'название',
            title: 'название',
            brand: 'бренд',
            barcode: 'штрихкод',
            calories: 'калорийность',
            protein: 'белки',
            fat: 'жиры',
            carbs: 'углеводы',
            baseAmount: 'порция',
            baseUnit: 'единица измерения',
            ingredients: 'ингредиенты',
            comment: 'комментарий',
            photos: 'фотографии'
        };
        const changedLabels = changed
            .map((key) => fieldLabels[key] || '')
            .filter(Boolean);
        appendLine(
            lines,
            `Изменён ${entity} ${quote(name, isFood ? 'Продукт' : 'Рецепт')}`,
            changedLabels.length ? `Изменено: ${Array.from(new Set(changedLabels)).join(', ')}` : ''
        );
    }
    return createActionSummary({
        category: isFood ? 'food' : 'recipe',
        sectionTitle: 'Питание',
        exact: record.operation !== 'delete' || record.baseSnapshot?.captured === true,
        lines
    });
}

function buildClientSummary(record = {}) {
    if (!/(?:^|\/)clients(?:\/|$)/.test(String(record.path || ''))) return null;
    const before = getBaseData(record.baseSnapshot);
    const after = getRecordDataAfter(record);
    const source = record.operation === 'delete' ? before : after;
    const name = normalizeText(source.name || before.name, 'Клиент');
    let line;
    if (record.operation === 'set' && record.baseSnapshot?.exists !== true) {
        line = { title: `Добавлен клиент ${quote(name, 'Клиент')}`, detail: '' };
    } else if (record.operation === 'delete') {
        line = { title: `Удалён клиент ${quote(name, 'Клиент')}`, detail: '' };
    } else if (normalizeText(before.name) !== normalizeText(after.name)) {
        line = { title: `Переименован клиент ${quote(name, 'Клиент')}`, detail: `Было: ${quote(before.name, 'Клиент')}` };
    } else {
        line = { title: `Обновлён доступ клиента ${quote(name, 'Клиент')}`, detail: '' };
    }
    return createActionSummary({
        category: 'client',
        sectionTitle: 'Клиенты',
        exact: record.operation !== 'delete' || record.baseSnapshot?.captured === true,
        lines: [line]
    });
}

function buildSupportSummary(record = {}) {
    if (!/(?:^|\/)supportTickets(?:\/|$)/.test(String(record.path || ''))) return null;
    const data = isObject(record.data) ? record.data : {};
    return createActionSummary({
        category: 'support',
        sectionTitle: 'Поддержка',
        lines: [{
            title: `Отправлено обращение ${quote(data.subject, 'Без темы')}`,
            detail: normalizeText(data.categoryLabel) ? `Категория: ${normalizeText(data.categoryLabel)}` : ''
        }]
    });
}

function buildProfileSummary(record = {}) {
    if (!/(?:^|\/)account\/settings$/.test(String(record.path || ''))) return null;
    const labels = {
        firstName: 'имя',
        lastName: 'фамилия',
        patronymic: 'отчество',
        birthDate: 'дата рождения'
    };
    const fields = Object.keys(record.data || {})
        .filter((key) => labels[key])
        .map((key) => labels[key]);
    return createActionSummary({
        category: 'profile',
        sectionTitle: 'Личный кабинет',
        lines: [{
            title: 'Обновлён профиль',
            detail: fields.length ? `Изменено: ${fields.join(', ')}` : ''
        }]
    });
}

function buildTrainerAccessSummary(record = {}) {
    const context = isObject(record.changeContext) ? record.changeContext : {};
    if (context.category !== 'trainer-access') return null;
    const events = Array.isArray(context.events) ? context.events : [];
    const event = events.at(-1) || {};
    const trainerName = normalizeText(event.trainerName, 'Тренер');
    const clientName = normalizeText(event.clientName, 'Клиент');
    const cycleNames = (Array.isArray(event.cycleNames) ? event.cycleNames : [])
        .map((name) => normalizeText(name))
        .filter(Boolean);
    let title = 'Изменены права доступа тренера';
    let detail = '';

    if (event.type === 'invite-created') {
        title = `Отправлено приглашение клиенту ${quote(clientName, 'Клиент')}`;
        detail = `Тренер: ${trainerName}`;
    } else if (event.type === 'invite-accepted') {
        title = `Принято приглашение тренера ${quote(trainerName, 'Тренер')}`;
    } else if (event.type === 'invite-rejected') {
        title = `Отклонено приглашение тренера ${quote(trainerName, 'Тренер')}`;
    } else if (event.type === 'access-updated') {
        title = `Изменены права тренера ${quote(trainerName, 'Тренер')}`;
        detail = event.fullCycleAccess === true
            ? 'Открыт доступ ко всем циклам'
            : cycleNames.length
                ? `Доступные циклы: ${cycleNames.join(', ')}`
                : 'Доступ к циклам закрыт';
    } else if (event.type === 'trainer-disconnected') {
        title = `Разорвана связь с тренером ${quote(trainerName, 'Тренер')}`;
    }

    return createActionSummary({
        category: 'trainer-access',
        sectionTitle: 'Клиенты и доступ',
        exact: true,
        lines: [{ title, detail }]
    });
}

function buildCycleContextSummary(record = {}) {
    const context = isObject(record.changeContext) ? record.changeContext : {};
    if (context.category !== 'cycle') return null;
    const event = (Array.isArray(context.events) ? context.events : []).at(-1) || {};
    if (event.type !== 'cycle-created') return null;
    const cycleName = normalizeText(event.cycleName, 'Цикл');
    return createActionSummary({
        category: 'cycle',
        sectionTitle: 'Тренировки',
        exact: true,
        lines: [{
            title: `Создан цикл ${quote(cycleName, 'Цикл')}`,
            detail: ''
        }]
    });
}

function getMealGoalDetail(config = {}) {
    if (!isObject(config)) return '';
    const parts = [];
    const baseCalories = formatNumber(config.baseGoal?.calories);
    if (baseCalories) parts.push(`Рацион: ${baseCalories} ккал`);
    const activeKcal = formatNumber(config.activityTargets?.activeKcal);
    const steps = formatNumber(config.activityTargets?.steps);
    if (activeKcal) parts.push(`Активные ккал: ${activeKcal}`);
    if (steps) parts.push(`Шаги: ${steps}`);
    if (Array.isArray(config.weekdayPresets)) {
        parts.push(`Целей по дням: ${config.weekdayPresets.length}`);
    }
    if (config.intervalPreset) parts.push('Настроено чередование');
    return parts.join(' · ');
}

function buildCycleSummary(record = {}) {
    const path = String(record.path || '');
    if (!/(?:^|\/)cycles\/[^/]+$/.test(path)) return null;
    const data = isObject(record.data) ? record.data : {};
    const before = getBaseData(record.baseSnapshot);
    const after = getRecordDataAfter(record);
    if ('mealGoalConfig' in data) {
        const removed = isDeleteTransform(data.mealGoalConfig);
        const goalPatch = isObject(data.mealGoalConfig) ? data.mealGoalConfig : {};
        const title = removed
            ? 'Удалены цели питания и активности'
            : Object.prototype.hasOwnProperty.call(goalPatch, 'activityTargets')
                ? 'Изменена цель активности'
                : Object.prototype.hasOwnProperty.call(goalPatch, 'baseGoal')
                    ? 'Изменена ежедневная цель питания'
                    : Object.prototype.hasOwnProperty.call(goalPatch, 'weekdayPresets')
                        ? 'Изменены цели питания по дням'
                        : Object.prototype.hasOwnProperty.call(goalPatch, 'intervalPreset')
                            ? 'Изменено чередование целей питания'
                            : 'Изменены цели питания';
        return createActionSummary({
            category: 'meal-goal',
            sectionTitle: 'Цели',
            lines: [{
                title,
                detail: removed ? '' : getMealGoalDetail(after.mealGoalConfig)
            }]
        });
    }
    const source = record.operation === 'delete' ? before : after;
    const name = normalizeText(source.name || before.name, 'Цикл');
    let line;
    if (record.operation === 'set' && record.baseSnapshot?.exists !== true) {
        line = {
            title: `Создан цикл ${quote(name, 'Цикл')}`,
            detail: formatAnyDate(source.startDateString || source.startDate)
                ? `Начало: ${formatAnyDate(source.startDateString || source.startDate)}`
                : ''
        };
    } else if (record.operation === 'delete') {
        line = { title: `Удалён цикл ${quote(name, 'Цикл')}`, detail: '' };
    } else if (normalizeText(before.name) !== normalizeText(after.name)) {
        line = { title: `Переименован цикл ${quote(name, 'Цикл')}`, detail: `Было: ${quote(before.name, 'Цикл')}` };
    } else {
        const changedFields = Object.keys(data).filter((key) => !['updatedAt', 'supplementIntake'].includes(key));
        line = {
            title: `Обновлён цикл ${quote(name, 'Цикл')}`,
            detail: changedFields.length ? `Изменено полей: ${changedFields.length}` : ''
        };
    }
    return createActionSummary({
        category: 'cycle',
        sectionTitle: 'Тренировки',
        exact: record.operation !== 'delete' || record.baseSnapshot?.captured === true,
        lines: [line]
    });
}

function buildGenericSummary(record = {}) {
    const operation = String(record.operation || 'set');
    const changedFields = Object.keys(isObject(record.data) ? record.data : {})
        .filter((key) => !['updatedAt', 'createdAt'].includes(key));
    const action = operation === 'delete'
        ? 'Удалены данные'
        : operation === 'batch'
            ? 'Сохранены связанные изменения'
            : 'Сохранены изменения';
    return createActionSummary({
        category: 'data',
        sectionTitle: 'Данные',
        exact: false,
        lines: [{
            title: action,
            detail: changedFields.length ? `Изменено полей: ${changedFields.length}` : ''
        }]
    });
}

function buildHealthDailySummary(record = {}) {
    const date = HEALTH_DAILY_PATH_PATTERN.exec(String(record.path || ''))?.[1] || '';
    if (!date) return null;

    const data = isObject(record.data) ? record.data : {};
    const lines = [
        {
            title: 'Активность введена вручную',
            detail: date ? `За ${formatMealDate(date)}` : ''
        },
        {
            title: 'Базовый расход',
            detail: `${formatNumber(data.restingKcal || 0)} ккал`
        },
        {
            title: 'Активные калории',
            detail: `${formatNumber(data.activeKcal || 0)} ккал`
        },
        {
            title: 'Шаги',
            detail: formatNumber(data.steps || 0)
        }
    ];

    return createActionSummary({
        category: 'health',
        sectionTitle: 'Активность',
        exact: true,
        date,
        lines
    });
}

export function buildDurableMutationChangeSummary(record = {}) {
    const path = String(record.path || '');
    const accessSummary = buildTrainerAccessSummary(record);
    if (accessSummary) return accessSummary;
    const cycleContextSummary = buildCycleContextSummary(record);
    if (cycleContextSummary) return cycleContextSummary;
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
    const healthSummary = buildHealthDailySummary(record);
    if (healthSummary) return healthSummary;
    return buildJournalSummary(record)
        || buildReportSummary(record)
        || buildProgramSummary(record)
        || buildLibrarySummary(record)
        || buildSupportSummary(record)
        || buildClientSummary(record)
        || buildProfileSummary(record)
        || buildCycleSummary(record)
        || buildGenericSummary(record);
}
