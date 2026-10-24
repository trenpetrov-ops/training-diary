import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const firebaseMocks = vi.hoisted(() => ({
    getDoc: vi.fn(async () => ({ source: 'default' })),
    getDocFromCache: vi.fn(async () => ({ source: 'cache' })),
    getDocFromServer: vi.fn(async () => ({ source: 'server' })),
    getDocs: vi.fn(async () => ({ source: 'default' })),
    getDocsFromCache: vi.fn(async () => ({ source: 'cache' })),
    getDocsFromServer: vi.fn(async () => ({ source: 'server' })),
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    addDoc: vi.fn(async () => ({ id: 'created' })),
    runTransaction: vi.fn(async () => {}),
    waitForPendingWrites: vi.fn(async () => {}),
    batchCommit: vi.fn(async () => {})
}));

const networkState = vi.hoisted(() => ({ offline: false }));

vi.mock('firebase/firestore', () => ({
    arrayUnion: vi.fn(),
    collection: vi.fn(),
    deleteDoc: firebaseMocks.deleteDoc,
    deleteField: vi.fn(),
    doc: vi.fn(() => ({ id: 'generated' })),
    documentId: vi.fn(),
    endAt: vi.fn(),
    getDoc: firebaseMocks.getDoc,
    getDocFromCache: firebaseMocks.getDocFromCache,
    getDocFromServer: firebaseMocks.getDocFromServer,
    getDocs: firebaseMocks.getDocs,
    getDocsFromCache: firebaseMocks.getDocsFromCache,
    getDocsFromServer: firebaseMocks.getDocsFromServer,
    limit: vi.fn(),
    onSnapshot: vi.fn(),
    orderBy: vi.fn(),
    query: vi.fn(),
    runTransaction: firebaseMocks.runTransaction,
    serverTimestamp: vi.fn(),
    setDoc: firebaseMocks.setDoc,
    startAfter: vi.fn(),
    startAt: vi.fn(),
    updateDoc: firebaseMocks.updateDoc,
    waitForPendingWrites: firebaseMocks.waitForPendingWrites,
    where: vi.fn(),
    addDoc: firebaseMocks.addDoc,
    writeBatch: vi.fn(() => ({
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        commit: firebaseMocks.batchCommit
    }))
}));

vi.mock('../../offline/network-status.js', () => ({
    isNetworkOffline: () => networkState.offline
}));

vi.mock('../../offline/sync-status.js', () => ({
    trackFirestoreBackendPromise: (promise) => promise
}));

let firestoreOps;
let offlinePolicy;

beforeAll(async () => {
    [firestoreOps, offlinePolicy] = await Promise.all([
        import('../../offline/firestore-ops.js'),
        import('../../offline/offline-work-policy.js')
    ]);
});

describe('firestore operations policy', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        networkState.offline = false;
        offlinePolicy.setOfflineWorkPreference(true);
    });

    it('forces server reads and disables cache reads in online-only mode', async () => {
        offlinePolicy.setOfflineWorkPreference(false);
        const reference = { path: 'users/user-1' };

        await expect(firestoreOps.getDoc(reference)).resolves.toEqual({ source: 'server' });
        await expect(firestoreOps.getDocs(reference)).resolves.toEqual({ source: 'server' });
        await expect(firestoreOps.getDocFromCache(reference))
            .rejects.toMatchObject({ code: 'offline-work/cache-disabled' });

        expect(firebaseMocks.getDocFromServer).toHaveBeenCalledWith(reference);
        expect(firebaseMocks.getDocsFromServer).toHaveBeenCalledWith(reference);
        expect(firebaseMocks.getDoc).not.toHaveBeenCalled();
        expect(firebaseMocks.getDocs).not.toHaveBeenCalled();
    });

    it('keeps default cache-aware reads when offline work is enabled', async () => {
        const reference = { path: 'users/user-1' };

        await expect(firestoreOps.getDoc(reference)).resolves.toEqual({ source: 'default' });
        await expect(firestoreOps.getDocs(reference)).resolves.toEqual({ source: 'default' });
        await expect(firestoreOps.getDocFromCache(reference)).resolves.toEqual({ source: 'cache' });

        expect(firebaseMocks.getDoc).toHaveBeenCalledWith(reference);
        expect(firebaseMocks.getDocs).toHaveBeenCalledWith(reference);
    });

    it('rejects an online-only write before Firebase when the device is offline', () => {
        offlinePolicy.setOfflineWorkPreference(false);
        networkState.offline = true;

        expect(() => firestoreOps.updateDoc({ path: 'users/user-1' }, { name: 'Test' }))
            .toThrow(expect.objectContaining({ code: 'offline-work/network-required' }));
        expect(firebaseMocks.updateDoc).not.toHaveBeenCalled();
    });
});
