import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    cancelTransientGestures,
    getActiveTransientGestureCount,
    registerTransientGestureCleanup
} from '../../ui/transient-gesture-registry.js';

afterEach(() => {
    cancelTransientGestures('test-cleanup');
});

describe('transient gesture registry', () => {
    it('cancels every active gesture once after an app lifecycle interruption', () => {
        const firstCleanup = vi.fn();
        const secondCleanup = vi.fn();
        registerTransientGestureCleanup(firstCleanup);
        registerTransientGestureCleanup(secondCleanup);

        expect(getActiveTransientGestureCount()).toBe(2);
        expect(cancelTransientGestures('background')).toBe(2);
        expect(firstCleanup).toHaveBeenCalledWith('background');
        expect(secondCleanup).toHaveBeenCalledWith('background');
        expect(getActiveTransientGestureCount()).toBe(0);
        expect(cancelTransientGestures('foreground')).toBe(0);
    });

    it('does not call a gesture cleanup after it was normally unregistered', () => {
        const cleanup = vi.fn();
        const unregister = registerTransientGestureCleanup(cleanup);

        unregister();
        cancelTransientGestures('background');

        expect(cleanup).not.toHaveBeenCalled();
    });
});
