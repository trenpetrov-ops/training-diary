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
            title: 'Сохранение отчёта'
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
            title: 'Сохранение отчёта'
        });
    });
});
