import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { sanitizeMediaUrl } from '../utils/security.js';
import { isOfflineWorkEnabled } from './offline-work-policy.js';

const MEDIA_CACHE_DB_NAME = 'training-diary-media-cache-v1';
const MEDIA_CACHE_STORE_NAME = 'mediaFiles';
const MEDIA_CACHE_DB_VERSION = 2;
const MEDIA_CACHE_DIR = 'media-cache';
const MEDIA_CACHE_FAST_INDEX_KEY = 'trainingDiary:mediaCacheFastIndex:v1';
const MEDIA_CACHE_FAST_INDEX_LIMIT = 1500;
export const MEDIA_CACHE_MAX_BYTES = 600 * 1024 * 1024;
export const MEDIA_CACHE_TRIM_TO_BYTES = 450 * 1024 * 1024;
const MEDIA_CACHE_ACCESS_TOUCH_INTERVAL_MS = 60 * 60_000;

const mediaObjectUrlCache = new Map();
const mediaAccessTouchAt = new Map();
let mediaCacheDbPromise = null;
let filesystemCacheAvailablePromise = null;
let mediaFastIndexMemory = null;
let mediaCacheMaintenancePromise = null;
let pendingMediaCacheMaintenanceOptions = null;

function canUseIndexDb() {
    return typeof indexedDB !== 'undefined';
}

function canFetchMedia() {
    return typeof fetch === 'function';
}

function normalizeCacheUrl(url) {
    const normalized = sanitizeMediaUrl(url, { allowPending: false });
    if (!normalized) return '';
    if (/^(blob:|data:)/i.test(normalized)) return normalized;
    if (!/^https?:\/\//i.test(normalized)) return '';
    return normalized;
}

function isSafeMediaContentType(value) {
    const contentType = String(value || '').split(';', 1)[0].trim().toLowerCase();
    if (!contentType || contentType === 'application/octet-stream') return true;
    if (contentType === 'image/svg+xml' || contentType === 'text/html') return false;
    return contentType.startsWith('image/') || contentType.startsWith('video/');
}

function readMediaFastIndex() {
    if (!isOfflineWorkEnabled()) return {};
    if (mediaFastIndexMemory && typeof mediaFastIndexMemory === 'object') {
        return mediaFastIndexMemory;
    }

    if (typeof localStorage === 'undefined') {
        mediaFastIndexMemory = {};
        return mediaFastIndexMemory;
    }

    try {
        const parsed = JSON.parse(localStorage.getItem(MEDIA_CACHE_FAST_INDEX_KEY) || '{}');
        mediaFastIndexMemory = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
        mediaFastIndexMemory = {};
    }

    return mediaFastIndexMemory;
}

function writeMediaFastIndex(index) {
    if (!isOfflineWorkEnabled()) return;
    const source = index && typeof index === 'object' && !Array.isArray(index) ? index : {};
    const entries = Object.entries(source)
        .filter(([url, entry]) => normalizeCacheUrl(url) && entry && typeof entry === 'object')
        .sort((a, b) => (
            Number(b[1]?.lastAccessedAt || b[1]?.updatedAt || 0)
            - Number(a[1]?.lastAccessedAt || a[1]?.updatedAt || 0)
        ))
        .slice(0, MEDIA_CACHE_FAST_INDEX_LIMIT);

    mediaFastIndexMemory = Object.fromEntries(entries);

    if (typeof localStorage === 'undefined') return;

    try {
        localStorage.setItem(MEDIA_CACHE_FAST_INDEX_KEY, JSON.stringify(mediaFastIndexMemory));
    } catch (_) {}
}

function setMediaFastIndexEntry(url, entry = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return;

    const webPath = String(entry.webPath || '').trim();
    const filePath = String(entry.filePath || '').trim();
    if (!webPath && !filePath) return;

    const index = readMediaFastIndex();
    index[normalized] = {
        url: normalized,
        storage: String(entry.storage || 'filesystem'),
        filePath,
        webPath,
        size: Number(entry.size || 0),
        contentType: String(entry.contentType || ''),
        ownerUid: String(entry.ownerUid || ''),
        cycleId: String(entry.cycleId || ''),
        lastAccessedAt: Number(entry.lastAccessedAt || entry.updatedAt || Date.now()),
        updatedAt: Number(entry.updatedAt || Date.now())
    };
    writeMediaFastIndex(index);
}

function deleteMediaFastIndexEntry(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized) return;

    const index = readMediaFastIndex();
    if (!Object.prototype.hasOwnProperty.call(index, normalized)) return;
    delete index[normalized];
    writeMediaFastIndex(index);
}

function getMediaFastIndexEntry(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return null;

    const entry = readMediaFastIndex()[normalized];
    if (!entry || typeof entry !== 'object') return null;
    return entry;
}

function wrapRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('indexeddb_request_failed'));
    });
}

function openMediaCacheDb() {
    if (!isOfflineWorkEnabled()) return Promise.resolve(null);
    if (!canUseIndexDb()) {
        return Promise.resolve(null);
    }

    if (!mediaCacheDbPromise) {
        mediaCacheDbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(MEDIA_CACHE_DB_NAME, MEDIA_CACHE_DB_VERSION);

            request.onupgradeneeded = () => {
                const db = request.result;
                const store = db.objectStoreNames.contains(MEDIA_CACHE_STORE_NAME)
                    ? request.transaction.objectStore(MEDIA_CACHE_STORE_NAME)
                    : db.createObjectStore(MEDIA_CACHE_STORE_NAME, { keyPath: 'url' });
                if (!store.indexNames.contains('byLastAccessedAt')) {
                    store.createIndex('byLastAccessedAt', 'lastAccessedAt', { unique: false });
                }
                if (!store.indexNames.contains('byOwnerUid')) {
                    store.createIndex('byOwnerUid', 'ownerUid', { unique: false });
                }
                if (!store.indexNames.contains('byCycleId')) {
                    store.createIndex('byCycleId', 'cycleId', { unique: false });
                }
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('indexeddb_open_failed'));
        }).catch((error) => {
            console.warn('[media-cache] db open failed:', error);
            mediaCacheDbPromise = null;
            return null;
        });
    }

    return mediaCacheDbPromise;
}

async function readCachedMediaRecord(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return null;

    const db = await openMediaCacheDb();
    if (!db) return null;

    const tx = db.transaction(MEDIA_CACHE_STORE_NAME, 'readonly');
    return wrapRequest(tx.objectStore(MEDIA_CACHE_STORE_NAME).get(normalized)).catch(() => null);
}

async function writeCachedMediaRecord(record) {
    const db = await openMediaCacheDb();
    if (!db) return false;

    const tx = db.transaction(MEDIA_CACHE_STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(MEDIA_CACHE_STORE_NAME).put(record));
    return true;
}

async function deleteCachedMediaRecord(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return false;

    const db = await openMediaCacheDb();
    if (!db) return false;

    const tx = db.transaction(MEDIA_CACHE_STORE_NAME, 'readwrite');
    await wrapRequest(tx.objectStore(MEDIA_CACHE_STORE_NAME).delete(normalized));
    return true;
}

async function listCachedMediaRecords() {
    const db = await openMediaCacheDb();
    if (!db) return [];
    const tx = db.transaction(MEDIA_CACHE_STORE_NAME, 'readonly');
    const records = await wrapRequest(
        tx.objectStore(MEDIA_CACHE_STORE_NAME).getAll()
    ).catch(() => []);
    return Array.isArray(records) ? records : [];
}

function getMediaCacheRecordActivityAt(record = {}) {
    return Math.max(
        Number(record.lastAccessedAt || 0),
        Number(record.updatedAt || 0),
        Number(record.createdAt || 0)
    );
}

function getMediaCacheContext(options = {}, previous = null) {
    return {
        ownerUid: String(options.ownerUid || previous?.ownerUid || '').trim(),
        cycleId: String(options.cycleId || previous?.cycleId || '').trim()
    };
}

async function touchCachedMediaRecord(record, options = {}) {
    if (!record?.url) return record || null;
    const now = Date.now();
    const context = getMediaCacheContext(options, record);
    const previousAccessAt = getMediaCacheRecordActivityAt(record);
    const contextChanged = context.ownerUid !== String(record.ownerUid || '')
        || context.cycleId !== String(record.cycleId || '');
    if (!contextChanged && now - previousAccessAt < MEDIA_CACHE_ACCESS_TOUCH_INTERVAL_MS) {
        return record;
    }

    const updated = {
        ...record,
        ...context,
        createdAt: Number(record.createdAt || record.updatedAt || now),
        lastAccessedAt: now
    };
    await writeCachedMediaRecord(updated).catch(() => false);
    if (updated.webPath || updated.filePath) {
        setMediaFastIndexEntry(updated.url, updated);
    }
    return updated;
}

function scheduleCachedMediaTouch(url, options = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return;
    const now = Date.now();
    const lastTouchAt = Number(mediaAccessTouchAt.get(normalized) || 0);
    if (now - lastTouchAt < MEDIA_CACHE_ACCESS_TOUCH_INTERVAL_MS) return;
    mediaAccessTouchAt.set(normalized, now);
    void readCachedMediaRecord(normalized)
        .then((record) => touchCachedMediaRecord(record, options))
        .catch(() => {});
}

function revokeCachedObjectUrl(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized) return;

    const cached = mediaObjectUrlCache.get(normalized);
    if (!cached) return;

    if (String(cached || '').startsWith('blob:')) {
        try {
            URL.revokeObjectURL(cached);
        } catch (_) {}
    }

    mediaObjectUrlCache.delete(normalized);
}

