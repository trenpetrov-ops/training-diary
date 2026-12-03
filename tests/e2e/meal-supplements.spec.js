import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    getE2eAppPath,
    getE2eUserPath,
    openBottomNavPage,
    provisionE2eAccount,
    readE2eDocument,
    writeE2eDocument
} from './support/emulator-fixture.js';

let account;

test.beforeEach(async ({ page }, testInfo) => {
    account = await provisionE2eAccount(testInfo, {
        seedSameNameFoods: testInfo.title.includes('same-name personal product'),
        seedLegacyMealFood: testInfo.title.includes('legacy personal product'),
        seedMealMove: testInfo.title.includes('offline meal move')
    });
    if (testInfo.title.includes('offline manual activity')) {
        await writeE2eDocument(
            getE2eUserPath(account.uid, `healthDaily/${account.reportDate}`),
            {
                date: account.reportDate,
                steps: 7000,
                activeKcal: 500,
                restingKcal: 1700,
                totalBurned: 2200,
                exerciseMinutes: 30,
                distanceKm: 5,
                heartRateAvg: 110,
                standHours: 10,
                source: 'apple_shortcuts',
                importSchemaVersion: 2,
                importRequestId: 'initial-import',
                importStartedAt: Date.now() - 60_000,
                importedAt: new Date(),
                updatedAt: new Date()
            }
        );
    }
    await enterOwnMode(page, account);
});

async function openMealProductSearch(page) {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();
    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();
}

