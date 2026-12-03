import { describe, expect, it } from 'vitest';
import {
    buildMealBarcodeSummaryMarkup,
    getGlobalBarcodeCatalogId,
    normalizeMealBarcode
} from '../../pages/meal/barcode-view.js';
import {
    buildFoodNutritionPayload,
    resolveFoodNutritionBasis
} from '../../pages/meal/editor-model.js';
import {
    getMealGoalProgress,
    resolveMealIntervalGoal,
    resolveMealWeekdayGoal
} from '../../pages/meal/goal-model.js';
import {
    buildMealSearchTokens,
    mealSearchTextMatchesQuery
} from '../../pages/meal/search-query.js';
import {
    buildMealHistoryFoodPreview,
    collectMealHistoryEntries
} from '../../pages/meal/search-history-model.js';
import {
    getMealSummaryMonthDays,
    parseMealSummaryMonthKey
} from '../../pages/meal/summary-date.js';
import {
    sortMealSearchFoods,
    sortMealSearchRecipes
} from '../../pages/meal/search-sort.js';

describe('meal feature modules', () => {
    it('normalizes and renders a barcode without executable markup', () => {
        expect(normalizeMealBarcode(' 8-85001 727055 ')).toBe('885001727055');
        expect(getGlobalBarcodeCatalogId('885001727055')).toBe('barcode_885001727055');
        expect(buildMealBarcodeSummaryMarkup('885001727055')).toContain('885001');
    });

    it('matches search by words and prefixes', () => {
        expect(mealSearchTextMatchesQuery('Scitec Nutrition 100% Casein', 'case')).toBe(true);
        expect(mealSearchTextMatchesQuery('Scitec Nutrition 100% Casein', 'nutrition cas')).toBe(true);
        expect(mealSearchTextMatchesQuery('Scitec Nutrition 100% Casein', 'whey')).toBe(false);
        expect(buildMealSearchTokens('Казеин шоколад')).toContain('казеин');
    });

    it('keeps the latest amount for meal history', () => {
        const docs = [
            {
                id: '2026-07-20',
                data: () => ({ meal1: [{ foodId: 'rice', grams: 100, addedAt: 10 }] })
            },
            {
                id: '2026-07-21',
                data: () => ({ meal1: [{ foodId: 'rice', grams: 70, addedAt: 20 }] })
            }
        ];
        const result = collectMealHistoryEntries(docs, data => Object.keys(data));

        expect(result.foodLast.get('rice')).toBe(20);
        expect(result.foodLastItem.get('rice')?.grams).toBe(70);
    });

    it('keeps the exact meal snapshot when a same-id library product differs', () => {
        const preview = buildMealHistoryFoodPreview(
            'same-id',
            {
                name: 'Чужие семечки из библиотеки',
                protein: 99,
                source: 'globalCatalogImport',
                globalCatalogSourceId: 'global-husband'
            },
            {
                foodId: 'same-id',
                name: 'Свои семечки',
                description: '',
                grams: 35,
                baseAmount: 100,
                baseUnit: 'г',
                protein: 20,
                fat: 50,
                carbs: 10,
                calories: 600,
                source: 'user',
                foodLibraryOwnerUid: 'wife-uid',
                foodLibraryContextKey: 'userLib:wife-uid'
            },
            123
        );

        expect(preview).toMatchObject({
            id: 'same-id',
            name: 'Свои семечки',
            protein: 20,
            defaultAmount: 35,
            source: 'user',
            libraryOwnerUid: 'wife-uid',
            libraryContextKey: 'userLib:wife-uid',
            lastUsedAt: 123
        });
        expect(preview.globalCatalogSourceId).toBe('');
    });

    it('sorts product and recipe search independently from page state', () => {
        const foods = sortMealSearchFoods([
            { name: 'Рис', usageCount: 2 },
            { name: 'Казеин', usageCount: 5 }
        ], { tab: 'products', sort: 'popular' });
        const recipes = sortMealSearchRecipes([
            { title: 'Омлет' },
            { title: 'Блины' }
        ], { tab: 'recipes', sort: 'az' });

        expect(foods[0].name).toBe('Казеин');
        expect(recipes.map(item => item.title)).toEqual(['Блины', 'Омлет']);
    });

    it('resolves daily goal models without page state', () => {
        const weekdayGoal = resolveMealWeekdayGoal([
            { days: [3], goal: { calories: 2400, protein: 180 } }
        ], '2026-07-22');
        expect(weekdayGoal).toMatchObject({ calories: 2400, protein: 180 });

        const intervalGoal = resolveMealIntervalGoal({
            startDate: '2026-07-20',
            periods: [
                { days: 2, goal: { calories: 2000 } },
                { days: 1, goal: { calories: 2500 } }
            ]
        }, '2026-07-22');
        expect(intervalGoal?.calories).toBe(2500);
        expect(getMealGoalProgress(700, 1000)).toMatchObject({
            remaining: 300,
            percent: 70
        });
    });

    it('builds summary month dates without relying on the page DOM', () => {
        const month = parseMealSummaryMonthKey('2026-02');
        expect(month?.getFullYear()).toBe(2026);
        expect(getMealSummaryMonthDays(month)).toHaveLength(28);
        expect(getMealSummaryMonthDays(month)[0]).toBe('2026-02-01');
    });

    it('builds editor nutrition bases consistently', () => {
        expect(resolveFoodNutritionBasis({ baseUnit: 'мл' })).toBe('мл');
        expect(buildFoodNutritionPayload('порция', 45, 'г')).toEqual({
            nutritionBasis: 'порция',
            portionSizeUnit: 'г',
            baseUnit: 'г',
            baseAmount: 45,
            defaultAmount: 45
        });
    });
});