function rememberCachedDisplayUrl(url, displayUrl, options = {}) {
    const normalized = normalizeCacheUrl(url);
    const source = String(displayUrl || '').trim();
    if (!normalized || !source) return null;
    if (options.replace !== true && mediaObjectUrlCache.has(normalized)) {
        return mediaObjectUrlCache.get(normalized);
    }

    revokeCachedObjectUrl(normalized);
    mediaObjectUrlCache.set(normalized, source);
    return source;
}

function rememberCachedObjectUrl(url, blob, options = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || !(blob instanceof Blob)) return null;
    if (options.replace !== true && mediaObjectUrlCache.has(normalized)) {
        return mediaObjectUrlCache.get(normalized);
    }

    revokeCachedObjectUrl(normalized);
    const objectUrl = URL.createObjectURL(blob);
    mediaObjectUrlCache.set(normalized, objectUrl);
    return objectUrl;
}

export function getCachedMediaObjectUrlSync(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized) return null;
    if (/^(blob:|data:)/i.test(normalized)) return normalized;
    if (!isOfflineWorkEnabled()) return null;
    const memoryUrl = mediaObjectUrlCache.get(normalized);
    if (memoryUrl) return memoryUrl;
    const fastEntry = getMediaFastIndexEntry(normalized);
    return String(fastEntry?.webPath || '').trim() || null;
}

async function isFilesystemCacheAvailable() {
    if (!isOfflineWorkEnabled()) return false;
    if (filesystemCacheAvailablePromise) return filesystemCacheAvailablePromise;

    filesystemCacheAvailablePromise = (async () => {
        try {
            if (!Filesystem?.writeFile || !Filesystem?.readFile) return false;
            const testPath = `${MEDIA_CACHE_DIR}/.cache-test`;
            await Filesystem.writeFile({
                path: testPath,
                data: 'b2s=',
                directory: Directory.Data,
                recursive: true
            });
            await Filesystem.deleteFile({
                path: testPath,
                directory: Directory.Data
            }).catch(() => {});
            return true;
        } catch (error) {
            console.warn('[media-cache] filesystem unavailable, using indexeddb fallback:', error);
            return false;
        }
    })();

    return filesystemCacheAvailablePromise;
}

