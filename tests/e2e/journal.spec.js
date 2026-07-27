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
    await openBottomNavPage(page, 'journal-btn', '#journal-content');
});

test('journal renders the current month and a populated day', async ({ page }) => {
    const cell = page.locator(`.calendar-cell[data-date="${account.currentDate}"]`);
    await expect(cell).toBeVisible();
    await expect(cell).toHaveClass(/planned/);
    await expect(cell.locator('.training-label strong')).toHaveText('2');
});

test('tap on a day with two trainings opens both choices', async ({ page }) => {
    await page.locator(`.calendar-cell[data-date="${account.currentDate}"]`).click();

    const modal = page.locator('.journal-day-records-overlay');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.journal-day-record-item')).toHaveCount(2);
    await expect(modal.locator('.journal-day-record-item--planned')).toHaveCount(2);
});

test('day training chooser closes when tapping its backdrop', async ({ page }) => {
    await page.locator(`.calendar-cell[data-date="${account.currentDate}"]`).click();
    const overlay = page.locator('.journal-day-records-overlay');
    await expect(overlay).toBeVisible();
    await overlay.click({ position: { x: 4, y: 4 } });

    await expect(overlay).toBeHidden();
    await expect(page.locator('#journal-content')).toBeVisible();
});

test('empty day opens a program dropdown and an outside tap closes it', async ({ page }) => {
    const emptyCell = page.locator('.calendar-month-page').nth(1)
        .locator('.calendar-cell[data-date]:not(.planned):not(.has-training)')
        .first();
    await emptyCell.click();

    await expect(page.locator('.training-dropdown')).toBeVisible();
    await expect(page.locator('.training-dropdown-item')).toHaveCount(2);
    await page.locator('.calendar-header').click();
    await expect(page.locator('.training-dropdown')).toHaveCount(0);
});

test('journal transitions do not hide the shared bottom navigation', async ({ page }) => {
    await page.locator(`.calendar-cell[data-date="${account.currentDate}"]`).click();
    await expect(page.locator('.journal-day-records-overlay')).toBeVisible();
    await page.locator('.journal-day-records-overlay').click({ position: { x: 4, y: 4 } });

    await expect(page.locator('.navigation')).toBeVisible();
    await expect(page.locator('#journal-btn')).toHaveClass(/active/);
});
