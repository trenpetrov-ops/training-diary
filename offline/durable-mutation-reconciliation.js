export const DURABLE_SYNC_META_FIELD = '__tdSync';
export const DURABLE_SYNC_SCHEMA_VERSION = 1;

const TRANSFORM_MARKER = '__tdFirestoreTransform';
const TIMESTAMP_MARKER = '__tdFirestoreTimestamp';
const MISSING = Symbol('durable-sync-missing');
const CLOCK_DECISION_THRESHOLD_MS = 2_000;
const MAX_REASONABLE_CLOCK_DISTANCE_MS = 7 * 24 * 60 * 60 * 1000;
const MANUAL_HEALTH_RECONCILE_MODE = 'manual-health-override';
const MANUAL_HEALTH_OWN_FIELDS = [
    'date',
    'steps',
    'activeKcal',
    'restingKcal',
    'totalBurned',
    'source',
    'importSchemaVersion',
    'updatedAt'
];
const MANUAL_HEALTH_PRESERVED_FIELDS = [
    'exerciseMinutes',
    'distanceKm',
    'heartRateAvg',
    'standHours'
];

function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function normalizeComparable(value) {
    if (value === MISSING) return { __tdMissing: true };
    if (value instanceof Date) return { __tdDate: value.getTime() };
    if (Array.isArray(value)) return value.map((item) => normalizeComparable(item));
    if (!value || typeof value !== 'object') return value;

    if (value[TIMESTAMP_MARKER] === true) {
        return {
            __tdTimestamp: true,
            seconds: Number(value.seconds) || 0,
            nanoseconds: Number(value.nanoseconds) || 0
        };
    }
    if (
        value?.constructor?.name === 'Timestamp'
        && Number.isFinite(value.seconds)
        && Number.isFinite(value.nanoseconds)
    ) {
        return {
            __tdTimestamp: true,
            seconds: Number(value.seconds),
            nanoseconds: Number(value.nanoseconds)
        };
    }

    return Object.fromEntries(
        Object.keys(value)
            .sort()
            .map((key) => [key, normalizeComparable(value[key])])
    );
}

function valuesEqual(left, right) {
    if (left === right) return true;
    try {
        return JSON.stringify(normalizeComparable(left))
            === JSON.stringify(normalizeComparable(right));
    } catch (_) {
        return false;
    }
}

function cloneValue(value) {
    if (value === MISSING) return MISSING;
    if (Array.isArray(value)) return value.map((item) => cloneValue(item));
    if (!value || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, cloneValue(item)])
    );
}

function withoutSyncMeta(value) {
    if (!isPlainObject(value)) return value;
    const next = { ...value };
    delete next[DURABLE_SYNC_META_FIELD];
    return next;
}

function isManualHealthOverrideRecord(record = {}) {
    const data = isPlainObject(record.data) ? withoutSyncMeta(record.data) : {};
    const path = String(record.path || '');
    return (
        record.reconcileMode === MANUAL_HEALTH_RECONCILE_MODE
        || (
            /(?:^|\/)healthDaily\/\d{4}-\d{2}-\d{2}(?:$|\/)/.test(path)
            && data.source === 'manual'
            && Number(data.importSchemaVersion || 0) === 2
        )
    );
}

function getManualHealthEditedAt(record = {}) {
    const events = Array.isArray(record.changeContext?.events)
        ? record.changeContext.events
        : [];
    const manualEvent = [...events]
        .reverse()
        .find((event) => event?.type === 'manual-health-override');
    return Math.max(
        0,
        Number(
            manualEvent?.editedAt
            || record.mutationAt
            || record.updatedAt
            || record.createdAt
        ) || 0
    );
}

