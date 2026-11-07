import { doc, serverTimestamp } from '../firestore-ops.js';
import {
    scheduleDurableFirestoreBatch,
    scheduleDurableFirestoreMutation
} from '../durable-mutation-queue.js';
import {
    createSupplementStructureCompactionCheckpoint,
    createSupplementStructureOperation,
    ensureSupplementStructureV3Ids,
    resolveSupplementStructureV3
} from './supplements-structure-v3.js';
const SUPPLEMENT_DOSE_WRITER_DEVICE_ID_KEY = 'trainingDiary:supplementDoseWriterDeviceId:v2';
let lastSupplementDoseEditTimestamp = 0;

export function cloneSupplementPlanSnapshot(planData = { supplements: [], data: [], doseMerges: [] }) {
    return ensureSupplementStructureV3Ids(
        JSON.parse(JSON.stringify(planData || { supplements: [], data: [], doseMerges: [] }))
    );
}

function cloneSupplementDoseValue(value) {
    if (value === undefined) return '';
    return JSON.parse(JSON.stringify(value));
}

function stripSupplementIntakeFlags(value) {
    const nextValue = cloneSupplementDoseValue(value);
    if (!nextValue || typeof nextValue !== 'object' || Array.isArray(nextValue)) {
        return nextValue;
    }

    delete nextValue.taken;
    delete nextValue.completed;
    delete nextValue.done;
    delete nextValue.isTaken;
    return nextValue;
}

function encodeSupplementKey(value) {
    const normalized = String(value || '').trim();
    if (typeof TextEncoder === 'function') {
        return Array.from(new TextEncoder().encode(normalized))
            .map((byte) => byte.toString(16).padStart(2, '0'))
            .join('');
    }
    return Array.from(normalized)
        .map((character) => character.charCodeAt(0).toString(16).padStart(4, '0'))
        .join('');
}

