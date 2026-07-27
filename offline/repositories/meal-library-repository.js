import { deleteDoc, doc, setDoc, updateDoc } from '../firestore-ops.js';
import { isNetworkOffline } from '../network-status.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';

function rejectGlobalOffline() {
    if (!isNetworkOffline()) return null;
    const error = new Error('meal_global_catalog_online_only');
    error.code = 'offline/global-catalog';
    return Promise.reject(error);
}

function schedulePrivateLibraryMutation(reference, operation, data = null, options = {}) {
    return scheduleDurableFirestoreMutation({
        key: `firestore:${reference.path}`,
        firestore: reference.firestore,
        operation,
        path: reference.path,
        data,
        reconcileMode: options.reconcileMode,
        onError: (error) => {
            console.error(`[meal-library-${operation}] failed:`, error);
        }
    });
}

export function createMealLibraryFood(foodsCollection, payload) {
    if (!foodsCollection) return Promise.reject(new Error('meal_library_foods_missing'));
    const foodRef = doc(foodsCollection);
    return schedulePrivateLibraryMutation(foodRef, 'set', { ...payload }, {
        reconcileMode: 'create-if-absent'
    })
        .then(() => foodRef);
}

export function updateMealLibraryFood(foodRef, patch) {
    if (!foodRef) return Promise.reject(new Error('meal_food_ref_missing'));
    return schedulePrivateLibraryMutation(foodRef, 'update', { ...(patch || {}) })
        .then(() => undefined);
}

export function deleteMealLibraryFood(foodRef) {
    if (!foodRef) return Promise.reject(new Error('meal_food_ref_missing'));
    return schedulePrivateLibraryMutation(foodRef, 'delete')
        .then(() => undefined);
}

export function createMealLibraryRecipe(recipesCollection, payload) {
    if (!recipesCollection) return Promise.reject(new Error('meal_library_recipes_missing'));
    const recipeRef = doc(recipesCollection);
    return schedulePrivateLibraryMutation(recipeRef, 'set', { ...payload }, {
        reconcileMode: 'create-if-absent'
    })
        .then(() => recipeRef);
}

export function updateMealLibraryRecipe(recipeRef, patch) {
    if (!recipeRef) return Promise.reject(new Error('meal_recipe_ref_missing'));
    return schedulePrivateLibraryMutation(recipeRef, 'update', { ...(patch || {}) })
        .then(() => undefined);
}

export function deleteMealLibraryRecipe(recipeRef) {
    if (!recipeRef) return Promise.reject(new Error('meal_recipe_ref_missing'));
    return schedulePrivateLibraryMutation(recipeRef, 'delete')
        .then(() => undefined);
}

export function setGlobalMealFoodRecord(globalCollection, recordId, payload, options = { merge: true }) {
    if (!globalCollection || !recordId) return Promise.reject(new Error('meal_global_food_ref_missing'));
    const offlineError = rejectGlobalOffline();
    if (offlineError) return offlineError;
    return setDoc(doc(globalCollection, recordId), { ...(payload || {}) }, options);
}

export function updateGlobalMealFoodRecord(globalCollection, recordId, patch) {
    if (!globalCollection || !recordId) return Promise.reject(new Error('meal_global_food_ref_missing'));
    const offlineError = rejectGlobalOffline();
    if (offlineError) return offlineError;
    return updateDoc(doc(globalCollection, recordId), { ...(patch || {}) });
}

export function deleteGlobalMealFoodRecord(globalCollection, recordId) {
    if (!globalCollection || !recordId) return Promise.reject(new Error('meal_global_food_ref_missing'));
    const offlineError = rejectGlobalOffline();
    if (offlineError) return offlineError;
    return deleteDoc(doc(globalCollection, recordId));
}
