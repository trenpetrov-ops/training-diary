import { expect } from '@playwright/test';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
    MEAL_SEARCH_INDEX_VERSION,
    buildMealSearchTokens
} from '../../../pages/meal/search-query.js';

export const E2E_PROJECT_ID = 'demo-training-diary-e2e';
export const E2E_PASSWORD = 'Test-pass-2026!';
const E2E_CYCLE_READY_TIMEOUT = process.env.CI ? 35_000 : 20_000;

let testEnvironmentPromise;
let accountSequence = 0;

function getTestEnvironment() {
    if (!testEnvironmentPromise) {
        testEnvironmentPromise = initializeTestEnvironment({
            projectId: E2E_PROJECT_ID,
            firestore: {
                host: '127.0.0.1',
                port: 8080
            },
            storage: {
                host: '127.0.0.1',
                port: 9199
            }
        });
    }
    return testEnvironmentPromise;
}

function todayHuman() {
    return new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    }).format(new Date());
}

function yesterdayHuman() {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    return new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    }).format(date);
}

function todayIso() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
}

function userPath(uid, suffix = '') {
    return `artifacts/${E2E_PROJECT_ID}/users/${uid}${suffix ? `/${suffix}` : ''}`;
}

function appPath(suffix = '') {
    return `artifacts/${E2E_PROJECT_ID}${suffix ? `/${suffix}` : ''}`;
}

async function createAuthUser(email, password = E2E_PASSWORD) {
    const response = await fetch(
        'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                email,
                password,
                returnSecureToken: true
            })
        }
    );
    const payload = await response.json();
    if (!response.ok) {
        throw new Error(`Auth emulator user creation failed: ${JSON.stringify(payload)}`);
    }
    return {
        uid: payload.localId,
        email,
        password
    };
}

