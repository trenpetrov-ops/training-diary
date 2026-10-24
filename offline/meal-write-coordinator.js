const optimisticSnapshots = new Map();
const OPTIMISTIC_SNAPSHOT_MAX_AGE_MS = 15 * 60_000;

function clonePlainValue(value) {
    if (Array.isArray(value)) return value.map((item) => clonePlainValue(item));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, clonePlainValue(item)])
    );
}

function normalizeForComparison(value) {
    if (Array.isArray(value)) return value.map((item) => normalizeForComparison(item));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
        Object.keys(value)
            .sort()
            .map((key) => [key, normalizeForComparison(value[key])])
    );
}

function fingerprint(value) {
    return JSON.stringify(normalizeForComparison(value || {}));
}

export function areMealSnapshotsEqual(left, right) {
    return fingerprint(left) === fingerprint(right);
}

export function rememberOptimisticMealSnapshot(path, snapshot) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) return null;

    const data = clonePlainValue(snapshot || {});
    const entry = {
        data,
        fingerprint: fingerprint(data),
        updatedAt: Date.now()
    };
    optimisticSnapshots.set(normalizedPath, entry);
    return clonePlainValue(entry.data);
}

export function resolveIncomingMealSnapshot(path, incomingSnapshot) {
    const normalizedPath = String(path || '').trim();
    const incoming = clonePlainValue(incomingSnapshot || {});
    const optimistic = optimisticSnapshots.get(normalizedPath);

    if (!optimistic) {
        return {
            data: incoming,
            pending: false,
            acknowledged: false
        };
    }

    if (Date.now() - Number(optimistic.updatedAt || 0) > OPTIMISTIC_SNAPSHOT_MAX_AGE_MS) {
        optimisticSnapshots.delete(normalizedPath);
        return {
            data: incoming,
            pending: false,
            acknowledged: false,
            expired: true
        };
    }

    if (optimistic.fingerprint === fingerprint(incoming)) {
        optimisticSnapshots.delete(normalizedPath);
        return {
            data: incoming,
            pending: false,
            acknowledged: true
        };
    }

    return {
        data: clonePlainValue(optimistic.data),
        pending: true,
        acknowledged: false
    };
}

export function clearOptimisticMealSnapshot(path, expectedSnapshot) {
    const normalizedPath = String(path || '').trim();
    if (expectedSnapshot !== undefined) {
        const current = optimisticSnapshots.get(normalizedPath);
        if (!current || current.fingerprint !== fingerprint(expectedSnapshot)) return false;
    }
    return optimisticSnapshots.delete(normalizedPath);
}
