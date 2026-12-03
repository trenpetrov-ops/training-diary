import { deleteField, doc } from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';
export const MEAL_NOTES_FIELD = 'mealNotes';

export function cloneMealItemsArray(items = []) {
    return (Array.isArray(items) ? items : []).map((item) => ({ ...item }));
}

function normalizeMealNotesMap(notes = {}) {
    const normalized = {};
    Object.keys(notes || {}).forEach((mealId) => {
        if (!/^meal\d+$/.test(mealId)) return;
        const note = String(notes[mealId] ?? '')
            .replace(/\s+/g, ' ')
            .trim();
        if (!note) return;
        normalized[mealId] = note;
    });
    return normalized;
}

export function normalizeMealsDataSnapshot(mealsData = {}, options = {}) {
    const preserveEmptyMealIds = new Set(
        (Array.isArray(options?.preserveEmptyMealIds) ? options.preserveEmptyMealIds : [])
            .map((mealId) => String(mealId || '').trim())
            .filter(Boolean)
    );

    const normalized = {};
    Object.keys(mealsData || {}).forEach((mealId) => {
        if (!/^meal\d+$/.test(mealId)) return;
        const items = cloneMealItemsArray(mealsData[mealId]);
        if (items.length > 0 || preserveEmptyMealIds.has(mealId)) {
            normalized[mealId] = items;
        }
    });

    const normalizedNotes = normalizeMealNotesMap(mealsData?.[MEAL_NOTES_FIELD]);
    if (Object.keys(normalizedNotes).length > 0) {
        normalized[MEAL_NOTES_FIELD] = normalizedNotes;
    }
    return normalized;
}

function hasAnyMealField(data = {}) {
    return Object.keys(data).some((key) => /^meal\d+$/.test(key) && Array.isArray(data[key]));
}

function hasAnyMealNotes(data = {}) {
    const notes = data?.[MEAL_NOTES_FIELD];
    return !!notes && typeof notes === 'object' && !Array.isArray(notes) && Object.keys(notes).length > 0;
}

export function hasAnyFoodInMealsSnapshot(data = {}) {
    return Object.keys(data).some(
        (key) => /^meal\d+$/.test(key) && Array.isArray(data[key]) && data[key].length > 0
    );
}

export function saveMealsDataDocument(cycleRef, dateStr, mealsData, options = {}) {
    if (!cycleRef || !dateStr) return Promise.resolve();

    const snapshot = normalizeMealsDataSnapshot(mealsData, options);
    const mealRef = doc(cycleRef, 'meals', dateStr);
    const hasContent = hasAnyMealField(snapshot) || hasAnyMealNotes(snapshot);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${mealRef.path}`,
        firestore: cycleRef.firestore,
        operation: hasContent ? 'set' : 'delete',
        path: mealRef.path,
        data: hasContent ? snapshot : null,
        reconcileMode: hasContent ? 'three-way' : 'merge-delete',
        onError: (error) => {
            console.error('[meal-save-document] failed:', error);
        }
    }).then(() => undefined);
}

export function queueMealsDataSave(cycleRef, dateStr, mealsData, options = {}) {
    if (!cycleRef || !dateStr) return Promise.resolve({ skipped: 'missing-target' });

    const snapshot = normalizeMealsDataSnapshot(mealsData, options);
    const delayMs = Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 420;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const errorMessage = options.errorMessage || 'Не удалось сохранить изменения в питании';

    const mealRef = doc(cycleRef, 'meals', dateStr);
    const hasContent = hasAnyMealField(snapshot) || hasAnyMealNotes(snapshot);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${mealRef.path}`,
        firestore: cycleRef.firestore,
        operation: hasContent ? 'set' : 'delete',
        path: mealRef.path,
        data: hasContent ? snapshot : null,
        reconcileMode: hasContent ? 'three-way' : 'merge-delete',
        delayMs,
        deferActionHistory: options.deferActionHistory === true
    }).catch((error) => {
        console.error('[meal-save] failed:', error);
        onError?.(error, errorMessage);
        if (options.propagateError === true) throw error;
        return { failed: true, error };
    });
}

export function updateMealsDataDocument(cycleRef, dateStr, patch, options = {}) {
    if (!cycleRef || !dateStr) return Promise.resolve();

    const normalizedPatch = { ...(patch || {}) };
    const cleanupEmptyMealIds = Array.isArray(options?.cleanupEmptyMealIds)
        ? options.cleanupEmptyMealIds
        : [];

    cleanupEmptyMealIds.forEach((mealId) => {
        const key = String(mealId || '').trim();
        if (!key || normalizedPatch[key] !== undefined) return;
        normalizedPatch[key] = deleteField();
    });

    const mealRef = doc(cycleRef, 'meals', dateStr);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${mealRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'update',
        path: mealRef.path,
        data: normalizedPatch,
        onError: (error) => {
            console.error('[meal-update-document] failed:', error);
        }
    }).then(() => undefined);
}

export function saveMealGoalConfigPatch(cycleRef, patch) {
    if (!cycleRef) return Promise.resolve();
    return scheduleDurableFirestoreMutation({
        key: `firestore:${cycleRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'set',
        path: cycleRef.path,
        data: {
            mealGoalConfig: { ...(patch || {}) }
        },
        merge: true,
        onError: (error) => {
            console.error('[meal-goal-save] failed:', error);
        }
    }).then(() => undefined);
}

export function clearMealGoalConfig(cycleRef) {
    if (!cycleRef) return Promise.resolve();
    return scheduleDurableFirestoreMutation({
        key: `firestore:${cycleRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'update',
        path: cycleRef.path,
        data: {
            mealGoalConfig: deleteField()
        },
        onError: (error) => {
            console.error('[meal-goal-clear] failed:', error);
        }
    }).then(() => undefined);
}
