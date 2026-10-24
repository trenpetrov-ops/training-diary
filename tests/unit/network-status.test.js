import { beforeEach, describe, expect, it, vi } from 'vitest';

const networkMocks = vi.hoisted(() => ({
    getStatus: vi.fn(),
    addListener: vi.fn()
}));
const syncMocks = vi.hoisted(() => ({
    setSyncOnline: vi.fn()
}));

vi.mock('@capacitor/network', () => ({
    Network: networkMocks
}));

vi.mock('../../offline/sync-status.js', () => ({
    setSyncOnline: syncMocks.setSyncOnline
}));

import {
    getNetworkStatusSnapshot,
    refreshNetworkStatus,
    subscribeNetworkStatus
} from '../../offline/network-status.js';

describe('network status foreground refresh', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('queries the native network plugin again and publishes the resumed state', async () => {
        const listener = vi.fn();
        const unsubscribe = subscribeNetworkStatus(listener);
        listener.mockClear();
        networkMocks.getStatus.mockResolvedValue({ connected: false });

        const offlineSnapshot = await refreshNetworkStatus('foreground');

        expect(offlineSnapshot).toMatchObject({
            online: false,
            source: 'capacitor-foreground'
        });
        expect(syncMocks.setSyncOnline).toHaveBeenLastCalledWith(false);
        expect(listener).toHaveBeenCalledWith(expect.objectContaining({ online: false }));

        networkMocks.getStatus.mockResolvedValue({ connected: true });
        const onlineSnapshot = await refreshNetworkStatus('foreground');

        expect(onlineSnapshot.online).toBe(true);
        expect(getNetworkStatusSnapshot().online).toBe(true);
        expect(syncMocks.setSyncOnline).toHaveBeenLastCalledWith(true);
        unsubscribe();
    });
});