function createSupplementDoseWriterDeviceId() {
    try {
        if (globalThis.crypto?.randomUUID) {
            return `td-${globalThis.crypto.randomUUID()}`;
        }
    } catch (_) {}
    return `td-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function getSupplementDoseWriterDeviceId() {
    try {
        const existing = String(globalThis.localStorage?.getItem?.(SUPPLEMENT_DOSE_WRITER_DEVICE_ID_KEY) || '').trim();
        if (existing) return existing;
        const next = createSupplementDoseWriterDeviceId();
        globalThis.localStorage?.setItem?.(SUPPLEMENT_DOSE_WRITER_DEVICE_ID_KEY, next);
        return next;
    } catch (_) {
        return createSupplementDoseWriterDeviceId();
    }
}

function nextSupplementDoseEditTimestamp() {
    const now = Date.now();
    lastSupplementDoseEditTimestamp = Math.max(now, lastSupplementDoseEditTimestamp + 1);
    return lastSupplementDoseEditTimestamp;
}

function normalizeSupplementIntakeUpdates(updates) {
    return Array.isArray(updates)
        ? updates
            .map((update) => ({
                dateStr: String(update?.dateStr || '').trim(),
                supplementName: String(update?.supplementName || '').trim(),
                supplementId: String(update?.supplementId || '').trim(),
                taken: Boolean(update?.taken)
            }))
            .filter((update) => update.dateStr && update.supplementName)
        : [];
}

function normalizeSupplementDoseUpdates(updates) {
    return Array.isArray(updates)
        ? updates
            .map((update) => ({
                dateStr: String(update?.dateStr || '').trim(),
                supplementName: String(update?.supplementName || '').trim(),
                supplementId: String(update?.supplementId || '').trim(),
                value: stripSupplementIntakeFlags(update?.value),
                updatedAt: Number(update?.updatedAt) || nextSupplementDoseEditTimestamp()
            }))
            .filter((update) => update.dateStr && update.supplementName)
        : [];
}

function createSupplementChangeContext(events = []) {
    const normalizedEvents = (Array.isArray(events) ? events : [])
        .filter((event) => event && typeof event === 'object' && event.type)
        .map((event, index) => ({
            ...event,
            key: String(
                event.key
                || `${event.type}:${event.dateStr || ''}:${event.supplementId || event.supplementName || index}`
            )
        }));
    return normalizedEvents.length
        ? { category: 'supplements', events: normalizedEvents }
        : null;
}

function buildSupplementIntakeChangeEvents(updates = []) {
    return normalizeSupplementIntakeUpdates(updates).map((update) => ({
        key: `intake:${update.dateStr}:${update.supplementId || update.supplementName}`,
        type: 'intake',
        dateStr: update.dateStr,
        supplementName: update.supplementName,
        supplementId: update.supplementId,
        taken: update.taken
    }));
}

function buildSupplementDoseChangeEvents(updates = []) {
    return normalizeSupplementDoseUpdates(updates).map((update) => ({
        key: `dose:${update.dateStr}:${update.supplementId || update.supplementName}`,
        type: 'dose',
        dateStr: update.dateStr,
        supplementName: update.supplementName,
        supplementId: update.supplementId,
        value: cloneSupplementDoseValue(update.value)
    }));
}

function buildSupplementStructureChangeEvents(previousPlan, nextPlan) {
    if (!previousPlan || !nextPlan) return [];
    const previous = cloneSupplementPlanSnapshot(previousPlan);
    const next = cloneSupplementPlanSnapshot(nextPlan);
    const previousById = new Map(previous.supplements.map((item) => [item.id, item]));
    const nextById = new Map(next.supplements.map((item) => [item.id, item]));
    const events = [];

    previousById.forEach((before, id) => {
        const after = nextById.get(id);
        if (!after) {
            events.push({
                key: `structure:${id}`,
                type: 'remove',
                supplementId: id,
                supplementName: before.name
            });
            return;
        }
        if (String(before.name || '').trim() !== String(after.name || '').trim()) {
            events.push({
                key: `structure:${id}:name`,
                type: 'rename',
                supplementId: id,
                supplementName: after.name,
                previousName: before.name
            });
        }
        if (Boolean(before.archived) !== Boolean(after.archived)) {
            events.push({
                key: `structure:${id}:archive`,
                type: 'archive',
                supplementId: id,
                supplementName: after.name,
                archived: Boolean(after.archived)
            });
        }
    });

    nextById.forEach((after, id) => {
        if (previousById.has(id)) return;
        events.push({
            key: `structure:${id}`,
            type: 'add',
            supplementId: id,
            supplementName: after.name
        });
    });

    const previousOrder = previous.supplements.map((item) => item.id).join('|');
    const nextOrder = next.supplements.map((item) => item.id).join('|');
    if (previousOrder !== nextOrder && !events.some((event) => ['add', 'remove'].includes(event.type))) {
        events.push({
            key: 'structure:order',
            type: 'reorder'
        });
    }
    return events;
}

function getSupplementIntakePathParts(dateStr, supplementName, supplementId = '') {
    const dateKey = `d_${String(dateStr || '').replace(/\D+/g, '')}`;
    const normalizedId = String(supplementId || '').trim();
    const supplementKey = normalizedId
        ? `i_${encodeSupplementKey(normalizedId)}`
        : `s_${encodeSupplementKey(supplementName)}`;
    return { dateKey, supplementKey };
}

function getSupplementDosePathParts(dateStr, supplementName, supplementId = '') {
    return getSupplementIntakePathParts(dateStr, supplementName, supplementId);
}

function getSupplementPlanStructureSignature(planData) {
    const plan = planData && typeof planData === 'object' ? planData : {};
    return JSON.stringify({
        supplements: Array.isArray(plan.supplements) ? plan.supplements : [],
        data: Array.isArray(plan.data)
            ? plan.data.map((dayRecord) => ({
                date: String(dayRecord?.date || ''),
                dayOfWeek: String(dayRecord?.dayOfWeek || ''),
                doseKeys: Object.keys(dayRecord?.doses || {}).sort()
            }))
            : [],
        doseMerges: Array.isArray(plan.doseMerges) ? plan.doseMerges : []
    });
}

function getSupplementPlanDoseMap(planData) {
    const result = new Map();
    const normalizedPlan = cloneSupplementPlanSnapshot(planData);
    const supplementsByName = new Map(
        normalizedPlan.supplements.map((item) => [String(item.name || '').trim(), item])
    );
    const days = Array.isArray(normalizedPlan.data) ? normalizedPlan.data : [];
    days.forEach((dayRecord) => {
        const dateStr = String(dayRecord?.date || '').trim();
        if (!dateStr) return;
        Object.entries(dayRecord?.doses || {}).forEach(([supplementName, rawDose]) => {
            const normalizedName = String(supplementName || '').trim();
            if (!normalizedName) return;
            const supplementId = String(supplementsByName.get(normalizedName)?.id || '').trim();
            result.set(`${dateStr}\u0000${supplementId || normalizedName}`, {
                dateStr,
                supplementName: normalizedName,
                supplementId,
                value: stripSupplementIntakeFlags(rawDose)
            });
        });
    });
    return result;
}

export function diffSupplementPlanSnapshots(previousPlan, nextPlan) {
    const previousDoseMap = getSupplementPlanDoseMap(previousPlan);
    const nextDoseMap = getSupplementPlanDoseMap(nextPlan);
    const allKeys = new Set([...previousDoseMap.keys(), ...nextDoseMap.keys()]);
    const doseUpdates = [];

    allKeys.forEach((key) => {
        const previousEntry = previousDoseMap.get(key);
        const nextEntry = nextDoseMap.get(key);
        const previousValue = previousEntry?.value ?? '';
        const nextValue = nextEntry?.value ?? '';
        if (JSON.stringify(previousValue) === JSON.stringify(nextValue)) return;
        doseUpdates.push({
            dateStr: nextEntry?.dateStr || previousEntry?.dateStr || '',
            supplementName: nextEntry?.supplementName || previousEntry?.supplementName || '',
            supplementId: nextEntry?.supplementId || previousEntry?.supplementId || '',
            value: nextValue
        });
    });

    return {
        doseUpdates,
        hasStructuralChanges:
            getSupplementPlanStructureSignature(previousPlan)
            !== getSupplementPlanStructureSignature(nextPlan)
    };
}

function buildSupplementCycleUpdatePayload(snapshot, intakeUpdates = [], includePlan = true) {
    const payload = includePlan ? { supplementPlan: snapshot } : {};
    normalizeSupplementIntakeUpdates(intakeUpdates).forEach((update) => {
        const { dateKey, supplementKey } = getSupplementIntakePathParts(
            update.dateStr,
            update.supplementName,
            update.supplementId
        );
        payload[`supplementIntake.${dateKey}.${supplementKey}`] = {
            taken: update.taken,
            updatedAt: Date.now()
        };
    });
    return payload;
}

function writeSupplementDoseUpdates(cycleRef, updates) {
    const writerDeviceKey = `w_${encodeSupplementKey(getSupplementDoseWriterDeviceId())}`;
    const updatesByDate = new Map();

    normalizeSupplementDoseUpdates(updates).forEach((update) => {
        const { dateKey, supplementKey } = getSupplementDosePathParts(
            update.dateStr,
            update.supplementName,
            update.supplementId
        );
        if (!updatesByDate.has(dateKey)) {
            updatesByDate.set(dateKey, {
                dateStr: update.dateStr,
                cells: {}
            });
        }
        const dayPayload = updatesByDate.get(dateKey);
        dayPayload.cells[supplementKey] = {
            writers: {
                [writerDeviceKey]: {
                    value: cloneSupplementDoseValue(update.value),
                    clientUpdatedAt: update.updatedAt,
                    updatedAt: serverTimestamp()
                }
            }
        };
    });

    return Promise.all(
        Array.from(updatesByDate.entries()).map(([dateKey, dayPayload]) => {
            const dayRef = doc(cycleRef, 'supplements', dateKey);
            return scheduleDurableFirestoreMutation({
                key: `firestore:${dayRef.path}`,
                firestore: cycleRef.firestore,
                operation: 'set',
                path: dayRef.path,
                data: {
                    kind: 'dose-day-v2',
                    dateStr: dayPayload.dateStr,
                    cells: dayPayload.cells
                },
                changeContext: createSupplementChangeContext(
                    buildSupplementDoseChangeEvents(
                        updates.filter((update) => update.dateStr === dayPayload.dateStr)
                    )
                ),
                merge: true,
                onError: (error) => {
                    console.error('[supplement-dose-save] failed:', error);
                }
            });
        })
    );
}

function createSupplementStructureOperationAction(previousPlan, nextPlan, options = {}) {
    const operation = createSupplementStructureOperation(previousPlan, nextPlan, {
        deviceId: getSupplementDoseWriterDeviceId(),
        clientUpdatedAt: nextSupplementDoseEditTimestamp(),
        resolvedConflictKeys: options.resolvedConflictKeys
    });
    if (!operation) return null;

    const structureRef = doc(
        options.cycleRef,
        'supplements',
        `structure_op_${operation.operationId}`
    );
    return {
        operation: 'set',
        path: structureRef.path,
        data: {
            ...operation,
            updatedAt: serverTimestamp()
        },
        merge: false,
        baseSnapshot: {
            captured: true,
            exists: false,
            data: null
        }
    };
}

function writeSupplementStructureOperation(cycleRef, previousPlan, nextPlan, options = {}) {
    const action = createSupplementStructureOperationAction(previousPlan, nextPlan, {
        ...options,
        cycleRef
    });
    if (!action) return Promise.resolve();
    return scheduleDurableFirestoreMutation({
        key: `firestore:${action.path}`,
        firestore: cycleRef.firestore,
        ...action,
        reconcileMode: 'create-if-absent',
        skipActionHistory: options.skipActionHistory === true,
        onError: (error) => {
            console.error('[supplement-structure-v3-save] failed:', error);
        }
    });
}

function createSupplementStructureSnapshotAction(cycleRef, snapshot) {
    const writerDeviceKey = `w_${encodeSupplementKey(getSupplementDoseWriterDeviceId())}`;
    const structureRef = doc(cycleRef, 'supplements', `structure_${writerDeviceKey}`);
    return {
        operation: 'set',
        path: structureRef.path,
        data: {
            kind: 'structure-v2',
            plan: cloneSupplementPlanSnapshot(snapshot),
            clientUpdatedAt: nextSupplementDoseEditTimestamp(),
            updatedAt: serverTimestamp()
        },
        merge: true
    };
}

function writeSupplementStructureSnapshot(cycleRef, snapshot, options = {}) {
    const action = createSupplementStructureSnapshotAction(cycleRef, snapshot);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${action.path}`,
        firestore: cycleRef.firestore,
        ...action,
        skipActionHistory: options.skipActionHistory === true,
        onError: (error) => {
            console.error('[supplement-structure-save] failed:', error);
        }
    });
}

