import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    closeActionHistoryStoreForTests,
    listActionHistoryEntries,
    mergeActionHistoryEntriesFromServer,
    resetActionHistoryStoreForTests,
    saveActionHistoryEntry
} from '../../offline/action-history-store.js';

const FALLBACK_KEY = 'training-diary-action-history-fallback-v1';

function createLocalStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: vi.fn((key) => values.has(key) ? values.get(key) : null),
        setItem: vi.fn((key, value) => values.set(key, String(value))),
        removeItem: vi.fn((key) => values.delete(key))
    };
}

function replaceGlobal(name, value) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
        configurable: true,
        writable: true,
        value
    });
    return () => {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
    };
}

function createHangingIndexedDb(options = {}) {
    const close = vi.fn();
    const abort = vi.fn();
    const db = {
        close,
        transaction: vi.fn((_stores, mode) => {
            const tx = {
                abort,
                objectStore(name) {
                    if (mode === 'readwrite') {
                        return {
                            clear: vi.fn(),
                            put: vi.fn()
                        };
                    }
                    if (name === 'actions') {
                        return {
                            getAll() {
                                const request = {};
                                if (options.hangRead !== true) {
                                    queueMicrotask(() => {
                                        request.result = [];
                                        request.onsuccess?.();
                                    });
                                }
                                return request;
                            }
                        };
                    }
                    return {
                        get() {
                            const request = {};
                            if (options.hangRead !== true) {
                                queueMicrotask(() => {
                                    request.result = { id: 'state', revision: 0 };
                                    request.onsuccess?.();
                                    queueMicrotask(() => tx.oncomplete?.());
                                });
                            }
                            return request;
                        }
                    };
                }
            };
            return tx;
        })
    };
    const indexedDb = {
        open: vi.fn(() => {
            const request = { result: db, error: null };
            queueMicrotask(() => request.onsuccess?.());
            return request;
        })
    };
    return { indexedDb, db, close, abort };
}

function createEntry(index, overrides = {}) {
    return {
        id: `activity_${index}`,
        ownerUid: 'owner-store',
        coalesceKey: `action:${index}`,
        title: `Действие ${index}`,
        targets: [{
            path: `artifacts/app/users/owner-store/reports/report-${index}`,
            kind: 'document',
            before: { captured: true, exists: false, data: null },
            after: { captured: true, exists: true, data: { index } }
        }],
        createdAt: index + 1,
        updatedAt: index + 1,
        ...overrides
    };
}

