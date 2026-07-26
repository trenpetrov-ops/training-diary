import { describe, expect, it } from 'vitest';

import serverMealSearchIndex from '../../functions/meal-search-index.js';
import {
    MEAL_SEARCH_INDEX_VERSION as CLIENT_SEARCH_INDEX_VERSION,
    buildMealSearchTokens as buildClientSearchTokens
} from '../../pages/meal/search-query.js';

const {
    MEAL_SEARCH_INDEX_VERSION: SERVER_SEARCH_INDEX_VERSION,
    buildGlobalFoodSearchIndexPatch,
    buildMealSearchTokens: buildServerSearchTokens
} = serverMealSearchIndex;

describe('global food search index migration', () => {
    it('keeps the client and server token contracts identical', () => {
        const fixtures = [
            'Scitec Nutrition 100% Casein Chocolate',
            'Ёжевика и йогурт',
            'Rice-cake peanut butter 885001727055',
            'Протеин изолят ваниль'
        ];

        expect(SERVER_SEARCH_INDEX_VERSION).toBe(CLIENT_SEARCH_INDEX_VERSION);
        fixtures.forEach((value) => {
            expect(buildServerSearchTokens(value)).toEqual(buildClientSearchTokens(value));
        });
    });

    it('adds only search fields to a legacy global product', () => {
        const patch = buildGlobalFoodSearchIndexPatch({
            name: 'Scitec Nutrition 100% Casein',
            description: 'Chocolate',
            barcode: '12345678',
            createdByUid: 'owner-1',
            calories: 159
        });

        expect(patch.nameLower).toBe('scitec nutrition 100% casein');
        expect(patch.searchTokens).toEqual(expect.arrayContaining([
            'scitec',
            'casein',
            'chocolate',
            '12345678'
        ]));
        expect(patch.searchTokensVersion).toBe(CLIENT_SEARCH_INDEX_VERSION);
        expect(Object.keys(patch).sort()).toEqual([
            'nameLower',
            'searchTokens',
            'searchTokensVersion'
        ]);
    });

    it('does not rewrite an already current index', () => {
        const food = {
            name: 'Казеин шоколад',
            description: 'Scitec',
            barcode: '12345678'
        };
        const searchTokens = buildClientSearchTokens([
            food.name,
            food.description,
            food.barcode
        ].join(' '));

        expect(buildGlobalFoodSearchIndexPatch({
            ...food,
            nameLower: 'казеин шоколад',
            searchTokens: [...searchTokens].reverse(),
            searchTokensVersion: CLIENT_SEARCH_INDEX_VERSION
        })).toEqual({});
    });
});