export function queueSupplementStructureMigration(cycleRef, planData) {
    if (!cycleRef || !planData) return Promise.resolve();
    const snapshot = cloneSupplementPlanSnapshot(planData);
    return Promise.all([
        writeSupplementStructureOperation(
            cycleRef,
            { supplements: [], data: [], doseMerges: [] },
            snapshot,
            { skipActionHistory: true }
        ),
        writeSupplementStructureSnapshot(cycleRef, snapshot, {
            skipActionHistory: true
        })
    ]).then(() => undefined);
}

const handledSupplementWriteErrors = new WeakSet();

function handleSupplementWriteError(error, options, fallbackMessage) {
    if (error && typeof error === 'object') {
        if (handledSupplementWriteErrors.has(error)) return;
        handledSupplementWriteErrors.add(error);
        try {
            Object.defineProperty(error, 'supplementWriteHandled', {
                configurable: true,
                value: true
            });
        } catch (_) {}
    }
    console.error('[supplement-save] failed:', error);
    const errorMessage = options.errorMessage || fallbackMessage;
    options.onError?.(error, errorMessage);
}

export function saveSupplementPlanDocument(cycleRef, planData, options = {}) {
    return queueSupplementPlanSave(cycleRef, planData, {
        ...options,
        writeFullPlan: true,
        previousPlan: options.previousPlan || {
            supplements: [],
            data: [],
            doseMerges: []
        }
    });
}