function buildManualHealthOverrideData(recordData = {}, remoteData = {}) {
    const local = isPlainObject(recordData) ? withoutSyncMeta(recordData) : {};
    const remote = isPlainObject(remoteData) ? withoutSyncMeta(remoteData) : {};
    const result = {};

    MANUAL_HEALTH_OWN_FIELDS.forEach((field) => {
        if (Object.prototype.hasOwnProperty.call(local, field)) {
            result[field] = cloneValue(local[field]);
        }
    });
    MANUAL_HEALTH_PRESERVED_FIELDS.forEach((field) => {
        const source = Object.prototype.hasOwnProperty.call(remote, field)
            ? remote
            : local;
        if (Object.prototype.hasOwnProperty.call(source, field)) {
            result[field] = cloneValue(source[field]);
        }
    });

    return result;
}

function reconcileManualHealthOverride(record = {}, remoteExists = false, remoteData = {}) {
    if (!isManualHealthOverrideRecord(record)) return null;

    const remoteSource = String(remoteData?.source || '').trim();
    if (remoteExists && remoteSource === 'manual') {
        // A second manual correction must still use the generic concurrency rules.
        return null;
    }

    const remoteImportStartedAt = Math.max(0, Number(remoteData?.importStartedAt) || 0);
    const manualEditedAt = getManualHealthEditedAt(record);
    if (
        remoteExists
        && remoteSource === 'apple_shortcuts'
        && remoteImportStartedAt > 0
        && manualEditedAt > 0
        && remoteImportStartedAt > manualEditedAt
    ) {
        return {
            resolution: 'skip',
            reason: 'newer-explicit-health-import',
            conflicts: []
        };
    }

    return {
        resolution: 'apply',
        operation: 'set',
        data: buildManualHealthOverrideData(record.data, remoteExists ? remoteData : {}),
        merge: false,
        conflicts: []
    };
}

function readSyncMeta(remoteData = {}) {
    const source = isPlainObject(remoteData?.[DURABLE_SYNC_META_FIELD])
        ? remoteData[DURABLE_SYNC_META_FIELD]
        : {};
    return {
        schemaVersion: Math.max(0, Number(source.schemaVersion) || 0),
        operationId: String(source.operationId || '').trim(),
        mutationAt: Math.max(0, Number(source.mutationAt) || 0),
        sessionVersion: Math.max(0, Number(source.sessionVersion) || 0),
        originSessionVersion: Math.max(0, Number(source.originSessionVersion) || 0),
        deviceHash: String(source.deviceHash || '').trim(),
        clockTrusted: source.clockTrusted === true,
        operation: String(source.operation || '').trim(),
        merge: source.merge === true,
        changedFields: Array.from(new Set(
            (Array.isArray(source.changedFields) ? source.changedFields : [])
                .map((field) => String(field || '').trim())
                .filter(Boolean)
        ))
    };
}

function chooseConcurrentValue(context = {}) {
    const localAt = Math.max(0, Number(context.localMutationAt) || 0);
    const remoteAt = Math.max(0, Number(context.remoteMeta?.mutationAt) || 0);
    const bothClocksTrusted = context.localClockTrusted === true
        && context.remoteMeta?.clockTrusted === true;
    const distance = Math.abs(localAt - remoteAt);

    if (
        bothClocksTrusted
        && localAt
        && remoteAt
        && distance >= CLOCK_DECISION_THRESHOLD_MS
        && distance <= MAX_REASONABLE_CLOCK_DISTANCE_MS
    ) {
        return localAt > remoteAt ? 'local' : 'remote';
    }

    const localSessionVersion = Math.max(0, Number(context.localSessionVersion) || 0);
    const remoteSessionVersion = Math.max(0, Number(context.remoteMeta?.sessionVersion) || 0);
    if (localSessionVersion && remoteSessionVersion && localSessionVersion !== remoteSessionVersion) {
        return localSessionVersion > remoteSessionVersion ? 'local' : 'remote';
    }

    if (
        localAt
        && remoteAt
        && distance >= CLOCK_DECISION_THRESHOLD_MS
        && distance <= MAX_REASONABLE_CLOCK_DISTANCE_MS
    ) {
        return localAt > remoteAt ? 'local' : 'remote';
    }

    return 'conflict';
}

