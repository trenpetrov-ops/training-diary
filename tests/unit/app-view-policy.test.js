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
            { currentPage: 'meal', mealView: 'main' },
            { authenticated: true, modeSelected: true }
        );

        expect(policy.bottomNavVisible).toBe(true);
        expect(policy.nativeStatusBarVisible).toBe(true);
        expect(policy.standaloneTopGap).toBe(false);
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
});
