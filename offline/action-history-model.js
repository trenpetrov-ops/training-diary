export const ACTION_HISTORY_LIMIT = 50;
export const ACTION_HISTORY_COALESCE_WINDOW_MS = 1_500;
export const ACTION_HISTORY_SCHEMA_VERSION = 1;
export const ACTION_HISTORY_MISSING_FIELD = Object.freeze({
    __tdActionHistoryMissing: true
});

function normalizeText(value, fallback = '') {
    const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
    return normalized || fallback;
}

export function cloneActionHistoryValue(value) {
    if (Array.isArray(value)) return value.map((item) => cloneActionHistoryValue(item));
    if (!value || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, cloneActionHistoryValue(item)])
    );
}

export function isActionHistoryMissingField(value) {
    return Boolean(
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && value.__tdActionHistoryMissing === true
    );
}

export function normalizeActionHistoryEntry(value = {}) {
    const createdAt = Math.max(0, Number(value.createdAt) || Date.now());
    const state = ['done', 'undone', 'undo-error'].includes(value.state)
        ? value.state
        : 'done';
    const transition = ['undo', 'redo'].includes(value.transition)
        ? value.transition
        : '';
    const syncState = ['pending', 'synced', 'error'].includes(value.syncState)
        ? value.syncState
        : 'pending';
    return {
        schemaVersion: ACTION_HISTORY_SCHEMA_VERSION,
        id: normalizeText(value.id),
        ownerUid: normalizeText(value.ownerUid),
        coalesceKey: normalizeText(value.coalesceKey),
        category: normalizeText(value.category, 'data'),
        sectionTitle: normalizeText(value.sectionTitle, 'Данные'),
        title: normalizeText(value.title, 'Сохранены изменения'),
        detail: normalizeText(value.detail),
        changes: (Array.isArray(value.changes) ? value.changes : [])
            .filter((item) => item && typeof item === 'object')
            .map((item) => ({
                title: normalizeText(item.title),
                detail: normalizeText(item.detail)
            }))
            .filter((item) => item.title),
        targets: (Array.isArray(value.targets) ? value.targets : [])
            .filter((target) => target && typeof target === 'object' && target.path)
            .map((target) => cloneActionHistoryValue(target)),
        undoable: value.undoable !== false && Array.isArray(value.targets) && value.targets.length > 0,
        allowCoalesce: value.allowCoalesce !== false,
        state,
        transition,
        transitionQueueKey: normalizeText(value.transitionQueueKey),
        sourceQueueKey: normalizeText(value.sourceQueueKey),
        syncState,
        redoAvailable: state === 'undone' && value.redoAvailable !== false,
        errorCode: normalizeText(value.errorCode),
        diagnosticCode: normalizeText(value.diagnosticCode),
        errorMessage: normalizeText(value.errorMessage),
        syncError: normalizeText(value.syncError),
        createdAt,
        updatedAt: Math.max(createdAt, Number(value.updatedAt) || createdAt),
        lastTransitionAt: Math.max(0, Number(value.lastTransitionAt) || 0),
        sourceMutationAt: Math.max(0, Number(value.sourceMutationAt) || createdAt)
    };
}

export function serializeActionHistoryEntryForServer(value = {}) {
    const entry = normalizeActionHistoryEntry(value);
    const { targets, ...metadata } = entry;
    return {
        ...metadata,
        targetsJson: JSON.stringify(targets)
    };
}

export function deserializeActionHistoryEntryFromServer(value = {}) {
    let targets = Array.isArray(value.targets) ? value.targets : [];
    if (typeof value.targetsJson === 'string' && value.targetsJson) {
        try {
            const parsed = JSON.parse(value.targetsJson);
            if (Array.isArray(parsed)) targets = parsed;
        } catch (_) {}
    }
    return normalizeActionHistoryEntry({ ...value, targets });
}

export function sortActionHistoryEntries(entries = []) {
    return [...entries].sort((left, right) => (
        Number(right.createdAt || 0) - Number(left.createdAt || 0)
        || Number(right.updatedAt || 0) - Number(left.updatedAt || 0)
        || String(right.id || '').localeCompare(String(left.id || ''))
    ));
}

