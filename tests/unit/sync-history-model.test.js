import { describe, expect, it } from 'vitest';

import {
    filterSyncHistoryEntries,
    getSyncHistoryCounts,
    isNavigableMealSyncReview,
    mergeSyncHistoryEntries
} from '../../offline/sync-history-model.js';

describe('sync history model', () => {
    it('shows a live quarantined mutation even when its journal card was pruned', () => {
        const entries = mergeSyncHistoryEntries({
            journalEntries: [{
                id: 'new-history-entry',
                queueKey: 'completed-entry',
                kind: 'data',
                status: 'success',
                updatedAt: 200
            }],
            dataRecords: [{
                key: 'manual-activity-entry',
                journalId: 'pruned-journal-entry',
                ownerUid: 'user-1',
                operation: 'set',
                path: 'artifacts/app/users/user-1/meal/apple-health/2026-08-09',
                status: 'quarantined',
                quarantineReason: 'stale-session',
                createdAt: 100,
                updatedAt: 150
            }]
        });

        expect(entries).toHaveLength(2);
        expect(entries.find((entry) => entry.queueKey === 'manual-activity-entry')).toMatchObject({
            status: 'quarantined',
            quarantineReason: 'stale-session'
        });
        expect(getSyncHistoryCounts(entries)).toEqual({
            pending: 0,
            error: 0,
            review: 1
        });
    });

    it('prefers the current queue status over a stale journal status', () => {
        const entries = mergeSyncHistoryEntries({
            journalEntries: [{
                id: 'journal-1',
                queueKey: 'mutation-1',
                kind: 'data',
                status: 'success',
                title: 'Сохранение данных',
                updatedAt: 100
            }],
            dataRecords: [{
                key: 'mutation-1',
                journalId: 'journal-1',
                operation: 'update',
                path: 'artifacts/app/users/user-1/profile',
                status: 'quarantined',
                quarantineReason: 'content-conflict',
                updatedAt: 200
            }]
        });

        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
            id: 'journal-1',
            queueKey: 'mutation-1',
            status: 'quarantined',
            updatedAt: 200
        });
    });

    it('does not count an orphaned journal conflict after its queue record is gone', () => {
        const entries = mergeSyncHistoryEntries({
            journalEntries: [{
                id: 'stale-review',
                queueKey: 'missing-mutation',
                kind: 'data',
                status: 'quarantined',
                updatedAt: 100
            }],
            dataRecords: [],
            mediaRecords: []
        });

        expect(entries).toHaveLength(1);
        expect(entries[0].status).toBe('cancelled');
        expect(getSyncHistoryCounts(entries)).toEqual({
            pending: 0,
            error: 0,
            review: 0
        });
    });

    it('keeps queue, error and review filters mutually clear', () => {
        const entries = [
            { id: 'pending', status: 'pending' },
            { id: 'retrying', status: 'retrying' },
            { id: 'error', status: 'error' },
            { id: 'review', status: 'quarantined' },
            { id: 'success', status: 'success' }
        ];

        expect(getSyncHistoryCounts(entries)).toEqual({
            pending: 2,
            error: 1,
            review: 1
        });
        expect(filterSyncHistoryEntries(entries, 'pending').map((entry) => entry.id))
            .toEqual(['pending', 'retrying']);
        expect(filterSyncHistoryEntries(entries, 'error').map((entry) => entry.id))
            .toEqual(['error']);
        expect(filterSyncHistoryEntries(entries, 'review').map((entry) => entry.id))
            .toEqual(['review']);
        expect(filterSyncHistoryEntries(entries, 'all')).toHaveLength(5);
    });

    it('treats legacy review records without navigation metadata as non-navigable', () => {
        expect(isNavigableMealSyncReview(null)).toBe(false);
        expect(isNavigableMealSyncReview(undefined)).toBe(false);
        expect(isNavigableMealSyncReview({ category: 'meal' })).toBe(false);
        expect(isNavigableMealSyncReview({
            category: 'meal',
            date: '2026-08-11',
            cycleId: 'cycle-1'
        })).toBe(true);
    });
});
