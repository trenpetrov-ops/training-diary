const STRUCTURE_KIND = 'structure-op-v3';
let structureOperationCounter = 0;

function clone(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
}

function stableHash(value) {
    let hash = 2166136261;
    const input = String(value || '');
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
}

function normalizeId(value) {
    return String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 120);
}

function createRandomId(prefix) {
    try {
        if (globalThis.crypto?.randomUUID) {
            return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
        }
    } catch (_) {}
    structureOperationCounter = (structureOperationCounter + 1) % 1000000;
    return `${prefix}_${Date.now().toString(36)}_${structureOperationCounter.toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createSupplementEntityId(name = '') {
    const normalizedName = String(name || '').trim().toLowerCase();
    if (normalizedName) {
        return `sup_name_${stableHash(normalizedName)}_${normalizedName.length.toString(36)}`;
    }
    return createRandomId('sup');
}

export function createSupplementMergeId() {
    return createRandomId('merge');
}

export function createSupplementStructureOperationId(deviceId = '') {
    const devicePart = normalizeId(deviceId).slice(-32) || 'device';
    return createRandomId(`op_${devicePart}`);
}

function normalizeSlot(value, fallback) {
    const slot = Number(value);
    return Number.isInteger(slot) && slot >= 0 ? slot : fallback;
}

function normalizeSupplementMeta(item, index, usedIds, activeSlotCounts) {
    const source = item && typeof item === 'object' && !Array.isArray(item)
        ? item
        : { name: item };
    const name = String(source.name || '').trim();
    if (!name) return null;

    const slot = normalizeSlot(source.slot, index);
    const archived = Boolean(source.archived);
    const activeSlotCount = activeSlotCounts.get(slot) || 0;
    let id = normalizeId(source.id || source.supplementId);
    if (!id) {
        id = archived || activeSlotCount > 0
            ? `legacy_history_${slot}_${stableHash(name)}`
            : `legacy_slot_${slot}`;
    }
    if (usedIds.has(id)) {
        id = `${id}_${stableHash(`${name}:${index}`)}`;
    }
    usedIds.add(id);
    if (!archived) activeSlotCounts.set(slot, activeSlotCount + 1);

    return {
        id,
        name,
        shortName: String(source.shortName || name).trim().slice(0, 7),
        archived,
        slot,
        aliases: Array.from(new Set(
            (Array.isArray(source.aliases) ? source.aliases : [])
                .map((alias) => String(alias || '').trim())
                .filter((alias) => alias && alias !== name)
        ))
    };
}

function findSupplementByName(supplements, name) {
    const normalizedName = String(name || '').trim();
    return supplements.find((item) => item.name === normalizedName) || null;
}

function normalizeMerge(merge, index, supplements, usedIds) {
    if (!merge || typeof merge !== 'object' || Array.isArray(merge)) return null;
    const supplement = supplements.find((item) => item.id === merge.supplementId)
        || findSupplementByName(supplements, merge.supplementName);
    const supplementId = normalizeId(merge.supplementId || supplement?.id);
    const supplementName = String(merge.supplementName || supplement?.name || '').trim();
    const startDate = String(merge.startDate || '').trim();
    const endDate = String(merge.endDate || '').trim();
    if (!supplementId || !supplementName || !startDate || !endDate) return null;

    const slot = normalizeSlot(merge.slot, supplement?.slot ?? 0);
    let id = normalizeId(merge.id || merge.mergeId);
    if (!id) {
        id = `merge_legacy_${stableHash(`${supplementId}:${slot}:${startDate}:${endDate}:${index}`)}`;
    }
    if (usedIds.has(id)) id = `${id}_${index}`;
    usedIds.add(id);

    return {
        id,
        supplementId,
        supplementName,
        slot,
        startDate,
        endDate,
        ...(String(merge.anchorDate || '').trim()
            ? { anchorDate: String(merge.anchorDate).trim() }
            : {})
    };
}

export function ensureSupplementStructureV3Ids(planData) {
    const plan = clone(planData || { supplements: [], data: [], doseMerges: [] });
    const sourceSupplements = Array.isArray(plan.supplements) ? plan.supplements : [];
    const usedSupplementIds = new Set();
    const activeSlotCounts = new Map();
    plan.supplements = sourceSupplements
        .map((item, index) => normalizeSupplementMeta(
            item,
            index,
            usedSupplementIds,
            activeSlotCounts
        ))
        .filter(Boolean);
    const occupiedActiveSlots = new Set();
    plan.supplements
        .filter((item) => !item.archived)
        .sort((left, right) => (
            left.slot - right.slot
            || String(left.id).localeCompare(String(right.id))
        ))
        .forEach((item) => {
            let slot = item.slot;
            while (occupiedActiveSlots.has(slot)) slot += 1;
            item.slot = slot;
            occupiedActiveSlots.add(slot);
        });

    const usedMergeIds = new Set();
    plan.doseMerges = (Array.isArray(plan.doseMerges) ? plan.doseMerges : [])
        .map((merge, index) => normalizeMerge(
            merge,
            index,
            plan.supplements,
            usedMergeIds
        ))
        .filter(Boolean);
    plan.data = Array.isArray(plan.data)
        ? plan.data.map((day) => ({
            ...day,
            date: String(day?.date || '').trim(),
            dayOfWeek: String(day?.dayOfWeek || '').trim(),
            doses: day?.doses && typeof day.doses === 'object' && !Array.isArray(day.doses)
                ? clone(day.doses)
                : {}
        }))
        : [];
    return plan;
}

function componentMaps(planData) {
    const plan = ensureSupplementStructureV3Ids(planData);
    return {
        plan,
        entities: new Map(plan.supplements.map((item) => [item.id, item])),
        days: new Map(plan.data.filter((day) => day.date).map((day) => [day.date, {
            date: day.date,
            dayOfWeek: day.dayOfWeek
        }])),
        merges: new Map(plan.doseMerges.map((merge) => [merge.id, merge]))
    };
}

function valuesEqual(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}

function buildFieldPatch(previous, next, fields) {
    const patch = {};
    fields.forEach((field) => {
        const before = previous ? previous[field] : null;
        const value = next ? next[field] : null;
        if (valuesEqual(before, value)) return;
        patch[field] = { before: clone(before), value: clone(value) };
    });
    return patch;
}

function diffMap(previousMap, nextMap, fields) {
    const upserts = [];
    const deletes = [];
    const ids = new Set([...previousMap.keys(), ...nextMap.keys()]);
    ids.forEach((id) => {
        const previous = previousMap.get(id) || null;
        const next = nextMap.get(id) || null;
        if (!next) {
            deletes.push({
                id,
                before: clone(previous)
            });
            return;
        }
        const fieldsPatch = buildFieldPatch(previous, next, fields);
        if (Object.keys(fieldsPatch).length > 0) {
            upserts.push({ id, fields: fieldsPatch });
        }
    });
    return { upserts, deletes };
}

export function diffSupplementStructureV3(previousPlan, nextPlan) {
    const previous = componentMaps(previousPlan);
    const next = componentMaps(nextPlan);
    const entities = diffMap(
        previous.entities,
        next.entities,
        ['name', 'shortName', 'archived', 'slot', 'aliases']
    );
    const days = diffMap(previous.days, next.days, ['date', 'dayOfWeek']);
    const merges = diffMap(
        previous.merges,
        next.merges,
        ['supplementId', 'supplementName', 'slot', 'startDate', 'endDate', 'anchorDate']
    );
    return {
        entities,
        days,
        merges,
        hasChanges: [
            entities.upserts,
            entities.deletes,
            days.upserts,
            days.deletes,
            merges.upserts,
            merges.deletes
        ].some((items) => items.length > 0)
    };
}

export function createSupplementStructureOperation(previousPlan, nextPlan, options = {}) {
    const changes = diffSupplementStructureV3(previousPlan, nextPlan);
    const resolvedConflictKeys = Array.from(new Set(
        (Array.isArray(options.resolvedConflictKeys) ? options.resolvedConflictKeys : [])
            .map((key) => String(key || '').trim())
            .filter(Boolean)
    ));
    if (!changes.hasChanges && resolvedConflictKeys.length === 0) return null;
    const deviceId = String(options.deviceId || '').trim();
    const clientUpdatedAt = Number(options.clientUpdatedAt) || Date.now();
    return {
        kind: STRUCTURE_KIND,
        schemaVersion: 3,
        operationId: String(
            options.operationId || createSupplementStructureOperationId(deviceId)
        ),
        deviceId,
        clientUpdatedAt,
        changes: {
            entities: changes.entities,
            days: changes.days,
            merges: changes.merges
        },
        ...(resolvedConflictKeys.length > 0 ? { resolvedConflictKeys } : {})
    };
}

function entryTimestamp(entry) {
    const serverTimestamp = typeof entry?.updatedAt?.toMillis === 'function'
        ? entry.updatedAt.toMillis()
        : Number(entry?.updatedAt || 0);
    const clientTimestamp = Number(entry?.clientUpdatedAt || 0);
    return serverTimestamp || clientTimestamp || 0;
}

export function sortSupplementStructureOperations(structureDocs) {
    return (Array.isArray(structureDocs) ? structureDocs : [])
        .filter((entry) => entry?.kind === STRUCTURE_KIND && entry?.changes)
        .slice()
        .sort((left, right) => {
            const timestampDifference = entryTimestamp(left) - entryTimestamp(right);
            if (timestampDifference) return timestampDifference;
            return String(left.operationId || left.id || '')
                .localeCompare(String(right.operationId || right.id || ''));
        });
}

function parseDateValue(value) {
    const match = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!match) return 0;
    return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function conflictKey(type, id, field) {
    return `${type}:${id}:${field}`;
}

function applyFieldPatch({
    component,
    componentType,
    componentId,
    field,
    change,
    operation,
    fieldVersions,
    conflicts
}) {
    const key = conflictKey(componentType, componentId, field);
    const currentValue = component[field] ?? null;
    const beforeValue = change?.before ?? null;
    const nextValue = change?.value ?? null;
    const previousVersion = fieldVersions.get(key);

    if (
        previousVersion
        && !valuesEqual(currentValue, beforeValue)
        && !valuesEqual(currentValue, nextValue)
    ) {
        conflicts.set(key, {
            key,
            componentType,
            componentId,
            field,
            previousValue: clone(currentValue),
            incomingValue: clone(nextValue),
            winnerValue: clone(nextValue),
            previousOperationId: previousVersion.operationId,
            winningOperationId: String(operation.operationId || operation.id || ''),
            detectedAt: entryTimestamp(operation)
        });
    } else if (valuesEqual(currentValue, beforeValue)) {
        conflicts.delete(key);
    }

    component[field] = clone(nextValue);
    fieldVersions.set(key, {
        operationId: String(operation.operationId || operation.id || ''),
        value: clone(nextValue)
    });
    return { previousValue: currentValue, nextValue };
}

function moveDoseName(plan, previousName, nextName) {
    if (!previousName || !nextName || previousName === nextName) return;
    plan.data.forEach((day) => {
        if (!day.doses || !Object.prototype.hasOwnProperty.call(day.doses, previousName)) return;
        if (!Object.prototype.hasOwnProperty.call(day.doses, nextName)) {
            day.doses[nextName] = day.doses[previousName];
        }
        delete day.doses[previousName];
    });
    plan.doseMerges.forEach((merge) => {
        if (merge.supplementName === previousName) merge.supplementName = nextName;
    });
}

function removeEntityFromPlan(plan, entity) {
    if (!entity) return;
    plan.supplements = plan.supplements.filter((item) => item.id !== entity.id);
    plan.data.forEach((day) => {
        if (day.doses) delete day.doses[entity.name];
    });
    plan.doseMerges = plan.doseMerges.filter(
        (merge) => merge.supplementId !== entity.id
    );
}

function applyComponentChanges(plan, operation, fieldVersions, conflicts, entityTombstones) {
    const entityMap = new Map(plan.supplements.map((item) => [item.id, item]));
    const entityChanges = operation.changes?.entities || {};

    (entityChanges.upserts || []).forEach((changeSet) => {
        let entity = entityMap.get(changeSet.id);
        const tombstone = entityTombstones.get(changeSet.id);
        const isExplicitCreate = Object.values(changeSet.fields || {})
            .every((change) => (change?.before ?? null) === null);
        if (!entity && tombstone && !isExplicitCreate) {
            const restoredCandidate = {
                ...(tombstone.before || {}),
                id: changeSet.id
            };
            Object.entries(changeSet.fields || {}).forEach(([field, change]) => {
                restoredCandidate[field] = clone(change?.value ?? null);
            });
            const key = conflictKey('supplement', changeSet.id, 'deleted');
            conflicts.set(key, {
                key,
                componentType: 'supplement',
                componentId: changeSet.id,
                field: 'deleted',
                previousValue: clone(restoredCandidate),
                incomingValue: null,
                winnerValue: null,
                previousOperationId: String(operation.operationId || operation.id || ''),
                winningOperationId: tombstone.operationId,
                detectedAt: entryTimestamp(operation)
            });
            return;
        }
        if (!entity) {
            entity = {
                id: changeSet.id,
                name: '',
                shortName: '',
                archived: false,
                slot: plan.supplements.length,
                aliases: []
            };
            plan.supplements.push(entity);
            entityMap.set(changeSet.id, entity);
            entityTombstones.delete(changeSet.id);
        }
        Object.entries(changeSet.fields || {}).forEach(([field, change]) => {
            const result = applyFieldPatch({
                component: entity,
                componentType: 'supplement',
                componentId: changeSet.id,
                field,
                change,
                operation,
                fieldVersions,
                conflicts
            });
            if (field === 'name') {
                entity.aliases = Array.from(new Set([
                    ...(Array.isArray(entity.aliases) ? entity.aliases : []),
                    String(result.previousValue || '').trim()
                ].filter((alias) => alias && alias !== result.nextValue)));
                moveDoseName(plan, result.previousValue, result.nextValue);
            }
        });
        plan.data.forEach((day) => {
            if (entity.name && !Object.prototype.hasOwnProperty.call(day.doses, entity.name)) {
                day.doses[entity.name] = '';
            }
        });
    });

    (entityChanges.deletes || []).forEach((changeSet) => {
        const entity = entityMap.get(changeSet.id);
        if (!entity) {
            entityTombstones.set(changeSet.id, {
                operationId: String(operation.operationId || operation.id || ''),
                before: clone(changeSet.before || null)
            });
            return;
        }
        const key = conflictKey('supplement', changeSet.id, 'deleted');
        const expectedEntity = changeSet.before && typeof changeSet.before === 'object'
            ? changeSet.before
            : null;
        if (expectedEntity && !valuesEqual(entity, expectedEntity)) {
            conflicts.set(key, {
                key,
                componentType: 'supplement',
                componentId: changeSet.id,
                field: 'deleted',
                previousValue: clone(entity),
                incomingValue: null,
                winnerValue: null,
                previousOperationId: '',
                winningOperationId: String(operation.operationId || operation.id || ''),
                detectedAt: entryTimestamp(operation)
            });
        }
        entityTombstones.set(changeSet.id, {
            operationId: String(operation.operationId || operation.id || ''),
            before: clone(entity)
        });
        removeEntityFromPlan(plan, entity);
        entityMap.delete(changeSet.id);
    });

    const dayMap = new Map(plan.data.map((day) => [day.date, day]));
    const dayChanges = operation.changes?.days || {};
    (dayChanges.upserts || []).forEach((changeSet) => {
        let day = dayMap.get(changeSet.id);
        if (!day) {
            day = { date: changeSet.id, dayOfWeek: '', doses: {} };
            plan.data.push(day);
            dayMap.set(changeSet.id, day);
        }
        Object.entries(changeSet.fields || {}).forEach(([field, change]) => {
            applyFieldPatch({
                component: day,
                componentType: 'day',
                componentId: changeSet.id,
                field,
                change,
                operation,
                fieldVersions,
                conflicts
            });
        });
        plan.supplements.forEach((entity) => {
            if (!Object.prototype.hasOwnProperty.call(day.doses, entity.name)) {
                day.doses[entity.name] = '';
            }
        });
    });
    (dayChanges.deletes || []).forEach((changeSet) => {
        plan.data = plan.data.filter((day) => day.date !== changeSet.id);
        dayMap.delete(changeSet.id);
    });

    const mergeMap = new Map(plan.doseMerges.map((merge) => [merge.id, merge]));
    const mergeChanges = operation.changes?.merges || {};
    (mergeChanges.upserts || []).forEach((changeSet) => {
        let merge = mergeMap.get(changeSet.id);
        if (!merge) {
            merge = { id: changeSet.id };
            plan.doseMerges.push(merge);
            mergeMap.set(changeSet.id, merge);
        }
        Object.entries(changeSet.fields || {}).forEach(([field, change]) => {
            applyFieldPatch({
                component: merge,
                componentType: 'merge',
                componentId: changeSet.id,
                field,
                change,
                operation,
                fieldVersions,
                conflicts
            });
        });
    });
    (mergeChanges.deletes || []).forEach((changeSet) => {
        plan.doseMerges = plan.doseMerges.filter((merge) => merge.id !== changeSet.id);
        mergeMap.delete(changeSet.id);
    });
}

function replayMap(value) {
    const entries = Array.isArray(value) ? value : [];
    return new Map(
        entries
            .map((entry) => {
                if (Array.isArray(entry) && entry.length >= 2) {
                    return [String(entry[0] || ''), clone(entry[1])];
                }
                return [
                    String(entry?.key || ''),
                    clone(entry?.value)
                ];
            })
            .filter(([key]) => Boolean(key))
    );
}

function replayConflicts(value) {
    return new Map(
        (Array.isArray(value) ? value : [])
            .filter((conflict) => conflict?.key)
            .map((conflict) => [String(conflict.key), clone(conflict)])
    );
}

function serializeReplayMap(value) {
    return Array.from(value.entries())
        .map(([key, item]) => {
            const clonedValue = clone(item);
            return {
                key: String(key || ''),
                value: clonedValue === undefined ? null : clonedValue
            };
        })
        .filter((entry) => Boolean(entry.key))
        .sort((left, right) => left.key.localeCompare(right.key));
}

function serializeSupplementStructureReplayState(fieldVersions, conflicts, entityTombstones) {
    return {
        fieldVersions: serializeReplayMap(fieldVersions),
        entityTombstones: serializeReplayMap(entityTombstones),
        conflicts: Array.from(conflicts.values())
            .map((conflict) => clone(conflict))
            .sort((left, right) => String(left.key || '').localeCompare(String(right.key || '')))
    };
}

export function resolveSupplementStructureV3(basePlan, structureDocs = [], options = {}) {
    const plan = ensureSupplementStructureV3Ids(basePlan);
    const initialReplayState = options?.replayState && typeof options.replayState === 'object'
        ? options.replayState
        : {};
    const fieldVersions = replayMap(initialReplayState.fieldVersions);
    const conflicts = replayConflicts(initialReplayState.conflicts);
    const entityTombstones = replayMap(initialReplayState.entityTombstones);
    const operations = sortSupplementStructureOperations(structureDocs);
    operations.forEach((operation) => {
        applyComponentChanges(
            plan,
            operation,
            fieldVersions,
            conflicts,
            entityTombstones
        );
        (Array.isArray(operation.resolvedConflictKeys)
            ? operation.resolvedConflictKeys
            : []
        ).forEach((key) => conflicts.delete(String(key || '')));
    });
    plan.data.sort((left, right) => parseDateValue(left.date) - parseDateValue(right.date));
    plan.supplements.sort((left, right) => (
        Number(left.slot) - Number(right.slot)
        || String(left.id).localeCompare(String(right.id))
    ));
    return {
        plan: ensureSupplementStructureV3Ids(plan),
        conflicts: Array.from(conflicts.values()),
        operationCount: operations.length,
        replayState: serializeSupplementStructureReplayState(
            fieldVersions,
            conflicts,
            entityTombstones
        )
    };
}

export function createSupplementStructureCompactionCheckpoint(
    basePlan,
    structureDocs = [],
    options = {}
) {
    const minimumOperationCount = Math.max(1, Number(options.minimumOperationCount) || 80);
    const batchSize = Math.max(
        minimumOperationCount,
        Number(options.batchSize) || 120
    );
    const operations = sortSupplementStructureOperations(structureDocs);
    if (operations.length < minimumOperationCount) return null;

    const prefix = operations.slice(0, batchSize);
    const resolved = resolveSupplementStructureV3(basePlan, prefix, {
        replayState: options.replayState
    });
    const operationIds = prefix
        .map((entry) => String(entry.operationId || entry.id || '').trim())
        .filter(Boolean);
    if (operationIds.length !== prefix.length) return null;

    return {
        checkpointMode: 'safe-prefix-v4',
        baseGeneration: Math.max(0, Number(options.baseGeneration) || 0),
        prefixOperationIds: operationIds,
        includedOperationIds: operationIds,
        plan: resolved.plan,
        replayState: resolved.replayState,
        conflicts: resolved.conflicts
    };
}

export function getSupplementStructureV3Kind() {
    return STRUCTURE_KIND;
}
