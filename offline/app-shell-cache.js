const APP_SHELL_CACHE_PREFIX = 'trainingDiary:appShell:v1';
const DEFAULT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_SERIALIZED_BYTES = 1_500_000;

function normalizeKeyPart(value) {
    return encodeURIComponent(String(value || '').trim());
}

function getStorage(storage) {
    if (storage) return storage;
    try {
        return globalThis.localStorage || null;
    } catch (_) {
        return null;
    }
}

export function getAppShellCacheKey(kind, ownerUid, scope = '') {
    const normalizedKind = normalizeKeyPart(kind);
    const normalizedOwnerUid = normalizeKeyPart(ownerUid);
    if (!normalizedKind || !normalizedOwnerUid) return '';
    const normalizedScope = normalizeKeyPart(scope || 'default');
    return `${APP_SHELL_CACHE_PREFIX}:${normalizedKind}:${normalizedOwnerUid}:${normalizedScope}`;
}

export function readAppShellSnapshot(kind, ownerUid, scope = '', options = {}) {
    const storage = getStorage(options.storage);
    const key = getAppShellCacheKey(kind, ownerUid, scope);
    if (!storage || !key) return null;

    try {
        const raw = storage.getItem(key);
        if (!raw) return null;
        const record = JSON.parse(raw);
        const updatedAt = Number(record?.updatedAt || 0);
        const maxAgeMs = Number.isFinite(options.maxAgeMs)
            ? Math.max(0, Number(options.maxAgeMs))
            : DEFAULT_MAX_AGE_MS;
        if (!updatedAt || (maxAgeMs > 0 && Date.now() - updatedAt > maxAgeMs)) {
            storage.removeItem(key);
            return null;
        }
        return record?.value ?? null;
    } catch (_) {
        try {
            storage.removeItem(key);
        } catch (_) {}
        return null;
    }
}

export function writeAppShellSnapshot(kind, ownerUid, scope = '', value, options = {}) {
    const storage = getStorage(options.storage);
    const key = getAppShellCacheKey(kind, ownerUid, scope);
    if (!storage || !key || value === undefined) return false;

    try {
        const serialized = JSON.stringify({
            updatedAt: Date.now(),
            value
        });
        if (serialized.length > MAX_SERIALIZED_BYTES) return false;
        storage.setItem(key, serialized);
        return true;
    } catch (_) {
        return false;
    }
}

export function removeAppShellSnapshot(kind, ownerUid, scope = '', options = {}) {
    const storage = getStorage(options.storage);
    const key = getAppShellCacheKey(kind, ownerUid, scope);
    if (!storage || !key) return false;
    try {
        storage.removeItem(key);
        return true;
    } catch (_) {
        return false;
    }
}
