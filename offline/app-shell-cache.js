const APP_SHELL_CACHE_PREFIX = 'trainingDiary:appShell:v1';
const DEFAULT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const PROGRAM_EXERCISES_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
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
