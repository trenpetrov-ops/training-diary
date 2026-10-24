const LEASE_STORAGE_PREFIX = 'trainingDiary:sessionWriteLease:v1';

const listeners = new Set();
const hasBrowserWindow = typeof window !== 'undefined';
const memoryLeases = new Map();

let gateState = {
    status: hasBrowserWindow ? 'checking' : 'unmanaged',
    ownerUid: '',
    deviceId: '',
    deviceHash: '',
    sessionVersion: 0,
    serverClockOffsetMs: 0,
    clockTrusted: false,
    verifiedAt: 0,
    reason: ''
};

function normalizeString(value) {
    return String(value || '').trim();
}

function normalizeVersion(value) {
    const version = Number(value);
    return Number.isSafeInteger(version) && version > 0 ? version : 0;
}

export function isVerifiedSessionApiPayload(payload = {}) {
    return (
        payload?.ok === true
        && normalizeVersion(payload.version) > 0
        && Boolean(normalizeString(payload.deviceHash))
    );
}

export function isLegacySessionClaimPayload(payload = {}, expectedDeviceId = '') {
    const deviceId = normalizeString(payload?.deviceId);
    const expected = normalizeString(expectedDeviceId);
    return (
        payload?.ok === true
        && normalizeVersion(payload.version) > 0
        && Boolean(deviceId)
        && (!expected || deviceId === expected)
        && !normalizeString(payload.deviceHash)
    );
}

function leaseStorageKey(ownerUid) {
    const uid = normalizeString(ownerUid);
    return uid ? `${LEASE_STORAGE_PREFIX}:${uid}` : '';
}

function readLease(ownerUid) {
    if (!hasBrowserWindow) return null;
    const key = leaseStorageKey(ownerUid);
    if (!key) return null;
    try {
        const serialized = window.localStorage?.getItem?.(key)
            || window.sessionStorage?.getItem?.(key)
            || '';
        const parsed = serialized ? JSON.parse(serialized) : memoryLeases.get(key) || null;
        const uid = normalizeString(parsed?.ownerUid);
        const deviceId = normalizeString(parsed?.deviceId);
        const deviceHash = normalizeString(parsed?.deviceHash);
        const sessionVersion = normalizeVersion(parsed?.sessionVersion);
        if (uid !== normalizeString(ownerUid) || !deviceId || !deviceHash || !sessionVersion) {
            return null;
        }
        return {
            ownerUid: uid,
            deviceId,
            deviceHash,
            sessionVersion,
            serverClockOffsetMs: Number(parsed?.serverClockOffsetMs) || 0,
            clockTrusted: parsed?.clockTrusted === true,
            verifiedAt: Math.max(0, Number(parsed?.verifiedAt) || 0)
        };
    } catch (_) {
        return null;
    }
}

function writeLease(lease) {
    if (!hasBrowserWindow) return;
    const key = leaseStorageKey(lease?.ownerUid);
    if (!key) return;
    memoryLeases.set(key, lease);
    const serialized = JSON.stringify(lease);
    try { window.localStorage?.setItem?.(key, serialized); } catch (_) {}
    try { window.sessionStorage?.setItem?.(key, serialized); } catch (_) {}
}

function deleteLease(ownerUid) {
    if (!hasBrowserWindow) return;
    const key = leaseStorageKey(ownerUid);
    if (!key) return;
    memoryLeases.delete(key);
    try { window.localStorage?.removeItem?.(key); } catch (_) {}
    try { window.sessionStorage?.removeItem?.(key); } catch (_) {}
}

function emitGateChange(previous) {
    const snapshot = getSessionWriteGateSnapshot();
    listeners.forEach((listener) => {
        try {
            listener(snapshot, previous);
        } catch (error) {
            console.warn('[session-write-gate] listener failed:', error);
        }
    });
}

function replaceGateState(patch) {
    const previous = { ...gateState };
    gateState = {
        ...gateState,
        ...patch
    };
    emitGateChange(previous);
    return getSessionWriteGateSnapshot();
}

export function getSessionWriteGateSnapshot() {
    return Object.freeze({ ...gateState });
}

export function subscribeSessionWriteGate(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    try {
        listener(getSessionWriteGateSnapshot(), null);
    } catch (error) {
        console.warn('[session-write-gate] initial listener failed:', error);
    }
    return () => listeners.delete(listener);
}

