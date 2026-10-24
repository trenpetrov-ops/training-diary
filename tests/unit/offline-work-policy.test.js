import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    OFFLINE_WORK_POLICY_STORAGE_KEY,
    getOfflineWorkPolicySnapshot,
    isOfflineWorkEnabled,
    purgeOfflineAppDataStorage,
    reconcileOfflineWorkPreference,
    setOfflineWorkPreference
} from '../../offline/offline-work-policy.js';

function createStorage() {
    const values = new Map();
    return {
        get length() {
            return values.size;
        },
        key: (index) => Array.from(values.keys())[index] ?? null,
        getItem: (key) => values.get(String(key)) ?? null,
        setItem: (key, value) => values.set(String(key), String(value)),
        removeItem: (key) => values.delete(String(key)),
        clear: () => values.clear()
    };
}

const originalLocalStorage = globalThis.localStorage;
const originalSessionStorage = globalThis.sessionStorage;

describe('offline work policy', () => {
    beforeEach(() => {
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: createStorage()
        });
        Object.defineProperty(globalThis, 'sessionStorage', {
            configurable: true,
            value: createStorage()
        });
        setOfflineWorkPreference(true, { ownerUid: 'owner-1' });
    });

    afterEach(() => {
        setOfflineWorkPreference(true, { ownerUid: '' });
        if (originalLocalStorage === undefined) delete globalThis.localStorage;
        else Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: originalLocalStorage
        });
        if (originalSessionStorage === undefined) delete globalThis.sessionStorage;
        else Object.defineProperty(globalThis, 'sessionStorage', {
            configurable: true,
            value: originalSessionStorage
        });
    });

    it('persists and reconciles the server preference', () => {
        setOfflineWorkPreference(false, { ownerUid: 'owner-1' });

        expect(isOfflineWorkEnabled()).toBe(false);
        expect(getOfflineWorkPolicySnapshot()).toMatchObject({
            enabled: false,
            ownerUid: 'owner-1'
        });

        const reconciled = reconcileOfflineWorkPreference({ offlineWorkEnabled: true }, 'owner-1');
        expect(reconciled).toMatchObject({ enabled: true, changed: true });
        expect(JSON.parse(localStorage.getItem(OFFLINE_WORK_POLICY_STORAGE_KEY))).toMatchObject({
            enabled: true,
            ownerUid: 'owner-1'
        });
    });

    it('removes domain caches but keeps the mode and interface preferences', async () => {
        localStorage.setItem('trainingDiary:appShell:v1:profile:owner-1:account', 'profile');
        localStorage.setItem('mealDaySnapshot:v1:cycle-1:2026-10-24', 'meal');
        localStorage.setItem('mealOpenState', 'ui-state');
        sessionStorage.setItem('trainingDiary:pendingMediaResolution:v1', 'pending-media');

        const result = await purgeOfflineAppDataStorage();

        expect(result.removedStorageEntries).toBe(3);
        expect(localStorage.getItem('trainingDiary:appShell:v1:profile:owner-1:account')).toBeNull();
        expect(localStorage.getItem('mealDaySnapshot:v1:cycle-1:2026-10-24')).toBeNull();
        expect(sessionStorage.getItem('trainingDiary:pendingMediaResolution:v1')).toBeNull();
        expect(localStorage.getItem('mealOpenState')).toBe('ui-state');
        expect(localStorage.getItem(OFFLINE_WORK_POLICY_STORAGE_KEY)).not.toBeNull();
    });
});