function getProductSearchCard(page, foodId) {
    return page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-food-id="${foodId}"]`
    );
}

function getMealItemsByName(page, name) {
    return page.locator('#meal1-list .food-swipe--meal-item').filter({ hasText: name });
}

async function readCurrentMealDocument(page) {
    const selectedDate = await page.evaluate(() => String(window.state?.selectedDate || ''));
    return readE2eDocument(getE2eUserPath(
        account.uid,
        `cycles/${account.cycleId}/meals/${selectedDate}`
    ));
}

test('meal page renders week, macros and base meal cards', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');

    await expect(page.locator('.week-row .week-day-item')).toHaveCount(7);
    await expect(page.locator('#meal-macros-row')).toBeVisible();
    await expect(page.locator('.meal-card')).toHaveCount(3);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('offline manual activity overrides a late older Apple Health import', async ({
    page,
    context
}) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('#meal-kcal-summary-btn').click();
    await expect(page.locator('.meal-monthly-summary-screen')).toBeVisible();
    await page.locator('.meal-monthly-summary-card--burned.is-selected').click();
    await expect(page.locator('.meal-apple-health-screen')).toBeVisible();

    const manualButton = page.locator('.meal-apple-health-manual-top-btn');
    await manualButton.click();
    await expect(page.locator('[data-health-manual-field="activeKcal"]')).toBeVisible();

    await context.setOffline(true);
    await page.locator('[data-health-manual-field="restingKcal"]').fill('1780');
    await page.locator('[data-health-manual-field="activeKcal"]').fill('650');
    await page.locator('[data-health-manual-field="steps"]').fill('8400');
    await manualButton.click();

    await expect(page.locator('.toast-message').filter({
        hasText: 'Данные активности сохранены'
    })).toBeVisible();
    await expect(page.locator('[data-health-manual-field="activeKcal"]')).toHaveCount(0);
    const currentHealthContent = page.locator(
        '.meal-apple-health-swipe-page--current .meal-apple-health-content'
    );
    await expect(currentHealthContent).toContainText('650');
    await expect(currentHealthContent).toContainText('1 780');

    await writeE2eDocument(
        getE2eUserPath(account.uid, `healthDaily/${account.reportDate}`),
        {
            date: account.reportDate,
            steps: 7600,
            activeKcal: 540,
            restingKcal: 1720,
            totalBurned: 2260,
            exerciseMinutes: 42,
            distanceKm: 6.4,
            heartRateAvg: 116,
            standHours: 12,
            source: 'apple_shortcuts',
            importSchemaVersion: 2,
            importRequestId: 'late-old-import',
            importStartedAt: 1,
            importedAt: new Date(),
            updatedAt: new Date(),
            legacyUnexpectedField: true
        }
    );

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect.poll(async () => {
        const stored = await readE2eDocument(
            getE2eUserPath(account.uid, `healthDaily/${account.reportDate}`)
        );
        return stored && {
            source: stored.source,
            activeKcal: stored.activeKcal,
            restingKcal: stored.restingKcal,
            steps: stored.steps,
            exerciseMinutes: stored.exerciseMinutes,
            hasLegacyField: Object.prototype.hasOwnProperty.call(
                stored,
                'legacyUnexpectedField'
            )
        };
    }, { timeout: 15_000 }).toEqual({
        source: 'manual',
        activeKcal: 650,
        restingKcal: 1780,
        steps: 8400,
        exerciseMinutes: 42,
        hasLegacyField: false
    });
});

test('meal search cancels pending input work and back restores meal page', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();

    await expect(page.locator('.meal-search-screen')).toBeVisible();
    await expect(page.locator('.navigation')).toBeHidden();
    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();
    await page.locator('.meal-search-tab-panel[data-tab="products"] .meal-search-input').fill('rice');
    await page.locator('.meal-search-back-btn').click();
    await page.waitForTimeout(350);
    await expect(page.locator('.meal-search-screen')).toHaveCount(0);
    await expect(page.locator('.meal-page')).toBeVisible();
    await expect(page.locator('.navigation')).toBeVisible();
});

test('meal search preloads the neighboring products tab without rebuilding it on open', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();

    const preloadedProduct = page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-food-id="${account.foodId}"]`
    );
    await expect(preloadedProduct).toBeAttached();
    await preloadedProduct.evaluate((card) => {
        card.dataset.e2ePreloadedCard = 'true';
    });

    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();

    const samePreloadedProduct = page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-e2e-preloaded-card="true"]`
    );
    await expect(samePreloadedProduct).toBeVisible();
    await expect(samePreloadedProduct).toContainText('E2E Rice');
});

test('meal product appears and disappears immediately without page refresh', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();

    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();
    const searchCard = page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-food-id="${account.foodId}"]`
    );
    await expect(searchCard).toBeVisible();
    const addButton = searchCard.locator('.meal-search-add-btn');
    await addButton.click();

    await expect(page.locator('.toast-message').filter({ hasText: 'Продукт добавлен в прием' }))
        .toBeVisible();

    const mealItem = page.locator('#meal1-list .food-swipe--meal-item').filter({ hasText: 'E2E Rice' });
    await expect(mealItem).toHaveCount(1);

    await page.locator('.meal-search-back-btn').click();
    await expect(page.locator('.meal-search-screen')).toHaveCount(0);
    await expect(mealItem).toHaveCount(1);

    await mealItem.locator('.meal-food-text').evaluate((element) => element.click());
    const foodDetails = page.locator('.create-food-form-page').last();
    await expect(foodDetails.locator('.food-details-topbar')).toBeVisible();
    await foodDetails.locator('.topBlock-create-food input[type="number"]').fill('250');
    await foodDetails.locator('.food-details-topbar .meal-search-topbar-action').click();

    await expect(foodDetails).toHaveCount(0);
    await expect(mealItem.locator('.meal-food-grams-amount')).toHaveText('250 г');

    await mealItem.locator('.action-delete').evaluate((button) => button.click());
    await page.locator('.modal-overlay .confirm-btn').click();
    await expect(mealItem).toHaveCount(0);
});

