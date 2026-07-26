import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';

const IMAGE_ACCEPT = 'image/*';

function createPickerElement(tag, className = '', text = '') {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
}

function getCameraIconMarkup() {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 4h6l1.8 2H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.2zm3 5a4 4 0 1 0 0 8a4 4 0 0 0 0-8m0 2a2 2 0 1 1 0 4a2 2 0 0 1 0-4"/></svg>';
}

function getGalleryIconMarkup() {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 5v12H7V5zm0-2H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2M4 7H2v14a2 2 0 0 0 2 2h14v-2H4zm5 8l2.6-3.35l1.85 2.23l2.45-3.16L19 15z"/></svg>';
}

function getFileIconMarkup() {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 2.5L17.5 8H14zM8 13h8v2H8zm0 4h8v2H8z"/></svg>';
}

function makeSourceButton({ className, icon, title, text, onClick }) {
    const button = createPickerElement('button', `app-media-source ${className || ''}`.trim());
    button.type = 'button';
    const iconElement = createPickerElement('span', 'app-media-source__icon');
    iconElement.innerHTML = icon;
    const copy = createPickerElement('span', 'app-media-source__copy');
    copy.append(createPickerElement('span', 'app-media-source__title', title));
    if (text) {
        copy.append(createPickerElement('span', 'app-media-source__text', text));
    }
    button.append(iconElement, copy);
    button.addEventListener('click', onClick);
    return button;
}

function clampPickerValue(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
}

function resolvePickerAnchor(anchorElement) {
    if (anchorElement?.nodeType === 1 && document.documentElement.contains(anchorElement)) {
        return anchorElement;
    }

    const activeElement = document.activeElement;
    if (activeElement?.nodeType === 1 && activeElement !== document.body && document.documentElement.contains(activeElement)) {
        return activeElement;
    }

    return null;
}

function positionSheetNearAnchor(sheet) {
    sheet.style.setProperty('--app-media-picker-left', '80px');
    sheet.style.setProperty('--app-media-picker-top', '219px');
    sheet.style.setProperty('--app-media-picker-origin-x', '79px');
    sheet.style.setProperty('--app-media-picker-origin-y', '61px');
}

function notifyMediaPickerReturned() {
    const dispatch = () => {
        window.dispatchEvent(new CustomEvent('app-media-picker-returned'));
    };

    dispatch();
    requestAnimationFrame(dispatch);
    window.setTimeout(dispatch, 80);
    window.setTimeout(dispatch, 240);
    window.setTimeout(dispatch, 520);
}

function openSourceSheet(options = {}) {
    const {
        title = 'Добавить фото',
        subtitle = 'Выберите, откуда взять изображение.',
        allowCamera = true,
        allowGallery = true,
        allowFiles = false,
        anchorElement = null
    } = options;

    return new Promise((resolve) => {
        const overlay = createPickerElement('div', 'app-media-picker-overlay');
        const sheet = createPickerElement('div', 'app-media-picker-sheet');
        const handle = createPickerElement('div', 'app-media-picker-handle');
        const header = createPickerElement('div', 'app-media-picker-header');
        const titleEl = createPickerElement('div', 'app-media-picker-title', title);
        const subtitleEl = createPickerElement('div', 'app-media-picker-subtitle', subtitle);
        const actions = createPickerElement('div', 'app-media-picker-actions');
        const anchor = resolvePickerAnchor(anchorElement);
        const reposition = () => positionSheetNearAnchor(sheet, anchor);

        let settled = false;
        const close = (source = null) => {
            if (settled) return;
            settled = true;
            window.removeEventListener('resize', reposition);
            window.removeEventListener('scroll', reposition, true);
            overlay.classList.add('is-closing');
            window.setTimeout(() => overlay.remove(), 180);
            resolve(source);
        };

        if (allowCamera) {
            actions.append(makeSourceButton({
                className: 'app-media-source--camera',
                icon: getCameraIconMarkup(),
                title: 'Камера',
                text: 'Сделать новое фото',
                onClick: () => close('camera')
            }));
        }

        if (allowGallery) {
            actions.append(makeSourceButton({
                className: 'app-media-source--gallery',
                icon: getGalleryIconMarkup(),
                title: 'Галерея',
                text: 'Выбрать из фото',
                onClick: () => close('gallery')
            }));
        }

        if (allowFiles) {
            actions.append(makeSourceButton({
                className: 'app-media-source--file',
                icon: getFileIconMarkup(),
                title: 'Файл',
                text: 'Выбрать изображение из файлов',
                onClick: () => close('file')
            }));
        }

        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) close(null);
        });
        sheet.addEventListener('click', (event) => event.stopPropagation());

        header.append(titleEl, subtitleEl);
        sheet.append(handle, header, actions);
        overlay.append(sheet);
        document.body.append(overlay);
        reposition();
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        requestAnimationFrame(() => {
            reposition();
            overlay.classList.add('is-open');
        });
    });
}