export async function provisionE2eAccount(testInfo, options = {}) {
    accountSequence += 1;
    const slug = String(testInfo?.title || 'scenario')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || 'scenario';
    const email = `${slug}-${Date.now()}-${accountSequence}@example.test`;
    const account = await createAuthUser(email);
    const environment = await getTestEnvironment();

    const cycleId = options.cycleId || 'cycle-main';
    const programId = options.programId || 'program-main';
    const secondProgramId = 'program-second';
    const foodId = 'food-e2e';
    const sameNameFoodId = 'food-personal-seeds';
    const sameNameGlobalFoodId = 'global-other-seeds';
    const legacyFoodId = 'food-legacy-seeds';
    const legacyGlobalFoodId = 'global-legacy-seeds';
    const currentDate = todayHuman();
    const previousDate = yesterdayHuman();
    const reportDate = todayIso();
    const needsCatalogOwner = options.seedSameNameFoods === true
        || options.seedLegacyMealFood === true;
    const catalogOwner = needsCatalogOwner
        ? await createAuthUser(
            `catalog-owner-${Date.now()}-${accountSequence}@example.test`
        )
        : null;

    const cycle = {
        name: 'E2E Cycle',
        startDate: Date.now() - 14 * 24 * 60 * 60 * 1000,
        startDateString: previousDate,
        supplementPlan: {
            supplements: [
                { id: 'supp-magnesium', name: 'Magnesium', slot: 0 },
                { id: 'supp-omega', name: 'Omega 3', slot: 1 }
            ],
            data: [
                {
                    date: currentDate,
                    dayOfWeek: 'today',
                    doses: {
                        Magnesium: '300',
                        'Omega 3': '1'
                    }
                }
            ],
            doseMerges: []
        }
    };
    const program = {
        name: 'E2E Full Body',
        order: 0,
        exercises: [
            {
                id: 'exercise-squat',
                name: 'Squat',
                clarification: 'Controlled tempo',
                sets: [
                    { id: 'set-squat-1', weight: '80', reps: '8', isMain: true },
                    { id: 'set-squat-2', weight: '85', reps: '6', isMain: true }
                ],
                media: [],
                comments: []
            }
        ]
    };
    const secondProgram = {
        name: 'E2E Upper Body',
        order: 1,
        exercises: [
            {
                id: 'exercise-press',
                name: 'Bench press',
                sets: [{ id: 'set-press-1', weight: '60', reps: '10', isMain: true }]
            }
        ]
    };

    await environment.withSecurityRulesDisabled(async (context) => {
        const firestore = context.firestore();
        await Promise.all([
            setDoc(doc(firestore, userPath(account.uid, 'account/settings')), {
                firstName: 'E2E',
                lastName: 'User',
                patronymic: 'Test',
                birthDate: '1990-01-01',
                publicCode: `E2E-${accountSequence}`
            }),
            setDoc(doc(firestore, userPath(account.uid, `cycles/${cycleId}`)), cycle),
            setDoc(doc(
                firestore,
                userPath(account.uid, `cycles/${cycleId}/programs/${programId}`)
            ), program),
            setDoc(doc(
                firestore,
                userPath(account.uid, `cycles/${cycleId}/programs/${secondProgramId}`)
            ), secondProgram),
            setDoc(doc(firestore, userPath(account.uid, 'journal/planned-main')), {
                date: currentDate,
                cycleId,
                cycleName: cycle.name,
                programId,
                programName: program.name,
                isPlanned: true,
                exercises: []
            }),
            setDoc(doc(firestore, userPath(account.uid, 'journal/planned-second')), {
                date: currentDate,
                cycleId,
                cycleName: cycle.name,
                programId: secondProgramId,
                programName: secondProgram.name,
                isPlanned: true,
                exercises: []
            }),
            setDoc(doc(
                firestore,
                userPath(account.uid, `cycles/${cycleId}/reports/report-main`)
            ), {
                date: reportDate,
                metrics: [
                    { name: 'Вес', value: '82' },
                    { name: 'Талия', value: '84' }
                ],
                comment: 'E2E progress report',
                photos: []
            }),
            setDoc(doc(
                firestore,
                userPath(account.uid, `cycles/${cycleId}/reports/report-second`)
            ), {
                date: previousDate,
                metrics: [{ name: 'Вес', value: '83' }],
                comment: 'Previous E2E report',
                photos: []
            }),
            setDoc(doc(firestore, userPath(account.uid, `mealLibraryFoods/${foodId}`)), {
                name: 'E2E Rice',
                nameLower: 'e2e rice',
                description: 'Immediate meal rendering fixture',
                baseAmount: 100,
                defaultAmount: 100,
                baseUnit: 'г',
                calories: 130,
                protein: 2.7,
                fat: 0.3,
                carbs: 28,
                usageCount: 0,
                lastUsedAt: 0,
                createdAt: Date.now(),
                searchTokens: buildMealSearchTokens(
                    'E2E Rice Immediate meal rendering fixture'
                ),
                searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
                source: 'user',
                libraryOwnerUid: account.uid,
                libraryContextKey: `userLib:${account.uid}`
            }),
            ...(options.seedMealMove === true ? [
                setDoc(doc(
                    firestore,
                    userPath(account.uid, `cycles/${cycleId}/meals/${reportDate}`)
                ), {
                    meal2: [{
                        foodId,
                        addedAt: Date.now() - 1_000,
                        grams: 180,
                        name: 'E2E Rice',
                        description: 'Legacy meal item without stable id',
                        baseAmount: 100,
                        baseUnit: 'г',
                        calories: 130,
                        protein: 2.7,
                        fat: 0.3,
                        carbs: 28
                    }]
                })
            ] : []),
            ...(options.seedSameNameFoods === true ? [
                setDoc(doc(
                    firestore,
                    userPath(account.uid, `mealLibraryFoods/${sameNameFoodId}`)
                ), {
                    name: 'Семечки',
                    nameLower: 'семечки',
                    description: 'Личные семечки жены',
                    baseAmount: 100,
                    defaultAmount: 35,
                    baseUnit: 'г',
                    calories: 584,
                    protein: 20.7,
                    fat: 51.5,
                    carbs: 10.5,
                    usageCount: 0,
                    lastUsedAt: 0,
                    createdAt: Date.now(),
                    searchTokens: buildMealSearchTokens(
                        'Семечки Личные семечки жены'
                    ),
                    searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
                    source: 'user',
                    libraryOwnerUid: account.uid,
                    libraryContextKey: `userLib:${account.uid}`
                }),
                setDoc(doc(
                    firestore,
                    appPath(`globalFoodCatalog/${sameNameGlobalFoodId}`)
                ), {
                    name: 'Семечки',
                    nameLower: 'семечки',
                    description: 'Семечки другого пользователя из общей базы',
                    baseAmount: 100,
                    defaultAmount: 50,
                    baseUnit: 'г',
                    calories: 650,
                    protein: 33,
                    fat: 44,
                    carbs: 22,
                    usageCount: 0,
                    lastUsedAt: 0,
                    createdAt: Date.now(),
                    createdByUid: catalogOwner.uid,
                    searchTokens: ['се', 'сем', 'семе', 'семеч', 'семечк', 'семечки'],
                    searchTokensVersion: 1
                })
            ] : []),
            ...(options.seedLegacyMealFood === true ? [
                setDoc(doc(
                    firestore,
                    userPath(account.uid, `mealLibraryFoods/${legacyFoodId}`)
                ), {
                    name: 'Семечки старые',
                    description: 'Личный продукт до появления полей сортировки',
                    baseAmount: 100,
                    defaultAmount: 25,
                    baseUnit: 'г',
                    calories: 570,
                    protein: 19,
                    fat: 49,
                    carbs: 12,
                    source: 'user'
                }),
                setDoc(doc(
                    firestore,
                    appPath(`globalFoodCatalog/${legacyGlobalFoodId}`)
                ), {
                    name: 'Семечки старые',
                    nameLower: 'семечки старые',
                    description: 'Одноимённая запись другого пользователя',
                    baseAmount: 100,
                    defaultAmount: 40,
                    baseUnit: 'г',
                    calories: 700,
                    protein: 35,
                    fat: 45,
                    carbs: 20,
                    usageCount: 0,
                    lastUsedAt: 0,
                    createdAt: Date.now(),
                    createdByUid: catalogOwner.uid,
                    searchTokens: ['се', 'сем', 'семе', 'семеч', 'семечк', 'семечки', 'ст', 'ста', 'стар', 'стары', 'старые'],
                    searchTokensVersion: 1
                })
            ] : [])
        ]);

        const requiredSeedPaths = [
            userPath(account.uid, `cycles/${cycleId}`),
            userPath(account.uid, `cycles/${cycleId}/programs/${programId}`),
            userPath(account.uid, `cycles/${cycleId}/programs/${secondProgramId}`),
            userPath(account.uid, 'journal/planned-main'),
            userPath(account.uid, 'journal/planned-second'),
            userPath(account.uid, `cycles/${cycleId}/reports/report-main`),
            userPath(account.uid, `cycles/${cycleId}/reports/report-second`),
            userPath(account.uid, `mealLibraryFoods/${foodId}`),
            ...(options.seedMealMove === true ? [
                userPath(account.uid, `cycles/${cycleId}/meals/${reportDate}`)
            ] : []),
            ...(options.seedSameNameFoods === true ? [
                userPath(account.uid, `mealLibraryFoods/${sameNameFoodId}`),
                appPath(`globalFoodCatalog/${sameNameGlobalFoodId}`)
            ] : []),
            ...(options.seedLegacyMealFood === true ? [
                userPath(account.uid, `mealLibraryFoods/${legacyFoodId}`),
                appPath(`globalFoodCatalog/${legacyGlobalFoodId}`)
            ] : [])
        ];
        const seededSnapshots = await Promise.all(
            requiredSeedPaths.map((path) => getDoc(doc(firestore, path)))
        );
        const missingPaths = requiredSeedPaths.filter((_, index) => !seededSnapshots[index].exists());
        if (missingPaths.length > 0) {
            throw new Error(`E2E seed verification failed: ${missingPaths.join(', ')}`);
        }
    });

    return {
        ...account,
        cycleId,
        programId,
        secondProgramId,
        foodId,
        sameNameFoodId,
        sameNameGlobalFoodId,
        legacyFoodId,
        legacyGlobalFoodId,
        catalogOwnerUid: catalogOwner?.uid || '',
        currentDate,
        previousDate,
        reportDate
    };
}

