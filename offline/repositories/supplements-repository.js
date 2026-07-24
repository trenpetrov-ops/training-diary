import { doc, serverTimestamp } from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';
const SUPPLEMENT_DOSE_WRITER_DEVICE_ID_KEY = 'trainingDiary:supplementDoseWriterDeviceId:v2';
let lastSupplementDoseEditTimestamp = 0;

export function cloneSupplementPlanSnapshot(planData = { supplements: [], data: [], doseMerges: [] }) {
    return JSON.parse(JSON.stringify(planData || { supplements: [], data: [], doseMerges: [] }));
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
                value: stripSupplementIntakeFlags(update?.value),
                updatedAt: Number(update?.updatedAt) || nextSupplementDoseEditTimestamp()
            }))
            .filter((update) => update.dateStr && update.supplementName)
        : [];
}

function getSupplementIntakePathParts(dateStr, supplementName) {
    const dateKey = `d_${String(dateStr || '').replace(/\D+/g, '')}`;
    const supplementKey = `s_${encodeSupplementKey(supplementName)}`;
    return { dateKey, supplementKey };
}

function getSupplementDosePathParts(dateStr, supplementName) {
    return getSupplementIntakePathParts(dateStr, supplementName);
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
    const days = Array.isArray(planData?.data) ? planData.data : [];
    days.forEach((dayRecord) => {
        const dateStr = String(dayRecord?.date || '').trim();
        if (!dateStr) return;
        Object.entries(dayRecord?.doses || {}).forEach(([supplementName, rawDose]) => {
            const normalizedName = String(supplementName || '').trim();
            if (!normalizedName) return;
            result.set(`${dateStr}\u0000${normalizedName}`, {
                dateStr,
                supplementName: normalizedName,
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
            update.supplementName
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
            update.supplementName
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
                merge: true,
                onError: (error) => {
                    console.error('[supplement-dose-save] failed:', error);
                }
            });
        })
    );
}

function writeSupplementStructureSnapshot(cycleRef, snapshot) {
    const writerDeviceKey = `w_${encodeSupplementKey(getSupplementDoseWriterDeviceId())}`;
    const structureRef = doc(cycleRef, 'supplements', `structure_${writerDeviceKey}`);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${structureRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'set',
        path: structureRef.path,
        data: {
            kind: 'structure-v2',
            plan: cloneSupplementPlanSnapshot(snapshot),
            clientUpdatedAt: nextSupplementDoseEditTimestamp(),
            updatedAt: serverTimestamp()
        },
        merge: true,
        onError: (error) => {
            console.error('[supplement-structure-save] failed:', error);
        }
    });
}

function handleSupplementWriteError(error, options, fallbackMessage) {
    console.error('[supplement-save] failed:', error);
    const errorMessage = options.errorMessage || fallbackMessage;
    options.onError?.(error, errorMessage);
}

export function saveSupplementPlanDocument(cycleRef, planData, options = {}) {
    if (!cycleRef) return Promise.resolve();
    const snapshot = cloneSupplementPlanSnapshot(planData);
    try {
        return scheduleDurableFirestoreMutation({
            key: `firestore:${cycleRef.path}`,
            firestore: cycleRef.firestore,
            operation: 'update',
            path: cycleRef.path,
            data: buildSupplementCycleUpdatePayload(snapshot, options.intakeUpdates, true),
            onError: (error) => {
                handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
            }
        });
    } catch (error) {
        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
        return Promise.resolve();
    }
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
    const shouldWriteFullPlan = options.writeFullPlan === true
        || !previousPlan
        || planDiff.hasStructuralChanges;
    const intakeUpdates = normalizeSupplementIntakeUpdates(options.intakeUpdates);
    const delayMs = Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 650;
    const writes = [];

    try {
        if (doseUpdates.length > 0) {
            // Start immediately so Firestore persists the mutation before navigation or sign-out.
            writes.push(writeSupplementDoseUpdates(cycleRef, doseUpdates));
        }

        const cyclePayload = buildSupplementCycleUpdatePayload(
            snapshot,
            intakeUpdates,
            shouldWriteFullPlan
        );
        if (Object.keys(cyclePayload).length > 0) {
            if (shouldWriteFullPlan) {
                writes.push(writeSupplementStructureSnapshot(cycleRef, snapshot));
                writes.push(scheduleDurableFirestoreMutation({
                    key: `firestore:${cycleRef.path}`,
                    firestore: cycleRef.firestore,
                    operation: 'update',
                    path: cycleRef.path,
                    data: cyclePayload,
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
                    delayMs: options.flushNow === true ? 0 : delayMs,
                    onError: (error) => {
                        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
                    }
                }));
            }
        }
    } catch (error) {
        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
        return Promise.resolve();
    }

    return Promise.all(writes).catch((error) => {
        handleSupplementWriteError(error, options, 'Не удалось сохранить план добавок');
    });
}

export function setSupplementIntakeStateValue(intakeState, dateStr, supplementName, taken) {
    const nextState = JSON.parse(JSON.stringify(intakeState || {}));
    const { dateKey, supplementKey } = getSupplementIntakePathParts(dateStr, supplementName);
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
            const { supplementKey } = getSupplementIntakePathParts(dayRecord.date, supplementName);
            const entry = dayIntake[supplementKey];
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
            const { supplementKey } = getSupplementDosePathParts(dayRecord.date, supplementName);
            const latestEdit = getLatestSupplementDoseEdit(cells[supplementKey]);
            if (!latestEdit || !Object.prototype.hasOwnProperty.call(latestEdit, 'value')) return;
            dayRecord.doses[supplementName] = cloneSupplementDoseValue(latestEdit.value);
        });
    });

    return plan;
}

export function setSupplementDoseTakenState(cycleRef, dateStr, supplementName, taken) {
    if (!cycleRef) return Promise.resolve();
    const { dateKey, supplementKey } = getSupplementIntakePathParts(dateStr, supplementName);
    return scheduleDurableFirestoreMutation({
        key: `firestore:${cycleRef.path}`,
        firestore: cycleRef.firestore,
        operation: 'update',
        path: cycleRef.path,
        data: {
            [`supplementIntake.${dateKey}.${supplementKey}`]: {
                taken: Boolean(taken),
                updatedAt: Date.now()
            }
        },
        onError: (error) => {
            console.error('[supplement-intake-save] failed:', error);
        }
    }).then(() => undefined);
}
