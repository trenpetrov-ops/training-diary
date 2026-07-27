import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import {
    buildBottomSyncMessages,
    buildSyncDiagnosticsSnapshot
} from '../../offline/sync-diagnostics.js';
import {
    createSyncJournalId,
    listSyncJournalEntries,
    upsertSyncJournalEntry
} from '../../offline/sync-journal.js';

describe('sync diagnostics', () => {
    it('prefers an active media upload over the trial countdown', () => {
        const snapshot = buildSyncDiagnosticsSnapshot({
            online: true,
            mediaRecords: [{ status: 'uploading' }]
        });
        const result = buildBottomSyncMessages(snapshot, 'До окончания подписки 6 дней');

        expect(result.transient).toBe(true);
        expect(result.messages).toEqual(['Загружаем фото…']);
    });

    it('rotates persistent offline, queue and trial messages', () => {
        const snapshot = buildSyncDiagnosticsSnapshot({
            online: false,
            dataRecords: [{ lastError: '' }],
            mediaRecords: [{ status: 'pending', lastError: 'network' }]
        });
        const result = buildBottomSyncMessages(snapshot, 'До окончания подписки 6 дней');

        expect(result.transient).toBe(false);
        expect(result.messages).toContain('Нет сети');
        expect(result.messages).toContain('В очереди 1 изменение');
        expect(result.messages).toContain('В очереди 1 фото');
        expect(result.messages).toContain('Не удалось загрузить фото');
        expect(result.messages.at(-1)).toBe('До окончания подписки 6 дней');
    });

    it('persists a completed event in the journal', async () => {
        const ownerUid = `sync-owner-${Date.now()}`;
        const id = createSyncJournalId('data', 'test');
        await upsertSyncJournalEntry({
            id,
            ownerUid,
            queueKey: 'test',
            kind: 'data',
            status: 'pending',
            title: 'Сохранение отчёта',
            operation: 'update',
            path: 'artifacts/app/users/user/reports/report-1',
            changedFields: ['weight', 'comment']
        });
        await upsertSyncJournalEntry({
            id,
            status: 'success'
        });

        const entries = await listSyncJournalEntries({ ownerUid });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
            id,
            status: 'success',
            title: 'Сохранение отчёта',
            operation: 'update',
            path: 'artifacts/app/users/user/reports/report-1',
            changedFields: ['weight', 'comment']
        });
    });

    it('separates revoked-session records from the active upload queue', () => {
        const activeSnapshot = buildSyncDiagnosticsSnapshot({
            online: true,
            dataRecords: [
                { status: 'pending', lastError: '' },
                { status: 'quarantined', lastError: '' }
            ],
            mediaRecords: [
                { status: 'quarantined', lastError: 'stale-session' }
            ]
        });
        const activeResult = buildBottomSyncMessages(activeSnapshot);

        expect(activeSnapshot.dataPendingCount).toBe(1);
        expect(activeSnapshot.mediaPendingCount).toBe(0);
        expect(activeSnapshot.quarantinedCount).toBe(2);
        expect(activeResult.messages).toEqual(['Сохраняем изменения…']);

        const settledSnapshot = buildSyncDiagnosticsSnapshot({
            online: true,
            dataRecords: [{ status: 'quarantined', lastError: '' }],
            mediaRecords: [{ status: 'quarantined', lastError: 'stale-session' }]
        });
        const result = buildBottomSyncMessages(settledSnapshot);

        expect(settledSnapshot.dataPendingCount).toBe(0);
        expect(settledSnapshot.mediaPendingCount).toBe(0);
        expect(settledSnapshot.quarantinedCount).toBe(2);
        expect(result.messages).toContain('Требует проверки: 2 изменения');
    });

    it('shows an automatic retry as queued work instead of a permanent error', () => {
        const snapshot = buildSyncDiagnosticsSnapshot({
            online: true,
            dataRecords: [{
                status: 'retry-wait',
                retryable: true,
                nextRetryAt: Date.now() + 5_000,
                lastError: 'network unavailable'
            }]
        });
        const result = buildBottomSyncMessages(snapshot);

        expect(snapshot.dataPendingCount).toBe(1);
        expect(snapshot.dataRetryCount).toBe(1);
        expect(snapshot.dataErrorCount).toBe(0);
        expect(result.transient).toBe(false);
        expect(result.messages).toContain('Повторим автоматически: 1');
    });
});