export function queueSupplementPlanSave(cycleRef, planData, options = {}) {
    if (!cycleRef || !planData) return Promise.resolve();

    const snapshot = cloneSupplementPlanSnapshot(planData);
    const previousPlan = options.previousPlan
        ? cloneSupplementPlanSnapshot(options.previousPlan)
        : null;
    const planDiff = previousPlan
        ? diffSupplementPlanSnapshots(previousPlan, snapshot)
        : { doseUpdates: [], hasStructuralChanges: true };
    const doseUpdates = [
        ...planDiff.doseUpdates,
        ...(Array.isArray(options.doseUpdates) ? options.doseUpdates : [])
    ];
    const hasConflictResolutions = Array.isArray(options.resolvedConflictKeys)
        && options.resolvedConflictKeys.some((key) => String(key || '').trim());
    const shouldWriteFullPlan = options.writeFullPlan === true
        || !previousPlan
        || planDiff.hasStructuralChanges
        || hasConflictResolutions;
    const supplementIdsByName = new Map(
        snapshot.supplements.map((item) => [String(item.name || '').trim(), item.id])
    );
    const normalizedDoseUpdates = normalizeSupplementDoseUpdates(doseUpdates).map((update) => ({
        ...update,
        supplementId: update.supplementId
            || String(supplementIdsByName.get(update.supplementName) || '')
    }));
    const intakeUpdates = normalizeSupplementIntakeUpdates(options.intakeUpdates)
        .map((update) => ({
            ...update,
            supplementId: update.supplementId
                || String(supplementIdsByName.get(update.supplementName) || '')
        }));
    const delayMs = Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 650;
    const writes = [];

    try {
        if (normalizedDoseUpdates.length > 0) {
            // Start immediately so Firestore persists the mutation before navigation or sign-out.
            writes.push(writeSupplementDoseUpdates(cycleRef, normalizedDoseUpdates));
        }

        const cyclePayload = buildSupplementCycleUpdatePayload(
            snapshot,
            intakeUpdates,
            shouldWriteFullPlan
        );
        const cycleChangeContext = createSupplementChangeContext([
            ...buildSupplementIntakeChangeEvents(intakeUpdates),
            ...(shouldWriteFullPlan
                ? buildSupplementStructureChangeEvents(previousPlan, snapshot)
                : [])
        ]);
        if (Object.keys(cyclePayload).length > 0) {
            if (shouldWriteFullPlan) {
                const structureOperationAction = createSupplementStructureOperationAction(
                    previousPlan || { supplements: [], data: [], doseMerges: [] },
                    snapshot,
                    {
                        cycleRef,
                        resolvedConflictKeys: options.resolvedConflictKeys
                    }
                );
                const structureSnapshotAction = createSupplementStructureSnapshotAction(
                    cycleRef,
                    snapshot
                );
                const batchId = String(
                    structureOperationAction?.data?.operationId
                    || structureSnapshotAction.data.clientUpdatedAt
                );
                writes.push(scheduleDurableFirestoreBatch({
                    key: `supplement-plan:${cycleRef.path}:${batchId}`,
                    firestore: cycleRef.firestore,
                    actions: [
                        structureOperationAction,
                        structureSnapshotAction,
                        {
                            operation: 'update',
                            path: cycleRef.path,
                            data: cyclePayload
                        }
                    ].filter(Boolean),
                    changeContext: cycleChangeContext,
                    delayMs: options.flushNow === true ? 0 : delayMs,
                    onError: (error) => {
                        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
                    }
                }));
            } else {
                writes.push(scheduleDurableFirestoreMutation({
                    key: `firestore:${cycleRef.path}`,
                    firestore: cycleRef.firestore,
                    operation: 'update',
                    path: cycleRef.path,
                    data: cyclePayload,
                    changeContext: cycleChangeContext,
                    delayMs: options.flushNow === true ? 0 : delayMs,
                    onError: (error) => {
                        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
                    }
                }));
            }
        }
    } catch (error) {
        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
        return Promise.reject(error);
    }

    return Promise.all(writes).catch((error) => {
        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
        throw error;
    });
}

