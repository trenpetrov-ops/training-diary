const crypto = require('crypto');

function normalizeBucketName(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeStoragePath(value) {
  return String(value || '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

function mediaAssetId(bucketName, storagePath) {
  const bucket = normalizeBucketName(bucketName);
  const path = normalizeStoragePath(storagePath);
  return crypto
    .createHash('sha256')
    .update(`${bucket}\n${path}`)
    .digest('hex');
}

function storageOwnerUid(storagePath) {
  const match = normalizeStoragePath(storagePath).match(/^users\/([^/]+)\/.+/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch (_) {
    return match[1];
  }
}

function decodeStoragePath(value) {
  try {
    return normalizeStoragePath(decodeURIComponent(value));
  } catch (_) {
    return normalizeStoragePath(value);
  }
}

function parseStorageUrl(value, expectedBucketName = '') {
  const raw = String(value || '').trim();
  if (!raw) return null;

  const expectedBucket = normalizeBucketName(expectedBucketName);
  let bucket = '';
  let storagePath = '';

  if (raw.startsWith('gs://')) {
    const withoutScheme = raw.slice(5);
    const slashIndex = withoutScheme.indexOf('/');
    if (slashIndex <= 0) return null;
    bucket = normalizeBucketName(withoutScheme.slice(0, slashIndex));
    storagePath = decodeStoragePath(withoutScheme.slice(slashIndex + 1));
  } else {
    let url;
    try {
      url = new URL(raw);
    } catch (_) {
      return null;
    }

    const host = String(url.hostname || '').toLowerCase();
    const segments = url.pathname.split('/').filter(Boolean);

    if (host === 'firebasestorage.googleapis.com') {
      const bucketIndex = segments.indexOf('b');
      const objectIndex = segments.indexOf('o');
      if (bucketIndex < 0 || objectIndex < 0 || objectIndex <= bucketIndex + 1) return null;
      bucket = normalizeBucketName(segments[bucketIndex + 1]);
      storagePath = decodeStoragePath(segments.slice(objectIndex + 1).join('/'));
    } else if (host === 'storage.googleapis.com') {
      if (segments[0] === 'download' && segments[1] === 'storage' && segments[2] === 'v1') {
        const bucketIndex = segments.indexOf('b');
        const objectIndex = segments.indexOf('o');
        if (bucketIndex < 0 || objectIndex < 0 || objectIndex <= bucketIndex + 1) return null;
        bucket = normalizeBucketName(segments[bucketIndex + 1]);
        storagePath = decodeStoragePath(segments.slice(objectIndex + 1).join('/'));
      } else {
        if (segments.length < 2) return null;
        bucket = normalizeBucketName(segments[0]);
        storagePath = decodeStoragePath(segments.slice(1).join('/'));
      }
    } else if (host.endsWith('.storage.googleapis.com')) {
      bucket = normalizeBucketName(host.slice(0, -'.storage.googleapis.com'.length));
      storagePath = decodeStoragePath(segments.join('/'));
    } else {
      return null;
    }
  }

  if (!bucket || !storagePath || !storageOwnerUid(storagePath)) return null;
  if (expectedBucket && bucket !== expectedBucket) return null;

  return {
    assetId: mediaAssetId(bucket, storagePath),
    bucket,
    storagePath,
    ownerUid: storageOwnerUid(storagePath)
  };
}

function collectStorageAssets(value, expectedBucketName, output = new Map(), depth = 0) {
  if (depth > 30 || value === null || value === undefined) return output;

  if (typeof value === 'string') {
    const parsed = parseStorageUrl(value, expectedBucketName);
    if (parsed) output.set(parsed.assetId, parsed);
    return output;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectStorageAssets(item, expectedBucketName, output, depth + 1));
    return output;
  }

  if (typeof value === 'object') {
    Object.values(value).forEach((item) => {
      collectStorageAssets(item, expectedBucketName, output, depth + 1);
    });
  }

  return output;
}

function mediaAssetRetentionDecision({
  referenceCount,
  orphanedAtMs,
  nowMs,
  graceMs
}) {
  const references = Math.max(0, Number(referenceCount || 0));
  const now = Math.max(0, Number(nowMs || 0));
  const grace = Math.max(0, Number(graceMs || 0));

  if (references > 0) {
    return {
      action: 'keep',
      status: 'active',
      orphanedAtMs: 0,
      deleteAfterMs: 0
    };
  }

  const existingOrphanedAt = Number(orphanedAtMs || 0);
  const orphanedAt = existingOrphanedAt > 0 ? existingOrphanedAt : now;
  const deleteAfter = orphanedAt + grace;
  return {
    action: now >= deleteAfter ? 'delete' : 'keep',
    status: 'orphaned',
    orphanedAtMs: orphanedAt,
    deleteAfterMs: deleteAfter
  };
}

module.exports = {
  collectStorageAssets,
  mediaAssetId,
  mediaAssetRetentionDecision,
  normalizeStoragePath,
  parseStorageUrl,
  storageOwnerUid
};