function isNewerVersionFromSameDevice(record = {}, remoteMeta = {}) {
    const localDeviceHash = String(record.originDeviceHash || '').trim();
    const remoteDeviceHash = String(remoteMeta.deviceHash || '').trim();
    if (!localDeviceHash || localDeviceHash !== remoteDeviceHash) return false;

    const localFields = Object.keys(
        record?.data && typeof record.data === 'object' && !Array.isArray(record.data)
            ? record.data
            : {}
    ).filter((field) => field !== DURABLE_SYNC_META_FIELD);
    const remoteFields = new Set(remoteMeta.changedFields || []);
    const remoteCoversLocal = (
        remoteMeta.operation === 'delete'
        || (remoteMeta.operation === 'set' && remoteMeta.merge !== true)
        || (
            localFields.length > 0
            && localFields.every((field) => remoteFields.has(field))
        )
    );
    if (!remoteCoversLocal) return false;

    const localSessionVersion = Math.max(0, Number(record.sessionVersion) || 0);
    const remoteSessionVersion = Math.max(
        0,
        Number(remoteMeta.originSessionVersion || remoteMeta.sessionVersion) || 0
    );
    if (
        localSessionVersion
        && remoteSessionVersion
        && remoteSessionVersion > localSessionVersion
    ) {
        return true;
    }

    const localAt = Math.max(
        0,
        Number(record.mutationAt || record.updatedAt || record.createdAt) || 0
    );
    const remoteAt = Math.max(0, Number(remoteMeta.mutationAt) || 0);
    return record.clockTrusted === true
        && remoteMeta.clockTrusted === true
        && localSessionVersion === remoteSessionVersion
        && remoteAt > localAt;
}

function hasStableObjectIds(items = []) {
    return items.every((item) => (
        isPlainObject(item)
        && String(item.id || '').trim()
    ));
}

function getConcurrentAdditionIdentity(item) {
    if (!isPlainObject(item)) return '';
    const foodId = String(item.foodId || '').trim();
    if (foodId) return `food:${foodId}`;
    const recipeId = String(item.recipeId || '').trim();
    if (recipeId) return `recipe:${recipeId}`;
    return '';
}

function groupConcurrentAdditions(items, baseMap) {
    const groups = new Map();
    (Array.isArray(items) ? items : []).forEach((item) => {
        const id = String(item?.id || '').trim();
        const identity = getConcurrentAdditionIdentity(item);
        if (!id || !identity || baseMap.has(id)) return;
        if (!groups.has(identity)) groups.set(identity, []);
        groups.get(identity).push(item);
    });
    return groups;
}