function getUrlHash(url) {
    let hash = 0x811c9dc5;
    const input = String(url || '');
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

function getExtensionFromContentType(contentType) {
    const type = String(contentType || '').split(';')[0].trim().toLowerCase();
    if (type === 'image/jpeg' || type === 'image/jpg') return 'jpg';
    if (type === 'image/png') return 'png';
    if (type === 'image/webp') return 'webp';
    if (type === 'image/heic') return 'heic';
    if (type === 'image/heif') return 'heif';
    if (type === 'image/gif') return 'gif';
    if (type === 'video/mp4') return 'mp4';
    if (type === 'video/quicktime') return 'mov';
    if (type === 'video/webm') return 'webm';
    return '';
}

function getExtensionFromUrl(url) {
    try {
        const parsed = new URL(url);
        const decodedPath = decodeURIComponent(parsed.pathname || '');
        const match = decodedPath.match(/\.([a-z0-9]{2,5})(?:$|[/?#])/i)
            || decodedPath.match(/\.([a-z0-9]{2,5})$/i);
        return match ? match[1].toLowerCase() : '';
    } catch (_) {
        const match = String(url || '').match(/\.([a-z0-9]{2,5})(?:$|[?#])/i)
            || String(url || '').match(/\.([a-z0-9]{2,5})$/i);
        return match ? match[1].toLowerCase() : '';
    }
}

function getMediaCachePath(url, contentType = '') {
    const extension = getExtensionFromUrl(url) || getExtensionFromContentType(contentType) || 'bin';
    return `${MEDIA_CACHE_DIR}/${getUrlHash(url)}.${extension}`;
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error || new Error('blob_read_failed'));
        reader.onload = () => {
            const result = String(reader.result || '');
            const commaIndex = result.indexOf(',');
            resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
        };
        reader.readAsDataURL(blob);
    });
}

function base64ToBlob(base64Data, contentType = '') {
    const cleanBase64 = String(base64Data || '').includes(',')
        ? String(base64Data || '').split(',').pop()
        : String(base64Data || '');
    const binary = atob(cleanBase64);
    const chunkSize = 8192;
    const chunks = [];

    for (let offset = 0; offset < binary.length; offset += chunkSize) {
        const slice = binary.slice(offset, offset + chunkSize);
        const bytes = new Uint8Array(slice.length);
        for (let index = 0; index < slice.length; index += 1) {
            bytes[index] = slice.charCodeAt(index);
        }
        chunks.push(bytes);
    }

    return new Blob(chunks, { type: contentType || 'application/octet-stream' });
}

async function writeFilesystemMediaBlob(url, blob, contentType = '') {
    if (!(await isFilesystemCacheAvailable())) {
        return null;
    }

    const path = getMediaCachePath(url, contentType || blob?.type || '');
    const data = await blobToBase64(blob);
    await Filesystem.writeFile({
        path,
        data,
        directory: Directory.Data,
        recursive: true
    });
    return {
        path,
        webPath: await getFilesystemMediaWebPath(path).catch(() => '')
    };
}

function isMediaStorageCapacityError(error) {
    const code = String(error?.code || '').toLowerCase();
    const message = String(error?.message || error || '').toLowerCase();
    return code.includes('quota')
        || code.includes('no_space')
        || message.includes('quota')
        || message.includes('not enough space')
        || message.includes('no space left')
        || message.includes('disk full');
}

async function writeFilesystemMediaBlobWithRecovery(url, blob, contentType, options = {}) {
    try {
        return await writeFilesystemMediaBlob(url, blob, contentType);
    } catch (error) {
        if (!isMediaStorageCapacityError(error)) throw error;
        const stats = await getMediaCacheStats();
        const emergencyFreeBytes = Math.max(
            50 * 1024 * 1024,
            Number(blob?.size || 0) * 2
        );
        await pruneMediaCache({
            ownerUid: options.ownerUid,
            activeCycleId: options.cycleId,
            force: true,
            trimToBytes: Math.max(0, stats.totalBytes - emergencyFreeBytes)
        });
        return writeFilesystemMediaBlob(url, blob, contentType);
    }
}

async function getFilesystemMediaWebPath(filePath) {
    if (!filePath || !(await isFilesystemCacheAvailable())) {
        return '';
    }

    const result = await Filesystem.getUri({
        path: filePath,
        directory: Directory.Data
    });
    const uri = String(result?.uri || '').trim();
    if (!uri) return '';

    try {
        return Capacitor?.convertFileSrc ? Capacitor.convertFileSrc(uri) : uri;
    } catch (_) {
        return uri;
    }
}

async function filesystemMediaExists(filePath) {
    if (!filePath || !(await isFilesystemCacheAvailable())) {
        return false;
    }

    if (!Filesystem?.stat) {
        return true;
    }

    try {
        await Filesystem.stat({
            path: filePath,
            directory: Directory.Data
        });
        return true;
    } catch (_) {
        return false;
    }
}

async function readFilesystemMediaBlob(filePath, contentType = '') {
    if (!filePath || !(await isFilesystemCacheAvailable())) {
        return null;
    }

    const result = await Filesystem.readFile({
        path: filePath,
        directory: Directory.Data
    });

    const data = result?.data;
    if (!data) return null;
    if (data instanceof Blob) return data;

    return base64ToBlob(data, contentType);
}

async function deleteFilesystemMediaBlob(filePath) {
    if (!filePath || !(await isFilesystemCacheAvailable())) {
        return false;
    }

    try {
        await Filesystem.deleteFile({
            path: filePath,
            directory: Directory.Data
        });
        return true;
    } catch (error) {
        if (!String(error?.message || error || '').toLowerCase().includes('not found')) {
            console.warn('[media-cache] filesystem delete failed:', error);
        }
        return false;
    }
}

export async function reconcileMediaCacheStorage(options = {}) {
    if (!isOfflineWorkEnabled()) {
        return { ok: true, skipped: 'offline-cache-disabled', removedRecords: 0, removedFiles: 0 };
    }
    if (
        !(await isFilesystemCacheAvailable())
        || typeof Filesystem?.readdir !== 'function'
    ) {
        return { ok: true, skipped: 'filesystem-unavailable', removedRecords: 0, removedFiles: 0 };
    }

    const records = await listCachedMediaRecords();
    let removedRecords = 0;
    for (const record of records) {
        if (!record?.filePath) continue;
        if (await filesystemMediaExists(record.filePath)) continue;
        revokeCachedObjectUrl(record.url);
        deleteMediaFastIndexEntry(record.url);
        if (await deleteCachedMediaRecord(record.url).catch(() => false)) {
            removedRecords += 1;
        }
    }

    const currentRecords = removedRecords > 0 ? await listCachedMediaRecords() : records;
    const indexedPaths = new Set(
        currentRecords.map((record) => String(record?.filePath || '').trim()).filter(Boolean)
    );
    const minOrphanAgeMs = Math.max(
        60 * 60_000,
        Number(options.minOrphanAgeMs || 24 * 60 * 60_000)
    );
    const staleBefore = Date.now() - minOrphanAgeMs;
    const directory = await Filesystem.readdir({
        path: MEDIA_CACHE_DIR,
        directory: Directory.Data
    }).catch(() => ({ files: [] }));
    let removedFiles = 0;
    for (const entry of Array.isArray(directory?.files) ? directory.files : []) {
        const name = String(entry?.name || '').trim();
        if (!name) continue;
        const filePath = `${MEDIA_CACHE_DIR}/${name}`;
        if (indexedPaths.has(filePath)) continue;
        const modifiedAt = Math.max(0, Number(entry?.mtime || entry?.ctime || 0) || 0);
        if (!modifiedAt || modifiedAt > staleBefore) continue;
        if (await deleteFilesystemMediaBlob(filePath)) {
            removedFiles += 1;
        }
    }

    return { ok: true, removedRecords, removedFiles };
}

async function readCachedMediaBlob(record) {
    if (!record) return null;

    if (record.filePath) {
        try {
            const blob = await readFilesystemMediaBlob(record.filePath, record.contentType);
            if (blob?.size > 0) return blob;
        } catch (error) {
            console.warn('[media-cache] filesystem read failed:', error);
        }
    }

    if (record.blob instanceof Blob) {
        return record.blob;
    }

    return null;
}

async function prepareFilesystemMediaRecord(record) {
    if (!record?.filePath) return record || null;

    const normalized = normalizeCacheUrl(record.url);
    const fileExists = await filesystemMediaExists(record.filePath);
    if (!fileExists) {
        if (normalized) {
            deleteMediaFastIndexEntry(normalized);
            await deleteCachedMediaRecord(normalized).catch(() => false);
            revokeCachedObjectUrl(normalized);
        }
        return null;
    }

    const refreshedWebPath = await getFilesystemMediaWebPath(record.filePath).catch(() => '');
    const webPath = String(refreshedWebPath || record.webPath || '').trim();
    const prepared = webPath && webPath !== record.webPath
        ? { ...record, webPath }
        : record;

    if (normalized && webPath) {
        if (prepared !== record) {
            await writeCachedMediaRecord(prepared).catch(() => false);
        }
        setMediaFastIndexEntry(normalized, {
            storage: 'filesystem',
            filePath: prepared.filePath,
            webPath,
            size: prepared.size,
            contentType: prepared.contentType,
            ownerUid: prepared.ownerUid,
            cycleId: prepared.cycleId,
            lastAccessedAt: prepared.lastAccessedAt,
            updatedAt: prepared.updatedAt || Date.now()
        });
        rememberCachedDisplayUrl(normalized, webPath, { replace: true });
    }

    return prepared;
}

async function writeMediaBlobToCache(url, blob, options = {}) {
    if (!isOfflineWorkEnabled()) {
        return { ok: false, skipped: 'offline-cache-disabled' };
    }
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) {
        return { ok: false, skipped: 'unsupported-url' };
    }
    if (!(blob instanceof Blob) || blob.size <= 0) {
        return { ok: false, skipped: 'empty-blob' };
    }
    if (blob.size > MEDIA_CACHE_MAX_BYTES) {
        return { ok: false, skipped: 'item-too-large' };
    }

    const contentType = String(options.contentType || blob.type || '').trim();
    const now = Date.now();
    const previous = await readCachedMediaRecord(normalized);
    const context = getMediaCacheContext(options, previous);
    const recordMetadata = {
        ...context,
        createdAt: Number(previous?.createdAt || previous?.updatedAt || now),
        lastAccessedAt: now,
        updatedAt: now
    };

    try {
        const filesystemEntry = await writeFilesystemMediaBlobWithRecovery(
            normalized,
            blob,
            contentType,
            context
        );
        const filePath = String(filesystemEntry?.path || '').trim();
        const webPath = String(filesystemEntry?.webPath || '').trim();
        if (filePath) {
            if (previous?.filePath && previous.filePath !== filePath) {
                void deleteFilesystemMediaBlob(previous.filePath);
            }

            const indexed = await writeCachedMediaRecord({
                url: normalized,
                storage: 'filesystem',
                filePath,
                webPath,
                size: Number(blob.size || 0),
                contentType,
                ...recordMetadata
            });
            if (!indexed) {
                await deleteFilesystemMediaBlob(filePath);
                return { ok: false, skipped: 'index-unavailable' };
            }
            if (webPath) {
                setMediaFastIndexEntry(normalized, {
                    storage: 'filesystem',
                    filePath,
                    webPath,
                    size: Number(blob.size || 0),
                    contentType,
                    ...recordMetadata
                });
                rememberCachedDisplayUrl(normalized, webPath, { replace: true });
            } else if (options.warmObjectUrl === true) {
                rememberCachedObjectUrl(normalized, blob, { replace: true });
            } else {
                revokeCachedObjectUrl(normalized);
            }
            void scheduleMediaCacheMaintenance({
                ownerUid: context.ownerUid,
                activeCycleId: context.cycleId
            });
            return {
                ok: true,
                cached: true,
                storage: 'filesystem',
                url: normalized,
                size: Number(blob.size || 0),
                webPath
            };
        }
    } catch (error) {
        console.warn('[media-cache] filesystem write failed, using indexeddb fallback:', error);
    }

    const indexed = await writeCachedMediaRecord({
        url: normalized,
        storage: 'indexeddb',
        blob,
        size: Number(blob.size || 0),
        contentType,
        ...recordMetadata
    });
    if (!indexed) {
        return { ok: false, skipped: 'index-unavailable' };
    }
    deleteMediaFastIndexEntry(normalized);
    if (options.warmObjectUrl === true) {
        rememberCachedObjectUrl(normalized, blob, { replace: true });
    } else {
        revokeCachedObjectUrl(normalized);
    }
    void scheduleMediaCacheMaintenance({
        ownerUid: context.ownerUid,
        activeCycleId: context.cycleId
    });

    return {
        ok: true,
        cached: true,
        storage: 'indexeddb',
        url: normalized,
        size: Number(blob.size || 0)
    };
}

export async function getCachedMediaObjectUrl(url, options = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized) return null;
    if (/^(blob:|data:)/i.test(normalized)) return normalized;
    if (!isOfflineWorkEnabled()) return null;

    if (mediaObjectUrlCache.has(normalized)) {
        scheduleCachedMediaTouch(normalized, options);
        return mediaObjectUrlCache.get(normalized);
    }

    const record = await touchCachedMediaRecord(
        await prepareFilesystemMediaRecord(await readCachedMediaRecord(normalized)),
        options
    );
    if (record?.webPath) return record.webPath;

    const blob = await readCachedMediaBlob(record);
    if (!blob) return null;

    return rememberCachedObjectUrl(normalized, blob);
}

export async function cacheMediaBlobForUrl(url, blob, options = {}) {
    return writeMediaBlobToCache(url, blob, options);
}

export async function cacheRemoteMediaUrl(url, options = {}) {
    if (!isOfflineWorkEnabled()) {
        return { ok: false, skipped: 'offline-cache-disabled' };
    }
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) {
        return { ok: false, skipped: 'unsupported-url' };
    }

    if (options.force !== true) {
        const existing = await prepareFilesystemMediaRecord(await readCachedMediaRecord(normalized));
        if (existing?.webPath) {
            await touchCachedMediaRecord(existing, options);
            return {
                ok: true,
                cached: true,
                storage: existing.storage || 'filesystem',
                url: normalized,
                size: Number(existing.size || 0),
                webPath: existing.webPath
            };
        }
        const cachedBlob = await readCachedMediaBlob(existing);
        if (cachedBlob) {
            await touchCachedMediaRecord(existing, options);
            if (options.warmObjectUrl === true && !mediaObjectUrlCache.has(normalized)) {
                rememberCachedObjectUrl(normalized, cachedBlob);
            }
            return {
                ok: true,
                cached: true,
                storage: existing?.storage || (existing?.filePath ? 'filesystem' : 'indexeddb'),
                url: normalized,
                size: Number(existing?.size || cachedBlob.size || 0)
            };
        }
    }

    if (!canFetchMedia()) {
        return { ok: false, skipped: 'fetch-unavailable' };
    }

    const response = await fetch(normalized, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit'
    });

    if (!response.ok) {
        throw new Error(`media_fetch_failed_${response.status}`);
    }

    const responseContentType = String(response.headers.get('content-type') || '').trim();
    if (!isSafeMediaContentType(responseContentType)) {
        throw new Error('media_content_type_not_allowed');
    }

    const blob = await response.blob();
    if (!blob || blob.size <= 0) {
        throw new Error('media_blob_empty');
    }
    if (!isSafeMediaContentType(blob.type || responseContentType)) {
        throw new Error('media_blob_type_not_allowed');
    }

    return writeMediaBlobToCache(normalized, blob, {
        contentType: String(blob.type || responseContentType).trim(),
        warmObjectUrl: options.warmObjectUrl === true,
        ownerUid: options.ownerUid,
        cycleId: options.cycleId
    });
}

