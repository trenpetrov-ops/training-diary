import { createKeyedBackgroundWriter } from '../background-write-queue.js';
import { updateDoc } from '../firestore-ops.js';

const supplementPlanWriter = createKeyedBackgroundWriter({ delayMs: 650 });

export function cloneSupplementPlanSnapshot(planData = { supplements: [], data: [], doseMerges: [] }) {
    return JSON.parse(JSON.stringify(planData || { supplements: [], data: [], doseMerges: [] }));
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

function buildSupplementPlanUpdatePayload(snapshot, intakeUpdates = []) {
    const intakePatch = normalizeSupplementIntakeUpdates(intakeUpdates).reduce((patch, update) => {
        const { dateKey, supplementKey } = getSupplementIntakePathParts(
            update.dateStr,
            update.supplementName
        );
        patch[`supplementIntake.${dateKey}.${supplementKey}`] = {
            taken: update.taken,
            updatedAt: Date.now()
        };
        return patch;
    }, {});

    return {
        supplementPlan: snapshot,
        ...intakePatch
    };
}

function startSupplementPlanWrite(cycleRef, snapshot, options = {}) {
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const errorMessage = options.errorMessage || 'Не удалось сохранить план добавок';

    try {
        void updateDoc(
            cycleRef,
            buildSupplementPlanUpdatePayload(snapshot, options.intakeUpdates)
        ).catch((error) => {
            console.error('[supplement-save] failed:', error);
            onError?.(error, errorMessage);
        });
    } catch (error) {
        console.error('[supplement-save] failed:', error);
        onError?.(error, errorMessage);
    }

    return Promise.resolve();
}

export function saveSupplementPlanDocument(cycleRef, planData, options = {}) {
    if (!cycleRef) return Promise.resolve();
    return startSupplementPlanWrite(cycleRef, cloneSupplementPlanSnapshot(planData), {
        ...options,
        onError: (error, errorMessage) => {
            console.error('[supplement-save-document] failed:', error);
            options.onError?.(error, errorMessage);
        }
    });
}

export function queueSupplementPlanSave(cycleRef, planData, options = {}) {
    if (!cycleRef || !planData) return Promise.resolve();

    const snapshot = cloneSupplementPlanSnapshot(planData);
    const intakeUpdates = normalizeSupplementIntakeUpdates(options.intakeUpdates);
    const delayMs = Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 650;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const writerKey = `${cycleRef.path}::supplementPlan`;
    const errorMessage = options.errorMessage || 'Не удалось сохранить план добавок';

    const scheduledWrite = supplementPlanWriter.schedule(
        writerKey,
        () => {
            const intakePatch = intakeUpdates.reduce((patch, update) => {
                const { dateKey, supplementKey } = getSupplementIntakePathParts(
                    update.dateStr,
                    update.supplementName
                );
                patch[`supplementIntake.${dateKey}.${supplementKey}`] = {
                    taken: update.taken,
                    updatedAt: Date.now()
                };
                return patch;
            }, {});

            void updateDoc(cycleRef, {
                supplementPlan: snapshot,
                ...intakePatch
            }).catch((error) => {
                console.error('[supplement-save] failed:', error);
                onError?.(error, errorMessage);
            });
            return Promise.resolve();
        },
        { delayMs }
    ).catch((error) => {
        console.error('[supplement-save] failed:', error);
        onError?.(error, errorMessage);
    });

    if (delayMs === 0 || options.flushNow === true) {
        void supplementPlanWriter.flush(writerKey).catch((error) => {
            console.error('[supplement-save] failed:', error);
            onError?.(error, errorMessage);
        });
    }

    return scheduledWrite;
}

function encodeSupplementIntakeKey(value) {
    return Array.from(new TextEncoder().encode(String(value || '').trim()))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
}

function getSupplementIntakePathParts(dateStr, supplementName) {
    const dateKey = `d_${String(dateStr || '').replace(/\D+/g, '')}`;
    const supplementKey = `s_${encodeSupplementIntakeKey(supplementName)}`;
    return { dateKey, supplementKey };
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

export function setSupplementDoseTakenState(cycleRef, dateStr, supplementName, taken) {
    if (!cycleRef) return Promise.resolve();
    const { dateKey, supplementKey } = getSupplementIntakePathParts(dateStr, supplementName);
    return updateDoc(cycleRef, {
        [`supplementIntake.${dateKey}.${supplementKey}`]: {
            taken: Boolean(taken),
            updatedAt: Date.now()
        }
    });
}