function mergeStableIdArrays(base, local, remote, context, path) {
    const allArrays = [base, local, remote].filter((value) => value !== MISSING);
    if (!allArrays.every(Array.isArray)) return null;
    if (!allArrays.every((items) => hasStableObjectIds(items))) return null;

    const toMap = (items) => new Map(
        (Array.isArray(items) ? items : [])
            .map((item) => [String(item.id || '').trim(), item])
            .filter(([id]) => id)
    );
    const baseMap = toMap(base);
    const localMap = toMap(local);
    const remoteMap = toMap(remote);
    const baseIdentities = new Set(
        Array.from(baseMap.values())
            .map((item) => getConcurrentAdditionIdentity(item))
            .filter(Boolean)
    );
    const localAdditions = groupConcurrentAdditions(local, baseMap);
    const remoteAdditions = groupConcurrentAdditions(remote, baseMap);
    const ignoredIds = new Set();
    const semanticConflicts = [];

    localAdditions.forEach((localItems, identity) => {
        const remoteItems = remoteAdditions.get(identity) || [];
        if (
            baseIdentities.has(identity)
            || localItems.length !== 1
            || remoteItems.length !== 1
        ) {
            return;
        }

        const localId = String(localItems[0]?.id || '').trim();
        const remoteId = String(remoteItems[0]?.id || '').trim();
        if (!localId || !remoteId || localId === remoteId) return;

        const decision = chooseConcurrentValue(context);
        if (decision === 'local') {
            ignoredIds.add(remoteId);
            return;
        }
        if (decision === 'remote') {
            ignoredIds.add(localId);
            return;
        }

        // Keep the server item in the tentative value, but require a manual choice.
        ignoredIds.add(localId);
        semanticConflicts.push({
            path: `${path}[${identity}]`,
            base: undefined,
            local: cloneValue(localItems[0]),
            remote: cloneValue(remoteItems[0])
        });
    });

    const order = [];
    [remote, local, base].forEach((items) => {
        (Array.isArray(items) ? items : []).forEach((item) => {
            const id = String(item?.id || '').trim();
            if (id && !ignoredIds.has(id) && !order.includes(id)) order.push(id);
        });
    });

    const result = [];
    const conflicts = [...semanticConflicts];
    order.forEach((id) => {
        const merged = mergeNode(
            baseMap.has(id) ? baseMap.get(id) : MISSING,
            localMap.has(id) ? localMap.get(id) : MISSING,
            remoteMap.has(id) ? remoteMap.get(id) : MISSING,
            context,
            `${path}[${id}]`
        );
        conflicts.push(...merged.conflicts);
        if (merged.value !== MISSING) result.push(merged.value);
    });
    return { value: result, conflicts };
}

function mergeObjects(base, local, remote, context, path) {
    const baseObject = isPlainObject(base) ? base : {};
    const localObject = isPlainObject(local) ? local : {};
    const remoteObject = isPlainObject(remote) ? remote : {};
    const keys = Array.from(new Set([
        ...Object.keys(baseObject),
        ...Object.keys(localObject),
        ...Object.keys(remoteObject)
    ])).filter((key) => key !== DURABLE_SYNC_META_FIELD);
    const result = {};
    const conflicts = [];

    keys.forEach((key) => {
        const merged = mergeNode(
            Object.prototype.hasOwnProperty.call(baseObject, key) ? baseObject[key] : MISSING,
            Object.prototype.hasOwnProperty.call(localObject, key) ? localObject[key] : MISSING,
            Object.prototype.hasOwnProperty.call(remoteObject, key) ? remoteObject[key] : MISSING,
            context,
            path ? `${path}.${key}` : key
        );
        conflicts.push(...merged.conflicts);
        if (merged.value !== MISSING) result[key] = merged.value;
    });
    return { value: result, conflicts };
}

function mergeNode(base, local, remote, context, path = '') {
    if (valuesEqual(local, base)) {
        return { value: cloneValue(remote), conflicts: [] };
    }
    if (valuesEqual(remote, base)) {
        return { value: cloneValue(local), conflicts: [] };
    }
    if (valuesEqual(local, remote)) {
        return { value: cloneValue(local), conflicts: [] };
    }

    if (Array.isArray(local) || Array.isArray(remote) || Array.isArray(base)) {
        const keyedMerge = mergeStableIdArrays(base, local, remote, context, path);
        if (keyedMerge) return keyedMerge;
    }

    if (
        (local === MISSING || isPlainObject(local))
        && (remote === MISSING || isPlainObject(remote))
        && (base === MISSING || isPlainObject(base))
        && local !== MISSING
        && remote !== MISSING
    ) {
        return mergeObjects(base, local, remote, context, path);
    }

    const decision = chooseConcurrentValue(context);
    if (decision === 'local') return { value: cloneValue(local), conflicts: [] };
    if (decision === 'remote') return { value: cloneValue(remote), conflicts: [] };
    return {
        value: cloneValue(remote),
        conflicts: [{
            path: String(path || 'document'),
            base: base === MISSING ? undefined : cloneValue(base),
            local: local === MISSING ? undefined : cloneValue(local),
            remote: remote === MISSING ? undefined : cloneValue(remote)
        }]
    };
}

