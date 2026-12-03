import { afterEach, describe, expect, it, vi } from 'vitest';
import { debounce } from '../../utils/debounce.js';

describe('debounce lifecycle', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('cancels a pending callback when its screen is disposed', async () => {
        vi.useFakeTimers();
        const callback = vi.fn();
        const debounced = debounce(callback, 250);

        debounced('milk');
        debounced.cancel();
        await vi.advanceTimersByTimeAsync(300);

        expect(callback).not.toHaveBeenCalled();
    });

    it('can be used again after cancellation', async () => {
        vi.useFakeTimers();
        const callback = vi.fn();
        const debounced = debounce(callback, 250);

        debounced('old');
        debounced.cancel();
        debounced('new');
        await vi.advanceTimersByTimeAsync(250);

        expect(callback).toHaveBeenCalledOnce();
        expect(callback).toHaveBeenCalledWith('new');
    });
});
