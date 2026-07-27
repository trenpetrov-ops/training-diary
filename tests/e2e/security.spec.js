import { expect, test } from '@playwright/test';

test('malicious user text stays visible and never executes', async ({ page }) => {
    await page.goto('/');

    const result = await page.evaluate(() => {
        window.__securityProbeExecuted = false;
        const host = document.createElement('div');
        const payload = `<img src="/missing-security-probe.png" onerror="window.__securityProbeExecuted = true">`;
        host.id = 'security-text-probe';
        host.textContent = payload;
        document.body.append(host);

        return {
            text: host.textContent,
            childCount: host.children.length,
            executed: window.__securityProbeExecuted
        };
    });

    await page.waitForTimeout(100);

    expect(result.text).toContain('onerror=');
    expect(result.childCount).toBe(0);
    expect(result.executed).toBe(false);
    await expect(page.locator('#security-text-probe')).toContainText('<img');
    expect(await page.evaluate(() => window.__securityProbeExecuted)).toBe(false);
});

test('CSP blocks an inline event handler even if unsafe HTML is introduced later', async ({ page }) => {
    await page.goto('/');

    await page.evaluate(() => {
        window.__cspProbeExecuted = false;
        const host = document.createElement('div');
        host.innerHTML = `<img src="/missing-csp-probe.png" onerror="window.__cspProbeExecuted = true">`;
        document.body.append(host);
    });

    await page.waitForTimeout(250);
    expect(await page.evaluate(() => window.__cspProbeExecuted)).toBe(false);
});

test('production build exposes its stamp through CSP-safe metadata', async ({ page }) => {
    await page.goto('/');

    const buildStamp = await page
        .locator('meta[name="td-build-stamp"]')
        .getAttribute('content');

    expect(buildStamp).toMatch(/^\d{10,}$/);
    expect(await page.evaluate(() => window.__TD_BUILD_STAMP__)).toBeUndefined();
});
