import { serverTimestamp } from '../firestore-ops.js';
import { scheduleDurableFirestoreMutation } from '../durable-mutation-queue.js';

function normalizeMetric(value, { integer = false, maximum = 50_000, precision = 1 } = {}) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0;
    const clamped = Math.min(maximum, Math.max(0, numeric));
    if (integer) return Math.round(clamped);
    const factor = 10 ** precision;
    return Math.round(clamped * factor) / factor;
}

export function normalizeManualHealthDailyPayload(dateStr, metrics = {}, existing = {}) {
    const activeKcal = normalizeMetric(metrics.activeKcal);
    const restingKcal = normalizeMetric(metrics.restingKcal);

    return {
        date: String(dateStr || '').trim(),
        steps: normalizeMetric(metrics.steps, { integer: true, maximum: 500_000 }),
        activeKcal,
        restingKcal,
        totalBurned: Math.round((activeKcal + restingKcal) * 10) / 10,
        exerciseMinutes: normalizeMetric(existing.exerciseMinutes, { integer: true, maximum: 1440 }),
        distanceKm: normalizeMetric(existing.distanceKm, { maximum: 1000, precision: 2 }),
        heartRateAvg: normalizeMetric(existing.heartRateAvg, { integer: true, maximum: 300 }),
        standHours: existing.standHours == null
            ? null
            : normalizeMetric(existing.standHours, { integer: true, maximum: 24 }),
        source: 'manual',
        importSchemaVersion: 2
    };
}

export function buildManualHealthDailyBaseSnapshot(existing = null) {
    const hasExisting = Boolean(
        existing
        && typeof existing === 'object'
        && !Array.isArray(existing)
        && Object.keys(existing).length
    );
    return {
        captured: true,
        exists: hasExisting,
        data: hasExisting ? { ...existing } : null,
        capturedAt: Date.now()
    };
}

export async function saveManualHealthDaily(
    healthRef,
    dateStr,
    metrics = {},
    existing = {},
    options = {}
) {
    if (!healthRef || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) {
        throw new Error('manual_health_date_invalid');
    }

    const snapshot = normalizeManualHealthDailyPayload(dateStr, metrics, existing);
    await scheduleDurableFirestoreMutation({
        key: `firestore:${healthRef.path}`,
        firestore: healthRef.firestore,
        operation: 'set',
        path: healthRef.path,
        data: {
            ...snapshot,
            updatedAt: serverTimestamp()
        },
        // Replace the health document with the validated schema. This removes
        // stale import/legacy fields that can otherwise make rules reject the
        // user's manual correction after reconnecting.
        merge: false,
        reconcileMode: 'manual-health-override',
        baseSnapshot: buildManualHealthDailyBaseSnapshot(existing),
        changeContext: {
            category: 'health',
            events: [{
                key: snapshot.date,
                type: 'manual-health-override',
                date: snapshot.date,
                activeKcal: snapshot.activeKcal,
                restingKcal: snapshot.restingKcal,
                steps: snapshot.steps,
                editedAt: Math.max(0, Number(options.editedAt) || Date.now()),
                supersededImportRequestId: String(
                    options.supersededImport?.requestId || ''
                ).trim(),
                supersededImportStartedAt: Math.max(
                    0,
                    Number(options.supersededImport?.startedAt) || 0
                )
            }]
        },
        onError: (error) => {
            console.error('[manual-health-save] failed:', error);
        }
    });

    return snapshot;
}
