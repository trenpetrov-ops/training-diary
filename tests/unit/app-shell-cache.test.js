import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getAppShellCacheKey,
    readAppShellSnapshot,
    writeAppShellSnapshot
} from '../../offline/app-shell-cache.js';

function createStorage() {
    const values = new Map();
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key)
    };
}

describe('app shell cache', () => {
    beforeEach(() => {
        vi.useRealTimers();
    });

    it('keeps snapshots separated by user and screen scope', () => {
        const storage = createStorage();
        writeAppShellSnapshot('cycles', 'user-1', 'own', [{ id: 'a' }], { storage });
        writeAppShellSnapshot('cycles', 'user-1', 'client-2', [{ id: 'b' }], { storage });

        expect(readAppShellSnapshot('cycles', 'user-1', 'own', { storage })).toEqual([{ id: 'a' }]);
        expect(readAppShellSnapshot('cycles', 'user-1', 'client-2', { storage })).toEqual([{ id: 'b' }]);
        expect(readAppShellSnapshot('cycles', 'user-2', 'own', { storage })).toBeNull();
    });

    it('drops an expired snapshot instead of showing stale account data', () => {
        const storage = createStorage();
        const key = getAppShellCacheKey('profile', 'user-1');
        storage.setItem(key, JSON.stringify({
            updatedAt: Date.now() - 10_000,
            value: { firstName: 'Иван' }
        }));

        expect(readAppShellSnapshot('profile', 'user-1', '', {
            storage,
            maxAgeMs: 1_000
        })).toBeNull();
        expect(storage.getItem(key)).toBeNull();
    });

    it('fails safely when device storage rejects a write', () => {
        const storage = {
            getItem: () => null,
            setItem: () => {
                throw new DOMException('Quota exceeded', 'QuotaExceededError');
            },
            removeItem: () => {}
        };

        expect(writeAppShellSnapshot('profile', 'user-1', '', { firstName: 'Иван' }, { storage })).toBe(false);
    });
});