function getPathValue(source, path) {
    const segments = String(path || '').split('.').filter(Boolean);
    let cursor = source;
    for (const segment of segments) {
        if (!cursor || typeof cursor !== 'object' || !(segment in cursor)) return MISSING;
        cursor = cursor[segment];
    }
    return cursor;
}

function isTransform(value, method = '') {
    return isPlainObject(value)
        && String(value[TRANSFORM_MARKER] || '') === method;
}

function isMutationAlreadyReflected(record = {}, remoteExists = false, remoteData = {}) {
    if (!remoteExists || !isPlainObject(record.data) || !isPlainObject(remoteData)) {
        return false;
    }

    const source = withoutSyncMeta(record.data);
    if (record.operation === 'update' || record.merge === true) {
        let comparableFields = 0;
        for (const [path, localValue] of Object.entries(source)) {
            if (isTransform(localValue, 'serverTimestamp')) continue;
            if (
                isTransform(localValue, 'increment')
                || isTransform(localValue, 'arrayUnion')
                || isTransform(localValue, 'arrayRemove')
            ) {
                return false;
            }

            comparableFields += 1;
            const remoteValue = getPathValue(remoteData, path);
            if (isTransform(localValue, 'deleteField')) {
                if (remoteValue !== MISSING) return false;
            } else if (!valuesEqual(localValue, remoteValue)) {
                return false;
            }
        }
        return comparableFields > 0;
    }

    if (record.operation !== 'set') return false;

    const ignoredDynamicFields = new Set();
    const localComparable = {};
    Object.entries(source).forEach(([key, value]) => {
        if (isTransform(value, 'serverTimestamp')) {
            ignoredDynamicFields.add(key);
            return;
        }
        localComparable[key] = value;
    });
    const remoteComparable = Object.fromEntries(
        Object.entries(remoteData)
            .filter(([key]) => !ignoredDynamicFields.has(key))
    );
    return valuesEqual(localComparable, remoteComparable);
}

function reconcilePatch(record, baseData, remoteData, context) {
    const source = isPlainObject(record.data) ? record.data : {};
    const patch = {};
    const conflicts = [];
    let meaningfulChanges = 0;
    let serverTimestampValue = null;

    Object.entries(source).forEach(([path, localValue]) => {
        if (path === DURABLE_SYNC_META_FIELD) return;
        if (isTransform(localValue, 'serverTimestamp')) {
            serverTimestampValue = localValue;
            return;
        }
        if (
            isTransform(localValue, 'increment')
            || isTransform(localValue, 'arrayUnion')
            || isTransform(localValue, 'arrayRemove')
        ) {
            patch[path] = cloneValue(localValue);
            meaningfulChanges += 1;
            return;
        }

        const desiredValue = isTransform(localValue, 'deleteField')
            ? MISSING
            : localValue;
        const merged = mergeNode(
            getPathValue(baseData, path),
            desiredValue,
            getPathValue(remoteData, path),
            context,
            path
        );
        conflicts.push(...merged.conflicts);
        if (
            merged.value !== MISSING
            && !valuesEqual(merged.value, getPathValue(remoteData, path))
        ) {
            patch[path] = merged.value;
            meaningfulChanges += 1;
        } else if (
            merged.value === MISSING
            && getPathValue(remoteData, path) !== MISSING
        ) {
            patch[path] = { [TRANSFORM_MARKER]: 'deleteField' };
            meaningfulChanges += 1;
        }
    });

    if (meaningfulChanges > 0 && serverTimestampValue) {
        const timestampKey = Object.keys(source)
            .find((key) => isTransform(source[key], 'serverTimestamp'));
        if (timestampKey) patch[timestampKey] = serverTimestampValue;
    }
    return { patch, conflicts, meaningfulChanges };
}