export function setSupplementIntakeStateValue(
    intakeState,
    dateStr,
    supplementName,
    taken,
    supplementId = ''
) {
    const nextState = JSON.parse(JSON.stringify(intakeState || {}));
    const { dateKey, supplementKey } = getSupplementIntakePathParts(
        dateStr,
        supplementName,
        supplementId
    );
    if (!nextState[dateKey] || typeof nextState[dateKey] !== 'object') nextState[dateKey] = {};
    nextState[dateKey][supplementKey] = {
        taken: Boolean(taken),
        updatedAt: Date.now()
    };
    return nextState;
}

function applyTakenFlagToDose(rawDose, taken) {
    if (rawDose && typeof rawDose === 'object' && !Array.isArray(rawDose)) {
        const nextDose = { ...rawDose };
        delete nextDose.completed;
        delete nextDose.done;
        delete nextDose.isTaken;
        if (taken) nextDose.taken = true;
        else delete nextDose.taken;
        return nextDose;
    }

    const value = rawDose == null ? '' : String(rawDose).trim();
    if (!taken || !value) return value;
    return { dosage: value, taken: true };
}

export function applySupplementIntakeOverlay(planData, intakeState) {
    const plan = cloneSupplementPlanSnapshot(planData);
    const intake = intakeState && typeof intakeState === 'object' ? intakeState : {};
    (Array.isArray(plan.data) ? plan.data : []).forEach((dayRecord) => {
        const { dateKey } = getSupplementIntakePathParts(dayRecord?.date, '');
        const dayIntake = intake[dateKey];
        if (!dayIntake || typeof dayIntake !== 'object' || !dayRecord?.doses) return;

        Object.keys(dayRecord.doses).forEach((supplementName) => {
            const supplement = plan.supplements.find((item) => item.name === supplementName);
            const supplementId = String(supplement?.id || '');
            const { supplementKey } = getSupplementIntakePathParts(
                dayRecord.date,
                supplementName,
                supplementId
            );
            const legacyNames = Array.from(new Set([
                supplementName,
                ...(Array.isArray(supplement?.aliases) ? supplement.aliases : [])
            ]));
            const legacyEntry = legacyNames
                .map((name) => getSupplementIntakePathParts(
                    dayRecord.date,
                    name
                ).supplementKey)
                .map((key) => dayIntake[key])
                .find((value) => value != null);
            const entry = dayIntake[supplementKey] ?? legacyEntry;
            if (entry == null) return;
            const taken = typeof entry === 'object' ? Boolean(entry.taken) : Boolean(entry);
            dayRecord.doses[supplementName] = applyTakenFlagToDose(dayRecord.doses[supplementName], taken);
        });
    });
    return plan;
}

