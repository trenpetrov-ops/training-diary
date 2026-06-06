import { deleteDoc, doc, setDoc, updateDoc } from '../firestore-ops.js';
import { isNetworkOffline } from '../network-status.js';

function rejectGlobalOffline() {
    if (!isNetworkOffline()) return null;
    const error = new Error('meal_global_catalog_online_only');
    error.code = 'offline/global-catalog';
    return Promise.reject(error);
}

export function createMealLibraryFood(foodsCollection, payload) {
    if (!foodsCollection) return Promise.reject(new Error('meal_library_foods_missing'));
    const foodRef = doc(foodsCollection);
    void setDoc(foodRef, { ...payload }).catch((error) => {
        console.error('[meal-library-food-create] failed:', error);
    });
    return Promise.resolve(foodRef);
}

export function updateMealLibraryFood(foodRef, patch) {
    if (!foodRef) return Promise.reject(new Error('meal_food_ref_missing'));
    void updateDoc(foodRef, { ...(patch || {}) }).catch((error) => {
        console.error('[meal-library-food-update] failed:', error);
    });
    return Promise.resolve();
}

export function deleteMealLibraryFood(foodRef) {
    if (!foodRef) return Promise.reject(new Error('meal_food_ref_missing'));
    void deleteDoc(foodRef).catch((error) => {
        console.error('[meal-library-food-delete] failed:', error);
    });
    return Promise.resolve();
}

export function createMealLibraryRecipe(recipesCollection, payload) {
    if (!recipesCollection) return Promise.reject(new Error('meal_library_recipes_missing'));
    const recipeRef = doc(recipesCollection);
    void setDoc(recipeRef, { ...payload }).catch((error) => {
        console.error('[meal-library-recipe-create] failed:', error);
    });
    return Promise.resolve(recipeRef);
}

export function updateMealLibraryRecipe(recipeRef, patch) {
    if (!recipeRef) return Promise.reject(new Error('meal_recipe_ref_missing'));
    void updateDoc(recipeRef, { ...(patch || {}) }).catch((error) => {
        console.error('[meal-library-recipe-update] failed:', error);
    });
    return Promise.resolve();
}

export function deleteMealLibraryRecipe(recipeRef) {
    if (!recipeRef) return Promise.reject(new Error('meal_recipe_ref_missing'));
    void deleteDoc(recipeRef).catch((error) => {
        console.error('[meal-library-recipe-delete] failed:', error);
    });
    return Promise.resolve();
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
