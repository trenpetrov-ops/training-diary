import { describe, expect, it } from 'vitest';

import {
    buildDurableMutationReview,
    collectMealSyncReviewTargets,
    mealSyncReviewTargetMatches
} from '../../offline/sync-review-model.js';

const mealPath = 'artifacts/app/users/user-1/cycles/cycle-1/meals/2026-08-11';

function chicken(grams, overrides = {}) {
    return {
        id: 'chicken-row-1',
        foodId: 'chicken',
        name: 'Куриная грудка',
        grams,
        baseUnit: 'г',
        ...overrides
    };
}

describe('sync review model', () => {
    it('links an old single-item meal record to its exact day, meal and product', () => {
        const review = buildDurableMutationReview({
            key: 'firestore:meal-day',
            path: mealPath,
            operation: 'set',
            data: { meal1: [chicken(200)] },
            baseSnapshot: { captured: false, exists: false, data: null }
        }, {
            serverSnapshot: {
                known: true,
                exists: true,
                data: { meal1: [chicken(300)] },
                source: 'server',
                checkedAt: 1000
            }
        });

        expect(review).toMatchObject({
            category: 'meal',
            date: '2026-08-11',
            dateLabel: '11.08.2026',
            cycleId: 'cycle-1',
            baseKnown: false,
            serverKnown: true,
            serverSource: 'server'
        });
        expect(review.target).toMatchObject({
            queueKey: 'firestore:meal-day',
            mealId: 'meal1',
            itemId: 'chicken-row-1',
            exact: true,
            name: 'Куриная грудка',
            device: { label: '200 г' },
            server: { label: '300 г' }
        });
    });

    it('shows before, device and server values for a captured weight change', () => {
        const review = buildDurableMutationReview({
            key: 'weight-change',
            path: mealPath,
            operation: 'set',
            data: { meal1: [chicken(300)] },
            baseSnapshot: {
                captured: true,
                exists: true,
                data: { meal1: [chicken(200)] }
            }
        }, {
            serverSnapshot: {
                known: true,
                exists: true,
                data: { meal1: [chicken(250)] },
                source: 'server'
            }
        });

        expect(review.targets).toHaveLength(1);
        expect(review.target).toMatchObject({
            changeType: 'changed',
            before: { label: '200 г' },
            device: { label: '300 г' },
            server: { label: '250 г' }
        });
    });

    it('does not put product warnings on ambiguous legacy full-day snapshots', () => {
        const review = buildDurableMutationReview({
            key: 'legacy-day',
            path: mealPath,
            operation: 'set',
            data: {
                meal1: [chicken(200), {
                    id: 'rice-row-1',
                    foodId: 'rice',
                    name: 'Рис',
                    grams: 100,
                    baseUnit: 'г'
                }]
            },
            baseSnapshot: { captured: false, exists: false, data: null }
        });

        expect(review.targets).toHaveLength(2);
        expect(review.targets.every((target) => target.exact === false)).toBe(true);
        expect(collectMealSyncReviewTargets([{
            status: 'quarantined',
            review
        }])).toEqual([]);
    });

    it('matches a warning by stable item id instead of the current array position', () => {
        const target = {
            exact: true,
            date: '2026-08-11',
            cycleId: 'cycle-1',
            mealId: 'meal1',
            itemIndex: 0,
            itemId: 'chicken-row-1',
            foodId: 'chicken',
            name: 'Куриная грудка'
        };

        expect(mealSyncReviewTargetMatches(target, {
            date: '2026-08-11',
            cycleId: 'cycle-1',
            mealId: 'meal1',
            index: 4,
            item: chicken(250)
        })).toBe(true);
        expect(mealSyncReviewTargetMatches(target, {
            date: '2026-08-12',
            cycleId: 'cycle-1',
            mealId: 'meal1',
            index: 4,
            item: chicken(250)
        })).toBe(false);
    });

    it('parses a trainer client meal path without losing the client scope', () => {
        const review = buildDurableMutationReview({
            key: 'client-meal',
            path: 'artifacts/app/users/trainer/clients/client-7/cycles/cycle-8/meals/2026-08-11',
            operation: 'set',
            data: { meal2: [chicken(180)] },
            baseSnapshot: { captured: false, exists: false, data: null }
        });

        expect(review.target).toMatchObject({
            clientId: 'client-7',
            cycleId: 'cycle-8',
            mealId: 'meal2',
            date: '2026-08-11'
        });
    });
});
