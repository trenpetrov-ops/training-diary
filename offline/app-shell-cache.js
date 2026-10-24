import { isOfflineWorkEnabled } from './offline-work-policy.js';

const APP_SHELL_CACHE_PREFIX = 'trainingDiary:appShell:v1';
const DEFAULT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const PROGRAM_EXERCISES_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SERIALIZED_BYTES = 1_500_000;
const memorySnapshots = new Map();

function normalizeKeyPart(value) {
    return encodeURIComponent(String(value || '').trim());
}

function getStorages(storage) {
    if (storage) return [storage];
    const storages = [];
    try {
        if (globalThis.localStorage) storages.push(globalThis.localStorage);
    } catch (_) {}
    try {
        if (globalThis.sessionStorage && !storages.includes(globalThis.sessionStorage)) {
            storages.push(globalThis.sessionStorage);
        }
    } catch (_) {}
    return storages;
}

export function getAppShellCacheKey(kind, ownerUid, scope = '') {
    const normalizedKind = normalizeKeyPart(kind);
    const normalizedOwnerUid = normalizeKeyPart(ownerUid);
    if (!normalizedKind || !normalizedOwnerUid) return '';
    const normalizedScope = normalizeKeyPart(scope || 'default');
    return `${APP_SHELL_CACHE_PREFIX}:${normalizedKind}:${normalizedOwnerUid}:${normalizedScope}`;
}

export function readAppShellSnapshot(kind, ownerUid, scope = '', options = {}) {
    if (!isOfflineWorkEnabled()) return null;
    const key = getAppShellCacheKey(kind, ownerUid, scope);
    if (!key) return null;
    const storages = getStorages(options.storage);
    const serializedCandidates = [];
    storages.forEach((storage) => {
        try {
            const raw = storage.getItem(key);
            if (raw) serializedCandidates.push({ raw, storage });
        } catch (_) {}
    });
    if (!options.storage && memorySnapshots.has(key)) {
        serializedCandidates.push({ raw: memorySnapshots.get(key), storage: null });
    }

    let newestRecord = null;
    serializedCandidates.forEach(({ raw, storage }) => {
        try {
            const record = JSON.parse(raw);
            if (!newestRecord || Number(record?.updatedAt || 0) > Number(newestRecord?.updatedAt || 0)) {
                newestRecord = record;
            }
        } catch (_) {
            try { storage?.removeItem?.(key); } catch (_) {}
        }
    });
    if (!newestRecord) return null;

    const updatedAt = Number(newestRecord.updatedAt || 0);
    const maxAgeMs = Number.isFinite(options.maxAgeMs)
        ? Math.max(0, Number(options.maxAgeMs))
        : DEFAULT_MAX_AGE_MS;
    if (!updatedAt || (maxAgeMs > 0 && Date.now() - updatedAt > maxAgeMs)) {
        storages.forEach((storage) => {
            try { storage.removeItem(key); } catch (_) {}
        });
        if (!options.storage) memorySnapshots.delete(key);
        return null;
    }
    return newestRecord.value ?? null;
}

export function writeAppShellSnapshot(kind, ownerUid, scope = '', value, options = {}) {
    if (!isOfflineWorkEnabled()) return false;
    const key = getAppShellCacheKey(kind, ownerUid, scope);
    if (!key || value === undefined) return false;

    try {
        const serialized = JSON.stringify({
            updatedAt: Date.now(),
            value
        });
        if (serialized.length > MAX_SERIALIZED_BYTES) return false;
        if (!options.storage) memorySnapshots.set(key, serialized);
        let persisted = false;
        getStorages(options.storage).forEach((storage) => {
            try {
                storage.setItem(key, serialized);
                persisted = true;
            } catch (_) {}
        });
        return persisted;
    } catch (_) {
        return false;
    }
}

export function isTransientAppShellSnapshot(metadata = {}) {
    return metadata?.fromCache === true && metadata?.hasPendingWrites !== true;
}

export function isAppDataListenerContextCurrent(expected = {}, current = {}) {
    const numericKeys = ['dynamicGeneration', 'cycleGeneration'];
    for (const key of numericKeys) {
        if (expected[key] == null) continue;
        if (Number(expected[key]) !== Number(current[key])) return false;
    }

    const textKeys = ['ownerUid', 'mode', 'clientId', 'cycleId'];
    for (const key of textKeys) {
        if (!Object.prototype.hasOwnProperty.call(expected, key)) continue;
        if (String(expected[key] || '') !== String(current[key] || '')) return false;
    }

    return true;
}

