import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';

import {
    cacheMediaBlobForUrl,
    deleteCachedMediaUrl,
    getMediaCacheStats,
    pruneMediaCache
} from '../../offline/media-cache.js';

const createdUrls = [];

function createCacheUrl(label) {
    const url = `https://firebasestorage.googleapis.com/media/${label}-${Date.now()}-${Math.random()}.jpg`;
    createdUrls.push(url);
    return url;
}

afterEach(async () => {
    await Promise.all(createdUrls.splice(0).map((url) => deleteCachedMediaUrl(url)));
});

describe('persistent media cache maintenance', () => {
    it('evicts least-recent inactive-cycle files before the active cycle', async () => {
        const ownerUid = `cache-owner-${Date.now()}`;
        const inactiveA = createCacheUrl('inactive-a');
        const inactiveB = createCacheUrl('inactive-b');
        const active = createCacheUrl('active');

        await cacheMediaBlobForUrl(inactiveA, new Blob(['aaaa']), {
            ownerUid,
            cycleId: 'cycle-old'
        });
        await cacheMediaBlobForUrl(inactiveB, new Blob(['bbbb']), {
            ownerUid,
            cycleId: 'cycle-old'
        });
        await cacheMediaBlobForUrl(active, new Blob(['cccc']), {
            ownerUid,
            cycleId: 'cycle-active'
        });

        const result = await pruneMediaCache({
            ownerUid,
            activeCycleId: 'cycle-active',
            validCycleIds: ['cycle-old', 'cycle-active'],
            maxBytes: 10,
            trimToBytes: 8,
            force: true
        });
        const stats = await getMediaCacheStats();
        const remainingUrls = new Set(stats.records.map((record) => record.url));

        expect(result.deleted).toBe(1);
        expect(result.totalBytes).toBeLessThanOrEqual(8);
        expect(remainingUrls.has(active)).toBe(true);
        expect(
            Number(remainingUrls.has(inactiveA)) + Number(remainingUrls.has(inactiveB))
        ).toBe(1);
    });

    it('prioritizes cache files that belong to deleted cycles', async () => {
        const ownerUid = `cache-deleted-cycle-${Date.now()}`;
        const deletedCycleUrl = createCacheUrl('deleted-cycle');
        const knownCycleUrl = createCacheUrl('known-cycle');

        await cacheMediaBlobForUrl(deletedCycleUrl, new Blob(['old!']), {
            ownerUid,
            cycleId: 'cycle-deleted'
        });
        await cacheMediaBlobForUrl(knownCycleUrl, new Blob(['keep']), {
            ownerUid,
            cycleId: 'cycle-active'
        });

        await pruneMediaCache({
            ownerUid,
            activeCycleId: 'cycle-active',
            validCycleIds: ['cycle-active'],
            maxBytes: 7,
            trimToBytes: 4,
            force: true
        });
        const remainingUrls = new Set(
            (await getMediaCacheStats()).records.map((record) => record.url)
        );

        expect(remainingUrls.has(deletedCycleUrl)).toBe(false);
        expect(remainingUrls.has(knownCycleUrl)).toBe(true);
    });
});
