import { describe, expect, it } from 'vitest';

import mediaAssetHelpers from '../../functions/media-assets.js';

const {
    collectStorageAssets,
    mediaAssetId,
    mediaAssetRetentionDecision,
    parseStorageUrl,
    storageOwnerUid
} = mediaAssetHelpers;

const BUCKET = 'demo-training.appspot.com';

function downloadUrl(path, token = 'token') {
    return `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

describe('server media asset registry helpers', () => {
    it('uses one stable asset id for different download tokens', () => {
        const path = 'users/owner/reports/report-photo.jpg';
        const first = parseStorageUrl(downloadUrl(path, 'first'), BUCKET);
        const second = parseStorageUrl(downloadUrl(path, 'second'), BUCKET);

        expect(first).toMatchObject({
            bucket: BUCKET,
            storagePath: path,
            ownerUid: 'owner'
        });
        expect(first.assetId).toBe(second.assetId);
        expect(first.assetId).toBe(mediaAssetId(BUCKET, path));
    });

    it('finds nested media references and ignores another bucket', () => {
        const reportPath = 'users/owner/reports/report.jpg';
        const exercisePath = 'users/owner/programs/exercise.jpg';
        const assets = collectStorageAssets({
            photo: downloadUrl(reportPath),
            comments: [
                { mediaUrl: `gs://${BUCKET}/${exercisePath}` },
                { duplicate: downloadUrl(reportPath, 'another-token') }
            ],
            foreign: 'https://firebasestorage.googleapis.com/v0/b/foreign.appspot.com/o/users%2Fowner%2Fforeign.jpg'
        }, BUCKET);

        expect(assets.size).toBe(2);
        expect(Array.from(assets.values()).map((asset) => asset.storagePath).sort()).toEqual([
            exercisePath,
            reportPath
        ]);
    });

    it('accepts only user-owned storage paths', () => {
        expect(storageOwnerUid('users/client-1/comments/photo.jpg')).toBe('client-1');
        expect(storageOwnerUid('public/photo.jpg')).toBe('');
        expect(parseStorageUrl(`gs://${BUCKET}/public/photo.jpg`, BUCKET)).toBeNull();
    });

    it('cancels orphan deletion when the file is referenced again', () => {
        const nowMs = Date.UTC(2026, 6, 24);
        const graceMs = 7 * 24 * 60 * 60 * 1000;

        expect(mediaAssetRetentionDecision({
            referenceCount: 0,
            orphanedAtMs: nowMs - graceMs,
            nowMs,
            graceMs
        }).action).toBe('delete');

        expect(mediaAssetRetentionDecision({
            referenceCount: 1,
            orphanedAtMs: nowMs - graceMs,
            nowMs,
            graceMs
        })).toMatchObject({
            action: 'keep',
            status: 'active',
            orphanedAtMs: 0,
            deleteAfterMs: 0
        });
    });

    it('keeps an unreferenced file throughout the seven-day grace period', () => {
        const nowMs = Date.UTC(2026, 6, 24);
        const graceMs = 7 * 24 * 60 * 60 * 1000;

        expect(mediaAssetRetentionDecision({
            referenceCount: 0,
            orphanedAtMs: 0,
            nowMs,
            graceMs
        })).toMatchObject({
            action: 'keep',
            status: 'orphaned',
            orphanedAtMs: nowMs,
            deleteAfterMs: nowMs + graceMs
        });

        expect(mediaAssetRetentionDecision({
            referenceCount: 0,
            orphanedAtMs: nowMs - graceMs + 1,
            nowMs,
            graceMs
        }).action).toBe('keep');
    });
});