function pickFilesWithInput({ source, multiple = false, accept = IMAGE_ACCEPT } = {}) {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = accept;
        input.multiple = Boolean(multiple && source !== 'camera');
        if (source === 'camera') input.capture = 'environment';
        input.style.position = 'fixed';
        input.style.left = '-9999px';
        input.style.opacity = '0';
        document.body.append(input);

        const cleanup = () => {
            input.removeEventListener('change', onChange);
            input.remove();
        };

        const onChange = () => {
            const files = Array.from(input.files || []);
            cleanup();
            resolve(files);
        };

        input.addEventListener('change', onChange);
        input.click();

        window.setTimeout(() => {
            if (!input.isConnected) return;
            cleanup();
            resolve([]);
        }, 60000);
    });
}

function extensionFromPhoto(photo) {
    const format = String(photo?.format || '').replace(/^\./, '').toLowerCase();
    if (format) return format === 'jpeg' ? 'jpg' : format;
    const webPath = String(photo?.webPath || '');
    const match = webPath.match(/\.([a-z0-9]+)(?:\?|#|$)/i);
    return match?.[1]?.toLowerCase() || 'jpg';
}

async function cameraPhotoToFile(photo, index = 0) {
    const webPath = photo?.webPath || photo?.path;
    if (!webPath) return null;

    const response = await fetch(webPath);
    const blob = await response.blob();
    const ext = extensionFromPhoto(photo);
    const type = blob.type || (ext === 'png' ? 'image/png' : 'image/jpeg');
    const filename = `photo-${Date.now()}-${index + 1}.${ext}`;
    const file = new File([blob], filename, { type });
    const nativePath = String(photo?.path || '').trim();
    if (nativePath) {
        Object.defineProperty(file, '__nativePath', {
            value: nativePath,
            configurable: true
        });
    }
    return file;
}

async function pickNativeCameraFiles(source, options = {}) {
    const quality = Number.isFinite(options.quality) ? Math.max(1, Math.min(100, Number(options.quality))) : 85;
    const multiple = Boolean(options.multiple);

    if (source === 'gallery' && typeof Camera.pickImages === 'function') {
        const result = await Camera.pickImages({
            quality,
            limit: multiple
                ? (Number.isFinite(options.limit) ? Math.max(1, Number(options.limit)) : undefined)
                : 1
        });
        const photos = multiple ? (result?.photos || []) : (result?.photos || []).slice(0, 1);
        const files = await Promise.all(photos.map(cameraPhotoToFile));
        return files.filter(Boolean);
    }

    if (source === 'camera') {
        const currentPermissions = await Camera.checkPermissions();
        let cameraPermission = currentPermissions?.camera;
        if (cameraPermission !== 'granted') {
            const requestedPermissions = await Camera.requestPermissions({ permissions: ['camera'] });
            cameraPermission = requestedPermissions?.camera;
        }
        if (cameraPermission !== 'granted') {
            const error = new Error('camera_permission_denied');
            error.code = 'camera-permission-denied';
            throw error;
        }
    }

    const photo = await Camera.getPhoto({
        quality,
        resultType: CameraResultType.Uri,
        source: source === 'camera' ? CameraSource.Camera : CameraSource.Photos,
        correctOrientation: true,
        saveToGallery: false,
        allowEditing: false
    });

    const file = await cameraPhotoToFile(photo, 0);
    return file ? [file] : [];
}

function isNativeCameraPickerAvailable() {
    return Capacitor.isNativePlatform?.() === true && Capacitor.isPluginAvailable?.('Camera') !== false;
}

async function pickImageMediaSource(source, options = {}) {
    try {
    if (isNativeCameraPickerAvailable() && source !== 'file') {
        try {
            return await pickNativeCameraFiles(source, options);
        } catch (error) {
            if (error?.message && /cancel|user cancelled|canceled/i.test(String(error.message))) return [];
            console.warn('[media-picker] native picker failed:', error);
            if (source === 'camera' && error?.code === 'camera-permission-denied') {
                window.showToast?.('Разрешите доступ к камере в настройках iPhone');
                return [];
            }
            if (source === 'camera') {
                return pickFilesWithInput({ source: 'camera', multiple: false, accept: IMAGE_ACCEPT });
            }
            return [];
        }
    }

    return pickFilesWithInput({
        source,
        multiple: options.multiple,
        accept: options.accept || IMAGE_ACCEPT
    });
    } finally {
        notifyMediaPickerReturned();
    }
}

export function openImageGallery(options = {}) {
    return pickImageMediaSource('gallery', options);
}

export function openImageCamera(options = {}) {
    return pickImageMediaSource('camera', options);
}

export async function openImageMediaPicker(options = {}) {
    const source = await openSourceSheet(options);
    if (!source) return [];
    return pickImageMediaSource(source, options);
}
