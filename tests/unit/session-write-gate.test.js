import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    beginSessionWriteCheck,
    canQueueSessionBoundLocalMutationFromSnapshot,
    clearSessionWriteGate,
    evaluateSessionBoundRecord,
    getSessionAdjustedNow,
    getSessionWriteRecordContext,
    isLegacySessionClaimPayload,
    isSessionWriteSyncAllowed,
    isVerifiedSessionApiPayload,
    markSessionWriteGateOffline,
    markSessionWriteGateRevoked,
    markSessionWriteGateVerified,
    waitForSessionWriteAccess
} from '../../offline/session-write-gate.js';

afterEach(() => {
    clearSessionWriteGate({ removeLease: false });
});

describe('exclusive session write gate', () => {
    it('distinguishes current verification payloads from the legacy claim response', () => {
        expect(isVerifiedSessionApiPayload({
            ok: true,
            version: 5,
            deviceHash: 'hash-phone'
        })).toBe(true);
        expect(isVerifiedSessionApiPayload({
            ok: true,
            version: 5,
            deviceId: 'phone'
        })).toBe(false);
        expect(isLegacySessionClaimPayload({
            ok: true,
            version: 5,
            deviceId: 'phone'
        }, 'phone')).toBe(true);
        expect(isLegacySessionClaimPayload({
            ok: true,
            version: 5,
            deviceId: 'other-phone'
        }, 'phone')).toBe(false);
    });

    it('holds records until the current device is verified', () => {
        beginSessionWriteCheck({
            ownerUid: 'owner',
            deviceId: 'phone',
            online: true
        });

        expect(isSessionWriteSyncAllowed('owner')).toBe(false);
        expect(evaluateSessionBoundRecord({
            ownerUid: 'owner',
            originDeviceHash: 'hash-phone',
            sessionVersion: 1
        })).toMatchObject({
            allowed: false,
            action: 'hold'
        });
    });

    it('allows an immediate local mutation from a trusted lease while verification runs', () => {
        const checkingSnapshot = {
            status: 'checking',
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        };

        expect(canQueueSessionBoundLocalMutationFromSnapshot(checkingSnapshot, 'owner')).toBe(true);
        expect(canQueueSessionBoundLocalMutationFromSnapshot(checkingSnapshot, 'other-owner')).toBe(false);
    });

    it('does not queue an immediate local mutation before the first verification', () => {
        expect(canQueueSessionBoundLocalMutationFromSnapshot({
            status: 'checking',
            ownerUid: 'new-owner',
            deviceId: 'new-phone',
            deviceHash: '',
            sessionVersion: 0
        }, 'new-owner')).toBe(false);
    });

    it('releases a pending user action as soon as the device is verified', async () => {
        beginSessionWriteCheck({
            ownerUid: 'owner',
            deviceId: 'phone',
            online: true
        });
        const accessPromise = waitForSessionWriteAccess('owner', {
            timeoutMs: 1000
        });

        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });

        await expect(accessPromise).resolves.toBe(true);
    });

    it('keeps an online-only action waiting while a trusted foreground session is still offline-held', async () => {
        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });
        markSessionWriteGateOffline({
            ownerUid: 'owner',
            deviceId: 'phone'
        });

        let settled = false;
        const accessPromise = waitForSessionWriteAccess('owner', {
            timeoutMs: 1000,
            requireVerified: true
        }).then((allowed) => {
            settled = true;
            return allowed;
        });
        await Promise.resolve();
        expect(settled).toBe(false);

        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });

        await expect(accessPromise).resolves.toBe(true);
    });

    it('cancels a pending user action when the device session is revoked', async () => {
        beginSessionWriteCheck({
            ownerUid: 'owner',
            deviceId: 'phone',
            online: true
        });
        const accessPromise = waitForSessionWriteAccess('owner', {
            timeoutMs: 1000
        });

        markSessionWriteGateRevoked({
            ownerUid: 'owner',
            deviceId: 'phone',
            reason: 'stale-session'
        });

        await expect(accessPromise).resolves.toBe(false);
    });

    it('allows only records from the verified session version and device', () => {
        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });
        const context = getSessionWriteRecordContext('owner');

        expect(evaluateSessionBoundRecord({
            ownerUid: 'owner',
            originDeviceHash: context.originDeviceHash,
            sessionVersion: context.sessionVersion
        })).toMatchObject({
            allowed: true,
            action: 'send'
        });
        expect(evaluateSessionBoundRecord({
            ownerUid: 'owner',
            originDeviceHash: 'hash-old-phone',
            sessionVersion: 3
        })).toMatchObject({
            allowed: false,
            action: 'quarantine'
        });
    });

    it('uses the server clock offset for offline mutation ordering', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(10_000);
            markSessionWriteGateVerified({
                ownerUid: 'owner',
                deviceId: 'phone',
                deviceHash: 'hash-phone',
                sessionVersion: 4,
                serverNowMs: 15_000
            });
            vi.setSystemTime(12_000);

            const context = getSessionWriteRecordContext('owner');
            expect(context.clockTrusted).toBe(true);
            expect(context.serverClockOffsetMs).toBe(5_000);
            expect(getSessionAdjustedNow()).toBe(17_000);
        } finally {
            vi.useRealTimers();
        }
    });

    it('quarantines records created before a device session was verified', () => {
        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });

        expect(evaluateSessionBoundRecord({
            key: 'owner::session:v0:browser::meal',
            ownerUid: 'owner',
            originDeviceId: 'browser',
            originSessionStatus: 'checking',
            originDeviceHash: '',
            sessionVersion: 0
        })).toMatchObject({
            allowed: false,
            action: 'quarantine',
            reason: 'unverified-session-metadata'
        });
    });

    it('keeps genuinely old queue records eligible for explicit migration', () => {
        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });

        expect(evaluateSessionBoundRecord({
            key: 'owner::meal',
            ownerUid: 'owner'
        })).toMatchObject({
            allowed: false,
            action: 'legacy',
            reason: 'legacy-session-metadata'
        });
    });

    it('quarantines all records after the session is revoked', () => {
        markSessionWriteGateVerified({
            ownerUid: 'owner',
            deviceId: 'phone',
            deviceHash: 'hash-phone',
            sessionVersion: 4
        });
        markSessionWriteGateRevoked({
            ownerUid: 'owner',
            deviceId: 'phone',
            reason: 'stale-session'
        });

        expect(evaluateSessionBoundRecord({
            ownerUid: 'owner',
            originDeviceHash: 'hash-phone',
            sessionVersion: 4
        })).toMatchObject({
            allowed: false,
            action: 'quarantine'
        });
    });
});