export function buildDurableSyncMetadata(record = {}, sessionContext = {}) {
    const changedFields = Object.keys(
        record?.data && typeof record.data === 'object' && !Array.isArray(record.data)
            ? record.data
            : {}
    ).filter((field) => field !== DURABLE_SYNC_META_FIELD);
    return {
        schemaVersion: DURABLE_SYNC_SCHEMA_VERSION,
        operationId: String(record.revision || record.key || '').trim(),
        mutationAt: Math.max(0, Number(record.mutationAt || record.updatedAt || record.createdAt) || 0),
        sessionVersion: Math.max(
            0,
            Number(sessionContext.sessionVersion || record.sessionVersion) || 0
        ),
        originSessionVersion: Math.max(0, Number(record.sessionVersion) || 0),
        deviceHash: String(
            sessionContext.originDeviceHash || record.originDeviceHash || ''
        ).trim(),
        clockTrusted: record.clockTrusted === true,
        operation: String(record.operation || '').trim(),
        merge: record.merge === true,
        changedFields
    };
}

export function attachDurableSyncMetadata(data, metadata) {
    const source = isPlainObject(data) ? data : {};
    return {
        ...source,
        [DURABLE_SYNC_META_FIELD]: { ...(metadata || {}) }
    };
}

export function reconcileDurableMutation(record = {}, remote = {}, sessionContext = {}) {
    const remoteExists = remote.exists === true;
    const remoteDataWithMeta = isPlainObject(remote.data) ? remote.data : {};
    const remoteData = withoutSyncMeta(remoteDataWithMeta);
    const remoteMeta = readSyncMeta(remoteDataWithMeta);
    const baseSnapshot = record.baseSnapshot && typeof record.baseSnapshot === 'object'
        ? record.baseSnapshot
        : null;
    const baseCaptured = baseSnapshot?.captured === true;
    const baseExists = baseSnapshot?.exists === true;
    const baseData = baseExists && isPlainObject(baseSnapshot?.data)
        ? withoutSyncMeta(baseSnapshot.data)
        : {};
    const context = {
        localMutationAt: Math.max(
            0,
            Number(record.mutationAt || record.updatedAt || record.createdAt) || 0
        ),
        localSessionVersion: Math.max(0, Number(record.sessionVersion) || 0),
        localClockTrusted: record.clockTrusted === true,
        remoteMeta
    };

    // A manual activity correction is an explicit user decision. A result from
    // an Apple Health request that started before that correction must not turn
    // the queued edit into a conflict. A deliberately started newer import,
    // however, remains the latest user action and is kept.
    const manualHealthResolution = reconcileManualHealthOverride(
        record,
        remoteExists,
        remoteData
    );
    if (manualHealthResolution) return manualHealthResolution;

    if (
        remoteExists
        && remoteMeta.operationId
        && remoteMeta.operationId === String(record.revision || '')
    ) {
        return { resolution: 'skip', reason: 'already-applied', conflicts: [] };
    }

    // A later write from the same installation is a successor, not a conflict.
    // This is important after a session transfer: an old mid-edit snapshot must
    // never be offered as a replacement for the final snapshot saved later.
    if (remoteExists && isNewerVersionFromSameDevice(record, remoteMeta)) {
        return {
            resolution: 'skip',
            reason: 'newer-same-device-version',
            conflicts: []
        };
    }

    if (record.reconcileMode === 'create-if-absent') {
        if (!remoteExists) {
            return {
                resolution: 'apply',
                operation: 'set',
                data: record.data || {},
                merge: record.merge === true,
                conflicts: []
            };
        }
        return { resolution: 'skip', reason: 'remote-document-exists', conflicts: [] };
    }

    // A delete that already reached Firestore is complete even when the app
    // was suspended before the local queue could remove its acknowledgement.
    if (record.operation === 'delete' && !remoteExists) {
        return { resolution: 'skip', reason: 'already-deleted', conflicts: [] };
    }

    // The app may be suspended after Firestore accepted a write but before the
    // durable queue removed its local record. Matching deterministic fields
    // mean the mutation is already safe and must not become a false conflict.
    if (isMutationAlreadyReflected(record, remoteExists, remoteData)) {
        return {
            resolution: 'skip',
            reason: 'local-change-already-reflected',
            conflicts: []
        };
    }

    if (!baseCaptured || record.operation === 'batch') {
        return {
            resolution: 'conflict',
            reason: !baseCaptured ? 'base-snapshot-missing' : 'atomic-batch-requires-review',
            conflicts: []
        };
    }

    if (record.operation === 'delete') {
        if (record.reconcileMode === 'merge-delete' && baseExists) {
            const merged = mergeNode(baseData, {}, remoteData, context);
            if (merged.conflicts.length) {
                return {
                    resolution: 'conflict',
                    reason: 'delete-conflict',
                    conflicts: merged.conflicts
                };
            }
            if (
                isPlainObject(merged.value)
                && Object.keys(merged.value).length > 0
            ) {
                if (valuesEqual(merged.value, remoteData)) {
                    return { resolution: 'skip', reason: 'remote-version-kept', conflicts: [] };
                }
                return {
                    resolution: 'apply',
                    operation: 'set',
                    data: merged.value,
                    merge: false,
                    conflicts: []
                };
            }
            return { resolution: 'apply', operation: 'delete', data: null, conflicts: [] };
        }
        if (baseExists && valuesEqual(baseData, remoteData)) {
            return { resolution: 'apply', operation: 'delete', data: null, conflicts: [] };
        }
        const decision = chooseConcurrentValue(context);
        if (decision === 'local') {
            return { resolution: 'apply', operation: 'delete', data: null, conflicts: [] };
        }
        if (decision === 'remote') {
            return { resolution: 'skip', reason: 'remote-delete-conflict-won', conflicts: [] };
        }
        return {
            resolution: 'conflict',
            reason: 'delete-conflict',
            conflicts: [{ path: 'document' }]
        };
    }

    if (!remoteExists && record.operation === 'update') {
        return {
            resolution: 'conflict',
            reason: 'remote-document-missing',
            conflicts: [{ path: 'document' }]
        };
    }

    if (record.operation === 'update' || record.merge === true) {
        const merged = reconcilePatch(record, baseData, remoteData, context);
        if (merged.conflicts.length) {
            return {
                resolution: 'conflict',
                reason: 'content-conflict',
                conflicts: merged.conflicts
            };
        }
        if (!merged.meaningfulChanges) {
            return { resolution: 'skip', reason: 'remote-version-kept', conflicts: [] };
        }
        return {
            resolution: 'apply',
            operation: remoteExists ? 'update' : 'set',
            data: merged.patch,
            merge: !remoteExists,
            conflicts: []
        };
    }

    const merged = mergeNode(
        baseExists ? baseData : MISSING,
        isPlainObject(record.data) ? withoutSyncMeta(record.data) : {},
        remoteExists ? remoteData : MISSING,
        context
    );
    if (merged.conflicts.length) {
        return {
            resolution: 'conflict',
            reason: 'content-conflict',
            conflicts: merged.conflicts
        };
    }
    if (merged.value === MISSING) {
        return { resolution: 'skip', reason: 'remote-version-kept', conflicts: [] };
    }
    if (remoteExists && valuesEqual(merged.value, remoteData)) {
        return { resolution: 'skip', reason: 'remote-version-kept', conflicts: [] };
    }
    return {
        resolution: 'apply',
        operation: 'set',
        data: merged.value,
        merge: false,
        conflicts: []
    };
}
