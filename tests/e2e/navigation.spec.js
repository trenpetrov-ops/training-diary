import { test, expect } from '@playwright/test';
import {
    enterOwnMode,
    openBottomNavPage,
    provisionE2eAccount
} from './support/emulator-fixture.js';

let account;

async function installActionHistorySeed(page, ownerUid) {
    await page.addInitScript(({ uid }) => {
        const request = indexedDB.open('training-diary-action-history-v1', 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('actions')) {
                const store = db.createObjectStore('actions', { keyPath: 'id' });
                store.createIndex('ownerUid', 'ownerUid', { unique: false });
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            const now = Date.now();
            const tx = db.transaction('actions', 'readwrite');
            tx.objectStore('actions').put({
                schemaVersion: 1,
                id: 'activity_e2e_history',
                ownerUid: uid,
                coalesceKey: 'program:e2e:set-1',
                category: 'programs',
                sectionTitle: 'Тренировки',
                title: 'Изменён вес в подходе 1 упражнения «Squat»',
                detail: '80 → 85 кг',
                changes: [{
                    title: 'Изменён вес в подходе 1 упражнения «Squat»',
                    detail: '80 → 85 кг'
                }],
                targets: [{
                    path: `artifacts/demo-training-diary-e2e/users/${uid}/cycles/cycle-main/programs/program-main`,
                    kind: 'patch',
                    changedPaths: ['exercises'],
                    before: { captured: true, exists: true, data: { exercises: [] } },
                    after: { captured: true, exists: true, data: { exercises: [] } }
                }],
                undoable: true,
                allowCoalesce: true,
                state: 'done',
                transition: '',
                transitionQueueKey: '',
                syncState: 'synced',
                redoAvailable: false,
                createdAt: now,
                updatedAt: now,
                lastTransitionAt: 0,
                sourceMutationAt: now
            });
            tx.oncomplete = () => db.close();
            tx.onabort = () => db.close();
        };
    }, { uid: ownerUid });
}

test.beforeEach(async ({ page }, testInfo) => {
    account = await provisionE2eAccount(testInfo);
    if (testInfo.title.includes('profile action history')) {
        await installActionHistorySeed(page, account.uid);
    }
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

test('legacy review entries without details remain visible and resolvable', async ({ page }) => {
    await page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('training-diary-durable-mutations-v1', 1);
            request.onupgradeneeded = () => {
                const openedDb = request.result;
                if (!openedDb.objectStoreNames.contains('mutations')) {
                    const store = openedDb.createObjectStore('mutations', { keyPath: 'key' });
                    store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const now = Date.now();
        await new Promise((resolve, reject) => {
            const tx = db.transaction('mutations', 'readwrite');
            tx.objectStore('mutations').put({
                key: 'legacy-review-without-details',
                journalId: 'legacy-review-without-details-journal',
                ownerUid: '',
                revision: 1,
                operation: 'update',
                path: 'artifacts/app/users/test-user/profile',
                data: { displayName: 'Локальное имя' },
                status: 'quarantined',
                quarantineReason: 'stale-session',
                retryable: false,
                createdAt: now - 2_000,
                mutationAt: now - 2_000,
                updatedAt: now - 1_000,
                quarantinedAt: now - 1_000
            });
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
        db.close();

        window.state.currentPage = 'profile';
        window.render();
    });

    const offlineToggle = page.getByTestId('offline-work-toggle');
    await expect(offlineToggle).toBeVisible();
    await offlineToggle.click();
    await page.locator('.modal-overlay .confirm-btn').click();
    await expect(page.locator('.sync-history-page')).toBeVisible();

    const reviewMetric = page.locator('.sync-history-summary__metric.needs-review');
    await expect(reviewMetric.locator('.sync-history-summary__value')).toHaveText('1');
    await expect(reviewMetric).toHaveClass(/is-active/);

    const reviewEntry = page.locator('.sync-history-item.needs-review');
    await expect(reviewEntry).toHaveCount(1);
    await expect(reviewEntry).toContainText('Нужно проверить изменение');
    await reviewEntry.click();
    await expect(page.locator('.sync-history-details-modal')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Оставить данные сервера' })).toBeVisible();
});

test('profile action history opens with persistent controls and local entries', async ({ page }) => {
    await page.evaluate(() => {
        window.state.profileOriginPage = 'programs';
        window.state.currentPage = 'profile';
        window.render();
    });

    await expect(page.getByRole('button', { name: 'Синхронизация' })).toBeVisible();
    const historyButton = page.getByRole('button', { name: 'История действий' });
    await expect(historyButton).toBeVisible();
    await historyButton.click();

    await expect(page.locator('.action-history-page')).toBeVisible();
    await expect(page.locator('.action-history-card')).toHaveCount(1);
    await expect(page.locator('.action-history-card', { hasText: '80 → 85 кг' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Отменить последнее действие' }))
        .toBeEnabled();
    await expect(page.getByRole('button', { name: 'Вернуть отменённое действие' }))
        .toBeDisabled();
});
