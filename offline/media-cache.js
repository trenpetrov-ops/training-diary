import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

const MEDIA_CACHE_DB_NAME = 'training-diary-media-cache-v1';
const MEDIA_CACHE_STORE_NAME = 'mediaFiles';
const MEDIA_CACHE_DIR = 'media-cache';
const MEDIA_CACHE_FAST_INDEX_KEY = 'trainingDiary:mediaCacheFastIndex:v1';
const MEDIA_CACHE_FAST_INDEX_LIMIT = 1500;
const MEDIA_THUMBNAIL_CACHE_ORIGIN = 'https://training-diary.local-cache.invalid';
const MEDIA_THUMBNAIL_DEFAULT_MAX_SIDE = 180;
const MEDIA_THUMBNAIL_DEFAULT_QUALITY = 0.72;

const mediaObjectUrlCache = new Map();
const mediaThumbnailInFlight = new Map();
let mediaCacheDbPromise = null;
let filesystemCacheAvailablePromise = null;
let mediaFastIndexMemory = null;

function canUseIndexDb() {
    return typeof indexedDB !== 'undefined';
}

function canFetchMedia() {
    return typeof fetch === 'function';
}

function normalizeCacheUrl(url) {
    const normalized = String(url || '').trim();
    if (!normalized) return '';
    if (/^(blob:|data:)/i.test(normalized)) return normalized;
    if (!/^https?:\/\//i.test(normalized)) return '';
    return normalized;
}

function readMediaFastIndex() {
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
    const source = index && typeof index === 'object' && !Array.isArray(index) ? index : {};
    const entries = Object.entries(source)
        .filter(([url, entry]) => normalizeCacheUrl(url) && entry && typeof entry === 'object')
        .sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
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
    if (!canUseIndexDb()) {
        return Promise.resolve(null);
    }

    if (!mediaCacheDbPromise) {
        mediaCacheDbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(MEDIA_CACHE_DB_NAME, 1);

            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(MEDIA_CACHE_STORE_NAME)) {
                    db.createObjectStore(MEDIA_CACHE_STORE_NAME, { keyPath: 'url' });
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
    const memoryUrl = mediaObjectUrlCache.get(normalized);
    if (memoryUrl) return memoryUrl;
    const fastEntry = getMediaFastIndexEntry(normalized);
    return String(fastEntry?.webPath || '').trim() || null;
}

async function isFilesystemCacheAvailable() {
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

function getThumbnailMaxSide(options = {}) {
    const raw = Number(options.maxSide || MEDIA_THUMBNAIL_DEFAULT_MAX_SIDE);
    if (!Number.isFinite(raw)) return MEDIA_THUMBNAIL_DEFAULT_MAX_SIDE;
    return Math.max(48, Math.min(480, Math.round(raw)));
}

function getThumbnailQuality(options = {}) {
    const raw = Number(options.quality || MEDIA_THUMBNAIL_DEFAULT_QUALITY);
    if (!Number.isFinite(raw)) return MEDIA_THUMBNAIL_DEFAULT_QUALITY;
    return Math.max(0.45, Math.min(0.9, raw));
}

function getThumbnailCacheKey(url, options = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return '';
    return `${MEDIA_THUMBNAIL_CACHE_ORIGIN}/thumb/${getUrlHash(normalized)}-${getThumbnailMaxSide(options)}.jpg`;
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

function loadImageElementFromBlob(blob) {
    return new Promise((resolve, reject) => {
        if (!(blob instanceof Blob) || blob.size <= 0) {
            reject(new Error('thumbnail_source_blob_empty'));
            return;
        }

        const objectUrl = URL.createObjectURL(blob);
        const image = new Image();
        const cleanup = () => {
            try {
                URL.revokeObjectURL(objectUrl);
            } catch (_) {}
        };

        image.onload = () => {
            cleanup();
            resolve(image);
        };
        image.onerror = () => {
            cleanup();
            reject(new Error('thumbnail_image_load_failed'));
        };
        image.src = objectUrl;
    });
}

function canvasToImageBlob(canvas, type = 'image/jpeg', quality = MEDIA_THUMBNAIL_DEFAULT_QUALITY) {
    return new Promise((resolve) => {
        canvas.toBlob(resolve, type, quality);
    });
}

async function createThumbnailBlobFromSourceBlob(blob, options = {}) {
    if (!(blob instanceof Blob) || blob.size <= 0) return null;
    const sourceType = String(blob.type || '').trim().toLowerCase();
    if (sourceType && !sourceType.startsWith('image/') && sourceType !== 'application/octet-stream') return null;

    const image = await loadImageElementFromBlob(blob);
    const sourceWidth = Number(image.naturalWidth || image.width || 0);
    const sourceHeight = Number(image.naturalHeight || image.height || 0);
    if (!sourceWidth || !sourceHeight) return null;

    const maxSide = getThumbnailMaxSide(options);
    const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return null;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(image, 0, 0, targetWidth, targetHeight);

    return canvasToImageBlob(canvas, 'image/jpeg', getThumbnailQuality(options));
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

    const webPath = String(record.webPath || '').trim()
        || await getFilesystemMediaWebPath(record.filePath).catch(() => '');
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
            updatedAt: prepared.updatedAt || Date.now()
        });
        rememberCachedDisplayUrl(normalized, webPath, { replace: true });
    }

    return prepared;
}

async function writeMediaBlobToCache(url, blob, options = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) {
        return { ok: false, skipped: 'unsupported-url' };
    }
    if (!(blob instanceof Blob) || blob.size <= 0) {
        return { ok: false, skipped: 'empty-blob' };
    }

    const contentType = String(options.contentType || blob.type || '').trim();
    const now = Date.now();

    try {
        const filesystemEntry = await writeFilesystemMediaBlob(normalized, blob, contentType);
        const filePath = String(filesystemEntry?.path || '').trim();
        const webPath = String(filesystemEntry?.webPath || '').trim();
        if (filePath) {
            const previous = await readCachedMediaRecord(normalized);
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
                updatedAt: now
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
                    updatedAt: now
                });
                rememberCachedDisplayUrl(normalized, webPath, { replace: true });
            } else if (options.warmObjectUrl === true) {
                rememberCachedObjectUrl(normalized, blob, { replace: true });
            } else {
                revokeCachedObjectUrl(normalized);
            }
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
        updatedAt: now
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

    return {
        ok: true,
        cached: true,
        storage: 'indexeddb',
        url: normalized,
        size: Number(blob.size || 0)
    };
}

