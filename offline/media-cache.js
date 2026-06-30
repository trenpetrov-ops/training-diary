import { Directory, Filesystem } from '@capacitor/filesystem';

const MEDIA_CACHE_DB_NAME = 'training-diary-media-cache-v1';
const MEDIA_CACHE_STORE_NAME = 'mediaFiles';
const MEDIA_CACHE_DIR = 'media-cache';

const mediaObjectUrlCache = new Map();
let mediaCacheDbPromise = null;
let filesystemCacheAvailablePromise = null;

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

    try {
        URL.revokeObjectURL(cached);
    } catch (_) {}

    mediaObjectUrlCache.delete(normalized);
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
    return mediaObjectUrlCache.get(normalized) || null;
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
    return path;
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
        const filePath = await writeFilesystemMediaBlob(normalized, blob, contentType);
        if (filePath) {
            const previous = await readCachedMediaRecord(normalized);
            if (previous?.filePath && previous.filePath !== filePath) {
                void deleteFilesystemMediaBlob(previous.filePath);
            }

            const indexed = await writeCachedMediaRecord({
                url: normalized,
                storage: 'filesystem',
                filePath,
                size: Number(blob.size || 0),
                contentType,
                updatedAt: now
            });
            if (!indexed) {
                await deleteFilesystemMediaBlob(filePath);
                return { ok: false, skipped: 'index-unavailable' };
            }
            if (options.warmObjectUrl === true) {
                rememberCachedObjectUrl(normalized, blob, { replace: true });
            } else {
                revokeCachedObjectUrl(normalized);
            }
            return {
                ok: true,
                cached: true,
                storage: 'filesystem',
                url: normalized,
                size: Number(blob.size || 0)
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

    const record = await readCachedMediaRecord(normalized);
    const blob = await readCachedMediaBlob(record);
    if (!blob) return null;

    return rememberCachedObjectUrl(normalized, blob);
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
        const existing = await readCachedMediaRecord(normalized);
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
    revokeCachedObjectUrl(normalized);
    await deleteCachedMediaRecord(normalized);
    if (record?.filePath) {
        await deleteFilesystemMediaBlob(record.filePath);
    }
    return true;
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

export function releaseMediaObjectUrls() {
    mediaObjectUrlCache.forEach((objectUrl) => {
        try {
            URL.revokeObjectURL(objectUrl);
        } catch (_) {}
    });
    mediaObjectUrlCache.clear();
}

if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
        releaseMediaObjectUrls();
    });
}
