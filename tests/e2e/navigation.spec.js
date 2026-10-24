import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    openBottomNavPage,
    provisionE2eAccount
} from './support/emulator-fixture.js';

test.beforeEach(async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await enterOwnMode(page, account);
});

test('reports navigation opens the selected cycle reports page', async ({ page }) => {
    await openBottomNavPage(page, 'reports-btn', '.reports-page');
    await expect(page.locator('#reports-btn')).toHaveClass(/active/);
    await expect(page.locator('.report-summary-card:not(.report-summary-card--new)')).toHaveCount(2);
});

test('journal navigation opens a populated calendar', async ({ page }) => {
    await openBottomNavPage(page, 'journal-btn', '#journal-content');
    await expect(page.locator('#journal-btn')).toHaveClass(/active/);
    await expect(page.locator('.calendar-cell[data-date]')).not.toHaveCount(0);
});

test('supplements navigation keeps the shared bottom menu visible', async ({ page }) => {
    await openBottomNavPage(page, 'supplements-btn', '.supplements-page');
    await expect(page.locator('#supplements-btn')).toHaveClass(/active/);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('meal navigation opens the day page without losing the selected cycle', async ({ page }) => {
    await openBottomNavPage(page, 'meal-btn', '.meal-page');
    await expect(page.locator('#meal-btn')).toHaveClass(/active/);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('returning from another section restores the programs page and active button', async ({ page }) => {
    await openBottomNavPage(page, 'reports-btn', '.reports-page');
    await page.locator('#programs-btn').click();

    await expect(page.locator('#cycles-content')).toBeVisible();
    await expect(page.locator('#programs-btn')).toHaveClass(/active/);
    await expect(page.locator('.navigation')).toBeVisible();
});

test('normal page transitions leave no stale global scroll lock', async ({ page }) => {
    await openBottomNavPage(page, 'journal-btn', '#journal-content');
    await openBottomNavPage(page, 'reports-btn', '.reports-page');
    await page.locator('#programs-btn').click();

    const lockState = await page.evaluate(() => ({
        bodyOverflow: document.body.style.overflow,
        htmlOverflow: document.documentElement.style.overflow,
        lockedClass: document.body.classList.contains('app-scroll-locked')
    }));
    expect(lockState.lockedClass).toBe(false);
    expect(lockState.bodyOverflow).not.toBe('hidden');
    expect(lockState.htmlOverflow).not.toBe('hidden');
});

test('returning from background clears interrupted gesture scroll locks', async ({ page }) => {
    await page.evaluate(() => {
        const root = document.getElementById('root');
        root?.classList.add('root-no-scroll', 'meal-calendar-root-locked');
        document.documentElement.classList.add(
            'meal-reorder-lock',
            'supplement-column-drag-lock',
            'report-photo-reorder-lock'
        );
        document.body.classList.add(
            'meal-reorder-lock',
            'supplement-column-drag-lock',
            'report-photo-reorder-lock'
        );
        [
            'meal-reorder-ghost',
            'supplement-column-drag-chip',
            'report-photo-reorder-ghost'
        ].forEach((className) => {
            const node = document.createElement('div');
            node.className = className;
            document.body.append(node);
        });

        window.dispatchEvent(new Event('pagehide'));
        window.dispatchEvent(new Event('pageshow'));
    });

    await expect(page.locator('#root')).not.toHaveClass(/root-no-scroll|meal-calendar-root-locked/);
    await expect(page.locator('html')).not.toHaveClass(/reorder-lock|drag-lock/);
    await expect(page.locator('body')).not.toHaveClass(/reorder-lock|drag-lock/);
    await expect(page.locator(
        '.meal-reorder-ghost, .supplement-column-drag-chip, .report-photo-reorder-ghost'
    )).toHaveCount(0);
});
