import { describe, expect, it } from 'vitest';

import {
    isTrainingReorderDomCurrent,
    TRAINING_REORDER_SAFETY_TIMEOUT_MS
} from '../../ui/training-reorder-lifecycle.js';

function createConnectedTree() {
    const parentEl = { isConnected: true };
    const itemEl = { isConnected: true, parentElement: parentEl };
    const handleEl = { isConnected: true };
    return { itemEl, parentEl, handleEl };
}

describe('training reorder lifecycle', () => {
    it('allows a long press only while its original DOM tree is still mounted', () => {
        expect(isTrainingReorderDomCurrent(createConnectedTree())).toBe(true);
    });

    it('rejects a delayed long press after the training page was rerendered', () => {
        const tree = createConnectedTree();
        tree.itemEl.isConnected = false;

        expect(isTrainingReorderDomCurrent(tree)).toBe(false);
    });

    it('rejects an item that was moved away from its registered list', () => {
        const tree = createConnectedTree();
        tree.itemEl.parentElement = { isConnected: true };

        expect(isTrainingReorderDomCurrent(tree)).toBe(false);
    });

    it('rejects a stale interaction handle and keeps a bounded safety timeout', () => {
        const tree = createConnectedTree();
        tree.handleEl.isConnected = false;

        expect(isTrainingReorderDomCurrent(tree)).toBe(false);
        expect(TRAINING_REORDER_SAFETY_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
        expect(TRAINING_REORDER_SAFETY_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    });
});
