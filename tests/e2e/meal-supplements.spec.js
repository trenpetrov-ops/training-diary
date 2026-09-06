import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    openBottomNavPage,
    provisionE2eAccount
} from './support/emulator-fixture.js';

let account;

test.beforeEach(async ({ page }, testInfo) => {
    account = await provisionE2eAccount(testInfo);
    await enterOwnMode(page, account);
});

test('meal page renders week, macros and base meal cards', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');

    await expect(page.locator('.week-row .week-day-item')).toHaveCount(7);
    await expect(page.locator('#meal-macros-row')).toBeVisible();
    await expect(page.locator('.meal-card')).toHaveCount(3);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('meal add control opens product search and back restores meal page', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();

    await expect(page.locator('.meal-search-screen')).toBeVisible();
    await expect(page.locator('.navigation')).toBeHidden();
    await page.locator('.meal-search-back-btn').click();
    await expect(page.locator('.meal-page')).toBeVisible();
    await expect(page.locator('.navigation')).toBeVisible();
});

test('meal product appears and disappears immediately without page refresh', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await page.locator('.meal-add-icon').first().click();

    await page.locator('.meal-search-tab').filter({ hasText: /^продукты$/ }).click();
    const searchCard = page.locator(
        `.meal-search-tab-panel[data-tab="products"] .meal-search-item[data-food-id="${account.foodId}"]`
    );
    await expect(searchCard).toBeVisible();
    await searchCard.locator('.meal-search-add-btn').click();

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
