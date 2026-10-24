const OFFLINE_WORK_PREFERENCE_KEY = 'trainingDiary:offlineWorkPreference:v1';
const OFFLINE_DATA_DB_NAMES = Object.freeze([
    'training-diary-durable-mutations-v1',
    'training-diary-meal-cache-v1',
    'training-diary-pending-media-v1',
    'training-diary-sync-journal-v1'
]);
const OFFLINE_DATA_STORAGE_KEYS = new Set([
    'training-diary-durable-mutations-fallback-v1',
    'trainingDiary:mediaCacheFastIndex:v1',
    'trainingDiary:pendingMediaResolution:v1'
]);
const OFFLINE_DATA_STORAGE_PREFIXES = Object.freeze([
    'trainingDiary:appShell:v1:',
    'mealDaySnapshot:v1:',
    'mealMonthIndex:v1:',
    'mealWeekPresence:',
    'appleHealthDaily:v1:'
]);

const listeners = new Set();

function getLocalStorage() {
    try {
        return globalThis.localStorage || null;
    } catch (_) {
        return null;
    }
}

function normalizeStoredPreference(value) {
    if (typeof value === 'boolean') {
        return { enabled: value, ownerUid: '', updatedAt: 0 };
    }
    if (!value || typeof value !== 'object') return null;
    return {
        enabled: value.enabled !== false,
        ownerUid: String(value.ownerUid || '').trim(),
        updatedAt: Math.max(0, Number(value.updatedAt || 0) || 0)
    };
}

function readStoredPreference() {
    const storage = getLocalStorage();
    if (!storage) return null;
    try {
        return normalizeStoredPreference(
            JSON.parse(storage.getItem(OFFLINE_WORK_PREFERENCE_KEY) || 'null')
        );
    } catch (_) {
        return null;
    }
}

let preference = readStoredPreference() || {
    enabled: true,
    ownerUid: '',
    updatedAt: 0
};

function emitPreferenceChange(previous) {
    if (previous.enabled === preference.enabled && previous.ownerUid === preference.ownerUid) return;
    const snapshot = getOfflineWorkPolicySnapshot();
    listeners.forEach((listener) => {
        try {
            listener(snapshot);
        } catch (error) {
            console.warn('[offline-policy] listener failed:', error);
        }
    });
}

export function getOfflineWorkPolicySnapshot() {
    return { ...preference };
}

export function isOfflineWorkEnabled() {
    return preference.enabled !== false;
}

export function isOnlineOnlyWorkMode() {
    return !isOfflineWorkEnabled();
}

export function setOfflineWorkPreference(enabled, options = {}) {
    const previous = preference;
    preference = {
        enabled: enabled !== false,
        ownerUid: String(options.ownerUid ?? previous.ownerUid ?? '').trim(),
        updatedAt: Date.now()
    };

    const storage = getLocalStorage();
    if (storage) {
        try {
            storage.setItem(OFFLINE_WORK_PREFERENCE_KEY, JSON.stringify(preference));
        } catch (error) {
            console.warn('[offline-policy] preference could not be persisted:', error);
        }
    }

    emitPreferenceChange(previous);
    return getOfflineWorkPolicySnapshot();
}

export function reconcileOfflineWorkPreference(profile, ownerUid = '') {
    const serverEnabled = profile?.offlineWorkEnabled !== false;
    const changed = serverEnabled !== isOfflineWorkEnabled();
    const snapshot = setOfflineWorkPreference(serverEnabled, { ownerUid });
    return { ...snapshot, changed };
}

export function subscribeOfflineWorkPolicy(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function removeMatchingStorageEntries(storage) {
    if (!storage) return 0;
    const keys = [];
    try {
        for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (!key || key === OFFLINE_WORK_PREFERENCE_KEY) continue;
            if (
                OFFLINE_DATA_STORAGE_KEYS.has(key)
                || OFFLINE_DATA_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))
            ) {
                keys.push(key);
            }
        }
        keys.forEach((key) => storage.removeItem(key));
    } catch (error) {
        console.warn('[offline-policy] local cache cleanup failed:', error);
    }
    return keys.length;
}

function deleteIndexedDbDatabase(name) {
    if (typeof indexedDB === 'undefined') return Promise.resolve(false);
    return new Promise((resolve) => {
        try {
            const request = indexedDB.deleteDatabase(name);
            request.onsuccess = () => resolve(true);
            request.onerror = () => resolve(false);
            request.onblocked = () => resolve(false);
        } catch (_) {
            resolve(false);
        }
    });
}

export async function purgeOfflineAppDataStorage() {
    let removedStorageEntries = 0;
    try {
        removedStorageEntries += removeMatchingStorageEntries(globalThis.localStorage);
    } catch (_) {}
    try {
        removedStorageEntries += removeMatchingStorageEntries(globalThis.sessionStorage);
    } catch (_) {}

    const databaseResults = await Promise.all(
        OFFLINE_DATA_DB_NAMES.map((name) => deleteIndexedDbDatabase(name))
    );
    return {
        removedStorageEntries,
        deletedDatabases: databaseResults.filter(Boolean).length,
        totalDatabases: OFFLINE_DATA_DB_NAMES.length
    };
}

export const OFFLINE_WORK_POLICY_STORAGE_KEY = OFFLINE_WORK_PREFERENCE_KEY;