function getSupplementDoseEditTimestamp(entry) {
    const serverTimestampMs = typeof entry?.updatedAt?.toMillis === 'function'
        ? entry.updatedAt.toMillis()
        : (Number.isFinite(Number(entry?.updatedAt)) ? Number(entry.updatedAt) : 0);
    const clientTimestampMs = Number.isFinite(Number(entry?.clientUpdatedAt))
        ? Number(entry.clientUpdatedAt)
        : 0;

    if (serverTimestampMs > 0 && clientTimestampMs > 0) {
        const maxClockSkewMs = 5 * 60 * 1000;
        return Math.max(
            serverTimestampMs - maxClockSkewMs,
            Math.min(clientTimestampMs, serverTimestampMs + maxClockSkewMs)
        );
    }
    if (clientTimestampMs > 0) return clientTimestampMs;
    if (serverTimestampMs > 0) return serverTimestampMs;
    return 0;
}

function getLatestSupplementDoseEdit(cellEntry) {
    const writers = cellEntry?.writers && typeof cellEntry.writers === 'object'
        ? cellEntry.writers
        : {};
    let latest = null;
    let latestWriterKey = '';

    Object.entries(writers).forEach(([writerKey, entry]) => {
        if (!entry || typeof entry !== 'object') return;
        const timestamp = getSupplementDoseEditTimestamp(entry);
        const latestTimestamp = getSupplementDoseEditTimestamp(latest);
        if (
            !latest
            || timestamp > latestTimestamp
            || (timestamp === latestTimestamp && writerKey > latestWriterKey)
        ) {
            latest = entry;
            latestWriterKey = writerKey;
        }
    });

    return latest;
}

