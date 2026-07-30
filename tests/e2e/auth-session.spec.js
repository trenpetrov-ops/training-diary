import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    loginE2eUser,
    provisionE2eAccount
} from './support/emulator-fixture.js';

test('authorized user passes the real session gate and reaches mode selection', async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await loginE2eUser(page, account);

    await expect(page.locator('#auth-screen')).toBeHidden();
    await expect(page.locator('#mode-select-screen')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__TD_E2E__?.projectId))
        .toBe('demo-training-diary-e2e');
});

test('invalid password keeps the user on the login screen', async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await page.goto('/');
    await page.locator('#auth-email').fill(account.email);
    await page.locator('#auth-password').fill('wrong-password');
    await page.locator('#auth-login-btn').click();

    await expect(page.locator('#auth-screen')).toBeVisible();
    await expect(page.locator('#mode-select-screen')).toBeHidden();
    await expect(page.locator('#auth-login-btn')).toBeEnabled();
});

test('authentication survives a page reload without exposing the login form', async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await loginE2eUser(page, account);

    let releaseValidation;
    let markValidationStarted;
    let markValidationFinished;
    let delayedValidation = false;
    const validationRelease = new Promise((resolve) => {
        releaseValidation = resolve;
    });
    const validationStarted = new Promise((resolve) => {
        markValidationStarted = resolve;
    });
    const validationFinished = new Promise((resolve) => {
        markValidationFinished = resolve;
    });
    const validationRoute = '**/validateExclusiveSession';
    await page.route(validationRoute, async (route) => {
        if (delayedValidation) {
            await route.continue();
            return;
        }
        delayedValidation = true;
        markValidationStarted();
        await validationRelease;
        try {
            await route.continue();
        } finally {
            markValidationFinished();
        }
    });
    await page.reload({ waitUntil: 'commit' });
    await validationStarted;

    try {
        await expect(page.locator('#loading-screen')).toHaveClass(/hide/, { timeout: 20000 });
        await expect(page.locator('#mode-select-screen')).toBeVisible();
        await expect(page.locator('#auth-screen')).toBeHidden();
    } finally {
        releaseValidation();
    }
    await validationFinished;
    await page.unroute(validationRoute);
});

test('own mode loads the seeded cycle and enables the bottom navigation', async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await enterOwnMode(page, account);

    await expect(page.locator(`.cycle-card[data-id="${account.cycleId}"]`))
        .toHaveClass(/cycle-card--active/);
    await expect(page.locator('.navigation')).toBeVisible();
    await expect(page.locator('#programs-btn')).toHaveClass(/active/);
});

test('explicit logout returns to a clean authentication screen', async ({ page }, testInfo) => {
    const account = await provisionE2eAccount(testInfo);
    await loginE2eUser(page, account);
    await page.locator('#mode-logout-btn').click();

    await expect(page.locator('#auth-screen')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#mode-select-screen')).toBeHidden();
    await expect(page.locator('#auth-login-btn')).toBeEnabled();
    await page.reload();
    await expect(page.locator('#auth-screen')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#mode-select-screen')).toBeHidden();
});