export function waitForSessionWriteAccess(ownerUid = '', options = {}) {
    const expectedOwnerUid = normalizeString(ownerUid);
    const timeoutMs = Math.max(0, Number(options.timeoutMs) || 0);
    const requireVerified = options.requireVerified === true;
    const resolveSnapshot = (snapshot) => {
        const ownerMatches = (
            !expectedOwnerUid
            || !snapshot.ownerUid
            || snapshot.ownerUid === expectedOwnerUid
        );
        const allowedStatuses = requireVerified
            ? ['verified', 'unmanaged']
            : ['verified', 'unmanaged', 'offline-held'];
        if (ownerMatches && allowedStatuses.includes(snapshot.status)) {
            return true;
        }
        if (snapshot.status === 'revoked') {
            return false;
        }
        return null;
    };

    const initialResult = resolveSnapshot(getSessionWriteGateSnapshot());
    if (initialResult !== null || timeoutMs === 0) {
        return Promise.resolve(initialResult === true);
    }

    return new Promise((resolve) => {
        let settled = false;
        let unsubscribe = null;
        const finish = (allowed) => {
            if (settled) return;
            settled = true;
            if (unsubscribe) unsubscribe();
            globalThis.clearTimeout(timer);
            resolve(Boolean(allowed));
        };
        const timer = globalThis.setTimeout(() => finish(false), timeoutMs);

        unsubscribe = subscribeSessionWriteGate((snapshot) => {
            const result = resolveSnapshot(snapshot);
            if (result !== null) finish(result);
        });
    });
}

export function beginSessionWriteCheck(options = {}) {
    const ownerUid = normalizeString(options.ownerUid);
    const deviceId = normalizeString(options.deviceId);
    if (
        gateState.status === 'verified'
        && gateState.ownerUid === ownerUid
        && gateState.deviceId === deviceId
    ) {
        return getSessionWriteGateSnapshot();
    }
    const lease = readLease(ownerUid);
    const trustedLease = lease && lease.deviceId === deviceId ? lease : null;
    const offline = options.online === false;

    return replaceGateState({
        status: offline && trustedLease ? 'offline-held' : 'checking',
        ownerUid,
        deviceId,
        deviceHash: trustedLease?.deviceHash || '',
        sessionVersion: trustedLease?.sessionVersion || 0,
        serverClockOffsetMs: trustedLease?.serverClockOffsetMs || 0,
        clockTrusted: trustedLease?.clockTrusted === true,
        verifiedAt: trustedLease?.verifiedAt || 0,
        reason: offline ? 'offline' : 'session-check'
    });
}

export function markSessionWriteGateOffline(options = {}) {
    const ownerUid = normalizeString(options.ownerUid || gateState.ownerUid);
    const deviceId = normalizeString(options.deviceId || gateState.deviceId);
    const lease = readLease(ownerUid);
    const trustedLease = lease && lease.deviceId === deviceId ? lease : null;

    return replaceGateState({
        status: trustedLease ? 'offline-held' : 'checking',
        ownerUid,
        deviceId,
        deviceHash: trustedLease?.deviceHash || gateState.deviceHash || '',
        sessionVersion: trustedLease?.sessionVersion || gateState.sessionVersion || 0,
        serverClockOffsetMs: trustedLease?.serverClockOffsetMs
            ?? gateState.serverClockOffsetMs
            ?? 0,
        clockTrusted: trustedLease?.clockTrusted === true || gateState.clockTrusted === true,
        verifiedAt: trustedLease?.verifiedAt || gateState.verifiedAt || 0,
        reason: 'offline'
    });
}

export function markSessionWriteGateVerified(options = {}) {
    const ownerUid = normalizeString(options.ownerUid || gateState.ownerUid);
    const deviceId = normalizeString(options.deviceId || gateState.deviceId);
    const deviceHash = normalizeString(options.deviceHash);
    const sessionVersion = normalizeVersion(options.sessionVersion);
    const serverNowMs = Number(options.serverNowMs);
    const clockTrusted = Number.isFinite(serverNowMs) && serverNowMs > 0;
    const serverClockOffsetMs = clockTrusted ? serverNowMs - Date.now() : 0;
    if (!ownerUid || !deviceId || !deviceHash || !sessionVersion) {
        throw new Error('session_write_gate_verification_incomplete');
    }

    const lease = {
        ownerUid,
        deviceId,
        deviceHash,
        sessionVersion,
        serverClockOffsetMs,
        clockTrusted,
        verifiedAt: Date.now()
    };
    writeLease(lease);
    return replaceGateState({
        status: 'verified',
        ...lease,
        reason: ''
    });
}

export function markSessionWriteGateRevoked(options = {}) {
    const ownerUid = normalizeString(options.ownerUid || gateState.ownerUid);
    deleteLease(ownerUid);
    return replaceGateState({
        status: 'revoked',
        ownerUid,
        deviceId: normalizeString(options.deviceId || gateState.deviceId),
        deviceHash: gateState.deviceHash || '',
        sessionVersion: gateState.sessionVersion || 0,
        reason: normalizeString(options.reason) || 'stale-session'
    });
}

