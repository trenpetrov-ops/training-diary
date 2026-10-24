import { isOfflineWorkEnabled } from './offline-work-policy.js';

const DB_NAME = 'training-diary-meal-cache-v1';
const STORE_NAME = 'records';
const INDEXED_DB_TIMEOUT_MS = 4_000;
const memory = new Map();
let dbPromise = null;
let activeDb = null;
let hydrationPromise = null;

function canUseIndexedDb() {
    return typeof indexedDB !== 'undefined';
}

function wrapRequest(request, timeoutMs = INDEXED_DB_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error('meal_cache_request_timeout'));
        }, timeoutMs);
        const finish = (callback) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            callback();
        };
        request.onsuccess = () => finish(() => resolve(request.result));
        request.onerror = () => finish(() => reject(
            request.error || new Error('meal_cache_request_failed')
        ));
    });
}

function invalidateDbConnection(db = null) {
    if (!db || activeDb === db) {
        dbPromise = null;
        activeDb = null;
    }
    try {
        db?.close?.();
    } catch (_) {}
}

function openDb() {
    if (!isOfflineWorkEnabled()) return Promise.resolve(null);
    if (!canUseIndexedDb()) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                resolve(null);
            }, INDEXED_DB_TIMEOUT_MS);
            const finish = (callback) => {
                if (settled) return false;
                settled = true;
                clearTimeout(timer);
                callback();
                return true;
            };
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'key' });
                }
            };
            request.onsuccess = () => {
                const db = request.result;
                if (!finish(() => resolve(db))) {
                    try { db.close(); } catch (_) {}
                    return;
                }
                activeDb = db;
                db.onversionchange = () => invalidateDbConnection(db);
                db.onclose = () => {
                    if (activeDb === db) {
                        dbPromise = null;
                        activeDb = null;
                    }
                };
            };
            request.onerror = () => finish(() => reject(
                request.error || new Error('meal_cache_db_failed')
            ));
            request.onblocked = () => finish(() => resolve(null));
        }).catch((error) => {
            console.warn('[meal-cache] IndexedDB unavailable:', error);
            dbPromise = null;
            return null;
        }).then((db) => {
            if (!db) dbPromise = null;
            return db;
        });
    }
    return dbPromise;
}

async function runDbRequest(mode, createRequest, retries = 1) {
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        const db = await openDb();
        if (!db) return null;
        try {
            const tx = db.transaction(STORE_NAME, mode);
            return await wrapRequest(createRequest(tx.objectStore(STORE_NAME)));
        } catch (error) {
            lastError = error;
            invalidateDbConnection(db);
        }
    }
    if (lastError) throw lastError;
    return null;
}

export function hydrateMealIndexedCache() {
    if (!isOfflineWorkEnabled()) {
        memory.clear();
        return Promise.resolve(0);
    }
    if (!hydrationPromise) {
        hydrationPromise = (async () => {
            const records = await runDbRequest('readonly', (store) => store.getAll()).catch(() => []);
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
    if (!isOfflineWorkEnabled()) return null;
    return memory.has(String(key)) ? memory.get(String(key)) : null;
}

export function setMealIndexedCacheRecord(key, value) {
    if (!isOfflineWorkEnabled()) return Promise.resolve(false);
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return Promise.resolve(false);
    memory.set(normalizedKey, value);
    return runDbRequest('readwrite', (store) => store.put({
        key: normalizedKey,
        value,
        updatedAt: Date.now()
    }))
        .then((result) => result !== null)
        .catch((error) => {
            console.warn('[meal-cache] write failed:', error);
            return false;
        });
}

export function deleteMealIndexedCacheRecord(key) {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return Promise.resolve(false);
    memory.delete(normalizedKey);
    return runDbRequest('readwrite', (store) => store.delete(normalizedKey))
        .then((result) => result !== null)
        .catch(() => false);
}

export function listMealIndexedCacheKeys(prefix = '') {
    if (!isOfflineWorkEnabled()) return [];
    const normalizedPrefix = String(prefix || '');
    return Array.from(memory.keys()).filter((key) => key.startsWith(normalizedPrefix));
}

export async function reconcileMealCycleDaySnapshots(options = {}) {
    if (!isOfflineWorkEnabled()) return [];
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