test('meal product survives an immediate back before add confirmation', async ({ page }) => {
    await openMealProductSearch(page);
    const searchCard = getProductSearchCard(page, account.foodId);
    await expect(searchCard).toBeVisible();

    await page.evaluate((foodId) => {
        const addButton = document.querySelector(
            `.meal-search-item[data-food-id="${foodId}"] .meal-search-add-btn`
        );
        const backButton = document.querySelector('.meal-search-screen .meal-search-back-btn');
        addButton?.click();
        backButton?.click();
    }, account.foodId);

    await expect(page.locator('.meal-search-screen')).toHaveCount(0);
    await expect(getMealItemsByName(page, 'E2E Rice')).toHaveCount(1);
    await expect.poll(async () => {
        const meal = await readCurrentMealDocument(page);
        return (meal?.meal1 || []).filter(item => item.foodId === account.foodId).length;
    }).toBe(1);
});

test('meal product accepts only one of five rapid online taps', async ({ page }) => {
    await openMealProductSearch(page);
    const searchCard = getProductSearchCard(page, account.foodId);
    const addButton = searchCard.locator('.meal-search-add-btn');
    await expect(addButton).toBeVisible();

    await addButton.evaluate((button) => {
        for (let index = 0; index < 5; index += 1) button.click();
    });

    await expect(getMealItemsByName(page, 'E2E Rice')).toHaveCount(1);
    await expect.poll(async () => {
        const meal = await readCurrentMealDocument(page);
        return (meal?.meal1 || []).filter(item => item.foodId === account.foodId).length;
    }).toBe(1);
});

test('meal add falls back safely when durable IndexedDB writes time out', async ({ page }) => {
    const consoleMessages = [];
    page.on('console', (message) => consoleMessages.push(message.text()));
    await openMealProductSearch(page);
    const addButton = getProductSearchCard(page, account.foodId).locator('.meal-search-add-btn');
    await expect(addButton).toBeVisible();

    await page.evaluate(() => {
        window.__TRAINING_DIARY_E2E_DURABLE_IDB__ = {
            mode: 'readwrite',
            action: 'timeout',
            delayMs: 800,
            remaining: 2,
            calls: 0
        };
    });
    const startedAt = Date.now();
    await addButton.click();

    await expect(page.locator('.toast-message').filter({ hasText: 'Продукт добавлен в прием' }))
        .toBeVisible({ timeout: 7_000 });
    const elapsedMs = Date.now() - startedAt;
    expect(elapsedMs).toBeGreaterThanOrEqual(1_300);
    expect(elapsedMs).toBeLessThan(7_000);
    await expect(getMealItemsByName(page, 'E2E Rice')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => (
        window.__TRAINING_DIARY_E2E_DURABLE_IDB__?.calls || 0
    ))).toBe(2);
    expect(consoleMessages.some(message => (
        message.includes('IndexedDB write failed, using fallback')
    ))).toBe(true);
});

test('closing meal search during a delayed local write leaves no stale UI work', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(String(error?.message || error)));
    await openMealProductSearch(page);
    await expect(getProductSearchCard(page, account.foodId)).toBeVisible();

    await page.evaluate((foodId) => {
        window.__TRAINING_DIARY_E2E_DURABLE_IDB__ = {
            mode: 'readwrite',
            action: 'delay',
            delayMs: 900,
            remaining: 1,
            calls: 0
        };
        document.querySelector(
            `.meal-search-item[data-food-id="${foodId}"] .meal-search-add-btn`
        )?.click();
        document.querySelector('.meal-search-screen .meal-search-back-btn')?.click();
    }, account.foodId);

    await expect(page.locator('.meal-search-screen')).toHaveCount(0);
    await expect(getMealItemsByName(page, 'E2E Rice')).toHaveCount(1, { timeout: 5_000 });
    await page.waitForTimeout(1_800);
    await expect(page.locator('.meal-search-screen')).toHaveCount(0);
    await expect(page.locator('.meal-search-add-btn--pending, .meal-search-add-btn--confirmed'))
        .toHaveCount(0);
    expect(pageErrors).toEqual([]);
});

