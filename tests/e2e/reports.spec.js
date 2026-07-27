import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    openBottomNavPage,
    provisionE2eAccount
} from './support/emulator-fixture.js';

test.beforeEach(async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await enterOwnMode(page, account);
    await openBottomNavPage(page, 'reports-btn', '.reports-page');
});

test('reports list keeps the add card before existing reports', async ({ page }) => {
    const newRow = page.locator('.reports-list > .report-summary-row--new');
    await expect(newRow).toHaveCount(1);
    await expect(newRow.locator('.report-summary-card--new')).toBeVisible();
    await expect(page.locator('.report-swipe')).toHaveCount(2);
});

test('new report opens a full form with disabled save', async ({ page }) => {
    await page.locator('.report-summary-card--new').click();

    await expect(page.locator('.reports-form-page')).toBeVisible();
    await expect(page.locator('.top-bar--reports-form .top-back-btn')).toBeVisible();
    await expect(page.locator('.reports-form-save-top-btn')).toBeDisabled();
    await expect(page.locator('.navigation')).toBeHidden();
});

test('entering required weight activates report saving', async ({ page }) => {
    await page.locator('.report-summary-card--new').click();
    await page.locator('.reports-form-weight-input').fill('81.5');

    await expect(page.locator('.reports-form-save-top-btn')).toBeEnabled();
});

test('report card opens details and edit switches to edit form', async ({ page }) => {
    await page.locator('.report-swipe .report-summary-card__main').first().click();
    await expect(page.locator('.reports-details-page')).toBeVisible();
    await expect(page.locator('.report-details-metrics')).toBeVisible();
    const editButton = page.locator('.reports-details-topbar-edit');
    await expect(editButton).toBeVisible();
    await expect(editButton).toBeEnabled();
    await page.evaluate(() => window.editSelectedReportDetailsPage?.());
    await expect.poll(() => page.evaluate(() => window.state?.reportsView || null)).toBe('form');
    await expect(page.locator('.reports-form-page')).toBeVisible();
    await expect(page.locator('.reports-form-weight-input')).not.toHaveValue('');
});

test('back from new report restores list and bottom navigation', async ({ page }) => {
    await page.locator('.report-summary-card--new').click();
    await page.locator('.top-bar--reports-form .top-back-btn').click();

    await expect(page.locator('.reports-page')).toBeVisible();
    await expect(page.locator('.report-swipe')).toHaveCount(2);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('summary action opens one period modal only', async ({ page }) => {
    await page.locator('.reports-topbar-action--summary').click();

    await expect(page.locator('.reports-period-modal')).toHaveCount(1);
    await expect(page.locator('.reports-period-modal')).toBeVisible();
});
