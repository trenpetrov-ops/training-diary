import { describe, expect, it } from 'vitest';
import {
    cleanupSupplementTransientUi,
    handleSupplementTableBottomNavAttempt,
    isSupplementsTableViewActive,
    preservePendingSupplementTableChanges,
    registerSupplementPageBridge,
    shouldBlockSupplementTablePageNavigation
} from '../../ui/supplement-page-bridge.js';

describe('supplement page bridge', () => {
    it('is safe before the lazy page module registers handlers', () => {
        const plan = { supplements: [] };
        expect(handleSupplementTableBottomNavAttempt()).toBe(false);
        expect(isSupplementsTableViewActive()).toBe(false);
        expect(preservePendingSupplementTableChanges(plan)).toBe(plan);
        expect(shouldBlockSupplementTablePageNavigation()).toBe(false);
        expect(() => cleanupSupplementTransientUi()).not.toThrow();
    });

    it('forwards navigation and table state to registered page handlers', () => {
        let cleaned = false;
        registerSupplementPageBridge({
            cleanupTransientUi: () => {
                cleaned = true;
            },
            handleBottomNavAttempt: () => true,
            isTableViewActive: () => true,
            preservePendingTableChanges: (plan) => ({ ...plan, pending: true }),
            shouldBlockPageNavigation: () => true
        });

        expect(handleSupplementTableBottomNavAttempt()).toBe(true);
        expect(isSupplementsTableViewActive()).toBe(true);
        expect(preservePendingSupplementTableChanges({ id: 'plan' })).toEqual({
            id: 'plan',
            pending: true
        });
        expect(shouldBlockSupplementTablePageNavigation()).toBe(true);
        cleanupSupplementTransientUi();
        expect(cleaned).toBe(true);
    });
});