test('meal product accepts only one of five rapid offline taps and reports pending synchronization', async ({ page, context }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();
    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();

    const searchCard = page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-food-id="${account.foodId}"]`
    );
    await expect(searchCard).toBeVisible();

    await context.setOffline(true);
    await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'));
    });

    const addButton = searchCard.locator('.meal-search-add-btn');
    await addButton.evaluate((button) => {
        for (let index = 0; index < 5; index += 1) button.click();
    });

    await expect(page.locator('.toast-message').filter({
        hasText: 'Продукт добавлен. Ожидает синхронизации.'
    })).toBeVisible();
    await expect(addButton).toHaveAttribute(
        'aria-label',
        'Добавлено, ожидает синхронизации'
    );
    await expect(addButton).toHaveClass(/meal-search-add-btn--awaiting-sync/);

    const mealItem = page.locator('#meal1-list .food-swipe--meal-item').filter({ hasText: 'E2E Rice' });
    await expect(mealItem).toHaveCount(1);
    await page.locator('.meal-search-back-btn').click();
    await expect(mealItem).toHaveCount(1);
});

test('offline meal move appears immediately and preserves weight and nutrition after date reload', async ({ page, context }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    const sourceItem = page.locator('#meal2-list .food-swipe--meal-item').filter({ hasText: 'E2E Rice' });
    await expect(sourceItem).toHaveCount(1);
    await expect(sourceItem.locator('.meal-food-grams-amount')).toHaveText('180 г');
    await expect(sourceItem.locator('.meal-food-grams-kcal')).toContainText('234');

    const selectedDate = await page.evaluate(() => String(window.state?.selectedDate || ''));
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    await sourceItem.locator('.meal-food-text').evaluate((element) => element.click());
    const details = page.locator('.create-food-form-page').last();
    await expect(details.locator('.food-details-topbar')).toBeVisible();
    await expect(details.locator('.topBlock-create-food input[type="number"]')).toHaveValue('180');
    await details.locator('.food-meal-select-btn').click();
    await details.locator('.food-meal-dropdown-item').filter({ hasText: 'Прием 1' }).click();
    await details.locator('.food-details-topbar .meal-search-topbar-action').click();

    await expect(details).toHaveCount(0);
    await expect(page.locator('.toast-message').filter({
        hasText: 'Продукт перенесён. Ожидает синхронизации.'
    })).toBeVisible();

    const targetItem = page.locator('#meal1-list .food-swipe--meal-item').filter({ hasText: 'E2E Rice' });
    await expect(targetItem).toHaveCount(1);
    await expect(targetItem).toBeVisible();
    await expect(targetItem.locator('.meal-food-grams-amount')).toHaveText('180 г');
    await expect(targetItem.locator('.meal-food-grams-kcal')).toContainText('234');
    await expect(sourceItem).toHaveCount(0);

    await expect.poll(() => page.evaluate(() => {
        const meals = window.state?.mealsData || {};
        const item = (meals.meal1 || []).find((row) => row.foodId === 'food-e2e');
        return item && {
            id: String(item.id || ''),
            grams: item.grams,
            baseAmount: item.baseAmount,
            calories: item.calories,
            sourceCount: (meals.meal2 || []).filter((row) => row.foodId === 'food-e2e').length
        };
    })).toEqual({
        id: expect.any(String),
        grams: 180,
        baseAmount: 100,
        calories: 130,
        sourceCount: 0
    });

    const otherDay = page.locator(`.week-day-item:not([data-date="${selectedDate}"])`).first();
    await otherDay.click();
    await expect(otherDay).toHaveClass(/active/);
    await page.locator(`.week-day-item[data-date="${selectedDate}"]`).click();
    await expect(page.locator(`.week-day-item[data-date="${selectedDate}"]`)).toHaveClass(/active/);

    const restoredItem = page.locator('#meal1-list .food-swipe--meal-item').filter({ hasText: 'E2E Rice' });
    await expect(restoredItem).toBeVisible();
    await expect(restoredItem.locator('.meal-food-grams-amount')).toHaveText('180 г');
    await expect(restoredItem.locator('.meal-food-grams-kcal')).toContainText('234');

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(async () => {
        const meal = await readCurrentMealDocument(page);
        const item = (meal?.meal1 || []).find((row) => row.foodId === account.foodId);
        return item && {
            id: String(item.id || ''),
            grams: item.grams,
            calories: item.calories,
            sourceCount: (meal?.meal2 || []).filter((row) => row.foodId === account.foodId).length
        };
    }, { timeout: 20_000 }).toEqual({
        id: expect.any(String),
        grams: 180,
        calories: 130,
        sourceCount: 0
    });
});

test('same-name personal product is not replaced by another user global product', async ({ page }) => {
    await openMealProductSearch(page);
    const personalCard = getProductSearchCard(page, account.sameNameFoodId);
    await expect(personalCard).toBeVisible();
    await expect(personalCard).toContainText('Личные семечки жены');
    await expect(page.locator(
        `.meal-search-tab-panel[data-tab="products"] [data-global-food-catalog-id="${account.sameNameGlobalFoodId}"]`
    )).toHaveCount(0);

    const globalFood = await readE2eDocument(getE2eAppPath(
        `globalFoodCatalog/${account.sameNameGlobalFoodId}`
    ));
    expect(globalFood).toMatchObject({
        name: 'Семечки',
        createdByUid: account.catalogOwnerUid,
        protein: 33
    });

    await personalCard.locator('.meal-search-add-btn').click();
    await expect(getMealItemsByName(page, 'Семечки')).toHaveCount(1);
    await expect.poll(async () => {
        const meal = await readCurrentMealDocument(page);
        return (meal?.meal1 || [])
            .filter(item => item.name === 'Семечки')
            .map(item => ({
                foodId: item.foodId,
                protein: item.protein,
                source: item.source,
                ownerUid: item.foodLibraryOwnerUid,
                globalCatalogSourceId: String(item.globalCatalogSourceId || '')
            }));
    }).toEqual([{
        foodId: account.sameNameFoodId,
        protein: 20.7,
        source: 'user',
        ownerUid: account.uid,
        globalCatalogSourceId: ''
    }]);
});

test('legacy personal product migrates once and stays distinct from same-name global product', async ({ page }) => {
    await openMealProductSearch(page);
    const personalFoodPath = getE2eUserPath(
        account.uid,
        `mealLibraryFoods/${account.legacyFoodId}`
    );
    await expect.poll(async () => {
        const food = await readE2eDocument(personalFoodPath);
        return food && {
            createdAt: food.createdAt,
            usageCount: food.usageCount,
            lastUsedAt: food.lastUsedAt,
            ownerUid: food.libraryOwnerUid,
            libraryContextKey: food.libraryContextKey,
            searchTokensVersion: food.searchTokensVersion
        };
    }, { timeout: 20_000 }).toEqual({
        createdAt: 0,
        usageCount: 0,
        lastUsedAt: 0,
        ownerUid: account.uid,
        libraryContextKey: `userLib:${account.uid}`,
        searchTokensVersion: 1
    });

    const legacyCard = getProductSearchCard(page, account.legacyFoodId);
    await expect(legacyCard).toBeVisible({ timeout: 20_000 });
    await expect(legacyCard).toContainText('Личный продукт до появления полей сортировки');

    const markerPath = getE2eUserPath(
        account.uid,
        'private/mealLibraryIndexV10'
    );
    const firstMarker = await readE2eDocument(markerPath);
    expect(firstMarker?.version).toBe(10);

    await legacyCard.locator('.meal-search-add-btn').click();
    await expect(getMealItemsByName(page, 'Семечки старые')).toHaveCount(1);
    await expect.poll(async () => {
        const meal = await readCurrentMealDocument(page);
        const item = (meal?.meal1 || []).find(row => row.name === 'Семечки старые');
        return item && {
            foodId: item.foodId,
            protein: item.protein,
            ownerUid: item.foodLibraryOwnerUid,
            globalCatalogSourceId: String(item.globalCatalogSourceId || '')
        };
    }).toEqual({
        foodId: account.legacyFoodId,
        protein: 19,
        ownerUid: account.uid,
        globalCatalogSourceId: ''
    });

    await page.locator('.meal-search-back-btn').click();
    await page.locator('.meal-add-icon').first().click();
    await expect(getProductSearchCard(page, account.legacyFoodId)).toBeAttached();
    const secondMarker = await readE2eDocument(markerPath);
    expect(secondMarker?.completedAt).toBe(firstMarker?.completedAt);
});

test('meal product details recover after a foreground rerender without a white screen', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();
    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();

    const searchCard = page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-food-id="${account.foodId}"]`
    );
    await expect(searchCard).toBeVisible();
    await searchCard.locator('.meal-search-item-info').click();

    await expect(page.locator('.food-details-topbar')).toBeVisible();
    await page.evaluate(() => {
        window.dispatchEvent(new Event('pagehide'));
        window.dispatchEvent(new Event('pageshow'));
        window.render();
    });

    const details = page.locator('.create-food-form-page').last();
    await expect(details.locator('.food-details-topbar')).toBeVisible();
    await details.locator('.food-details-topbar .meal-search-topbar-action').click();

    await expect(page.locator('.meal-overlay-layer > .meal-search-screen')).toBeVisible();
    await expect(page.locator('#meal1-list .food-swipe--meal-item').filter({ hasText: 'E2E Rice' })).toHaveCount(1);
});