export async function getCachedMediaObjectUrl(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized) return null;
    if (/^(blob:|data:)/i.test(normalized)) return normalized;

    if (mediaObjectUrlCache.has(normalized)) {
        return mediaObjectUrlCache.get(normalized);
    }

    const record = await prepareFilesystemMediaRecord(await readCachedMediaRecord(normalized));
    if (record?.webPath) return record.webPath;

    const blob = await readCachedMediaBlob(record);
    if (!blob) return null;

    return rememberCachedObjectUrl(normalized, blob);
}

export function getCachedMediaThumbnailUrlSync(url, options = {}) {
    const thumbnailKey = getThumbnailCacheKey(url, options);
    return thumbnailKey ? getCachedMediaObjectUrlSync(thumbnailKey) : null;
}

export async function getCachedMediaThumbnailUrl(url, options = {}) {
    const normalized = normalizeCacheUrl(url);
    const thumbnailKey = getThumbnailCacheKey(normalized, options);
    if (!normalized || !thumbnailKey) return null;

    const existing = await getCachedMediaObjectUrl(thumbnailKey).catch(() => null);
    if (existing) return existing;

    if (mediaThumbnailInFlight.has(thumbnailKey)) {
        return mediaThumbnailInFlight.get(thumbnailKey);
    }

    const run = (async () => {
        const existingAfterWait = await getCachedMediaObjectUrl(thumbnailKey).catch(() => null);
        if (existingAfterWait) return existingAfterWait;

        let sourceRecord = await prepareFilesystemMediaRecord(await readCachedMediaRecord(normalized));
        let sourceBlob = await readCachedMediaBlob(sourceRecord).catch(() => null);

        if (!sourceBlob && options.allowFetchOriginal === true) {
            await cacheRemoteMediaUrl(normalized, { warmObjectUrl: true }).catch(() => null);
            sourceRecord = await prepareFilesystemMediaRecord(await readCachedMediaRecord(normalized));
            sourceBlob = await readCachedMediaBlob(sourceRecord).catch(() => null);
        }

        const thumbnailBlob = await createThumbnailBlobFromSourceBlob(sourceBlob, options).catch(() => null);
        if (!thumbnailBlob) return null;

        const result = await writeMediaBlobToCache(thumbnailKey, thumbnailBlob, {
            contentType: 'image/jpeg',
            warmObjectUrl: true
        });
        if (!result?.ok) return null;

        return getCachedMediaObjectUrl(thumbnailKey).catch(() => null);
    })().finally(() => {
        mediaThumbnailInFlight.delete(thumbnailKey);
    });

    mediaThumbnailInFlight.set(thumbnailKey, run);
    return run;
}

