import { expect, test } from '@playwright/test';

test('starts on a usable authentication screen', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#auth-screen')).toBeAttached();
    await expect(page.locator('#auth-email')).toBeVisible();
    await expect(page.locator('#auth-password')).toBeVisible();
    await expect(page.locator('#auth-login-btn')).toBeVisible();
});

test('orientation overlay releases the shared scroll lock in portrait', async ({ page }) => {
    await page.goto('/');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('html')).not.toHaveClass(/app-scroll-locked/);
});