export function clearSessionWriteGate(options = {}) {
    const ownerUid = normalizeString(options.ownerUid || gateState.ownerUid);
    if (options.removeLease !== false) {
        deleteLease(ownerUid);
    }
    return replaceGateState({
        status: hasBrowserWindow ? 'checking' : 'unmanaged',
        ownerUid: '',
        deviceId: '',
        deviceHash: '',
        sessionVersion: 0,
        serverClockOffsetMs: 0,
        clockTrusted: false,
        verifiedAt: 0,
        reason: ''
    });
}

export function isSessionWriteSyncAllowed(ownerUid = '') {
    if (gateState.status === 'unmanaged') return true;
    const uid = normalizeString(ownerUid);
    return (
        gateState.status === 'verified'
        && Boolean(gateState.ownerUid)
        && (!uid || uid === gateState.ownerUid)
        && Boolean(gateState.deviceHash)
        && gateState.sessionVersion > 0
    );
}

export function canQueueSessionBoundLocalMutationFromSnapshot(snapshot = {}, ownerUid = '') {
    const status = normalizeString(snapshot.status);
    if (status === 'unmanaged') return true;

    const uid = normalizeString(ownerUid);
    const ownerMatches = (
        !uid
        || !normalizeString(snapshot.ownerUid)
        || uid === normalizeString(snapshot.ownerUid)
    );
    if (!ownerMatches) return false;

    const hasTrustedSession = (
        Boolean(normalizeString(snapshot.deviceHash))
        && normalizeVersion(snapshot.sessionVersion) > 0
    );
    if (status === 'verified' || status === 'offline-held') {
        return hasTrustedSession;
    }
    return status === 'checking'
        && Boolean(normalizeString(snapshot.deviceId))
        && hasTrustedSession;
}

export function canQueueSessionBoundLocalMutation(ownerUid = '') {
    // A trusted lease may be used for an immediate local write while the
    // server check runs. The durable queue holds it until the same session is
    // verified and quarantines it if the device was revoked in the meantime.
    return canQueueSessionBoundLocalMutationFromSnapshot(gateState, ownerUid);
}

export function getSessionWriteRecordContext(ownerUid = '') {
    const uid = normalizeString(ownerUid || gateState.ownerUid);
    const status = gateState.status;
    return {
        ownerUid: uid,
        originDeviceId: gateState.deviceId || '',
        originDeviceHash: gateState.deviceHash || '',
        sessionVersion: gateState.sessionVersion || 0,
        serverClockOffsetMs: Number(gateState.serverClockOffsetMs) || 0,
        clockTrusted: gateState.clockTrusted === true,
        sessionStatus: status,
        shouldQuarantine: status === 'revoked',
        canSynchronize: isSessionWriteSyncAllowed(uid)
    };
}

export function getSessionAdjustedNow() {
    const offset = gateState.clockTrusted === true
        ? Number(gateState.serverClockOffsetMs) || 0
        : 0;
    return Date.now() + offset;
}

export function evaluateSessionBoundRecord(record = {}) {
    if (gateState.status === 'unmanaged') {
        return { allowed: true, action: 'send', reason: '' };
    }

    const ownerUid = normalizeString(record.ownerUid);
    if (!isSessionWriteSyncAllowed(ownerUid)) {
        return {
            allowed: false,
            action: gateState.status === 'revoked' ? 'quarantine' : 'hold',
            reason: gateState.reason || gateState.status || 'session-unverified'
        };
    }

    const recordVersion = normalizeVersion(record.sessionVersion);
    const recordDeviceHash = normalizeString(record.originDeviceHash);
    if (!recordVersion || !recordDeviceHash) {
        const originSessionStatus = normalizeString(record.originSessionStatus);
        const key = normalizeString(record.key);
        const wasCreatedWhileUnverified = (
            ['checking', 'revoked'].includes(originSessionStatus)
            || key.includes('::session:v0:')
        );
        if (wasCreatedWhileUnverified) {
            return {
                allowed: false,
                action: 'quarantine',
                reason: 'unverified-session-metadata'
            };
        }
        return { allowed: false, action: 'legacy', reason: 'legacy-session-metadata' };
    }
    if (
        recordVersion !== gateState.sessionVersion
        || recordDeviceHash !== gateState.deviceHash
    ) {
        return { allowed: false, action: 'quarantine', reason: 'session-version-mismatch' };
    }
    return { allowed: true, action: 'send', reason: '' };
}

export function buildSessionQueueScope(context = getSessionWriteRecordContext()) {
    const version = normalizeVersion(context.sessionVersion) || 0;
    const device = normalizeString(
        context.originDeviceHash || context.originDeviceId || 'unknown-device'
    ).replace(/[^a-z0-9_-]+/gi, '').slice(0, 80) || 'unknown-device';
    return `v${version}:${device}`;
}
