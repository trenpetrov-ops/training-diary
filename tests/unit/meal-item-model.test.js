import { describe, expect, it } from 'vitest';
import {
    buildCanonicalMealFoodItem,
    findMealItemIndex,
    getCompleteMealItemFoodSnapshot
} from '../../pages/meal/meal-item-model.js';

describe('meal item model', () => {
    it('finds the opened item by stable id after its list index changes', () => {
        const items = [
            { id: 'new-first', foodId: 'apple', grams: 80 },
            { id: 'opened', foodId: 'rice', grams: 180 }
        ];

        expect(findMealItemIndex(items, {
            itemId: 'opened',
            fallbackIndex: 0,
            snapshot: items[1]
        })).toBe(1);
    });

    it('matches one legacy item by snapshot and rejects ambiguous duplicates', () => {
        const legacy = { foodId: 'rice', name: 'Rice', grams: 180, baseAmount: 100 };
        expect(findMealItemIndex([legacy], { snapshot: legacy })).toBe(0);
        expect(findMealItemIndex([legacy, { ...legacy }], { snapshot: legacy })).toBe(-1);
    });

    it('backfills a legacy item with stable id and complete nutrition without changing its amount', () => {
        const result = buildCanonicalMealFoodItem(
            { foodId: 'rice', grams: 180, name: 'Rice' },
            {
                id: 'rice',
                name: 'Rice',
                description: 'White rice',
                baseAmount: 100,
                baseUnit: 'g',
                protein: 2.7,
                fat: 0.3,
                carbs: 28,
                calories: 130,
                libraryOwnerUid: 'wife',
                libraryContextKey: 'userLib:wife'
            },
            180,
            { createId: () => 'generated-item-id' }
        );

        expect(result).toMatchObject({
            id: 'generated-item-id',
            foodId: 'rice',
            grams: 180,
            baseAmount: 100,
            baseUnit: 'g',
            protein: 2.7,
            calories: 130,
            foodLibraryOwnerUid: 'wife',
            foodLibraryContextKey: 'userLib:wife'
        });
    });

    it('does not treat a partial legacy nutrition snapshot as complete', () => {
        expect(getCompleteMealItemFoodSnapshot({
            name: 'Rice',
            baseAmount: 100,
            baseUnit: 'g'
        })).toBeNull();
    });
});