export function resolveLatestSupplementStructurePlan(fallbackPlan, structureDocs = []) {
    let latestEntry = null;
    let latestId = '';
    (Array.isArray(structureDocs) ? structureDocs : []).forEach((entry) => {
        if (entry?.kind !== 'structure-v2' || !entry?.plan) return;
        const timestamp = getSupplementDoseEditTimestamp(entry);
        const latestTimestamp = getSupplementDoseEditTimestamp(latestEntry);
        const entryId = String(entry.id || '');
        if (
            !latestEntry
            || timestamp > latestTimestamp
            || (timestamp === latestTimestamp && entryId > latestId)
        ) {
            latestEntry = entry;
            latestId = entryId;
        }
    });
    return cloneSupplementPlanSnapshot(latestEntry?.plan || fallbackPlan);
}

function resolveLatestSupplementStructureBaseV3(structureDocs = []) {
    let latestEntry = null;
    let latestId = '';
    (Array.isArray(structureDocs) ? structureDocs : []).forEach((entry) => {
        if (entry?.kind !== 'structure-base-v3' || !entry?.plan) return;
        const timestamp = getSupplementDoseEditTimestamp(entry);
        const latestTimestamp = getSupplementDoseEditTimestamp(latestEntry);
        const entryId = String(entry.id || '');
        if (
            !latestEntry
            || Number(entry.generation || 0) > Number(latestEntry.generation || 0)
            || (
                Number(entry.generation || 0) === Number(latestEntry.generation || 0)
                && (
                    timestamp > latestTimestamp
                    || (timestamp === latestTimestamp && entryId > latestId)
                )
            )
        ) {
            latestEntry = entry;
            latestId = entryId;
        }
    });
    return latestEntry;
}

export function resolveSupplementStructurePlan(fallbackPlan, structureDocs = []) {
    const baseV3 = resolveLatestSupplementStructureBaseV3(structureDocs);
    const legacyPlan = resolveLatestSupplementStructurePlan(fallbackPlan, structureDocs);
    const compactedOperationIds = new Set(
        Array.isArray(baseV3?.compactedOperationIds)
            ? baseV3.compactedOperationIds.map((id) => String(id || ''))
            : []
    );
    const pendingStructureDocs = (Array.isArray(structureDocs) ? structureDocs : [])
        .filter((entry) => (
            entry?.kind !== 'structure-op-v3'
            || !compactedOperationIds.has(String(entry.operationId || entry.id || ''))
        ));
    const resolved = resolveSupplementStructureV3(
        baseV3?.plan || legacyPlan,
        pendingStructureDocs,
        {
            replayState: baseV3?.replayState
        }
    );
    const hasPersistedConflicts = Array.isArray(baseV3?.replayState?.conflicts)
        && baseV3.replayState.conflicts.length > 0;
    const compactionMinimumOperationCount = (
        hasPersistedConflicts
        || resolved.conflicts.length > 0
    )
        ? 1
        : 80;
    const compactionCheckpoint = createSupplementStructureCompactionCheckpoint(
        baseV3?.plan || legacyPlan,
        pendingStructureDocs,
        {
            baseGeneration: Number(baseV3?.generation || 0),
            replayState: baseV3?.replayState,
            minimumOperationCount: compactionMinimumOperationCount
        }
    );
    return {
        ...resolved,
        baseGeneration: Number(baseV3?.generation || 0),
        compactionCheckpoint,
        pendingOperationIds: pendingStructureDocs
            .filter((entry) => entry?.kind === 'structure-op-v3')
            .map((entry) => String(entry.operationId || entry.id || ''))
            .filter(Boolean)
            .sort()
    };
}