export function trimActionHistoryEntries(entries = [], limit = ACTION_HISTORY_LIMIT) {
    const normalizedLimit = Math.max(1, Number(limit) || ACTION_HISTORY_LIMIT);
    const sorted = sortActionHistoryEntries(entries);
    return {
        kept: sorted.slice(0, normalizedLimit),
        evicted: sorted.slice(normalizedLimit)
    };
}

function targetsCanCoalesce(previousTargets = [], nextTargets = []) {
    if (previousTargets.length !== nextTargets.length) return false;
    return previousTargets.every((target, index) => (
        String(target.path || '') === String(nextTargets[index]?.path || '')
        && String(target.kind || '') === String(nextTargets[index]?.kind || '')
    ));
}

export function findCoalescibleActionHistoryEntry(entries, incoming, now = Date.now()) {
    const next = normalizeActionHistoryEntry(incoming);
    if (!next.allowCoalesce || !next.coalesceKey) return null;
    if (entries.some((entry) => entry.state === 'undone' && entry.redoAvailable !== false)) {
        return null;
    }
    const latest = sortActionHistoryEntries(entries)[0];
    if (!latest || latest.state !== 'done' || latest.transition) return null;
    if (!latest.allowCoalesce || latest.coalesceKey !== next.coalesceKey) return null;
    if (Math.max(0, Number(now) || 0) - Number(latest.updatedAt || 0) > ACTION_HISTORY_COALESCE_WINDOW_MS) {
        return null;
    }
    return targetsCanCoalesce(latest.targets, next.targets) ? latest : null;
}

export function mergeCoalescedActionHistoryEntry(previousValue, incomingValue, now = Date.now()) {
    const previous = normalizeActionHistoryEntry(previousValue);
    const incoming = normalizeActionHistoryEntry(incomingValue);
    const targets = previous.targets.map((target, index) => ({
        ...cloneActionHistoryValue(target),
        after: cloneActionHistoryValue(incoming.targets[index]?.after ?? target.after),
        context: {
            ...(target.context || {}),
            ...(incoming.targets[index]?.context || {})
        }
    }));
    return normalizeActionHistoryEntry({
        ...previous,
        category: incoming.category,
        sectionTitle: incoming.sectionTitle,
        title: incoming.title,
        detail: incoming.detail,
        changes: incoming.changes,
        targets,
        updatedAt: Math.max(Number(now) || Date.now(), incoming.updatedAt),
        sourceMutationAt: incoming.sourceMutationAt,
        errorCode: '',
        diagnosticCode: '',
        errorMessage: ''
    });
}

export function closeActionHistoryRedoBranch(entries = [], now = Date.now()) {
    const changed = [];
    const next = entries.map((value) => {
        const entry = normalizeActionHistoryEntry(value);
        if (entry.state !== 'undone' || entry.redoAvailable === false) return entry;
        const closed = normalizeActionHistoryEntry({
            ...entry,
            redoAvailable: false,
            updatedAt: Math.max(Number(now) || Date.now(), entry.updatedAt + 1)
        });
        changed.push(closed);
        return closed;
    });
    return { entries: next, changed };
}

export function getActionHistoryUndoCandidate(entries = []) {
    const latestApplied = sortActionHistoryEntries(entries).find((entry) => (
        ['done', 'undo-error'].includes(entry.state)
        && !entry.transition
    ));
    return latestApplied?.undoable !== false ? latestApplied || null : null;
}

export function getActionHistoryRedoCandidate(entries = []) {
    return [...entries]
        .map((entry) => normalizeActionHistoryEntry(entry))
        .filter((entry) => (
            entry.undoable !== false
            && entry.state === 'undone'
            && entry.redoAvailable !== false
            && !entry.transition
        ))
        .sort((left, right) => (
            Number(right.lastTransitionAt || 0) - Number(left.lastTransitionAt || 0)
            || Number(left.createdAt || 0) - Number(right.createdAt || 0)
        ))[0] || null;
}

export function getActionHistoryControls(entries = []) {
    return {
        canUndo: Boolean(getActionHistoryUndoCandidate(entries)),
        canRedo: Boolean(getActionHistoryRedoCandidate(entries))
    };
}
