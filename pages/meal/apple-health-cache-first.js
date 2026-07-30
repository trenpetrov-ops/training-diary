function normalizeUpdatedAtKey(value) {
    if (!value) return '';
    if (typeof value?.toMillis === 'function') {
        return String(value.toMillis());
    }
    if (typeof value?.toDate === 'function') {
        return String(value.toDate().getTime());
    }
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? String(parsed) : String(value);
}

export function buildAppleHealthCardSignature(dateStr, healthDaily, eatenKcal) {
    if (!healthDaily) return '';
    return JSON.stringify([
        String(dateStr || ''),
        Number(healthDaily.steps || 0),
        Number(healthDaily.activeKcal || 0),
        Number(healthDaily.restingKcal || 0),
        Number(healthDaily.totalBurned || 0),
        Number(healthDaily.exerciseMinutes || 0),
        Number(healthDaily.distanceKm || 0),
        Number(healthDaily.heartRateAvg || 0),
        Number(healthDaily.standHours ?? -1),
        normalizeUpdatedAtKey(healthDaily.updatedAt),
        Math.round(Number(eatenKcal || 0))
    ]);
}

export function buildAppleHealthDataSignature(healthDaily) {
    if (!healthDaily) return '';
    return JSON.stringify([
        Number(healthDaily.steps || 0),
        Number(healthDaily.activeKcal || 0),
        Number(healthDaily.restingKcal || 0),
        Number(healthDaily.totalBurned || 0),
        Number(healthDaily.exerciseMinutes || 0),
        Number(healthDaily.distanceKm || 0),
        Number(healthDaily.heartRateAvg || 0),
        Number(healthDaily.standHours ?? -1),
        normalizeUpdatedAtKey(healthDaily.updatedAt)
    ]);
}

export function isAppleHealthSyncFresh(healthDaily, pendingSync) {
    const currentSignature = buildAppleHealthDataSignature(healthDaily);
    if (!currentSignature) return false;

    const baselineSignature = String(pendingSync?.baselineSignature || '');
    return !baselineSignature || currentSignature !== baselineSignature;
}

export function createAppleHealthRefreshGuard() {
    let generation = 0;
    let disposed = false;

    return {
        begin() {
            if (disposed) return 0;
            generation += 1;
            return generation;
        },
        isCurrent(token) {
            return !disposed && Number(token) > 0 && Number(token) === generation;
        },
        dispose() {
            disposed = true;
            generation += 1;
        }
    };
}