export async function deleteCachedMediaUrl(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return false;

    const record = await readCachedMediaRecord(normalized);
    revokeCachedObjectUrl(normalized);
    deleteMediaFastIndexEntry(normalized);
    await deleteCachedMediaRecord(normalized);
    if (record?.filePath) {
        await deleteFilesystemMediaBlob(record.filePath);
    }
    mediaAccessTouchAt.delete(normalized);
    return true;
}

export async function getMediaCacheStats() {
    if (!isOfflineWorkEnabled()) return { entries: 0, totalBytes: 0, records: [] };
    const records = await listCachedMediaRecords();
    const totalBytes = records.reduce(
        (sum, record) => sum + Math.max(0, Number(record?.size || 0) || 0),
        0
    );
    return {
        entries: records.length,
        totalBytes,
        records
    };
}

export async function pruneMediaCache(options = {}) {
    if (!isOfflineWorkEnabled()) {
        return { ok: true, skipped: 'offline-cache-disabled', checked: 0, deleted: 0, freedBytes: 0, totalBytes: 0 };
    }
    const maxBytes = Math.max(1, Number(options.maxBytes || MEDIA_CACHE_MAX_BYTES));
    const trimToBytes = Math.max(
        0,
        Math.min(maxBytes, Number(options.trimToBytes ?? MEDIA_CACHE_TRIM_TO_BYTES))
    );
    const requiredBytes = Math.max(0, Number(options.requiredBytes || 0));
    const activeOwnerUid = String(options.ownerUid || '').trim();
    const activeCycleId = String(options.activeCycleId || options.cycleId || '').trim();
    const validCycleIds = new Set(
        (Array.isArray(options.validCycleIds) ? options.validCycleIds : [])
            .map((value) => String(value || '').trim())
            .filter(Boolean)
    );
    const protectedUrls = new Set(
        (Array.isArray(options.protectedUrls) ? options.protectedUrls : [])
            .map((value) => normalizeCacheUrl(value))
            .filter(Boolean)
    );
    const { records, totalBytes } = await getMediaCacheStats();
    if (options.force !== true && totalBytes + requiredBytes <= maxBytes) {
        return {
            ok: true,
            checked: records.length,
            deleted: 0,
            freedBytes: 0,
            totalBytes
        };
    }

    const targetBytes = Math.max(0, Math.min(trimToBytes, maxBytes - requiredBytes));
    const candidates = records
        .filter((record) => normalizeCacheUrl(record?.url) && !protectedUrls.has(record.url))
        .sort((left, right) => {
            const priority = (record) => {
                const ownerUid = String(record?.ownerUid || '').trim();
                const cycleId = String(record?.cycleId || '').trim();
                if (activeOwnerUid && ownerUid && ownerUid !== activeOwnerUid) return 0;
                if (validCycleIds.size > 0 && cycleId && !validCycleIds.has(cycleId)) return 0;
                if (activeCycleId && cycleId && cycleId !== activeCycleId) return 1;
                if (!cycleId) return 2;
                if (cycleId === activeCycleId) return 3;
                return 2;
            };
            return priority(left) - priority(right)
                || getMediaCacheRecordActivityAt(left) - getMediaCacheRecordActivityAt(right)
                || String(left?.url || '').localeCompare(String(right?.url || ''));
        });

    let remainingBytes = totalBytes;
    let freedBytes = 0;
    let deleted = 0;
    for (const record of candidates) {
        if (remainingBytes <= targetBytes) break;
        const size = Math.max(0, Number(record?.size || 0) || 0);
        const removed = await deleteCachedMediaUrl(record.url).catch(() => false);
        if (!removed) continue;
        remainingBytes = Math.max(0, remainingBytes - size);
        freedBytes += size;
        deleted += 1;
    }

    return {
        ok: remainingBytes + requiredBytes <= maxBytes,
        checked: records.length,
        deleted,
        freedBytes,
        totalBytes: remainingBytes
    };
}