export async function cacheMediaBlobForUrl(url, blob, options = {}) {
    return writeMediaBlobToCache(url, blob, options);
}

export async function cacheRemoteMediaUrl(url, options = {}) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) {
        return { ok: false, skipped: 'unsupported-url' };
    }

    if (options.force !== true) {
        const existing = await prepareFilesystemMediaRecord(await readCachedMediaRecord(normalized));
        if (existing?.webPath) {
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

    const blob = await response.blob();
    if (!blob || blob.size <= 0) {
        throw new Error('media_blob_empty');
    }

    return writeMediaBlobToCache(normalized, blob, {
        contentType: String(blob.type || response.headers.get('content-type') || '').trim(),
        warmObjectUrl: options.warmObjectUrl === true
    });
}

export async function deleteCachedMediaUrl(url) {
    const normalized = normalizeCacheUrl(url);
    if (!normalized || /^(blob:|data:)/i.test(normalized)) return false;

    const record = await readCachedMediaRecord(normalized);
    const thumbnailKeys = [
        getThumbnailCacheKey(normalized, { maxSide: MEDIA_THUMBNAIL_DEFAULT_MAX_SIDE }),
        getThumbnailCacheKey(normalized, { maxSide: 240 }),
        getThumbnailCacheKey(normalized, { maxSide: 320 })
    ].filter(Boolean);
    revokeCachedObjectUrl(normalized);
    deleteMediaFastIndexEntry(normalized);
    await deleteCachedMediaRecord(normalized);
    if (record?.filePath) {
        await deleteFilesystemMediaBlob(record.filePath);
    }
    await Promise.all(thumbnailKeys.map(async (thumbnailKey) => {
        const thumbnailRecord = await readCachedMediaRecord(thumbnailKey);
        revokeCachedObjectUrl(thumbnailKey);
        deleteMediaFastIndexEntry(thumbnailKey);
        await deleteCachedMediaRecord(thumbnailKey);
        if (thumbnailRecord?.filePath) {
            await deleteFilesystemMediaBlob(thumbnailRecord.filePath);
        }
    }));
    return true;
}

export async function warmCachedMediaUrls(urls = [], options = {}) {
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
            const cachedUrl = await getCachedMediaObjectUrl(normalizedUrls[currentIndex]).catch(() => null);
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

export async function preloadMediaThumbnails(urls = [], options = {}) {
    const normalizedUrls = Array.from(new Set(
        (Array.isArray(urls) ? urls : [])
            .map((url) => normalizeCacheUrl(url))
            .filter((url) => url && /^https?:\/\//i.test(url))
    ));

    if (!normalizedUrls.length) {
        return { ok: true, total: 0, cached: 0, failed: 0 };
    }

    const concurrency = Math.max(1, Math.min(4, Number(options.concurrency) || 2));
    let cursor = 0;
    let cached = 0;
    let failed = 0;

    async function worker() {
        while (cursor < normalizedUrls.length) {
            const currentIndex = cursor;
            cursor += 1;
            try {
                const result = await getCachedMediaThumbnailUrl(normalizedUrls[currentIndex], options);
                if (result) {
                    cached += 1;
                } else {
                    failed += 1;
                }
            } catch (error) {
                failed += 1;
                console.warn('[media-cache] thumbnail preload failed:', normalizedUrls[currentIndex], error);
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

if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
        releaseMediaObjectUrls();
    });
}