export function queueSupplementStructureCheckpoint(
    cycleRef,
    planData,
    structureState = {}
) {
    if (!cycleRef || !planData) return Promise.resolve();
    const checkpoint = structureState?.compactionCheckpoint;
    if (
        !checkpoint
        || checkpoint.checkpointMode !== 'safe-prefix-v4'
        || !checkpoint.plan
    ) {
        return Promise.resolve();
    }
    const operationIds = Array.from(new Set(
        (Array.isArray(checkpoint.prefixOperationIds)
            ? checkpoint.prefixOperationIds
            : []
        ).map((id) => String(id || '').trim()).filter(Boolean)
    )).sort();
    if (operationIds.length === 0) return Promise.resolve();

    const writerDeviceKey = `w_${encodeSupplementKey(getSupplementDoseWriterDeviceId())}`;
    const checkpointRef = doc(
        cycleRef,
        'supplements',
        `structure_checkpoint_${writerDeviceKey}`
    );
    return scheduleDurableFirestoreMutation({
        key: `firestore:${checkpointRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'set',
        path: checkpointRef.path,
        data: {
            kind: 'structure-checkpoint-v3',
            schemaVersion: 4,
            checkpointMode: 'safe-prefix-v4',
            plan: cloneSupplementPlanSnapshot(checkpoint.plan),
            includedOperationIds: operationIds,
            prefixOperationIds: operationIds,
            replayState: checkpoint.replayState || {},
            conflicts: Array.isArray(checkpoint.conflicts) ? checkpoint.conflicts : [],
            baseGeneration: Number(checkpoint.baseGeneration || 0),
            clientUpdatedAt: nextSupplementDoseEditTimestamp(),
            updatedAt: serverTimestamp()
        },
        merge: true,
        skipActionHistory: true,
        onError: (error) => {
            console.error('[supplement-structure-checkpoint] failed:', error);
        }
    });
}

export function applySupplementDoseEditsOverlay(planData, doseDaysState) {
    const plan = cloneSupplementPlanSnapshot(planData);
    const doseDays = doseDaysState && typeof doseDaysState === 'object'
        ? doseDaysState
        : {};

    (Array.isArray(plan.data) ? plan.data : []).forEach((dayRecord) => {
        if (!dayRecord?.doses || typeof dayRecord.doses !== 'object') return;
        const { dateKey } = getSupplementDosePathParts(dayRecord.date, '');
        const cells = doseDays[dateKey]?.cells && typeof doseDays[dateKey].cells === 'object'
            ? doseDays[dateKey].cells
            : {};

        Object.keys(dayRecord.doses).forEach((supplementName) => {
            const supplement = plan.supplements.find((item) => item.name === supplementName);
            const supplementId = String(supplement?.id || '');
            const { supplementKey } = getSupplementDosePathParts(
                dayRecord.date,
                supplementName,
                supplementId
            );
            const legacyKeys = Array.from(new Set([
                supplementName,
                ...(Array.isArray(supplement?.aliases) ? supplement.aliases : [])
            ])).map((name) => getSupplementDosePathParts(
                dayRecord.date,
                name
            ).supplementKey);
            const latestEdit = getLatestSupplementDoseEdit(
                cells[supplementKey]
                || legacyKeys.map((key) => cells[key]).find(Boolean)
            );
            if (!latestEdit || !Object.prototype.hasOwnProperty.call(latestEdit, 'value')) return;
            dayRecord.doses[supplementName] = cloneSupplementDoseValue(latestEdit.value);
        });
    });

    return plan;
}

export function setSupplementDoseTakenState(
    cycleRef,
    dateStr,
    supplementName,
    taken,
    supplementId = ''
) {
    return setSupplementDoseTakenStates(cycleRef, [{
        dateStr,
        supplementName,
        supplementId,
        taken
    }]);
}

export function setSupplementDoseTakenStates(cycleRef, updates = []) {
    if (!cycleRef) return Promise.resolve();
    const normalizedUpdates = normalizeSupplementIntakeUpdates(updates);
    if (!normalizedUpdates.length) return Promise.resolve();

    return scheduleDurableFirestoreMutation({
        key: `firestore:${cycleRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'update',
        path: cycleRef.path,
        data: buildSupplementCycleUpdatePayload({}, normalizedUpdates, false),
        changeContext: createSupplementChangeContext(
            buildSupplementIntakeChangeEvents(normalizedUpdates)
        ),
        onError: (error) => {
            console.error('[supplement-intake-save] failed:', error);
        }
    }).then(() => undefined);
}
