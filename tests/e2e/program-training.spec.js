import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    openProgramsInActiveCycle,
    provisionE2eAccount
} from './support/emulator-fixture.js';

test.beforeEach(async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await enterOwnMode(page, account);
    await openProgramsInActiveCycle(page);
});

test('selected cycle renders all seeded programs', async ({ page }) => {
    await expect(page.locator('#programs-content .program-item')).toHaveCount(2);
    await expect(page.locator('.top-bar--program-details')).toHaveCount(0);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('program card opens its full exercise page', async ({ page }) => {
    await page.locator('#programs-content .program-item').first().click();

    await expect(page.locator('#program-details-content')).toBeVisible();
    await expect(page.locator('.exercise-item')).toHaveCount(1);
    await expect(page.locator('.exercise-name')).toBeVisible();
    await expect(page.locator('.top-bar--program-details .top-back-btn')).toBeVisible();
});

test('exercise expands and exposes its set rows', async ({ page }) => {
    await page.locator('#programs-content .program-item').first().click();
    const header = page.locator('.exercise-header').first();
    await header.click();

    await expect(header).toHaveClass(/expanded/);
    await expect(page.locator('.exercise-item .sets-container')).toHaveClass(/expanded/);
    await expect(page.locator('.exercise-item .set-row')).toHaveCount(2);
});

test('second tap collapses an expanded exercise without leaving the page', async ({ page }) => {
    await page.locator('#programs-content .program-item').first().click();
    const header = page.locator('.exercise-header').first();
    await header.click();
    await expect(header).toHaveClass(/expanded/);
    await header.click();

    await expect(page.locator('#program-details-content')).toBeVisible();
    await expect(page.locator('.exercise-header').first()).not.toHaveClass(/expanded/);
});

test('program back button restores the same cycle program list', async ({ page }) => {
    await page.locator('#programs-content .program-item').first().click();
    await page.locator('.top-bar--program-details .top-back-btn').click();

    await expect(page.locator('#programs-content .program-item')).toHaveCount(2);
    await expect(page.locator('.navigation')).toBeVisible();
});
