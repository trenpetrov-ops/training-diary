import { describe, expect, it } from 'vitest';
import { deriveAppViewPolicy } from '../../ui/app-view-policy.js';

describe('app view policy', () => {
    it('hides native chrome and bottom navigation on report forms', () => {
        const policy = deriveAppViewPolicy(
            { currentPage: 'reports', reportsView: 'form' },
            { authenticated: true, modeSelected: true }
        );

        expect(policy.bottomNavVisible).toBe(false);
        expect(policy.nativeStatusBarVisible).toBe(false);
        expect(policy.standaloneTopGap).toBe(true);
    });

    it('keeps the meal main view in normal app chrome', () => {
        const policy = deriveAppViewPolicy(
            { currentPage: 'meal', mealView: 'main', mealBarcodeScannerOpen: false },
            { authenticated: true, modeSelected: true }
        );

        expect(policy.bottomNavVisible).toBe(true);
        expect(policy.nativeStatusBarVisible).toBe(true);
        expect(policy.standaloneTopGap).toBe(false);
    });

    it('hides native chrome while a meal subpage is open', () => {
        const policy = deriveAppViewPolicy(
            { currentPage: 'meal', mealView: 'foodDetails', mealBarcodeScannerOpen: false },
            { authenticated: true, modeSelected: true }
        );

        expect(policy.nativeStatusBarVisible).toBe(false);
        expect(policy.standaloneTopGap).toBe(true);
    });

    it('restores native chrome after the barcode scanner state is cleared', () => {
        const scannerPolicy = deriveAppViewPolicy(
            { currentPage: 'meal', mealView: 'main', mealBarcodeScannerOpen: true },
            { authenticated: true, modeSelected: true }
        );
        const mainPolicy = deriveAppViewPolicy(
            { currentPage: 'meal', mealView: 'main', mealBarcodeScannerOpen: false },
            { authenticated: true, modeSelected: true }
        );

        expect(scannerPolicy.nativeStatusBarVisible).toBe(false);
        expect(mainPolicy.nativeStatusBarVisible).toBe(true);
        expect(mainPolicy.standaloneTopGap).toBe(false);
    });

    it('hides native chrome and bottom navigation in sync history', () => {
        const policy = deriveAppViewPolicy(
            { currentPage: 'syncHistory' },
            { authenticated: true, modeSelected: true }
        );

        expect(policy.bottomNavVisible).toBe(false);
        expect(policy.nativeStatusBarVisible).toBe(false);
        expect(policy.standaloneTopGap).toBe(true);
    });

    it('hides native chrome and bottom navigation in action history', () => {
        const policy = deriveAppViewPolicy(
            { currentPage: 'actionHistory' },
            { authenticated: true, modeSelected: true }
        );

        expect(policy.bottomNavVisible).toBe(false);
        expect(policy.nativeStatusBarVisible).toBe(false);
        expect(policy.standaloneTopGap).toBe(true);
    });
});
