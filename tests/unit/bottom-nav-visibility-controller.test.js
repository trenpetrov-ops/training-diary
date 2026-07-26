import { beforeEach, describe, expect, it } from 'vitest';

import {
    getBottomNavVisibilitySnapshot,
    releaseBottomNavBlocker,
    resetBottomNavVisibilityForTests,
    setBottomNavBlocker,
    setBottomNavPolicyVisible
} from '../../nav/bottom-nav-visibility-controller.js';

describe('bottom navigation visibility controller', () => {
    beforeEach(() => {
        resetBottomNavVisibilityForTests();
    });

    it('keeps navigation hidden until every independent blocker is released', () => {
        setBottomNavPolicyVisible(true);
        setBottomNavBlocker('meal-overlay', true);
        setBottomNavBlocker('supplement-day-details', true);

        releaseBottomNavBlocker('meal-overlay');
        expect(getBottomNavVisibilitySnapshot()).toMatchObject({
            visible: false,
            blockers: ['supplement-day-details']
        });

        releaseBottomNavBlocker('supplement-day-details');
        expect(getBottomNavVisibilitySnapshot()).toMatchObject({
            visible: true,
            blockers: []
        });
    });

    it('does not let a page blocker override the global application policy', () => {
        setBottomNavPolicyVisible(false);
        setBottomNavBlocker('meal-overlay', true);
        releaseBottomNavBlocker('meal-overlay');

        expect(getBottomNavVisibilitySnapshot()).toMatchObject({
            policyVisible: false,
            visible: false,
            blockers: []
        });
    });
});
