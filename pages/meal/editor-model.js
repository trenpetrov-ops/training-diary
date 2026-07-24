export const FOOD_NUTRITION_BASIS_OPTIONS = ['г', 'мл', 'порция'];
export const FOOD_PORTION_MEASURE_OPTIONS = ['г', 'мл'];
export const FOOD_LOCKED_PORTION_AMOUNT = 100;

export function normalizeFoodPortionUnit(unit) {
    return String(unit || '').trim() === 'мл' ? 'мл' : 'г';
}

export function resolveFoodNutritionBasis(food) {
    const savedBasis = String(food?.nutritionBasis || '').trim();
    if (FOOD_NUTRITION_BASIS_OPTIONS.includes(savedBasis)) return savedBasis;

    const baseUnit = String(food?.baseUnit || '').trim();
    if (baseUnit === 'мл') return 'мл';
    if (baseUnit === 'г') return 'г';
    return 'порция';
}

export function buildFoodNutritionPayload(selectedBasis, portionValue, portionMeasureUnit) {
    const nutritionBasis = FOOD_NUTRITION_BASIS_OPTIONS.includes(selectedBasis) ? selectedBasis : 'г';
    const baseUnit = nutritionBasis === 'порция'
        ? normalizeFoodPortionUnit(portionMeasureUnit)
        : (nutritionBasis === 'мл' ? 'мл' : 'г');
    const baseAmount = nutritionBasis === 'порция'
        ? Number(portionValue || 0)
        : FOOD_LOCKED_PORTION_AMOUNT;

    return {
        nutritionBasis,
        portionSizeUnit: baseUnit,
        baseUnit,
        baseAmount,
        defaultAmount: baseAmount
    };
}
