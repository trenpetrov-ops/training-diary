const DB_NAME = 'training-diary-meal-cache-v1';
const STORE_NAME = 'records';
const memory = new Map();
let dbPromise = null;
let hydrationPromise = null;

function canUseIndexedDb() {
    return typeof indexedDB !== 'undefined';
}

function wrapRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('meal_cache_request_failed'));
    });
}

function openDb() {
    if (!canUseIndexedDb()) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'key' });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('meal_cache_db_failed'));
        }).catch((error) => {
            console.warn('[meal-cache] IndexedDB unavailable:', error);
            dbPromise = null;
            return null;
        });
    }
    return dbPromise;
}

export function hydrateMealIndexedCache() {
    if (!hydrationPromise) {
        hydrationPromise = (async () => {
            const db = await openDb();
            if (!db) return 0;
            const tx = db.transaction(STORE_NAME, 'readonly');
            const records = await wrapRequest(tx.objectStore(STORE_NAME).getAll()).catch(() => []);
            (Array.isArray(records) ? records : []).forEach((record) => {
                if (record?.key) memory.set(record.key, record.value);
            });
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('meal-indexed-cache-ready'));
            }
            return memory.size;
        })();
    }
    return hydrationPromise;
}

export function getMealIndexedCacheRecordSync(key) {
    return memory.has(String(key)) ? memory.get(String(key)) : null;
}

export function setMealIndexedCacheRecord(key, value) {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return Promise.resolve(false);
    memory.set(normalizedKey, value);
    return openDb().then(async (db) => {
        if (!db) return false;
        const tx = db.transaction(STORE_NAME, 'readwrite');
        await wrapRequest(tx.objectStore(STORE_NAME).put({
            key: normalizedKey,
            value,
            updatedAt: Date.now()
        }));
        return true;
    }).catch((error) => {
        console.warn('[meal-cache] write failed:', error);
        return false;
    });
}

export function deleteMealIndexedCacheRecord(key) {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return Promise.resolve(false);
    memory.delete(normalizedKey);
    return openDb().then(async (db) => {
        if (!db) return false;
        const tx = db.transaction(STORE_NAME, 'readwrite');
        await wrapRequest(tx.objectStore(STORE_NAME).delete(normalizedKey));
        return true;
    }).catch(() => false);
}

export function listMealIndexedCacheKeys(prefix = '') {
    const normalizedPrefix = String(prefix || '');
    return Array.from(memory.keys()).filter((key) => key.startsWith(normalizedPrefix));
}

export async function reconcileMealCycleDaySnapshots(options = {}) {
    await hydrateMealIndexedCache();
    const cycleId = String(options.cycleId || '').trim();
    const monthKey = String(options.monthKey || '').trim();
    if (!cycleId) return [];

    const remoteDateIds = new Set(
        (Array.isArray(options.remoteDateIds) ? options.remoteDateIds : [])
            .map((value) => String(value || '').trim())
            .filter(Boolean)
    );
    const preserveDateIds = new Set(
        (Array.isArray(options.preserveDateIds) ? options.preserveDateIds : [])
            .map((value) => String(value || '').trim())
            .filter(Boolean)
    );
    const prefix = `day:${cycleId}:`;
    const removedDates = [];

    for (const key of listMealIndexedCacheKeys(prefix)) {
        const dateStr = key.slice(prefix.length);
        if (monthKey && !dateStr.startsWith(`${monthKey}-`)) continue;
        if (remoteDateIds.has(dateStr)) continue;
        if (preserveDateIds.has(dateStr)) continue;
        removedDates.push(dateStr);
        await deleteMealIndexedCacheRecord(key);
    }

    return removedDates;
}

void hydrateMealIndexedCache();
