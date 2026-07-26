const HTML_ESCAPE_RE = /[&<>"'`]/g;
const HTML_ESCAPE_MAP = Object.freeze({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '`': '&#96;'
});

const TRUSTED_HTTPS_MEDIA_HOSTS = new Set([
    'firebasestorage.googleapis.com',
    'storage.googleapis.com',
    'training-diary-51f0f.storage.googleapis.com',
    'training-diary-51f0f.firebasestorage.app',
    'res.cloudinary.com',
    'training-diary-51f0f.firebaseapp.com',
    'training-diary-51f0f.web.app'
]);

const LOCAL_HTTP_HOSTS = new Set([
    'localhost',
    '127.0.0.1',
    '[::1]'
]);

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:avif|gif|heic|heif|jpeg|jpg|png|webp);base64,/i;
const SAFE_VIDEO_DATA_URL_RE = /^data:video\/(?:mp4|ogg|quicktime|webm);base64,/i;

export function escapeHtml(value) {
    return String(value ?? '').replace(HTML_ESCAPE_RE, (character) => HTML_ESCAPE_MAP[character]);
}

export function setElementText(element, value) {
    if (element) {
        element.textContent = String(value ?? '');
    }
    return element;
}

export function isPendingMediaUrl(value) {
    return /^local-media:\/\/[a-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/i.test(String(value || '').trim());
}

export function sanitizeMediaUrl(value, options = {}) {
    const normalized = String(value || '').trim();
    if (!normalized) return '';

    if (options.allowPending !== false && isPendingMediaUrl(normalized)) {
        return normalized;
    }

    if (/^blob:/i.test(normalized)) {
        return normalized;
    }

    if (/^data:/i.test(normalized)) {
        return SAFE_IMAGE_DATA_URL_RE.test(normalized) || SAFE_VIDEO_DATA_URL_RE.test(normalized)
            ? normalized
            : '';
    }

    let parsed;
    try {
        parsed = new URL(normalized, globalThis.location?.href || 'https://training-diary-51f0f.web.app/');
    } catch (_) {
        return '';
    }

    const protocol = parsed.protocol.toLowerCase();
    const hostname = parsed.hostname.toLowerCase();

    if (protocol === 'https:' && TRUSTED_HTTPS_MEDIA_HOSTS.has(hostname)) {
        return parsed.href;
    }

    if (protocol === 'http:' && LOCAL_HTTP_HOSTS.has(hostname)) {
        return parsed.href;
    }

    if (
        protocol === 'capacitor:'
        && (hostname === 'localhost' || hostname === '')
    ) {
        return parsed.href;
    }

    return '';
}

export function sanitizeNavigationUrl(value, options = {}) {
    const normalized = String(value || '').trim();
    if (!normalized) return '';

    let parsed;
    try {
        parsed = new URL(normalized, globalThis.location?.href || 'https://training-diary-51f0f.web.app/');
    } catch (_) {
        return '';
    }

    const allowedProtocols = new Set(options.allowedProtocols || ['https:']);
    if (!allowedProtocols.has(parsed.protocol.toLowerCase())) return '';

    if (Array.isArray(options.allowedHosts) && options.allowedHosts.length > 0) {
        const allowedHosts = new Set(options.allowedHosts.map((host) => String(host).toLowerCase()));
        if (!allowedHosts.has(parsed.hostname.toLowerCase())) return '';
    }

    return parsed.href;
}

export function toCssUrl(value) {
    const safeUrl = sanitizeMediaUrl(value, { allowPending: false });
    return safeUrl ? `url(${JSON.stringify(safeUrl)})` : '';
}
