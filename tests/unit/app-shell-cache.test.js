import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getAppShellCacheKey,
    getProgramExercisesDraftSignature,
    isAppDataListenerContextCurrent,
    isProgramExercisesDraftSessionCurrent,
    readProgramExercisesDraft,
    readAppShellSnapshot,
    reconcileAppShellSnapshotItems,
    reconcileTrainerClientsSnapshot,
    removeProgramExercisesDraft,
    writeProgramExercisesDraft,
    writeAppShellSnapshot
} from '../../offline/app-shell-cache.js';
import { setOfflineWorkPreference } from '../../offline/offline-work-policy.js';

function createStorage() {
    const values = new Map();
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key)
    };
}

describe('app shell cache', () => {
    beforeEach(() => {
        vi.useRealTimers();
        setOfflineWorkPreference(true);
    });

    it('does not persist or expose snapshots in online-only mode', () => {
        const storage = createStorage();
        setOfflineWorkPreference(false);

        expect(writeAppShellSnapshot('profile', 'user-1', '', { firstName: 'Иван' }, { storage }))
            .toBe(false);
        expect(readAppShellSnapshot('profile', 'user-1', '', { storage })).toBeNull();
    });

    it('keeps snapshots separated by user and screen scope', () => {
        const storage = createStorage();
        writeAppShellSnapshot('cycles', 'user-1', 'own', [{ id: 'a' }], { storage });
        writeAppShellSnapshot('cycles', 'user-1', 'client-2', [{ id: 'b' }], { storage });

        expect(readAppShellSnapshot('cycles', 'user-1', 'own', { storage })).toEqual([{ id: 'a' }]);
        expect(readAppShellSnapshot('cycles', 'user-1', 'client-2', { storage })).toEqual([{ id: 'b' }]);
        expect(readAppShellSnapshot('cycles', 'user-2', 'own', { storage })).toBeNull();
    });

    it('drops an expired snapshot instead of showing stale account data', () => {
        const storage = createStorage();
        const key = getAppShellCacheKey('profile', 'user-1');
        storage.setItem(key, JSON.stringify({
            updatedAt: Date.now() - 10_000,
            value: { firstName: 'Иван' }
        }));

        expect(readAppShellSnapshot('profile', 'user-1', '', {
            storage,
            maxAgeMs: 1_000
        })).toBeNull();
        expect(storage.getItem(key)).toBeNull();
    });

    it('fails safely when device storage rejects a write', () => {
        const storage = {
            getItem: () => null,
            setItem: () => {
                throw new DOMException('Quota exceeded', 'QuotaExceededError');
            },
            removeItem: () => {}
        };

        expect(writeAppShellSnapshot('profile', 'user-1', '', { firstName: 'Иван' }, { storage })).toBe(false);
    });

    it('keeps the latest program exercises across an immediate app restart', () => {
        const storage = createStorage();
        const path = 'artifacts/app/users/user-1/cycles/cycle-1/programs/program-1';
        const initialExercises = [{
            id: 'exercise-1',
            sets: [{ weight: '', reps: '' }]
        }];
        const latestExercises = [{
            id: 'exercise-1',
            sets: [
                { weight: '100', reps: '10' },
                { weight: '105', reps: '8' }
            ]
        }];

        expect(writeProgramExercisesDraft(
            'user-1',
            path,
            initialExercises,
            { sessionVersion: 7, originDeviceId: 'phone-1' },
            { storage }
        )).toBe(true);
        expect(writeProgramExercisesDraft(
            'user-1',
            path,
            latestExercises,
            { sessionVersion: 7, originDeviceId: 'phone-1' },
            { storage }
        )).toBe(true);

        const restored = readProgramExercisesDraft('user-1', path, { storage });
        expect(restored.exercises).toEqual(latestExercises);
        expect(restored.signature).toBe(getProgramExercisesDraftSignature(latestExercises));
        expect(isProgramExercisesDraftSessionCurrent(restored, {
            sessionVersion: 7,
            originDeviceId: 'phone-1'
        })).toBe(true);

        removeProgramExercisesDraft('user-1', path, { storage });
        expect(readProgramExercisesDraft('user-1', path, { storage })).toBeNull();
    });

    it('does not restore a program draft from a transferred session', () => {
        const draft = {
            sessionVersion: 7,
            originDeviceId: 'phone-1',
            exercises: []
        };

        expect(isProgramExercisesDraftSessionCurrent(draft, {
            sessionVersion: 8,
            originDeviceId: 'phone-1'
        })).toBe(false);
        expect(isProgramExercisesDraftSessionCurrent(draft, {
            sessionVersion: 7,
            originDeviceId: 'pc-1'
        })).toBe(false);
    });

    it('does not remove an open item because of an incomplete cache snapshot', () => {
        const current = [
            { id: 'cycle-1', name: 'First' },
            { id: 'cycle-2', name: 'Open cycle' }
        ];

        expect(reconcileAppShellSnapshotItems(
            current,
            [{ id: 'cycle-1', name: 'First' }],
            { fromCache: true, hasPendingWrites: false }
        )).toEqual(current);
    });

    it('accepts removals confirmed by the server or a local pending write', () => {
        const current = [{ id: 'cycle-1' }, { id: 'cycle-2' }];
        const next = [{ id: 'cycle-1' }];

        expect(reconcileAppShellSnapshotItems(
            current,
            next,
            { fromCache: false, hasPendingWrites: false }
        )).toEqual(next);
        expect(reconcileAppShellSnapshotItems(
            current,
            next,
            { fromCache: true, hasPendingWrites: true }
        )).toEqual(next);
    });

    it('keeps the active selected client link during a stale cache refresh', () => {
        const current = [{
            id: 'client-1',
            name: 'Client',
            linkedUserUid: 'linked-user',
            linkStatus: 'active'
        }];
        const cached = [{
            id: 'client-1',
            name: 'Client',
            linkedUserUid: 'linked-user',
            linkStatus: 'pending'
        }];

        expect(reconcileTrainerClientsSnapshot(
            current,
            cached,
            'client-1',
            { fromCache: true, hasPendingWrites: false }
        )[0]).toMatchObject({
            linkedUserUid: 'linked-user',
            linkStatus: 'active'
        });
        expect(reconcileTrainerClientsSnapshot(
            current,
            cached,
            'client-1',
            { fromCache: false, hasPendingWrites: false }
        )[0]).toMatchObject({ linkStatus: 'pending' });
    });

    it('rejects a delayed trainer callback after switching to own mode', () => {
        const trainerContext = {
            dynamicGeneration: 7,
            cycleGeneration: 11,
            ownerUid: 'trainer-1',
            mode: 'personal',
            clientId: 'client-1',
            cycleId: 'client-cycle'
        };

        expect(isAppDataListenerContextCurrent(trainerContext, trainerContext)).toBe(true);
        expect(isAppDataListenerContextCurrent(trainerContext, {
            ...trainerContext,
            dynamicGeneration: 8,
            mode: 'own',
            clientId: '',
            cycleId: 'own-cycle'
        })).toBe(false);
    });

    it('keeps the cycle catalog current while invalidating data from the previous selected cycle', () => {
        const catalogContext = {
            dynamicGeneration: 4,
            cycleGeneration: 9,
            ownerUid: 'user-1',
            mode: 'own',
            clientId: ''
        };
        const previousCycleContext = {
            ...catalogContext,
            cycleId: 'cycle-1'
        };
        const currentContext = {
            ...catalogContext,
            cycleId: 'cycle-2'
        };

        expect(isAppDataListenerContextCurrent(catalogContext, currentContext)).toBe(true);
        expect(isAppDataListenerContextCurrent(previousCycleContext, currentContext)).toBe(false);
    });
});