function mergeMediaCacheMaintenanceOptions(previous = {}, next = {}) {
    const previousCycles = Array.isArray(previous.validCycleIds) ? previous.validCycleIds : [];
    const nextCycles = Array.isArray(next.validCycleIds) ? next.validCycleIds : [];
    return {
        ...previous,
        ...next,
        validCycleIds: nextCycles.length > 0 ? nextCycles : previousCycles,
        force: previous.force === true || next.force === true,
        reconcile: previous.reconcile === true || next.reconcile === true
    };
}

export function scheduleMediaCacheMaintenance(options = {}) {
    if (!isOfflineWorkEnabled()) {
        return Promise.resolve({ ok: true, skipped: 'offline-cache-disabled' });
    }
    if (mediaCacheMaintenancePromise) {
        pendingMediaCacheMaintenanceOptions = mergeMediaCacheMaintenanceOptions(
            pendingMediaCacheMaintenanceOptions || {},
            options
        );
        return mediaCacheMaintenancePromise;
    }

    const runOptions = { ...options };
    const run = Promise.resolve()
        .then(async () => {
            if (runOptions.reconcile === true) {
                await reconcileMediaCacheStorage(runOptions);
            }
            return pruneMediaCache(runOptions);
        })
        .catch((error) => {
            console.warn('[media-cache] maintenance failed:', error);
            return { ok: false, error };
        });
    const trackedRun = run.finally(() => {
        if (mediaCacheMaintenancePromise === trackedRun) {
            mediaCacheMaintenancePromise = null;
        }
        const pendingOptions = pendingMediaCacheMaintenanceOptions;
        pendingMediaCacheMaintenanceOptions = null;
        if (pendingOptions) {
            void scheduleMediaCacheMaintenance(pendingOptions);
        }
    });
    mediaCacheMaintenancePromise = trackedRun;
    return trackedRun;
}

