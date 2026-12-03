export function getAppleHealthUpdatedAtMs(value) {
    if (!value) return 0;
    if (typeof value?.toMillis === 'function') {
        const millis = Number(value.toMillis());
        return Number.isFinite(millis) ? millis : 0;
    }
    if (typeof value?.toDate === 'function') {
        const millis = Number(value.toDate()?.getTime?.());
        return Number.isFinite(millis) ? millis : 0;
    }
    if (Number.isFinite(Number(value?.seconds))) {
        const seconds = Number(value.seconds);
        const nanoseconds = Number(value.nanoseconds || 0);
        return Math.round((seconds * 1000) + (nanoseconds / 1_000_000));
    }
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeUpdatedAtKey(value) {
    if (!value) return '';
    const parsed = getAppleHealthUpdatedAtMs(value);
    return parsed > 0 ? String(parsed) : String(value);
}

export function selectFreshestAppleHealthDaily(...candidates) {
    let selected = null;
    let selectedUpdatedAt = 0;

    candidates.forEach((candidate) => {
        if (!candidate || typeof candidate !== 'object') return;
        const candidateUpdatedAt = getAppleHealthUpdatedAtMs(candidate.updatedAt);
        if (!selected || candidateUpdatedAt > selectedUpdatedAt) {
            selected = candidate;
            selectedUpdatedAt = candidateUpdatedAt;
            return;
        }

        // With no usable timestamp, the later candidate is the best information we have.
        if (candidateUpdatedAt === selectedUpdatedAt && candidateUpdatedAt === 0) {
            selected = candidate;
        }
    });

    return selected;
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

    const syncStartedAt = Number(pendingSync?.startedAt || 0);
    const updatedAt = getAppleHealthUpdatedAtMs(healthDaily?.updatedAt);
    if (syncStartedAt > 0 && (updatedAt <= 0 || updatedAt < syncStartedAt - 5000)) {
        return false;
    }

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
        cancelCurrent() {
            if (disposed) return;
            generation += 1;
        },
        dispose() {
            disposed = true;
            generation += 1;
        }
    };
}