export async function readE2eDocument(path) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) return null;
    const environment = await getTestEnvironment();
    let result = null;
    await environment.withSecurityRulesDisabled(async (context) => {
        const snapshot = await getDoc(doc(context.firestore(), normalizedPath));
        result = snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
    });
    return result;
}

export async function writeE2eDocument(path, data, options = {}) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) throw new Error('E2E document path is required');
    const environment = await getTestEnvironment();
    await environment.withSecurityRulesDisabled(async (context) => {
        const reference = doc(context.firestore(), normalizedPath);
        if (options.merge === true) {
            await setDoc(reference, data, { merge: true });
        } else {
            await setDoc(reference, data);
        }
    });
}

export function getE2eUserPath(uid, suffix = '') {
    return userPath(uid, suffix);
}

export function getE2eAppPath(suffix = '') {
    return appPath(suffix);
}

export async function loginE2eUser(page, account) {
    await page.goto('/');
    await expect(page.locator('#auth-screen')).toBeVisible();
    await page.locator('#auth-email').fill(account.email);
    await page.locator('#auth-password').fill(account.password);
    await page.locator('#auth-login-btn').click();
    await expect(page.locator('#mode-select-screen')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('#loading-screen')).toHaveClass(/hide/, { timeout: 20000 });
}

export async function enterOwnMode(page, account, options = {}) {
    await loginE2eUser(page, account);
    await page.locator('#select-own-mode').click();
    await expect(page.locator('#cycles-content')).toBeVisible({ timeout: E2E_CYCLE_READY_TIMEOUT });
    await expect(page.locator(`.cycle-card[data-id="${account.cycleId}"]`))
        .toBeVisible({ timeout: E2E_CYCLE_READY_TIMEOUT });

    if (options.selectCycle === false) return;
    await page.locator(`.cycle-card[data-id="${account.cycleId}"]`).click();
    await expect(page.locator(`.cycle-card[data-id="${account.cycleId}"]`))
        .toHaveClass(/cycle-card--active/);
    await expect.poll(
        () => page.evaluate((cycleId) => {
            const appState = window.state || {};
            return {
                selectedCycleId: String(appState.selectedCycleId || ''),
                isProgramsLoading: Boolean(appState.isProgramsLoading),
                programCount: Array.isArray(appState.programs) ? appState.programs.length : 0,
                journalCount: Array.isArray(appState.journal) ? appState.journal.length : 0,
                reportCount: Array.isArray(appState.reports) ? appState.reports.length : 0
            };
        }, account.cycleId),
        {
            timeout: E2E_CYCLE_READY_TIMEOUT,
            intervals: [100, 250, 500, 1000]
        }
    ).toEqual({
        selectedCycleId: account.cycleId,
        isProgramsLoading: false,
        programCount: 2,
        journalCount: 2,
        reportCount: 2
    });
}

export async function openProgramsInActiveCycle(page) {
    const openButton = page.locator('.cycle-card--active .cycle-goto-programs-btn');
    await expect(openButton).toBeVisible();
    await openButton.click();
    await expect(page.locator('#programs-content .programs-list')).toBeVisible();
}

export async function openBottomNavPage(page, buttonId, expectedSelector) {
    await page.locator(`#${buttonId}`).click();
    await expect(page.locator(expectedSelector)).toBeVisible({ timeout: 15000 });
}