export async function warmCachedMediaUrls(urls = [], options = {}) {
    if (!isOfflineWorkEnabled()) {
        return { ok: true, skipped: 'offline-cache-disabled', total: 0, warmed: 0, missing: 0 };
    }
    const normalizedUrls = Array.from(new Set(
        (Array.isArray(urls) ? urls : [])
            .map((url) => normalizeCacheUrl(url))
            .filter((url) => url && /^https?:\/\//i.test(url))
    ));

    if (!normalizedUrls.length) {
        return { ok: true, total: 0, warmed: 0, missing: 0 };
    }

    const concurrency = Math.max(1, Math.min(6, Number(options.concurrency) || 4));
    let cursor = 0;
    let warmed = 0;
    let missing = 0;

    async function worker() {
        while (cursor < normalizedUrls.length) {
            const currentIndex = cursor;
            cursor += 1;
            const cachedUrl = await getCachedMediaObjectUrl(
                normalizedUrls[currentIndex],
                options
            ).catch(() => null);
            if (cachedUrl) {
                warmed += 1;
            } else {
                missing += 1;
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, normalizedUrls.length) }, () => worker()));

    return {
        ok: missing === 0,
        total: normalizedUrls.length,
        warmed,
        missing
    };
}

export async function preloadMediaUrls(urls = [], options = {}) {
    if (!isOfflineWorkEnabled()) {
        return { ok: true, skipped: 'offline-cache-disabled', total: 0, cached: 0, failed: 0 };
    }
    const normalizedUrls = Array.from(new Set(
        (Array.isArray(urls) ? urls : [])
            .map((url) => normalizeCacheUrl(url))
            .filter((url) => url && /^https?:\/\//i.test(url))
    ));

    if (!normalizedUrls.length) {
        return { ok: true, total: 0, cached: 0, failed: 0 };
    }

    const concurrency = Math.max(1, Math.min(4, Number(options.concurrency) || 3));
    let cursor = 0;
    let cached = 0;
    let failed = 0;

    async function worker() {
        while (cursor < normalizedUrls.length) {
            const currentIndex = cursor;
            cursor += 1;
            try {
                const result = await cacheRemoteMediaUrl(normalizedUrls[currentIndex], options);
                if (result?.ok) {
                    cached += 1;
                } else {
                    failed += 1;
                }
            } catch (error) {
                failed += 1;
                console.warn('[media-cache] preload failed:', normalizedUrls[currentIndex], error);
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, normalizedUrls.length) }, () => worker()));

    return {
        ok: failed === 0,
        total: normalizedUrls.length,
        cached,
        failed
    };
}

