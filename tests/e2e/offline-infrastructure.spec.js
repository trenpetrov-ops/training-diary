import { expect, test } from '@playwright/test';

test('loaded authentication shell stays usable when the network goes offline', async ({ page, context }) => {
    await page.goto('/');
    await expect(page.locator('#auth-login-btn')).toBeVisible();

    await context.setOffline(true);
    await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('pageshow'));
    });

    await expect(page.locator('#auth-email')).toBeEditable();
    await expect(page.locator('#auth-password')).toBeEditable();
    await expect(page.locator('html')).not.toHaveClass(/app-scroll-locked/);
});