test('meal goal page can be opened and returned without stale scroll lock', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('#meal-target-btn').click();
    await expect(page.locator('.meal-goal-page')).toBeVisible();
    await page.locator('.meal-search-back-btn').click();

    await expect(page.locator('.meal-page')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('supplements calendar renders seeded plan and keeps navigation visible', async ({ page }) => {
    await openBottomNavPage(page, 'supplements-btn', '.supplements-page');

    await expect(page.locator('.supplement-calendar-day')).not.toHaveCount(0);
    await expect(page.locator('.navigation')).toBeVisible();
    await expect(page.locator('#supplements-btn')).toHaveClass(/active/);
});

test('supplements calendar keeps compact training-style gaps on a wide phone', async ({ page }) => {
    await page.setViewportSize({ width: 440, height: 956 });
    await openBottomNavPage(page, 'supplements-btn', '.supplements-page');

    const layout = await page.locator('.supplement-calendar-grid').nth(1).evaluate((grid) => {
        const cells = Array.from(grid.children).slice(0, 7);
        const widths = cells.map((cell) => cell.getBoundingClientRect().width);
        const styles = window.getComputedStyle(grid);
        return {
            columnGap: styles.columnGap,
            rowGap: styles.rowGap,
            gridWidth: grid.getBoundingClientRect().width,
            cellsWidth: widths.reduce((sum, width) => sum + width, 0),
            minCellWidth: Math.min(...widths),
            maxCellWidth: Math.max(...widths)
        };
    });

    expect(layout.columnGap).toBe('0px');
    expect(layout.rowGap).toBe('0px');
    expect(Math.abs(layout.gridWidth - layout.cellsWidth)).toBeLessThanOrEqual(1);
    expect(layout.maxCellWidth - layout.minCellWidth).toBeLessThanOrEqual(1);
});

test('supplements table switch renders dose cells', async ({ page }) => {
    await openBottomNavPage(page, 'supplements-btn', '.supplements-page');
    await page.locator('.supplements-topbar-table-btn').click();

    await expect(page.locator('#supplement-table-wrapper')).toBeVisible();
    await expect(page.locator('.supplement-plan-table')).toBeVisible();
    await expect(page.locator('.supplement-dose-cell-btn')).not.toHaveCount(0);
});

test('returning from supplements restores programs and bottom navigation', async ({ page }) => {
    await openBottomNavPage(page, 'supplements-btn', '.supplements-page');
    await page.locator('#programs-btn').click();

    await expect(page.locator('#cycles-content')).toBeVisible();
    await expect(page.locator('.navigation')).toBeVisible();
    await expect(page.locator('#programs-btn')).toHaveClass(/active/);
});