export function reconcileAppShellSnapshotItems(currentItems, nextItems, metadata = {}, options = {}) {
    const current = Array.isArray(currentItems) ? currentItems : [];
    const next = Array.isArray(nextItems) ? nextItems : [];
    if (!isTransientAppShellSnapshot(metadata) || current.length === 0) {
        return next.map((item) => ({ ...item }));
    }

    const key = String(options.key || 'id');
    const currentById = new Map(
        current
            .filter((item) => item?.[key] != null)
            .map((item) => [String(item[key]), item])
    );
    const seen = new Set();
    const reconciled = next.map((item) => {
        const id = item?.[key] == null ? '' : String(item[key]);
        if (!id) return { ...item };
        seen.add(id);
        const previous = currentById.get(id);
        return previous ? { ...previous, ...item } : { ...item };
    });

    // An iOS resume can briefly expose an incomplete disk-cache query.
    // Keep missing in-memory items until a local mutation or server snapshot confirms removal.
    current.forEach((item) => {
        const id = item?.[key] == null ? '' : String(item[key]);
        if (!id || seen.has(id)) return;
        reconciled.push({ ...item });
    });

    return reconciled;
}

export function reconcileTrainerClientsSnapshot(
    currentClients,
    nextClients,
    selectedClientId,
    metadata = {}
) {
    const reconciled = reconcileAppShellSnapshotItems(currentClients, nextClients, metadata);
    if (!isTransientAppShellSnapshot(metadata)) return reconciled;

    const selectedId = String(selectedClientId || '').trim();
    if (!selectedId) return reconciled;
    const previous = (Array.isArray(currentClients) ? currentClients : [])
        .find((client) => String(client?.id || '') === selectedId);
    if (!previous?.linkedUserUid || previous.linkStatus !== 'active') return reconciled;

    const selectedIndex = reconciled.findIndex((client) => String(client?.id || '') === selectedId);
    if (selectedIndex < 0) {
        reconciled.push({ ...previous });
        return reconciled;
    }

    reconciled[selectedIndex] = {
        ...reconciled[selectedIndex],
        linkedUserUid: previous.linkedUserUid,
        linkStatus: 'active'
    };
    return reconciled;
}

export function removeAppShellSnapshot(kind, ownerUid, scope = '', options = {}) {
    const key = getAppShellCacheKey(kind, ownerUid, scope);
    if (!key) return false;
    if (!options.storage) memorySnapshots.delete(key);
    let removed = false;
    getStorages(options.storage).forEach((storage) => {
        try {
            storage.removeItem(key);
            removed = true;
        } catch (_) {}
    });
    return removed;
}

export function getProgramExercisesDraftSignature(exercises = []) {
    return JSON.stringify(Array.isArray(exercises) ? exercises : []);
}

export function writeProgramExercisesDraft(
    ownerUid,
    documentPath,
    exercises,
    context = {},
    options = {}
) {
    const normalizedPath = String(documentPath || '').trim();
    if (!normalizedPath) return false;

    const snapshot = JSON.parse(JSON.stringify(Array.isArray(exercises) ? exercises : []));
    return writeAppShellSnapshot(
        'program-exercises-draft',
        ownerUid,
        normalizedPath,
        {
            documentPath: normalizedPath,
            exercises: snapshot,
            signature: getProgramExercisesDraftSignature(snapshot),
            sessionVersion: Math.max(0, Number(context.sessionVersion) || 0),
            originDeviceId: String(context.originDeviceId || '').trim(),
            savedAt: Date.now()
        },
        options
    );
}

export function readProgramExercisesDraft(ownerUid, documentPath, options = {}) {
    const normalizedPath = String(documentPath || '').trim();
    if (!normalizedPath) return null;

    const draft = readAppShellSnapshot(
        'program-exercises-draft',
        ownerUid,
        normalizedPath,
        {
            ...options,
            maxAgeMs: Number.isFinite(options.maxAgeMs)
                ? Math.max(0, Number(options.maxAgeMs))
                : PROGRAM_EXERCISES_DRAFT_MAX_AGE_MS
        }
    );
    if (!draft || !Array.isArray(draft.exercises)) return null;

    const exercises = JSON.parse(JSON.stringify(draft.exercises));
    return {
        ...draft,
        documentPath: normalizedPath,
        exercises,
        signature: String(draft.signature || getProgramExercisesDraftSignature(exercises))
    };
}

export function isProgramExercisesDraftSessionCurrent(draft, context = {}) {
    if (!draft) return false;
    const savedSessionVersion = Math.max(0, Number(draft.sessionVersion) || 0);
    const currentSessionVersion = Math.max(0, Number(context.sessionVersion) || 0);
    if (
        savedSessionVersion
        && currentSessionVersion
        && savedSessionVersion !== currentSessionVersion
    ) {
        return false;
    }

    const savedDeviceId = String(draft.originDeviceId || '').trim();
    const currentDeviceId = String(context.originDeviceId || '').trim();
    return !savedDeviceId || !currentDeviceId || savedDeviceId === currentDeviceId;
}

export function removeProgramExercisesDraft(ownerUid, documentPath, options = {}) {
    return removeAppShellSnapshot(
        'program-exercises-draft',
        ownerUid,
        String(documentPath || '').trim(),
        options
    );
}