describe('action history IndexedDB store', () => {
    beforeEach(async () => {
        await resetActionHistoryStoreForTests();
    });

    it('survives reopening the local database', async () => {
        await saveActionHistoryEntry(createEntry(1), { now: 1 });
        await closeActionHistoryStoreForTests();

        const restored = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(restored).toHaveLength(1);
        expect(restored[0]).toMatchObject({
            id: 'activity_1',
            title: 'Действие 1'
        });
    });

    it('persists a maximum of 50 actions and reports evicted ids', async () => {
        let lastResult;
        for (let index = 0; index < 51; index += 1) {
            lastResult = await saveActionHistoryEntry(createEntry(index), { now: index + 1 });
        }

        const entries = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(entries).toHaveLength(50);
        expect(entries[0].id).toBe('activity_50');
        expect(entries.at(-1).id).toBe('activity_1');
        expect(lastResult.evictedIds).toEqual(['activity_0']);
    });

    it('coalesces fast edits while keeping the original before state', async () => {
        await saveActionHistoryEntry(createEntry(1, {
            coalesceKey: 'set:weight',
            targets: [{
                path: 'artifacts/app/users/owner-store/programs/program-1',
                kind: 'patch',
                before: { captured: true, exists: true, data: { weight: 80 } },
                after: { captured: true, exists: true, data: { weight: 8 } }
            }]
        }), { now: 1_000 });
        const result = await saveActionHistoryEntry(createEntry(2, {
            coalesceKey: 'set:weight',
            detail: '80 → 85 кг',
            targets: [{
                path: 'artifacts/app/users/owner-store/programs/program-1',
                kind: 'patch',
                before: { captured: true, exists: true, data: { weight: 8 } },
                after: { captured: true, exists: true, data: { weight: 85 } }
            }]
        }), { now: 1_400 });

        const entries = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(result.coalesced).toBe(true);
        expect(entries).toHaveLength(1);
        expect(entries[0].targets[0].before.data.weight).toBe(80);
        expect(entries[0].targets[0].after.data.weight).toBe(85);
    });

    it('accepts a server sync confirmation with the same revision timestamp', async () => {
        await saveActionHistoryEntry(createEntry(3, {
            syncState: 'pending'
        }), { now: 2_000 });
        const [local] = await listActionHistoryEntries({ ownerUid: 'owner-store' });

        await mergeActionHistoryEntriesFromServer('owner-store', [{
            ...local,
            syncState: 'synced'
        }]);

        const [entry] = await listActionHistoryEntries({ ownerUid: 'owner-store' });
        expect(entry.syncState).toBe('synced');
    });

    it('restores a legacy fallback snapshot into IndexedDB after recovery', async () => {
        const storage = createLocalStorage({
            [FALLBACK_KEY]: JSON.stringify([createEntry(7)])
        });
        const restoreLocalStorage = replaceGlobal('localStorage', storage);
        try {
            await closeActionHistoryStoreForTests();
            const restored = await listActionHistoryEntries({ ownerUid: 'owner-store' });
            expect(restored.map((entry) => entry.id)).toEqual(['activity_7']);

            storage.removeItem(FALLBACK_KEY);
            await closeActionHistoryStoreForTests();
            const reopened = await listActionHistoryEntries({ ownerUid: 'owner-store' });
            expect(reopened.map((entry) => entry.id)).toEqual(['activity_7']);
        } finally {
            await closeActionHistoryStoreForTests();
            restoreLocalStorage();
        }
    });

    it('returns fallback history when an IndexedDB read transaction hangs', async () => {
        const storage = createLocalStorage({
            [FALLBACK_KEY]: JSON.stringify([createEntry(8)])
        });
        const hanging = createHangingIndexedDb({ hangRead: true });
        const restoreLocalStorage = replaceGlobal('localStorage', storage);
        await closeActionHistoryStoreForTests();
        const restoreIndexedDb = replaceGlobal('indexedDB', hanging.indexedDb);
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.useFakeTimers();
        try {
            const pending = listActionHistoryEntries({ ownerUid: 'owner-store' });
            await vi.advanceTimersByTimeAsync(1_600);
            const restored = await pending;

            expect(restored.map((entry) => entry.id)).toEqual(['activity_8']);
            expect(hanging.abort).toHaveBeenCalledOnce();
            expect(hanging.close).toHaveBeenCalledOnce();
            expect(warning).toHaveBeenCalledWith('[action-history] IndexedDB read timed out');
        } finally {
            vi.useRealTimers();
            restoreIndexedDb();
            restoreLocalStorage();
        }
    });

    it('keeps a session fallback when an IndexedDB write and localStorage fail', async () => {
        const storage = {
            getItem: vi.fn(() => {
                throw new Error('storage unavailable');
            }),
            setItem: vi.fn(() => {
                throw new Error('storage unavailable');
            }),
            removeItem: vi.fn()
        };
        const hanging = createHangingIndexedDb();
        const restoreLocalStorage = replaceGlobal('localStorage', storage);
        await closeActionHistoryStoreForTests();
        const restoreIndexedDb = replaceGlobal('indexedDB', hanging.indexedDb);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.useFakeTimers();
        try {
            const pending = saveActionHistoryEntry(createEntry(9), { now: 9 });
            await vi.advanceTimersByTimeAsync(1_600);
            await pending;

            restoreIndexedDb();
            delete globalThis.indexedDB;
            const restored = await listActionHistoryEntries({ ownerUid: 'owner-store' });
            expect(restored.map((entry) => entry.id)).toEqual(['activity_9']);
            expect(hanging.abort).toHaveBeenCalledOnce();
            expect(hanging.close).toHaveBeenCalledOnce();
        } finally {
            vi.useRealTimers();
            restoreIndexedDb();
            restoreLocalStorage();
        }
    });
});