export function releaseMediaObjectUrls() {
    mediaObjectUrlCache.forEach((objectUrl) => {
        if (String(objectUrl || '').startsWith('blob:')) {
            try {
                URL.revokeObjectURL(objectUrl);
            } catch (_) {}
        }
    });
    mediaObjectUrlCache.clear();
}

export async function purgeAllCachedMediaStorage() {
    releaseMediaObjectUrls();
    mediaAccessTouchAt.clear();
    mediaFastIndexMemory = {};
    try {
        localStorage.removeItem(MEDIA_CACHE_FAST_INDEX_KEY);
    } catch (_) {}

    try {
        const db = await mediaCacheDbPromise;
        db?.close?.();
    } catch (_) {}
    mediaCacheDbPromise = null;

    const indexedDbCleanup = typeof indexedDB === 'undefined'
        ? Promise.resolve(false)
        : new Promise((resolve) => {
            try {
                const request = indexedDB.deleteDatabase(MEDIA_CACHE_DB_NAME);
                request.onsuccess = () => resolve(true);
                request.onerror = () => resolve(false);
                request.onblocked = () => resolve(false);
            } catch (_) {
                resolve(false);
            }
        });

    const filesystemCleanup = typeof Filesystem?.rmdir !== 'function'
        ? Promise.resolve(false)
        : Filesystem.rmdir({
            path: MEDIA_CACHE_DIR,
            directory: Directory.Data,
            recursive: true
        }).then(() => true).catch((error) => (
            String(error?.message || error || '').toLowerCase().includes('not found')
                ? true
                : false
        ));

    const [indexedDb, filesystem] = await Promise.all([
        indexedDbCleanup,
        filesystemCleanup
    ]);
    return { indexedDb, filesystem };
}

if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
        releaseMediaObjectUrls();
    });
}
