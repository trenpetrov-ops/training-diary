import {
    createReport,
    deleteReportDocument,
    updateReport
} from '../offline/repositories/reports-repository.js';
import { getCachedMediaObjectUrlSync } from '../offline/media-cache.js';
import {
    attachSwipeRow,
    closeSwipeRowVisual
} from '../swipe-engine.js';
import {
    getTodayDateString,
    getReportsCollection,
    ensureCycleSelected,
    render,
    showToast,
    openConfirmModal,
    openDateModal,
    applyOfflineMediaBackground,
    applyOfflineMediaSource,
    bindPendingMediaUrlsToTarget,
    discardPendingMediaDraftUrls,
    discardPendingMediaTargetsForDocument,
    flushPendingMediaUploadQueue,
    uploadUserMediaFileOrQueueWithProgress,
    releaseUserMediaReference
} from '../script.js';
import { openImageGallery } from '../media-picker.js';
import { registerTransientGestureCleanup } from '../ui/transient-gesture-registry.js';
import { sanitizeMediaUrl } from '../utils/security.js';

function normalizeReportPhotoUrl(url) {
    return sanitizeMediaUrl(url);
}

function isLocalPendingReportPhotoUrl(url) {
    return normalizeReportPhotoUrl(url).startsWith('local-media://');
}

function isReportPhotoUploading(photo) {
    return Boolean(photo?.__uploading);
}

function getReadyReportPhotos(photos = []) {
    return (Array.isArray(photos) ? photos : [])
        .filter((photo) => !isReportPhotoUploading(photo) && normalizeReportPhotoUrl(photo?.url))
        .map((photo) => ({ ...photo }));
}

function cleanupReportPhotoUrl(url, options = {}) {
    const normalizedUrl = normalizeReportPhotoUrl(url);
    if (!normalizedUrl) return;

    const cleanupTask = isLocalPendingReportPhotoUrl(normalizedUrl)
        ? discardPendingMediaDraftUrls([normalizedUrl], {
            target: options.guardDocPath
                ? {
                    type: 'report-photo',
                    docPath: options.guardDocPath
                }
                : null
        })
        : releaseUserMediaReference(normalizedUrl, {
            guardDocPath: options.guardDocPath
        });

    void Promise.resolve(cleanupTask).catch((error) => {
        console.warn('[reports] photo cleanup failed:', error);
    });
}

function cleanupReportPhotoUrls(urls, options = {}) {
    Array.from(new Set((urls || []).map(normalizeReportPhotoUrl).filter(Boolean)))
        .forEach((url) => cleanupReportPhotoUrl(url, options));
}

function getReportDocumentPath(reportId) {
    const reportsCollection = getReportsCollection();
    const normalizedId = String(reportId || '').trim();
    return reportsCollection?.path && normalizedId
        ? `${reportsCollection.path}/${normalizedId}`
        : '';
}

const REPORTS_WEEKDAY_SHORT_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const REPORTS_MONTH_SHORT_NAMES = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const REPORTS_SWIPE_RIGHT = 164;
const REPORTS_SWIPE_RADIUS_CLASS = 'report-swipe--active';
const REPORTS_SWIPE_RADIUS_RESTORE_MS = 90;
const REPORTS_PRESS_FEEDBACK_DELAY_MS = 130;
const REPORT_PRESS_CLASSES = [
    'report-action-duplicate-pressed',
    'report-action-delete-pressed',
    'report-new-card-pressed'
];

let cleanupReportsTopBarBorder = null;
let activeReportFormSubmit = null;
let activeReportFormIsValid = null;
let activeReportFormIsDirty = null;
const reportPhotoDisplayUrlMemoryCache = new Map();

function rememberReportPhotoDisplayUrl(url, displayUrl) {
    const normalizedUrl = normalizeReportPhotoUrl(url);
    const source = sanitizeMediaUrl(displayUrl, { allowPending: false });
    if (!normalizedUrl || !source || /^about:/i.test(source)) return;
    reportPhotoDisplayUrlMemoryCache.set(normalizedUrl, source);
}

function getReportPhotoFastDisplayUrl(url, fallback = '') {
    const normalizedUrl = normalizeReportPhotoUrl(url);
    if (!normalizedUrl) return '';

    const fallbackUrl = sanitizeMediaUrl(fallback, { allowPending: false });
    if (fallbackUrl && !/^about:/i.test(fallbackUrl)) return fallbackUrl;

    const memoryUrl = reportPhotoDisplayUrlMemoryCache.get(normalizedUrl);
    if (memoryUrl) return memoryUrl;

    return sanitizeMediaUrl(
        getCachedMediaObjectUrlSync(normalizedUrl),
        { allowPending: false }
    );
}

function applyReportPhotoSource(img, url, options = {}) {
    if (!(img instanceof HTMLImageElement)) return;
    const normalizedUrl = normalizeReportPhotoUrl(url);
    if (!normalizedUrl) return;

    if (options.mediaKey) {
        img.dataset.reportMediaKey = String(options.mediaKey);
    }

    img.decoding = 'async';
    img.loading = options.loading || 'eager';

    const initialDisplayUrl = getReportPhotoFastDisplayUrl(normalizedUrl, options.initialDisplayUrl);
    if (initialDisplayUrl && img.src !== initialDisplayUrl) {
        img.src = initialDisplayUrl;
        rememberReportPhotoDisplayUrl(normalizedUrl, initialDisplayUrl);
    }

    const rememberLoadedSource = () => {
        rememberReportPhotoDisplayUrl(normalizedUrl, img.currentSrc || img.src || '');
    };
    img.addEventListener('load', rememberLoadedSource);
    if (img.complete) {
        window.requestAnimationFrame(rememberLoadedSource);
    }

    applyOfflineMediaSource(img, normalizedUrl, 'photo');
}

function clearReportPressedState(element) {
    if (!(element instanceof HTMLElement)) return;
    REPORT_PRESS_CLASSES.forEach((className) => element.classList.remove(className));
    const currentPressClass = element.dataset.reportPressClass;
    if (currentPressClass) element.classList.remove(currentPressClass);
}

function attachReportPressedClassEffect(element, pressedClass, options = {}) {
    if (!(element instanceof HTMLElement) || !pressedClass) return;

    element.classList.add('modal-button-press-ready');
    element.dataset.reportPressClass = pressedClass;

    if (element.dataset.reportPressBound === '1') {
        clearReportPressedState(element);
        return;
    }

    const moveThreshold = Math.max(1, Number(options.moveThreshold) || 8);
    const releaseDelayMs = Math.max(0, Number(options.releaseDelayMs) || 0);
    let startX = 0;
    let startY = 0;
    let releaseTimer = 0;

    const clearReleaseTimer = () => {
        if (!releaseTimer) return;
        window.clearTimeout(releaseTimer);
        releaseTimer = 0;
    };

    const activate = (event) => {
        if (element.disabled || element.getAttribute('aria-disabled') === 'true') return;
        if (event?.button != null && event.button !== 0) return;
        startX = event?.clientX ?? 0;
        startY = event?.clientY ?? 0;
        clearReleaseTimer();
        clearReportPressedState(element);
        element.classList.add(element.dataset.reportPressClass || pressedClass);
    };

    const deactivate = () => {
        clearReleaseTimer();
        if (releaseDelayMs > 0) {
            releaseTimer = window.setTimeout(() => {
                releaseTimer = 0;
                clearReportPressedState(element);
            }, releaseDelayMs);
            return;
        }
        clearReportPressedState(element);
    };

    const cancelOnMove = (event) => {
        if (Math.abs((event?.clientX ?? 0) - startX) <= moveThreshold && Math.abs((event?.clientY ?? 0) - startY) <= moveThreshold) {
            return;
        }
        deactivate();
    };

    element.addEventListener('pointerdown', activate);
    element.addEventListener('pointermove', cancelOnMove);
    element.addEventListener('pointerup', deactivate);
    element.addEventListener('pointercancel', deactivate);
    element.addEventListener('pointerleave', deactivate);
    element.addEventListener('blur', deactivate);
    element.addEventListener('dragstart', deactivate);
    element.addEventListener('click', () => {
        requestAnimationFrame(deactivate);
    });

    element.dataset.reportPressBound = '1';
}

function runWithReportPressFeedback(element, pressedClass, callback, delayMs = REPORTS_PRESS_FEEDBACK_DELAY_MS) {
    if (!(element instanceof HTMLElement) || typeof callback !== 'function') return;
    if (element.dataset.reportPressActionPending === '1') return;

    element.dataset.reportPressActionPending = '1';
    clearReportPressedState(element);
    element.classList.add(pressedClass);

    window.setTimeout(() => {
        delete element.dataset.reportPressActionPending;
        callback();
    }, Math.max(0, Number(delayMs) || 0));
}

function setReportSwipeRadiusActive(swipeRoot) {
    if (!(swipeRoot instanceof HTMLElement)) return;
    const timerId = Number(swipeRoot.dataset.reportSwipeRadiusTimer || 0);
    if (timerId) {
        window.clearTimeout(timerId);
        delete swipeRoot.dataset.reportSwipeRadiusTimer;
    }
    swipeRoot.classList.add(REPORTS_SWIPE_RADIUS_CLASS);
}

function setReportSwipeRadiusClosed(swipeRoot) {
    if (!(swipeRoot instanceof HTMLElement)) return;
    const timerId = Number(swipeRoot.dataset.reportSwipeRadiusTimer || 0);
    if (timerId) {
        window.clearTimeout(timerId);
    }

    const nextTimerId = window.setTimeout(() => {
        if (!swipeRoot.classList.contains('open') && !swipeRoot.classList.contains('open-left')) {
            swipeRoot.classList.remove(REPORTS_SWIPE_RADIUS_CLASS);
        }
        delete swipeRoot.dataset.reportSwipeRadiusTimer;
    }, REPORTS_SWIPE_RADIUS_RESTORE_MS);

    swipeRoot.dataset.reportSwipeRadiusTimer = String(nextTimerId);
}

function isReportFormPageActive() {
    return state.currentPage === 'reports' && state.reportsView === 'form';
}

function isReportDetailsPageActive() {
    return state.currentPage === 'reports' && state.reportsView === 'details';
}

function isReportSummaryPageActive() {
    return state.currentPage === 'reports' && state.reportsView === 'summary';
}

function teardownReportsTopBarBorder() {
    if (typeof cleanupReportsTopBarBorder === 'function') {
        cleanupReportsTopBarBorder();
        cleanupReportsTopBarBorder = null;
    }
}

function parseReportDate(dateStr) {
    if (typeof dateStr !== 'string' || !dateStr.trim()) return new Date(0);
    const value = dateStr.trim();

    if (/^\d{2}\.\d{2}\.\d{4}$/.test(value)) {
        const [day, month, year] = value.split('.').map(Number);
        return new Date(year, month - 1, day);
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const [year, month, day] = value.split('-').map(Number);
        return new Date(year, month - 1, day);
    }

    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

function formatReportIsoDateFromDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatReportIsoDate(dateStr) {
    const date = parseReportDate(dateStr);
    if (!Number.isFinite(date.getTime()) || date.getTime() === 0) {
        return formatReportIsoDateFromDate(parseReportDate(getTodayDateString()));
    }
    return formatReportIsoDateFromDate(date);
}

function formatReportHumanDateFromIso(isoDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return getTodayDateString();
    const [year, month, day] = isoDate.split('-');
    return `${day}.${month}.${year}`;
}

function getSortedReports() {
    return [...(Array.isArray(state.reports) ? state.reports : [])]
        .sort((a, b) => parseReportDate(b?.date) - parseReportDate(a?.date));
}

function getReportDateParts(report) {
    const date = parseReportDate(report?.date);
    if (!Number.isFinite(date.getTime()) || date.getTime() === 0) {
        return { day: '--', weekday: '', month: '' };
    }

    return {
        day: String(date.getDate()).padStart(2, '0'),
        weekday: REPORTS_WEEKDAY_SHORT_NAMES[date.getDay()],
        month: REPORTS_MONTH_SHORT_NAMES[date.getMonth()]
    };
}

function findReportWeightMetric(report) {
    const metrics = Array.isArray(report?.metrics) ? report.metrics : [];
    return metrics.find(metric => /вес|weight/i.test(String(metric?.name || ''))) || null;
}

function formatReportWeight(report) {
    const weight = findReportWeightMetric(report);
    if (!weight?.value) return '—';
    return String(weight.value).trim();
}

function getReportMetricSummary(report) {
    const metrics = Array.isArray(report?.metrics) ? report.metrics : [];
    const weightMetric = findReportWeightMetric(report);
    return metrics
        .filter(metric => metric && metric !== weightMetric && metric.name && metric.value)
        .slice(0, 3);
}

function createReportIconMarkup(type) {
    if (type === 'summary') {
        return `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h9l5 5v11q0 .825-.587 1.413T17 21zm8-12V5H5v14h12V9zm-6 8h2v-5H7zm4 0h2V7h-2zm4 0h2v-3h-2z"/>
            </svg>
        `;
    }

    if (type === 'compare') {
        return `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M7 3h2v18H7zm8 0h2v18h-2zM3 7h2v10H3zm16 3h2v4h-2zm-8-4h2v12h-2z"/>
            </svg>
        `;
    }

    if (type === 'duplicate') {
        return `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M7 7V5q0-.825.588-1.412T9 3h10q.825 0 1.413.588T21 5v10q0 .825-.587 1.413T19 17h-2v2q0 .825-.587 1.413T15 21H5q-.825 0-1.412-.587T3 19V9q0-.825.588-1.412T5 7zm2 0h6q.825 0 1.413.588T17 9v6h2V5H9zm-4 2v10h10V9z"/>
            </svg>
        `;
    }

    if (type === 'edit') {
        return `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M5 19h1.4l9.625-9.625l-1.4-1.4L5 17.6zm-2 2v-4.25L16.025 3.75q.3-.275.663-.425T17.45 3t.775.15t.65.45l1.375 1.4q.3.275.438.65t.137.75q0 .4-.137.763t-.438.662L7.25 21zm12.3-12.3l-.675-.725l1.4 1.4z"/>
            </svg>
        `;
    }

    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M7 21q-.825 0-1.412-.587T5 19V6H4V4h5V3h6v1h5v2h-1v13q0 .825-.587 1.413T17 21zm2-4h2V8H9zm4 0h2V8h-2z"/>
        </svg>
    `;
}

function setupReportsTopBarBorder() {
    teardownReportsTopBarBorder();

    const root = document.getElementById('root');
    const topBar = document.querySelector('.top-bar');
    if (!root || !topBar) return;
    const scrollRoot = document.querySelector('.reports-form-scroll-host, .reports-page-scroll-host, .reports-details-page, .reports-summary-page, .reports-form-page') || root;
    const listPageTitle = document.querySelector('.reports-page .reports-page-title');
    const isListView = !isReportFormPageActive() && !isReportDetailsPageActive() && !isReportSummaryPageActive() && listPageTitle;
    const listStickyHeader = isListView
        ? document.querySelector('.reports-page .reports-page-sticky-header')
        : null;
    const summaryBarTitle = topBar.querySelector('.reports-summary-topbar-title');
    const summaryPageTitle = scrollRoot.querySelector?.('.reports-summary-title');
    const isSummaryView = isReportSummaryPageActive() && summaryBarTitle && summaryPageTitle;
    const formBarTitle = topBar.querySelector('.reports-form-topbar-title');
    const formPageTitle = document.querySelector('.reports-form-page .reports-form-title');
    const isFormView = isReportFormPageActive() && formBarTitle && formPageTitle;
    const formStickyHeader = isFormView
        ? document.querySelector('.reports-form-page .reports-form-sticky-header')
        : null;
    let resizeObserver = null;
    let mutationObserver = null;
    let updateFrame = 0;

    const update = () => {
        if (state.currentPage !== 'reports') return;
        const canScroll = scrollRoot.scrollHeight > scrollRoot.clientHeight + 1;
        const shouldShowBorder = scrollRoot.scrollTop > 1 || (isFormView && canScroll);
        if (isFormView && formStickyHeader) {
            topBar.classList.remove('top-bar-stuck-border');
            formStickyHeader.classList.toggle('create-food-sticky-header--stuck', shouldShowBorder);
        } else if (isListView && listStickyHeader) {
            topBar.classList.remove('top-bar-stuck-border');
            listStickyHeader.classList.toggle('create-food-sticky-header--stuck', shouldShowBorder);
        } else {
            topBar.classList.toggle('top-bar-stuck-border', shouldShowBorder);
        }

        if (isSummaryView) {
            const topBarRect = topBar.getBoundingClientRect();
            const titleRect = summaryPageTitle.getBoundingClientRect();
            const hiddenPx = topBarRect.bottom - titleRect.top;
            const threshold = Math.max(10, Math.round((titleRect.height || 34) * 0.3));
            const shouldSwapTitle = hiddenPx >= threshold;

            summaryBarTitle.style.opacity = shouldSwapTitle ? '1' : '0';
            summaryPageTitle.style.opacity = shouldSwapTitle ? '0' : '1';
        }

        if (isFormView) {
            const topBarRect = topBar.getBoundingClientRect();
            const titleRect = formPageTitle.getBoundingClientRect();
            const hiddenPx = topBarRect.bottom - titleRect.top;
            const threshold = Math.max(10, Math.round((titleRect.height || 34) * 0.5));
            const shouldSwapTitle = hiddenPx >= threshold;

            formBarTitle.style.opacity = shouldSwapTitle ? '1' : '0';
            formPageTitle.style.opacity = shouldSwapTitle ? '0' : '1';
        }
    };
    const scheduleUpdate = () => {
        if (updateFrame) return;
        updateFrame = requestAnimationFrame(() => {
            updateFrame = 0;
            update();
        });
    };

    scrollRoot.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);

    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(scheduleUpdate);
        resizeObserver.observe(scrollRoot);
    }
    if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver(scheduleUpdate);
        mutationObserver.observe(scrollRoot, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style']
        });
    }

    if (isSummaryView) {
        summaryBarTitle.style.opacity = '0';
        summaryPageTitle.style.opacity = '1';
    }
    if (isFormView) {
        formBarTitle.style.opacity = '0';
        formPageTitle.style.opacity = '1';
    }

    requestAnimationFrame(update);

    cleanupReportsTopBarBorder = () => {
        scrollRoot.removeEventListener('scroll', scheduleUpdate);
        window.removeEventListener('resize', scheduleUpdate);
        if (updateFrame) {
            cancelAnimationFrame(updateFrame);
            updateFrame = 0;
        }
        resizeObserver?.disconnect?.();
        mutationObserver?.disconnect?.();
        topBar.classList.remove('top-bar-stuck-border');
        formStickyHeader?.classList.remove('create-food-sticky-header--stuck');
        listStickyHeader?.classList.remove('create-food-sticky-header--stuck');
        if (isSummaryView) {
            summaryBarTitle.style.opacity = '0';
            summaryPageTitle.style.opacity = '1';
        }
        if (isFormView) {
            formBarTitle.style.opacity = '0';
            formPageTitle.style.opacity = '1';
        }
    };
}

function syncReportFormSaveButton(button = null) {
    const btn = button || document.querySelector('.reports-form-save-top-btn');
    if (!btn) return;

    const isValid = typeof activeReportFormIsValid === 'function'
        ? Boolean(activeReportFormIsValid())
        : Boolean(String(state.reportFormDraft?.weight || '').trim());
    const isEditing = Boolean(state.reportFormDraft?.id);
    const isDirty = typeof activeReportFormIsDirty === 'function'
        ? Boolean(activeReportFormIsDirty())
        : !isEditing;
    const shouldShow = !isEditing || isDirty;

    btn.hidden = !shouldShow;
    btn.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
    btn.disabled = !isValid || !shouldShow;
    btn.classList.toggle('active', isValid && shouldShow);
}

function submitReportFormPage() {
    if (typeof activeReportFormSubmit === 'function') {
        activeReportFormSubmit();
    }
}

function createReportPhotoThumb(photo, index, options = {}) {
    const btn = createElement('button', `report-photo-thumb${photo?.url ? '' : ' report-photo-thumb--empty'}`);
    btn.type = 'button';
    btn.setAttribute('aria-label', photo?.url ? `Фото ${index + 1}` : 'Нет фото');

    if (photo?.url) {
        const photoUrl = normalizeReportPhotoUrl(photo.url);
        const img = createElement('img');
        applyReportPhotoSource(img, photoUrl, {
            mediaKey: `${options.reportId || ''}:${index}:${photoUrl}`
        });
        img.alt = photo.name || `Фото ${index + 1}`;
        btn.append(img);
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            openReportPhotoViewer(photoUrl, {
                title: `Фото ${index + 1}`,
                photos: options.photos,
                index,
                initialDisplayUrl: img.currentSrc || img.src || '',
                canDelete: Boolean(options.canDelete),
                onDelete: options.onDelete
            });
        });
    } else {
        btn.innerHTML = '<span></span>';
    }

    return btn;
}

function requestDeleteReport(report) {
    openConfirmModal('Удалить этот отчет?', () => {
        deleteReport(report.id);
    });
}

function createReportCard(report) {
    const swipeRoot = createElement('div', 'report-swipe');
    swipeRoot.dataset.reportId = report.id || '';

    const actions = createElement('div', 'report-swipe-actions swipe-actions right');

    const duplicateSlot = createElement('div', 'report-swipe-action-slot report-swipe-action-slot--duplicate');
    const duplicateBtn = createElement('button', 'action-btn action-plan report-action-duplicate');
    duplicateBtn.type = 'button';
    duplicateBtn.setAttribute('aria-label', 'Дублировать отчет');
    duplicateBtn.innerHTML = `<span class="action-plan-text"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 512 512" aria-hidden="true"><title>Copy-outline SVG Icon</title><rect width="336" height="336" x="128" y="128" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="32" rx="57" ry="57"></rect><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="32" d="m383.5 128l.5-24a56.16 56.16 0 0 0-56-56H112a64.19 64.19 0 0 0-64 64v216a56.16 56.16 0 0 0 56 56h24"></path></svg></span>`;
    attachReportPressedClassEffect(duplicateBtn, 'report-action-duplicate-pressed');
    duplicateBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        closeSwipeRowVisual(swipeRoot, setReportSwipeRadiusClosed);
        openReportFormPage(report, { duplicate: true });
    });
    duplicateSlot.append(duplicateBtn);

    const deleteSlot = createElement('div', 'report-swipe-action-slot report-swipe-action-slot--delete');
    const deleteBtn = createElement('button', 'action-btn action-delete report-action-delete');
    deleteBtn.type = 'button';
    deleteBtn.setAttribute('aria-label', 'Удалить отчет');
    deleteBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path><path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5A.75.75 0 0 0 14.998 16.794l.5-8.5Z"></path></svg>`;
    attachReportPressedClassEffect(deleteBtn, 'report-action-delete-pressed');
    deleteBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        closeSwipeRowVisual(swipeRoot, setReportSwipeRadiusClosed);
        requestDeleteReport(report);
    });
    deleteSlot.append(deleteBtn);
    actions.append(duplicateSlot, deleteSlot);

    const content = createElement('div', 'report-swipe-content swipe-content');
    const row = createElement('div', 'report-summary-row');
    const dateParts = getReportDateParts(report);

    const dateBlock = createElement('button', 'report-summary-date');
    dateBlock.type = 'button';
    dateBlock.append(
        createElement('span', 'report-summary-date__month', dateParts.month),
        createElement('span', 'report-summary-date__day', dateParts.day),
        createElement('span', 'report-summary-date__weekday', dateParts.weekday)
    );

    const card = createElement('div', 'report-summary-card');
    const weight = formatReportWeight(report);
    const photos = (Array.isArray(report?.photos) ? report.photos : [])
        .filter((photo) => normalizeReportPhotoUrl(photo?.url));
    const visiblePhotos = photos.slice(0, 4);
    const hiddenPhotoCount = Math.max(0, photos.length - visiblePhotos.length);
    const comment = String(report?.comment || '').trim();

    const cardMain = createElement('div', 'report-summary-card__main');
    const weightBlock = createElement('div', 'report-summary-weight');
    weightBlock.append(
        createElement('span', null, 'Вес'),
        createElement('strong', null, weight)
    );
    cardMain.append(weightBlock);
    card.append(cardMain);

    if (comment) {
        const commentEl = createElement('div', 'report-summary-comment');
        commentEl.textContent = comment;
        card.querySelector('.report-summary-card__main')?.append(commentEl);
    }

    if (visiblePhotos.length > 0) {
        const thumbs = createElement('div', 'report-summary-card__photos');
        visiblePhotos.forEach((photo, index) => {
            const thumb = createReportPhotoThumb(photo, index, { photos, reportId: report.id });
            if (hiddenPhotoCount > 0 && index === visiblePhotos.length - 1) {
                thumb.append(createElement('span', 'report-photo-thumb__more', `+${hiddenPhotoCount} фото`));
            }
            thumbs.append(thumb);
        });
        card.append(thumbs);
    }

    row.append(dateBlock, card);
    content.append(row, actions);
    swipeRoot.append(content);

    attachSwipeRow({
        swipeRoot,
        contentEl: content,
        maxSwipe: REPORTS_SWIPE_RIGHT,
        rootSelectorForSameType: '.report-swipe',
        onSwipeActiveVisual: setReportSwipeRadiusActive,
        onSwipeClosedVisual: setReportSwipeRadiusClosed,
        onPureTap: (event) => {
            if (event.target?.closest?.('.report-photo-thumb, .action-btn')) return false;
            openReportDetailsPage(report);
            return true;
        },
        pureTapIf: () => true,
        allowSwipeFromSelector: '.report-photo-thumb'
    });

    return swipeRoot;
}

function createNewReportRow() {
    const row = createElement('div', 'report-summary-row report-summary-row--new');
    const btn = createElement('button', 'report-summary-card report-summary-card--new');
    btn.type = 'button';
    btn.innerHTML = `
        <span class="report-summary-card--new__plus"><svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14" aria-hidden="true"><title>Add-1-solid SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 1 0 0-2H8z" clip-rule="evenodd"></path></svg></span>
        <span class="report-summary-card--new__text">новый отчет</span>
    `;
    btn.textContent = 'добавить отчет';
    attachReportPressedClassEffect(btn, 'report-new-card-pressed', {
        releaseDelayMs: REPORTS_PRESS_FEEDBACK_DELAY_MS + 60
    });
    btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        runWithReportPressFeedback(btn, 'report-new-card-pressed', () => openReportFormPage());
    });
    row.append(btn);
    return row;
}

function isReportWeightMetricName(name) {
    return /вес|weight/i.test(String(name || '').trim());
}

function createReportFormDraft(reportData = null, options = {}) {
    const source = reportData ? JSON.parse(JSON.stringify(reportData)) : {};
    const isDuplicate = Boolean(options.duplicate);
    const metrics = Array.isArray(source.metrics) ? source.metrics : [];
    const weightMetric = metrics.find(metric => isReportWeightMetricName(metric?.name));
    const templateNames = Array.isArray(source.metricTemplate)
        ? source.metricTemplate.map(item => String(item?.name || '').trim()).filter(Boolean)
        : metrics.map(item => String(item?.name || '').trim()).filter(Boolean);

    const extraMetrics = isDuplicate
        ? Array.from(new Set(templateNames.filter(name => !isReportWeightMetricName(name))))
            .map(name => ({ name, value: '' }))
        : metrics
            .filter(metric => metric && metric !== weightMetric && !isReportWeightMetricName(metric.name))
            .map(metric => ({
                name: String(metric.name || '').trim(),
                value: String(metric.value || '').trim()
            }))
            .filter(metric => metric.name || metric.value);

    const photos = isDuplicate
        ? []
        : (Array.isArray(source.photos) ? source.photos.map(photo => ({ ...photo })) : []);
    const initialPhotoUrls = new Set(
        photos
            .map(photo => normalizeReportPhotoUrl(photo?.url))
            .filter(Boolean)
    );

    return {
        id: isDuplicate ? null : (source.id || null),
        mode: source.id && !isDuplicate ? 'edit' : 'create',
        date: isDuplicate ? getTodayDateString() : (source.date || getTodayDateString()),
        weight: isDuplicate ? '' : String(weightMetric?.value || '').trim(),
        metrics: extraMetrics,
        photos,
        comment: isDuplicate ? '' : String(source.comment || ''),
        initialPhotoUrls,
        removedInitialPhotoUrls: new Set()
    };
}

function getReportFormDraft() {
    if (!state.reportFormDraft || typeof state.reportFormDraft !== 'object') {
        state.reportFormDraft = createReportFormDraft();
    }
    if (!Array.isArray(state.reportFormDraft.metrics)) state.reportFormDraft.metrics = [];
    if (!Array.isArray(state.reportFormDraft.photos)) state.reportFormDraft.photos = [];
    if (!(state.reportFormDraft.initialPhotoUrls instanceof Set)) {
        state.reportFormDraft.initialPhotoUrls = new Set(state.reportFormDraft.initialPhotoUrls || []);
    }
    if (!(state.reportFormDraft.removedInitialPhotoUrls instanceof Set)) {
        state.reportFormDraft.removedInitialPhotoUrls = new Set(state.reportFormDraft.removedInitialPhotoUrls || []);
    }
    return state.reportFormDraft;
}

function openReportFormPage(reportData = null, options = {}) {
    state.reportFormDraft = createReportFormDraft(reportData, options);
    state.reportsView = 'form';
    activeReportFormSubmit = null;
    activeReportFormIsValid = null;
    activeReportFormIsDirty = null;
    render();
}

function openReportDetailsPage(report) {
    if (!report?.id) return;
    state.selectedReportId = report.id;
    state.reportsView = 'details';
    render();
}

function closeReportDetailsPage() {
    state.selectedReportId = null;
    state.reportsView = 'list';
    render();
}

function closeReportsSummaryPage() {
    state.reportsSummaryRange = null;
    state.reportsView = 'list';
    render();
}

function printReportsSummaryPage() {
    window.print();
}

function getSelectedReportForDetails() {
    const reportId = String(state.selectedReportId || '').trim();
    if (!reportId) return null;
    return (Array.isArray(state.reports) ? state.reports : [])
        .find(report => String(report?.id || '') === reportId) || null;
}

function editSelectedReportDetailsPage() {
    const report = getSelectedReportForDetails();
    if (!report) {
        showToast('Отчет не найден.');
        closeReportDetailsPage();
        return;
    }
    openReportFormPage(report);
}

function cleanupUnsavedReportFormDraft(draft) {
    if (!draft) return;
    const initialUrls = draft.initialPhotoUrls instanceof Set
        ? draft.initialPhotoUrls
        : new Set(draft.initialPhotoUrls || []);
    const draftPhotoUrls = (Array.isArray(draft.photos) ? draft.photos : [])
        .map(photo => normalizeReportPhotoUrl(photo?.url))
        .filter(url => url && !initialUrls.has(url));
    cleanupReportPhotoUrls(draftPhotoUrls);
}

function closeReportFormPage(options = {}) {
    const draft = state.reportFormDraft;
    if (!options.saved) {
        cleanupUnsavedReportFormDraft(draft);
    }
    state.reportFormDraft = null;
    state.reportsView = 'list';
    activeReportFormSubmit = null;
    activeReportFormIsValid = null;
    activeReportFormIsDirty = null;
    render();
}

function createReportFormRow(labelText, controlEl, options = {}) {
    const row = createElement('div', `create-food-row reports-form-row ${options.extraClass || ''}`.trim());
    const labelWrap = createElement('div', 'create-food-row-label-wrap');
    const label = createElement('div', 'create-food-row-label');
    label.textContent = labelText;
    if (options.required) {
        const required = createElement('span', 'create-food-required-star', '*');
        label.append(required);
    }
    labelWrap.append(label);
    const controlWrap = createElement('div', 'create-food-row-control');
    controlWrap.append(controlEl);
    row.append(labelWrap, controlWrap);
    return row;
}

function openReportMetricModal(metric = null, onSave = null) {
    const overlay = createElement('div', 'modal-overlay active');
    const modal = createElement('div', 'modal-content modal-compact modal-simple-form modal-text-input reports-metric-modal');
    const title = createElement('h3', 'modal-simple-form__title', metric ? 'Редактировать замер' : 'Добавить замер');

    const nameInput = createElement('input', 'modal-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Название замера';
    nameInput.value = metric?.name || '';

    const valueInput = createElement('input', 'modal-input');
    valueInput.type = 'text';
    valueInput.inputMode = 'decimal';
    valueInput.placeholder = 'Значение';
    valueInput.value = metric?.value || '';

    const controls = createElement('div', 'modal-buttons');
    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const saveBtn = createElement('button', 'btn btn-primary', metric ? 'Сохранить' : 'Добавить');
    saveBtn.disabled = true;

    const close = () => overlay.remove();
    const sync = () => {
        const ready = nameInput.value.trim() && valueInput.value.trim();
        saveBtn.disabled = !ready;
        saveBtn.classList.toggle('active', Boolean(ready));
    };

    cancelBtn.addEventListener('click', close);
    saveBtn.addEventListener('click', () => {
        if (saveBtn.disabled) return;
        if (typeof onSave === 'function') {
            onSave({
                name: nameInput.value.trim(),
                value: valueInput.value.trim()
            });
        }
        close();
    });
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
    });
    [nameInput, valueInput].forEach(input => input.addEventListener('input', sync));

    controls.append(cancelBtn, saveBtn);
    modal.append(title, nameInput, valueInput, controls);
    overlay.append(modal);
    document.body.append(overlay);
    requestAnimationFrame(() => nameInput.focus());
    sync();
}

function setReportFormAddActionContent(button, label) {
    if (!(button instanceof HTMLButtonElement)) return;
    button.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14" aria-hidden="true">
            <path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 1 0 0-2H8z" clip-rule="evenodd"></path>
        </svg>
    `;
    button.append(createElement('span', null, label));
}

function renderReportFormPage() {
    const root = document.getElementById('root');
    const draft = getReportFormDraft();
    const page = createElement('div', 'reports-form-page create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only');
    const stickyHeader = createElement('div', 'reports-form-sticky-header create-food-sticky-header');
    const formScrollHost = createElement('div', 'reports-form-scroll-host create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only');
    const title = createElement('h3', 'reports-form-title create-food-sticky-h3', draft.id ? 'Редактировать отчет' : 'Новый отчет');
    const formCard = createElement('div', 'create-food-form-card reports-form-card');
    let syncForm = () => {};

    const dateBtn = createElement('button', 'create-food-input reports-form-date-btn');
    dateBtn.type = 'button';
    dateBtn.textContent = draft.date || getTodayDateString();
    dateBtn.addEventListener('click', () => {
        openDateModal(draft.date || getTodayDateString(), (newDate) => {
            if (!newDate) return;
            const [year, month, day] = String(newDate).split('-');
            draft.date = `${day}.${month}.${year}`;
            dateBtn.textContent = draft.date;
            syncForm();
        });
    });

    const weightInput = createElement('input', 'create-food-input reports-form-weight-input');
    weightInput.type = 'number';
    weightInput.inputMode = 'decimal';
    weightInput.placeholder = '0';
    weightInput.value = draft.weight || '';

    const addMeasurementBtn = createElement('button', 'meal-search-main-action reports-form-secondary-action reports-form-add-measurement-btn');
    addMeasurementBtn.type = 'button';
    setReportFormAddActionContent(addMeasurementBtn, 'добавить поле');
    const measurementsAddRow = createElement('div', 'create-food-row reports-form-row reports-form-row--measurements');
    measurementsAddRow.append(addMeasurementBtn);
    let measurementRows = [];

    const renderMeasurements = () => {
        measurementRows.forEach(row => row.remove());
        measurementRows = [];

        draft.metrics.forEach((metric, index) => {
            const control = createElement('div', 'reports-form-measurement-field-control');
            const valueBtn = createElement('button', 'create-food-input reports-form-measurement-value-btn modal-button-press-ready');
            valueBtn.type = 'button';
            valueBtn.textContent = metric.value || '—';
            valueBtn.addEventListener('click', () => {
                openReportMetricModal(metric, (nextMetric) => {
                    draft.metrics[index] = nextMetric;
                    renderMeasurements();
                });
            });

            const deleteBtn = createElement('button', 'reports-form-measurement-delete reports-form-measurement-delete--field');
            deleteBtn.type = 'button';
            deleteBtn.setAttribute('aria-label', 'Удалить замер');
            deleteBtn.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="currentColor" d="m12 10.586l4.95-4.95l1.414 1.414l-4.95 4.95l4.95 4.95l-1.414 1.414l-4.95-4.95l-4.95 4.95l-1.414-1.414l4.95-4.95l-4.95-4.95L7.05 5.636z"/>
                </svg>
            `;
            deleteBtn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                openConfirmModal('Удалить этот замер?', () => {
                    draft.metrics.splice(index, 1);
                    renderMeasurements();
                });
            });

            control.append(valueBtn, deleteBtn);
            const row = createReportFormRow(metric.name || 'Замер', control, {
                required: false,
                extraClass: 'reports-form-row--measurement-field'
            });
            measurementRows.push(row);
            formCard.insertBefore(row, measurementsAddRow);
        });
        syncForm();
    };

    addMeasurementBtn.addEventListener('click', () => {
        openReportMetricModal(null, (metric) => {
            draft.metrics.push(metric);
            renderMeasurements();
        });
    });

    const photosControlsDiv = createElement('div', 'photos-controls-div reports-form-photos-controls');
    renderPhotoControls(draft.photos, photosControlsDiv, draft.id, {
        initialPhotoUrls: draft.initialPhotoUrls,
        removedInitialPhotoUrls: draft.removedInitialPhotoUrls,
        showInlineDeleteButton: false,
        addButtonText: 'добавить фото',
        addButtonClass: 'reports-form-secondary-action',
        showAddButtonIcon: true,
        onChange: () => syncForm()
    });

    const commentInput = createElement('textarea', 'create-food-input create-food-textarea reports-form-comment');
    commentInput.placeholder = 'Комментарий к отчету';
    commentInput.rows = 4;
    commentInput.value = draft.comment || '';
    let isSavingReportForm = false;

    formCard.append(
        createReportFormRow('Дата', dateBtn, { required: true }),
        createReportFormRow('Вес', weightInput, { required: true }),
        measurementsAddRow,
        createReportFormRow('Фото', photosControlsDiv, { required: false, extraClass: 'reports-form-row--photos' }),
        createReportFormRow('Комментарий', commentInput, { required: false, extraClass: 'reports-form-row--comment' })
    );

    renderMeasurements();

    const requiredNote = createElement('div', 'reports-form-required-note', '* обязательное поле');
    formCard.append(requiredNote);

    const initialFormSnapshot = JSON.stringify({
        date: String(draft.date || ''),
        weight: String(draft.weight || '').trim(),
        metrics: draft.metrics.map(metric => ({
            name: String(metric?.name || '').trim(),
            value: String(metric?.value || '').trim()
        })),
        photos: getReadyReportPhotos(draft.photos).map(photo => ({
            url: normalizeReportPhotoUrl(photo?.url),
            name: String(photo?.name || '')
        })),
        comment: String(draft.comment || '')
    });
    const getCurrentFormSnapshot = () => JSON.stringify({
        date: String(draft.date || ''),
        weight: String(weightInput.value || '').trim(),
        metrics: draft.metrics.map(metric => ({
            name: String(metric?.name || '').trim(),
            value: String(metric?.value || '').trim()
        })),
        photos: getReadyReportPhotos(draft.photos).map(photo => ({
            url: normalizeReportPhotoUrl(photo?.url),
            name: String(photo?.name || '')
        })),
        comment: String(commentInput.value || '')
    });

    activeReportFormIsValid = () => !isSavingReportForm
        && String(weightInput.value || '').trim() !== ''
        && !(Array.isArray(draft.photos) ? draft.photos : []).some(isReportPhotoUploading);
    activeReportFormIsDirty = () => getCurrentFormSnapshot() !== initialFormSnapshot;
    activeReportFormSubmit = async () => {
        if (!activeReportFormIsValid()) return;
        isSavingReportForm = true;
        syncReportFormSaveButton();

        const finalMetrics = [
            { name: 'Вес', value: String(weightInput.value || '').trim() },
            ...draft.metrics
                .map(metric => ({
                    name: String(metric?.name || '').trim(),
                    value: String(metric?.value || '').trim()
                }))
                .filter(metric => metric.name && metric.value)
        ];

        const reportToSave = {
            date: draft.date || getTodayDateString(),
            comment: commentInput.value.trim(),
            metrics: finalMetrics,
            photos: getReadyReportPhotos(draft.photos),
            metricTemplate: finalMetrics.map(metric => ({ name: metric.name }))
        };

        const saved = await saveProgressReport(reportToSave, draft.id);
        if (!saved) {
            isSavingReportForm = false;
            syncReportFormSaveButton();
            return;
        }

        cleanupReportPhotoUrls(Array.from(draft.removedInitialPhotoUrls || []), {
            guardDocPath: getReportDocumentPath(draft.id)
        });
        closeReportFormPage({ saved: true });
    };

    syncForm = () => {
        draft.weight = String(weightInput.value || '').trim();
        draft.comment = commentInput.value;
        syncReportFormSaveButton();
    };

    weightInput.addEventListener('input', syncForm);
    commentInput.addEventListener('input', syncForm);
    syncForm();

    const reportTopBar = document.querySelector('.top-bar.top-bar--reports-form');
    if (reportTopBar) {
        stickyHeader.append(reportTopBar);
    }
    stickyHeader.append(title);
    formScrollHost.append(formCard);
    page.append(stickyHeader, formScrollHost);
    root.append(page);
    setupReportsTopBarBorder();
}

function bindReportLongPress(element, onLongPress, delay = 560) {
    if (!(element instanceof HTMLElement) || typeof onLongPress !== 'function') return;

    let timer = null;
    let startX = 0;
    let startY = 0;
    let fired = false;

    const clear = () => {
        if (timer) window.clearTimeout(timer);
        timer = null;
    };

    element.addEventListener('pointerdown', (event) => {
        if (event.button != null && event.button !== 0) return;
        fired = false;
        startX = event.clientX;
        startY = event.clientY;
        clear();
        timer = window.setTimeout(() => {
            fired = true;
            element.dataset.reportLongPressFired = '1';
            onLongPress(event);
        }, delay);
    });

    element.addEventListener('pointermove', (event) => {
        if (!timer) return;
        if (Math.abs(event.clientX - startX) > 10 || Math.abs(event.clientY - startY) > 10) {
            clear();
        }
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => {
        element.addEventListener(type, clear);
    });

    element.addEventListener('click', (event) => {
        if (!fired && element.dataset.reportLongPressFired !== '1') return;
        event.preventDefault();
        event.stopPropagation();
        element.dataset.reportLongPressFired = '0';
        fired = false;
    }, true);

    element.addEventListener('contextmenu', (event) => event.preventDefault());
}

function bindReportPinchZoom(surface, images) {
    const getTargets = () => {
        const source = typeof images === 'function' ? images() : images;
        return (Array.isArray(source) ? source : [source]).filter(Boolean);
    };
    const pointers = new Map();
    let scale = 1;
    let translateX = 0;
    let translateY = 0;
    let pinchStartDistance = 0;
    let pinchStartScale = 1;
    let panStart = null;

    const apply = () => {
        const transform = `translate3d(${translateX}px, ${translateY}px, 0) scale(${scale})`;
        getTargets().forEach((target) => {
            target.style.transform = transform;
        });
    };
    const reset = () => {
        scale = 1;
        translateX = 0;
        translateY = 0;
        pinchStartDistance = 0;
        panStart = null;
        apply();
    };
    const distance = () => {
        const [first, second] = Array.from(pointers.values());
        if (!first || !second) return 0;
        return Math.hypot(second.x - first.x, second.y - first.y);
    };

    surface.style.touchAction = 'none';
    getTargets().forEach((target) => {
        target.style.transformOrigin = 'center center';
        target.style.willChange = 'transform';
    });

    surface.addEventListener('pointerdown', (event) => {
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        surface.setPointerCapture?.(event.pointerId);
        if (pointers.size === 2) {
            pinchStartDistance = distance();
            pinchStartScale = scale;
            panStart = null;
        } else if (pointers.size === 1 && scale > 1) {
            panStart = {
                x: event.clientX,
                y: event.clientY,
                translateX,
                translateY
            };
        }
    });

    surface.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

        if (pointers.size >= 2 && pinchStartDistance > 0) {
            event.preventDefault();
            scale = Math.min(4, Math.max(1, pinchStartScale * (distance() / pinchStartDistance)));
            if (scale === 1) {
                translateX = 0;
                translateY = 0;
            }
            apply();
            return;
        }

        if (pointers.size === 1 && scale > 1 && panStart) {
            event.preventDefault();
            translateX = panStart.translateX + event.clientX - panStart.x;
            translateY = panStart.translateY + event.clientY - panStart.y;
            apply();
        }
    }, { passive: false });

    const release = (event) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinchStartDistance = 0;
        if (pointers.size === 0) panStart = null;
    };
    surface.addEventListener('pointerup', release);
    surface.addEventListener('pointercancel', release);

    return {
        reset,
        isZoomed: () => scale > 1.01,
        isPinching: () => pointers.size > 1
    };
}

function openReportPhotoViewer(url, options = {}) {
    const normalizedUrl = normalizeReportPhotoUrl(url);
    if (!normalizedUrl) return;

    const photos = (Array.isArray(options.photos) && options.photos.length
        ? options.photos
        : [{ url: normalizedUrl }])
        .filter((photo) => normalizeReportPhotoUrl(photo?.url));
    let currentIndex = Number.isInteger(options.index)
        ? Math.min(Math.max(0, options.index), Math.max(0, photos.length - 1))
        : Math.max(0, photos.findIndex((photo) => normalizeReportPhotoUrl(photo?.url) === normalizedUrl));
    const initialPhotoIndex = currentIndex;

    const overlay = createElement('div', 'report-photo-viewer');
    const stage = createElement('div', 'report-photo-viewer__stage');
    const track = createElement('div', 'report-photo-viewer__track');
    const caption = createElement('div', 'report-photo-viewer__caption');
    const hydratedImageIndexes = new Set();
    const images = photos.map((photo, index) => {
        const slide = createElement('div', 'report-photo-viewer__slide');
        const image = createElement('img', 'report-photo-viewer__image');
        image.loading = index === currentIndex ? 'eager' : 'lazy';
        image.decoding = 'async';
        image.alt = `Фото ${index + 1}`;
        slide.append(image);
        track.append(slide);
        return image;
    });
    stage.append(track);

    const hydrateImage = (index, hydrateOptions = {}) => {
        if (index < 0 || index >= photos.length || hydratedImageIndexes.has(index)) return;
        const image = images[index];
        const photo = photos[index];
        const photoUrl = normalizeReportPhotoUrl(photo?.url);
        if (!image || !photoUrl) return;
        hydratedImageIndexes.add(index);
        applyReportPhotoSource(image, photoUrl, {
            loading: index === currentIndex ? 'eager' : 'lazy',
            initialDisplayUrl: hydrateOptions.initialDisplayUrl || '',
            mediaKey: `viewer:${index}:${photoUrl}`
        });
    };

    const hydrateAroundCurrent = () => {
        hydrateImage(currentIndex, {
            initialDisplayUrl: currentIndex === initialPhotoIndex ? options.initialDisplayUrl : ''
        });
        hydrateImage(currentIndex - 1);
        hydrateImage(currentIndex + 1);
    };

    const hydrateRemainingImages = () => {
        photos.forEach((_, index) => hydrateImage(index));
    };

    const zoom = bindReportPinchZoom(stage, () => [images[currentIndex]]);
    const setTrackPosition = (offset = 0, animate = false) => {
        track.style.transition = animate
            ? 'transform 340ms cubic-bezier(0.32, 0.72, 0, 1)'
            : 'none';
        track.style.transform = `translate3d(calc(${-currentIndex * 100}% + ${offset}px), 0, 0)`;
    };
    const renderCurrent = (animate = true) => {
        zoom.reset();
        setTrackPosition(0, animate);
        caption.textContent = `Фото ${currentIndex + 1}`;
    };

    let swipePointerId = null;
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeDeltaX = 0;
    let swipeAxis = null;
    let tapPointerId = null;
    let tapStartX = 0;
    let tapStartY = 0;
    let tapStartedOnEmpty = false;
    const viewerTapMoveThreshold = 8;

    const isEmptyViewerTapTarget = (target) => (
        target === stage ||
        target === track ||
        target?.classList?.contains('report-photo-viewer__slide')
    );

    const finishSwipe = (commit) => {
        if (swipePointerId == null) return;
        const threshold = 52;
        if (commit && swipeAxis === 'x' && Math.abs(swipeDeltaX) >= threshold) {
            const nextIndex = swipeDeltaX < 0 ? currentIndex + 1 : currentIndex - 1;
            currentIndex = Math.max(0, Math.min(photos.length - 1, nextIndex));
            caption.textContent = `Фото ${currentIndex + 1}`;
        }
        hydrateAroundCurrent();
        setTrackPosition(0, true);
        swipePointerId = null;
        swipeAxis = null;
        swipeDeltaX = 0;
    };

    stage.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary) return;
        tapPointerId = event.pointerId;
        tapStartX = event.clientX;
        tapStartY = event.clientY;
        tapStartedOnEmpty = isEmptyViewerTapTarget(event.target);
        if (photos.length < 2 || zoom.isZoomed()) return;
        swipePointerId = event.pointerId;
        swipeStartX = event.clientX;
        swipeStartY = event.clientY;
        swipeDeltaX = 0;
        swipeAxis = null;
        stage.setPointerCapture?.(event.pointerId);
    });
    stage.addEventListener('pointermove', (event) => {
        if (event.pointerId !== swipePointerId || zoom.isZoomed() || zoom.isPinching()) return;
        const diffX = event.clientX - swipeStartX;
        const diffY = event.clientY - swipeStartY;
        if (!swipeAxis) {
            if (Math.abs(diffX) < 8 && Math.abs(diffY) < 8) return;
            swipeAxis = Math.abs(diffX) > Math.abs(diffY) * 1.25 ? 'x' : 'y';
        }
        if (swipeAxis !== 'x') return;

        event.preventDefault();
        const isPastFirst = currentIndex === 0 && diffX > 0;
        const isPastLast = currentIndex === photos.length - 1 && diffX < 0;
        swipeDeltaX = (isPastFirst || isPastLast) ? diffX * 0.24 : diffX;
        setTrackPosition(swipeDeltaX, false);
    }, { passive: false });
    stage.addEventListener('pointerup', (event) => {
        if (event.pointerId === tapPointerId) {
            const diffX = event.clientX - tapStartX;
            const diffY = event.clientY - tapStartY;
            const isTap = tapStartedOnEmpty &&
                !zoom.isZoomed() &&
                !zoom.isPinching() &&
                !swipeAxis &&
                Math.abs(diffX) <= viewerTapMoveThreshold &&
                Math.abs(diffY) <= viewerTapMoveThreshold;
            tapPointerId = null;
            tapStartedOnEmpty = false;
            if (isTap) {
                overlay.remove();
                return;
            }
        }
        if (event.pointerId !== swipePointerId) return;
        finishSwipe(true);
    });
    stage.addEventListener('pointercancel', (event) => {
        if (event.pointerId === tapPointerId) {
            tapPointerId = null;
            tapStartedOnEmpty = false;
        }
        if (event.pointerId !== swipePointerId) return;
        finishSwipe(false);
    });

    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) overlay.remove();
    });

    overlay.append(stage, caption);

    if (options.canDelete && typeof options.onDelete === 'function') {
        overlay.classList.add('report-photo-viewer--editable');
        const deleteBtn = createElement('button', 'report-photo-viewer__delete');
        deleteBtn.type = 'button';
        deleteBtn.textContent = 'Удалить';
        deleteBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            options.onDelete(currentIndex, () => overlay.remove());
        });
        overlay.append(deleteBtn);
    }

    document.body.append(overlay);
    renderCurrent(false);
    hydrateAroundCurrent();
    window.requestAnimationFrame(() => {
        window.setTimeout(hydrateRemainingImages, 80);
    });
}

function removeReportPhotoWithConfirm(report, photoIndex, afterDelete = null) {
    const photos = Array.isArray(report?.photos) ? report.photos : [];
    const photo = photos[photoIndex];
    const url = normalizeReportPhotoUrl(photo?.url);
    if (!report?.id || !url) return;

    openConfirmModal('Удалить фото из отчета?', async () => {
        const nextReport = {
            ...report,
            photos: photos.filter((_, index) => index !== photoIndex)
        };

        const saved = await saveProgressReport(nextReport, report.id);
        if (!saved) return;

        cleanupReportPhotoUrl(url, {
            guardDocPath: getReportDocumentPath(report.id)
        });
        if (typeof afterDelete === 'function') afterDelete();
        render();
    }, { overlayClass: 'modal-overlay--above-report-photo-viewer' });
}

function openReportDetailsModal(report) {
    const latestReport = (Array.isArray(state.reports) ? state.reports : [])
        .find(item => item?.id === report?.id) || report;

    const overlay = createElement('div', 'modal-overlay report-details-overlay');
    overlay.classList.add('active');

    const modal = createElement('div', 'report-details-modal');
    const header = createElement('div', 'report-details-header');
    const titleWrap = createElement('div', 'report-details-title-wrap');
    titleWrap.append(
        createElement('div', 'report-details-kicker', 'Отчет'),
        createElement('div', 'report-details-title', latestReport?.date || 'Без даты')
    );

    const editBtn = createElement('button', 'report-details-edit-btn');
    editBtn.type = 'button';
    editBtn.setAttribute('aria-label', 'Редактировать отчет');
    editBtn.innerHTML = createReportIconMarkup('edit');
    editBtn.addEventListener('click', () => {
        overlay.remove();
        openReportFormPage(latestReport);
    });

    header.append(titleWrap, editBtn);

    const body = createElement('div', 'report-details-body');
    const metrics = Array.isArray(latestReport?.metrics) ? latestReport.metrics : [];
    const photos = Array.isArray(latestReport?.photos) ? latestReport.photos : [];
    const comment = String(latestReport?.comment || '').trim();

    if (photos.length) {
        const photosGrid = createElement('div', 'report-details-photos');
        photos.forEach((photo, index) => {
            if (!photo?.url) return;
            photosGrid.append(createReportPhotoThumb(photo, index, { photos, reportId: latestReport.id }));
        });
        body.append(photosGrid);
    }

    const metricsBlock = createElement('div', 'report-details-section');
    metricsBlock.append(createElement('h4', null, 'Данные'));
    const metricsList = createElement('div', 'report-details-metrics');
    if (metrics.length) {
        metrics.forEach(metric => {
            if (!metric?.name && !metric?.value) return;
            const row = createElement('div', 'report-details-metric-row');
            row.append(
                createElement('span', null, metric.name || 'Параметр'),
                createElement('strong', null, metric.value || '—')
            );
            metricsList.append(row);
        });
    } else {
        metricsList.append(createElement('div', 'report-summary-muted', 'Замеры не добавлены'));
    }
    metricsBlock.append(metricsList);
    body.append(metricsBlock);

    if (comment) {
        const commentBlock = createElement('div', 'report-details-section report-details-comment');
        commentBlock.append(
            createElement('h4', null, 'Комментарий'),
            createElement('p', null, comment)
        );
        body.append(commentBlock);
    }

    const closeBtn = createElement('button', 'report-details-close-btn btn btn-secondary', 'Закрыть');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => overlay.remove());

    modal.append(header, body, closeBtn);
    overlay.append(modal);
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) overlay.remove();
    });

    document.body.append(overlay);
}

function renderReportDetailsPage() {
    const root = document.getElementById('root');
    const report = getSelectedReportForDetails();
    const page = createElement('div', 'reports-details-page report-details-page');

    if (!report) {
        const emptyCard = createElement('div', 'report-details-section report-details-empty');
        emptyCard.append(
            createElement('h4', null, 'Отчет не найден'),
            createElement('p', null, 'Возможно, он был удален или еще не загрузился из кеша.')
        );
        page.append(emptyCard);
        root.append(page);
        setupReportsTopBarBorder();
        return;
    }

    const body = createElement('div', 'report-details-body report-details-page__body');
    const metrics = Array.isArray(report?.metrics) ? report.metrics : [];
    const photos = Array.isArray(report?.photos) ? report.photos : [];
    const comment = String(report?.comment || '').trim();

    if (photos.length) {
        const photosGrid = createElement('div', 'report-details-photos');
        photos.forEach((photo, index) => {
            if (!photo?.url) return;
            photosGrid.append(createReportPhotoThumb(photo, index, { photos, reportId: report.id }));
        });
        body.append(photosGrid);
    }

    const metricsBlock = createElement('div', 'report-details-section');
    metricsBlock.append(createElement('h4', null, 'Данные'));
    const metricsList = createElement('div', 'report-details-metrics');
    if (metrics.length) {
        metrics.forEach(metric => {
            if (!metric?.name && !metric?.value) return;
            const row = createElement('div', 'report-details-metric-row');
            row.append(
                createElement('span', null, metric.name || 'Параметр'),
                createElement('strong', null, metric.value || '—')
            );
            metricsList.append(row);
        });
    } else {
        metricsList.append(createElement('div', 'report-summary-muted', 'Замеры не добавлены'));
    }
    metricsBlock.append(metricsList);
    body.append(metricsBlock);

    if (comment) {
        const commentBlock = createElement('div', 'report-details-section report-details-comment');
        commentBlock.append(
            createElement('h4', null, 'Комментарий'),
            createElement('p', null, comment)
        );
        body.append(commentBlock);
    }

    page.append(body);
    root.append(page);
    setupReportsTopBarBorder();
}

// =================================================================
// 🌟 НОВАЯ ФУНКЦИЯ: РЕНДЕР СТРАНИЦЫ ОТЧЕТОВ (ИСПРАВЛЕНО)
// =================================================================
// =================================================================
// Рендер страницы отчетов
// =================================================================
export function renderReportsPage() {
    const root = document.getElementById('root');
    if (!ensureCycleSelected(render)) return;

    if (isReportFormPageActive()) {
        teardownReportsTopBarBorder();
        renderReportFormPage();
        return;
    }

    if (isReportDetailsPageActive()) {
        renderReportDetailsPage();
        return;
    }

    if (isReportSummaryPageActive()) {
        const range = state.reportsSummaryRange || {};
        renderReportsSummaryPage(range.startDate, range.endDate);
        return;
    }

    const contentContainer = createElement('div', 'reports-page');
    const stickyHeader = createElement('div', 'reports-page-sticky-header create-food-sticky-header');
    const scrollHost = createElement('div', 'reports-page-scroll-host');
    const selectedCycle = state.cycles?.find(c => c.id === state.selectedCycleId);
    const reportTopBar = document.querySelector('.top-bar.top-bar--reports:not(.top-bar--reports-form):not(.top-bar--reports-details):not(.top-bar--reports-summary)');
    if (reportTopBar) {
        stickyHeader.append(reportTopBar);
    }

    if (!selectedCycle) {
        stickyHeader.append(createElement('h3', 'reports-page-title', 'Отчеты'));
        scrollHost.appendChild(createElement('div', 'muted reports-empty-state', 'Выберите цикл на вкладке "Тренировки", чтобы создавать отчеты.'));
        contentContainer.append(stickyHeader, scrollHost);
        root.appendChild(contentContainer);
        setupReportsTopBarBorder();
        return;
    }

    stickyHeader.append(createElement('h3', 'reports-page-title', `Отчеты: ${selectedCycle.name}`));

    const reportsList = createElement('div', 'reports-list');
    const reports = getSortedReports();

    reportsList.append(createNewReportRow());

    if (!reports.length) {
        reportsList.append(createElement('div', 'reports-empty-state', 'Пока нет сохраненных отчетов.'));
    }

    reports.forEach(report => reportsList.append(createReportCard(report)));

    scrollHost.appendChild(reportsList);
    contentContainer.append(stickyHeader, scrollHost);
    root.appendChild(contentContainer);
    setupReportsTopBarBorder();
}

// Старый рендер оставлен как fallback для сравнения, но больше не используется.
function renderReportsPageLegacy() {
    const root = document.getElementById('root');
    if (!ensureCycleSelected(render)) return;

    const contentContainer = createElement('div', 'reports-page');
    contentContainer.style.padding = '10px';

    const selectedCycle = state.cycles?.find(c => c.id === state.selectedCycleId);

    if (!selectedCycle) {
        // Цикл не выбран — только заголовок и сообщение
        contentContainer.appendChild(createElement('h3', null, 'Отчеты'));
        contentContainer.appendChild(createElement('div', 'muted', 'Выберите цикл на вкладке "Программы" для создания отчета.'));
        root.appendChild(contentContainer);

        // Навигация остаётся видимой
        return;
    }

    // Цикл выбран — рендерим отчет как раньше
    contentContainer.appendChild(createElement('h3', null, `Отчеты: ${selectedCycle.name}`));

    const summaryBtn = createElement('button', 'btn btn-primary', '📊 Сводный отчет');
    summaryBtn.style.marginBottom = '15px';
    summaryBtn.addEventListener('click', openReportsSummaryModal);
    contentContainer.appendChild(summaryBtn);


    // Кнопки доступны только если есть выбранный цикл
    const createProgressReportBtn = createElement('button', 'btn btn-primary', '➕ Новый Замер/Фото');
    createProgressReportBtn.style.marginBottom = '15px';
    createProgressReportBtn.addEventListener('click', () => openProgressReportModal());
    contentContainer.appendChild(createProgressReportBtn);

    const compareBtn = createElement('button', 'btn btn-primary', '🔍 Сравнить');
    compareBtn.style.marginBottom = '15px';
    compareBtn.addEventListener('click', openCompareModal);
    contentContainer.appendChild(compareBtn);

    // Далее рендер списка отчетов (тот же код что у тебя)
    const reportsList = createElement('div', 'reports-list');
    reportsList.style.display = 'flex';
    reportsList.style.flexDirection = 'column';
    reportsList.style.gap = '15px';

    if (!state.reports || state.reports.length === 0) {
        reportsList.append(createElement('div', 'muted', 'Нет сохраненных отчетов.'));
    } else {
        state.reports.sort((a, b) => new Date(b.date.split('.').reverse().join('-')) - new Date(a.date.split('.').reverse().join('-')));
        state.reports.forEach(report => {
            const reportItem = createElement('div', 'report-item');
            reportItem.style.border = '1px solid #ccc';
            reportItem.style.borderRadius = '8px';
            reportItem.style.padding = '10px';
            reportItem.style.backgroundColor = '#fff';
            reportItem.style.boxShadow = '0 2px 5px rgba(0,0,0,0.1)';
            reportItem.style.display = 'flex';
            reportItem.style.flexDirection = 'column';
            reportItem.style.gap = '10px';

            reportItem.appendChild(createElement('div', 'report-date', `?? ${report.date}`));

            if (report.metrics && report.metrics.length > 0) {
                const metricsDiv = createElement('div', 'report-metrics');
                metricsDiv.style.display = 'flex';
                metricsDiv.style.flexWrap = 'wrap';
                metricsDiv.style.gap = '5px';
                report.metrics.forEach(metric => {
                    const metricItem = createElement('div', 'metric-item', `${metric.name}: ${metric.value}`);
                    metricItem.style.backgroundColor = '#f0f0f0';
                    metricItem.style.padding = '4px 6px';
                    metricItem.style.borderRadius = '4px';
                    metricItem.style.fontSize = '14px';
                    metricsDiv.appendChild(metricItem);
                });
                reportItem.appendChild(metricsDiv);
            }

            if (report.photos && report.photos.length > 0) {
                const photosDiv = createElement('div', 'report-photos');
                photosDiv.style.display = 'flex';
                photosDiv.style.flexWrap = 'wrap';
                photosDiv.style.gap = '8px';
                report.photos.forEach((photo, index) => {
                    if (photo.url) {
                        const img = createElement('img');
                        applyOfflineMediaSource(img, photo.url, 'photo');
                        img.style.width = '100px';
                        img.style.height = '100px';
                        img.style.objectFit = 'cover';
                        img.style.borderRadius = '5px';
                        img.style.cursor = 'pointer';
                        img.title = photo.name || `Фото ${index + 1}`;
                        photo.number = index + 1;
                        img.addEventListener('click', () => openFullScreenPhoto(photo.url, photo.name));
                        photosDiv.appendChild(img);
                    }
                });
                reportItem.appendChild(photosDiv);
            }

            if (report.comment) {
                const commentPreview = createElement('div', 'report-comment', report.comment.length > 50 ? report.comment.substring(0, 50) + '...' : report.comment);
                commentPreview.style.fontStyle = 'italic';
                commentPreview.style.color = '#555';
                reportItem.appendChild(commentPreview);
            }

            const actionsDiv = createElement('div', 'report-actions');
            actionsDiv.style.display = 'flex';
            actionsDiv.style.gap = '5px';
            actionsDiv.style.flexWrap = 'wrap';

            const editBtn = createElement('button', 'btn btn-small btn-secondary', '✏️ Редактировать');
            editBtn.addEventListener('click', () => openProgressReportModal(report));
            const duplicateBtn = createElement('button', 'btn btn-small btn-secondary', '📋 Дублировать');
            duplicateBtn.addEventListener('click', () => openProgressReportModal(report, true));

            const deleteBtn = createElement('button', 'btn btn-small btn-danger', '🗑️ Удалить');
            deleteBtn.addEventListener('click', () => {
                openConfirmModal("Удалить этот отчет?", () => {
                    deleteReport(report.id);
                });
            });


            actionsDiv.append(editBtn, duplicateBtn, deleteBtn);
            reportItem.appendChild(actionsDiv);

            reportsList.appendChild(reportItem);
        });
    }

    contentContainer.appendChild(reportsList);
    root.appendChild(contentContainer);
}


// -----------------------------------------------------------
// 🔥  ФУНКЦИЯ: МОДАЛЬНОЕ ОКНО ОТЧЕТА О ПРОГРЕССЕ
// -----------------------------------------------------------
 function openProgressReportModal(reportData = null, isDuplicate = false) {
    const root = document.getElementById('root');
    const overlay = createElement('div', 'modal-overlay', '');
    overlay.classList.add('active');

    let reportToEdit = reportData ? JSON.parse(JSON.stringify(reportData)) : {};

    if (isDuplicate && reportData) {
        // Дублирование: сохраняем шаблон, но очищаем значения, фото и ID
        reportToEdit = {
            metricTemplate: reportData.metricTemplate,
            metrics: (reportData.metricTemplate || []).map(m => ({ name: m.name, value: '' })),
            comment: '',
            photos: [],
            id: null
        };
    } else if (!reportToEdit.metrics) {
        reportToEdit.metrics = [];
        reportToEdit.photos = [];
        reportToEdit.comment = '';
    }

    if (!Array.isArray(reportToEdit.metrics)) reportToEdit.metrics = [];
    if (!Array.isArray(reportToEdit.photos)) reportToEdit.photos = [];

    const initialPhotoUrls = new Set(
        reportToEdit.photos
            .map((photo) => normalizeReportPhotoUrl(photo?.url))
            .filter(Boolean)
    );
    const removedInitialPhotoUrls = new Set();
    let reportModalSaved = false;

    const closeReportModal = async () => {
        if (!reportModalSaved) {
            const draftPhotoUrls = reportToEdit.photos
                .map((photo) => normalizeReportPhotoUrl(photo?.url))
                .filter((url) => url && !initialPhotoUrls.has(url));
            cleanupReportPhotoUrls(draftPhotoUrls);
        }
        overlay.remove();
    };

    const modalContent = createElement('div', 'modal-content modal-progress-report');
    modalContent.style.maxWidth = '600px';

    // --- ЗАГОЛОВОК ---
    modalContent.appendChild(createElement('div', 'modal-title', reportData ? 'Редактирование Отчета' : 'Новый Отчет о Прогрессе'));

    // --- Дата ---
    const reportDateRow = createElement('div', 'report-date-display', '');
    reportDateRow.style.marginBottom = '15px';

    const reportDateText = createElement('span', null, `Дата: ${reportToEdit.date || getTodayDateString()}`);
    reportDateRow.appendChild(reportDateText);

    // Редактирование даты — только когда открыли "Редактировать" (не при дубликате и не при новом)
    if (reportData && !isDuplicate) {
        const editBtn = createElement('button', 'edit-date-btn');
        editBtn.type = 'button';
        editBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24"><title>Edit SVG Icon</title><path fill="currentColor" d="M3.548 20.938h16.9a.5.5 0 0 0 0-1h-16.9a.5.5 0 0 0 0 1M9.71 17.18a2.587 2.587 0 0 0 1.12-.65l9.54-9.54a1.75 1.75 0 0 0 0-2.47l-.94-.93a1.788 1.788 0 0 0-2.47 0l-9.54 9.53a2.473 2.473 0 0 0-.64 1.12L6.04 17a.737.737 0 0 0 .19.72a.767.767 0 0 0 .53.22Zm.41-1.36a1.468 1.468 0 0 1-.67.39l-.97.26l-1-1l.26-.97a1.521 1.521 0 0 1 .39-.67l.38-.37l1.99 1.99Zm1.09-1.08l-1.99-1.99l6.73-6.73l1.99 1.99Zm8.45-8.45L18.65 7.3l-1.99-1.99l1.01-1.02a.748.748 0 0 1 1.06 0l.93.94a.754.754 0 0 1 0 1.06"></path></svg>`;

        editBtn.addEventListener('click', () => {
            const current = reportToEdit.date || getTodayDateString();
            openDateModal(current, async (newDate) => {
                if (!newDate) return;
                const [year, month, day] = newDate.split('-');
                const formatted = `${day}.${month}.${year}`;
                reportToEdit.date = formatted;
                reportDateText.textContent = `Дата: ${formatted}`;
            });
        });

        reportDateRow.appendChild(editBtn);
    }

    modalContent.appendChild(reportDateRow);


    // -----------------------------------------------------------
    // СЕКЦИЯ 1: ЗАМЕРЫ (МЕТРИКИ)
    // -----------------------------------------------------------
    const metricsContainer = createElement('div', 'metrics-editor-container');
    metricsContainer.innerHTML = '<h4>Замеры</h4>';

    const metricsListDiv = createElement('div', 'metrics-list');
    metricsContainer.appendChild(metricsListDiv);

    // Кнопка "Добавить замер"
    const addMetricBtn = createElement('button', 'btn btn-secondary btn-small', '+');
    addMetricBtn.style.marginTop = '10px';

    addMetricBtn.addEventListener('click', () => {
        // 🔥 ИСПРАВЛЕНИЕ 1: Собираем текущие значения из DOM, чтобы не потерять их
        reportToEdit.metrics = collectCurrentMetrics(metricsListDiv);

        // Добавляем новое пустое поле
        reportToEdit.metrics.push({ name: '', value: '' });

        // Перерисовываем список
        renderMetricsList(reportToEdit.metrics, metricsListDiv, true);
    });

    metricsContainer.appendChild(addMetricBtn);
    modalContent.appendChild(metricsContainer);

    // -----------------------------------------------------------
    // СЕКЦИЯ 2: ФОТО
    // -----------------------------------------------------------
    const photosContainer = createElement('div', 'photos-editor-container');
    photosContainer.innerHTML = '<h4 style="margin-top: 20px;">Фото</h4>';
    const photosControlsDiv = createElement('div', 'photos-controls-div');
    photosContainer.appendChild(photosControlsDiv);

    modalContent.appendChild(photosContainer);

    // -----------------------------------------------------------
    // СЕКЦИЯ 3: КОММЕНТАРИЙ
    // -----------------------------------------------------------
    const commentInput = createElement('textarea', 'comment-input');
    commentInput.placeholder = 'Общий комментарий к изменениям...';
    commentInput.value = reportToEdit.comment || '';
    commentInput.style.marginTop = '20px';
    commentInput.style.minHeight = '80px';
    commentInput.style.width = '100%';

    modalContent.appendChild(createElement('h4', null, 'Комментарий'));
    modalContent.appendChild(commentInput);


    // -----------------------------------------------------------
    // ИНИЦИАЛИЗАЦИЯ И РЕНДЕР
    // -----------------------------------------------------------

    // 🔥 ИСПРАВЛЕНИЕ 2: Добавляем слушатель 'input' на контейнер
    // Это гарантирует, что при любом вводе в любое поле ввода, массив reportToEdit.metrics
    // будет обновлен с актуальными значениями из DOM.
    metricsListDiv.addEventListener('input', (e) => {
        if (e.target.classList.contains('metric-name-input')  || e.target.classList.contains('metric-value-input')) {
            reportToEdit.metrics = collectCurrentMetrics(metricsListDiv);
            // Примечание: renderMetricsList здесь не вызываем, чтобы не сбивать фокус
        }
    });

    // Инициализация списков
    renderMetricsList(reportToEdit.metrics, metricsListDiv, true);
    const photoEditorOptions = { initialPhotoUrls, removedInitialPhotoUrls };
    renderPhotoControls(reportToEdit.photos, photosControlsDiv, reportToEdit.id, photoEditorOptions);
    renderMetricsList(reportToEdit.metrics || [], metricsListDiv);

    // --- КНОПКИ УПРАВЛЕНИЯ ---
    const controls = createElement('div', 'modal-controls', '');
    const cancelBtn = createElement('button', 'btn', 'Отмена');
    cancelBtn.onclick = () => {
        void closeReportModal();
    };

    const saveBtn = createElement('button', 'btn btn-primary', '💾 Сохранить Отчет');
    saveBtn.onclick = async () => {
        // 🔥 ИСПРАВЛЕНИЕ 3: Используем collectCurrentMetrics для финального сбора данных
        // Это гарантирует, что даже если пользователь не нажимал "Новый замер",
        // его введенные данные будут сохранены.
        const finalMetrics = collectCurrentMetrics(metricsListDiv);
        let isValid = true;

        // Финальная валидация (проверяем, что нет пустых пар "имя/значение")
        finalMetrics.forEach(m => {
            if (!m.name || !m.value) {
                isValid = false;
            }
        });

        if (!isValid) {
            showToast('Пожалуйста, заполните как название, так и значение для каждого замера.', 'error');
            return;
        }

        if (finalMetrics.length === 0) {
            showToast('Отчет должен содержать хотя бы один замер.', 'error');
            return;
        }

        // 1. Создание объекта для сохранения
        const reportToSave = {
            date: reportToEdit.date || getTodayDateString(),
            comment: commentInput.value.trim(),
            metrics: finalMetrics,
            photos: reportToEdit.photos,
            metricTemplate: finalMetrics.map(m => ({ name: m.name }))
        };

        // 2. Вызов функции сохранения
        const saved = await saveProgressReport(reportToSave, reportToEdit.id);
        if (!saved) return;

        cleanupReportPhotoUrls(Array.from(removedInitialPhotoUrls), {
            guardDocPath: getReportDocumentPath(reportToEdit.id)
        });
        reportModalSaved = true;
        overlay.remove();
        render();
    };


    controls.appendChild(cancelBtn);
    controls.appendChild(saveBtn);
    modalContent.appendChild(controls);
    overlay.appendChild(modalContent);
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
            void closeReportModal();
        }
    });
    root.appendChild(overlay);
}

// ======================================================================
// 🌟 Модалка выбора периода для сводного отчета
// ======================================================================
export function openReportsSummaryModal() {
    const overlay = createElement('div', 'modal-overlay reports-period-overlay');
    overlay.classList.add('active');

    const modal = createElement('div', 'modal-content reports-period-modal');
    const title = createElement('div', 'reports-period-title', 'Сводный отчет');
    const subtitle = createElement('div', 'reports-period-subtitle', 'Выберите период, за который нужно собрать таблицу замеров.');

    let fromDate = getSortedReports().at(-1)?.date || getTodayDateString();
    let toDate = getSortedReports()[0]?.date || getTodayDateString();
    let isDatePickerOpen = false;

    const fields = createElement('div', 'reports-period-fields');
    const fromBtn = createElement('button', 'reports-period-date-btn');
    const toBtn = createElement('button', 'reports-period-date-btn');
    fromBtn.type = 'button';
    toBtn.type = 'button';

    const syncLabels = () => {
        fromBtn.replaceChildren(
            createElement('span', null, 'С даты'),
            createElement('strong', null, fromDate)
        );
        toBtn.replaceChildren(
            createElement('span', null, 'По дату'),
            createElement('strong', null, toDate)
        );
    };

    const openPeriodDatePicker = (currentDate, onPick) => {
        if (isDatePickerOpen || document.querySelector('.modal-overlay--date-picker')) return;
        isDatePickerOpen = true;
        overlay.classList.add('reports-period-overlay--date-picker-open');

        openDateModal(currentDate, (newDate) => {
            isDatePickerOpen = false;
            overlay.classList.remove('reports-period-overlay--date-picker-open');
            if (!document.body.contains(overlay) || !newDate) return;
            onPick(newDate);
            syncLabels();
        });
    };

    fromBtn.addEventListener('click', () => {
        openPeriodDatePicker(fromDate, (newDate) => {
            fromDate = formatReportHumanDateFromIso(newDate);
        });
    });

    toBtn.addEventListener('click', () => {
        openPeriodDatePicker(toDate, (newDate) => {
            toDate = formatReportHumanDateFromIso(newDate);
        });
    });

    syncLabels();
    fields.append(fromBtn, toBtn);

    const controls = createElement('div', 'modal-controls reports-period-controls');
    const cancelBtn = createElement('button', 'btn btn-secondary', 'Отмена');
    const showBtn = createElement('button', 'btn btn-primary', 'Сформировать');
    cancelBtn.type = 'button';
    showBtn.type = 'button';

    cancelBtn.addEventListener('click', () => {
        if (isDatePickerOpen) return;
        overlay.remove();
    });
    showBtn.addEventListener('click', () => {
        if (isDatePickerOpen) return;
        const fromIso = formatReportIsoDate(fromDate);
        const toIso = formatReportIsoDate(toDate);
        if (parseReportDate(fromIso) > parseReportDate(toIso)) {
            showToast('Дата начала не может быть позже даты окончания', 'error');
            return;
        }
        overlay.remove();
        state.reportsSummaryRange = { startDate: fromIso, endDate: toIso };
        state.reportsView = 'summary';
        render();
    });

    controls.append(cancelBtn, showBtn);
    modal.append(title, subtitle, fields, controls);
    overlay.append(modal);
    overlay.addEventListener('click', (event) => {
        if (isDatePickerOpen) return;
        if (event.target === overlay) overlay.remove();
    });
    document.body.append(overlay);
}

function openReportsSummaryModalLegacy() {
    const overlay = createElement('div', 'modal-overlay');
    overlay.classList.add('active');

    const modal = createElement('div', 'modal-content');
    modal.style.maxWidth = '400px';

    modal.appendChild(createElement('h3', null, 'Выберите период'));

    // Поля дат
    const fromInput = createElement('input');
    fromInput.type = 'date';
    fromInput.style.marginBottom = '10px';
    const toInput = createElement('input');
    toInput.type = 'date';

    modal.appendChild(createElement('label', null, 'С даты:'));
    modal.appendChild(fromInput);
    modal.appendChild(createElement('label', null, 'По дату:'));
    modal.appendChild(toInput);

    // Кнопки
    const controls = createElement('div', 'modal-controls');
    const cancelBtn = createElement('button', 'btn', 'Отмена');
    cancelBtn.onclick = () => overlay.remove();

    const showBtn = createElement('button', 'btn btn-primary', 'Показать');
    showBtn.onclick = () => {
        if (!fromInput.value || !toInput.value) {
            alert('Пожалуйста, выберите обе даты');
            return;
        }
        overlay.remove();
        renderReportsSummaryPage(fromInput.value, toInput.value);
    };

    controls.appendChild(cancelBtn);
    controls.appendChild(showBtn);
    modal.appendChild(controls);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
}

// ======================================================================
// 🌟 Страница сводного отчета
// ======================================================================
function renderReportsSummaryPage(startDate, endDate) {
    const root = document.getElementById('root');
    const page = createElement('div', 'reports-summary-page');
    const title = createElement('h3', 'reports-summary-title', 'Сводный отчёт');
    const range = state.reportsSummaryRange || { startDate, endDate };
    const from = formatReportIsoDate(range.startDate || startDate || getTodayDateString());
    const to = formatReportIsoDate(range.endDate || endDate || getTodayDateString());

    page.append(title);

    const reports = getSortedReports()
        .filter((report) => {
            const reportDate = parseReportDate(report?.date);
            return reportDate >= parseReportDate(from) && reportDate <= parseReportDate(to);
        })
        .sort((a, b) => parseReportDate(b?.date) - parseReportDate(a?.date));

    if (!reports.length) {
        page.append(createElement('div', 'reports-summary-empty', 'За выбранный период отчётов нет.'));
        root.append(page);
        setupReportsTopBarBorder();
        return;
    }

    const metricNamesSet = new Set();
    reports.forEach((report) => {
        (report.metrics || []).forEach((metric) => {
            const name = String(metric?.name || '').trim();
            if (name) metricNamesSet.add(name);
        });
    });
    const metricNames = Array.from(metricNamesSet);

    const tableWrap = createElement('div', 'reports-summary-table-wrap');
    const table = createElement('table', 'reports-summary-table');
    const thead = createElement('thead');
    const headerRow = createElement('tr');

    headerRow.append(createElement('th', null, 'Дата'));
    metricNames.forEach((name) => headerRow.append(createElement('th', null, name)));
    headerRow.append(createElement('th', null, 'Комментарий'));
    thead.append(headerRow);
    table.append(thead);

    const tbody = createElement('tbody');
    reports.forEach((report) => {
        const row = createElement('tr');
        row.append(createElement('td', null, report.date || ''));

        metricNames.forEach((name) => {
            const metric = (report.metrics || []).find((item) => String(item?.name || '').trim() === name);
            row.append(createElement('td', null, metric ? metric.value : ''));
        });

        row.append(createElement('td', null, report.comment || ''));
        tbody.append(row);
    });

    table.append(tbody);
    tableWrap.append(table);
    page.append(tableWrap);
    root.append(page);
    setupReportsTopBarBorder();
}

function renderReportsSummaryPageLegacyGenerated(startDate, endDate) {
    const root = document.getElementById('root');
    root.innerHTML = '';

    // Заголовок
    const header = createElement('div', 'summary-header');
    header.style.display = 'flex';
    header.style.justifyContent = 'space-between';
    header.style.alignItems = 'center';

    header.appendChild(createElement('h3', null, 'Сводный отчет'));

    const printBtn = createElement('button', 'btn btn-primary', '📄 Печать / PDF');
    printBtn.onclick = () => window.print();
    header.appendChild(printBtn);

    root.appendChild(header);

    // Фильтруем отчеты по периоду
    const reports = (state.reports || []).filter(r => {
        const [d, m, y] = r.date.split('.');
        const reportDate = new Date(`${y}-${m}-${d}`);
        return reportDate >= new Date(startDate) && reportDate <= new Date(endDate);
    });

    if (reports.length === 0) {
        root.appendChild(createElement('p', null, 'За выбранный период отчётов нет.'));
        return;
    }

    // --- Собираем уникальные названия замеров ---
    const metricNamesSet = new Set();
    reports.forEach(r => {
        (r.metrics || []).forEach(m => metricNamesSet.add(m.name));
    });
    const metricNames = Array.from(metricNamesSet);

    // --- Создаем таблицу ---
    const table = createElement('table', 'summary-table');
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';

    // --- Заголовок таблицы ---
    const thead = createElement('thead');
    const headerRow = createElement('tr');
    headerRow.appendChild(createElement('th', null, 'Дата'));
    metricNames.forEach(name => headerRow.appendChild(createElement('th', null, name)));
    headerRow.appendChild(createElement('th', null, 'Комментарий'));
    thead.appendChild(headerRow);
    table.appendChild(thead);

    // --- Тело таблицы ---
    const tbody = createElement('tbody');
    reports.forEach(r => {
        const row = createElement('tr');
        row.appendChild(createElement('td', null, r.date));

        metricNames.forEach(name => {
            const metric = (r.metrics || []).find(m => m.name === name);
            row.appendChild(createElement('td', null, metric ? metric.value : '')); // если замера нет, пусто
        });

        row.appendChild(createElement('td', null, r.comment || ''));
        tbody.appendChild(row);
    });

    table.appendChild(tbody);
    root.appendChild(table);

    // --- Стили таблицы для мобильного и PDF ---
    const style = document.createElement('style');
    style.innerHTML = `
        .summary-table th, .summary-table td {
            border: 1px solid #ccc;
            padding: 5px;
            text-align: center;
            font-size: 0.85em;
        }
        .summary-table th {
            background-color: #f0f0f0;
        }
        .summary-table td:first-child {
            font-weight: bold;
        }
        @media print {
            body { font-size: 10pt; }
            .summary-table th, .summary-table td { font-size: 9pt; padding: 3pt; }
        }
    `;
    document.head.appendChild(style);
}






// =================================================================
// 🌟 Сравнение фото между отчётами
// =================================================================


// --- Модальное окно сравнения с выбором фото ---
function createReportsComparePicker(items, initialValue, onChange = null) {
    const wrap = createElement('div', 'create-food-picker-wrap reports-compare-picker');
    const field = createElement('button', 'create-food-input create-food-picker-field reports-compare-picker__field');
    field.type = 'button';
    const valueEl = createElement('span', 'create-food-picker-value');
    const arrow = createElement('span', 'create-food-picker-arrow');
    arrow.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;
    const dropdown = createElement('div', 'create-food-unit-dropdown reports-compare-picker__dropdown');
    dropdown.style.display = 'none';
    field.append(valueEl, arrow);
    wrap.append(field, dropdown);

    let options = [];
    let value = '';
    const close = () => {
        dropdown.style.display = 'none';
        wrap.classList.remove('open');
    };
    const renderOptions = (nextItems, preferredValue = value) => {
        options = (Array.isArray(nextItems) ? nextItems : []).map((item) => ({
            value: String(item?.value ?? ''),
            label: String(item?.label ?? '')
        }));
        value = options.some((item) => item.value === String(preferredValue))
            ? String(preferredValue)
            : (options[0]?.value || '');
        valueEl.textContent = options.find((item) => item.value === value)?.label || 'Не выбрано';
        dropdown.innerHTML = '';
        options.forEach((item) => {
            const option = createElement('button', 'create-food-unit-dropdown-item', item.label);
            option.type = 'button';
            option.classList.toggle('is-selected', item.value === value);
            option.addEventListener('click', (event) => {
                event.stopPropagation();
                value = item.value;
                valueEl.textContent = item.label;
                close();
                renderOptions(options, value);
                onChange?.(value);
            });
            dropdown.append(option);
        });
    };

    field.addEventListener('click', (event) => {
        event.stopPropagation();
        const shouldOpen = dropdown.style.display !== 'block';
        wrap.closest('.reports-compare-modal')
            ?.querySelectorAll('.reports-compare-picker.open')
            .forEach((picker) => {
                if (picker === wrap) return;
                picker.classList.remove('open');
                const otherDropdown = picker.querySelector('.create-food-unit-dropdown');
                if (otherDropdown) otherDropdown.style.display = 'none';
            });
        dropdown.style.display = shouldOpen ? 'block' : 'none';
        wrap.classList.toggle('open', shouldOpen);
    });

    renderOptions(items, initialValue);
    return {
        element: wrap,
        getValue: () => value,
        setItems: (nextItems, preferredValue) => renderOptions(nextItems, preferredValue),
        close
    };
}

export function openCompareModal() {
    if (!state.reports || state.reports.length < 2) {
        showToast('Для сравнения нужно минимум 2 отчета');
        return;
    }

    const reports = getSortedReports();
    const overlay = createElement('div');
    overlay.className = 'modal-overlay reports-compare-overlay active';
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    const modal = createElement('div');
    modal.className = 'modal-content reports-compare-modal';
    modal.addEventListener('click', (event) => {
        if (event.target?.closest?.('.reports-compare-picker')) return;
        modal.querySelectorAll('.reports-compare-picker.open').forEach((picker) => {
            picker.classList.remove('open');
            const dropdown = picker.querySelector('.create-food-unit-dropdown');
            if (dropdown) dropdown.style.display = 'none';
        });
    });
    modal.appendChild(createElement('h4', null, 'Что сравнивать?'));
    const reportItems = reports.map((report) => ({ value: report.id, label: report.date || 'Без даты' }));
    const field = (label, picker) => {
        const block = createElement('div', 'reports-compare-field');
        block.append(createElement('div', 'reports-compare-field__label', label), picker.element);
        return block;
    };

    let typePicker;
    let reportBeforePicker;
    let reportAfterPicker;
    let photoBeforePicker;
    let photoAfterPicker;
    const photosFields = createElement('div', 'reports-compare-photo-fields');

    const getPhotoItems = (reportId) => {
        const report = reports.find((item) => String(item.id) === String(reportId));
        const photos = Array.isArray(report?.photos) ? report.photos : [];
        return photos.length
            ? photos.map((_, index) => ({ value: String(index), label: `Фото ${index + 1}` }))
            : [{ value: '-1', label: 'Нет фото' }];
    };
    const syncPhotoPickers = () => {
        photoBeforePicker.setItems(getPhotoItems(reportBeforePicker.getValue()), photoBeforePicker.getValue());
        photoAfterPicker.setItems(getPhotoItems(reportAfterPicker.getValue()), photoAfterPicker.getValue());
    };

    typePicker = createReportsComparePicker([
        { value: 'photos', label: 'Фото' },
        { value: 'metrics', label: 'Замеры' }
    ], 'photos', (value) => {
        photosFields.hidden = value !== 'photos';
    });
    reportBeforePicker = createReportsComparePicker(reportItems, reports[1]?.id || reports[0]?.id, syncPhotoPickers);
    reportAfterPicker = createReportsComparePicker(reportItems, reports[0]?.id, syncPhotoPickers);
    photoBeforePicker = createReportsComparePicker(getPhotoItems(reportBeforePicker.getValue()), '0');
    photoAfterPicker = createReportsComparePicker(getPhotoItems(reportAfterPicker.getValue()), '0');

    photosFields.append(
        field('Фото до', photoBeforePicker),
        field('Фото после', photoAfterPicker)
    );
    modal.append(
        field('Тип сравнения', typePicker),
        field('До', reportBeforePicker),
        field('После', reportAfterPicker),
        photosFields
    );

    const btnCompare = createElement('button', 'btn btn-primary', 'Сравнить');
    btnCompare.addEventListener('click', () => {
        const idBefore = reportBeforePicker.getValue();
        const idAfter = reportAfterPicker.getValue();
        const numBefore = photoBeforePicker.getValue();
        const numAfter = photoAfterPicker.getValue();

        if (typePicker.getValue() === 'photos' && (numBefore === '-1' || numAfter === '-1')) {
            showToast('В выбранном отчете нет фото');
            return;
        }
        if (idBefore === idAfter && (typePicker.getValue() !== 'photos' || numBefore === numAfter)) {
            showToast(typePicker.getValue() === 'photos' ? 'Выберите разные фото' : 'Выберите разные отчеты');
            return;
        }

        if (typePicker.getValue() === 'photos') {
            showComparePhotos(idBefore, idAfter, numBefore, numAfter);
        } else {
            showCompareMetrics(idBefore, idAfter);
        }
        overlay.remove();
    });

    modal.appendChild(btnCompare);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
}

// =================================================================
// 🌟 Сравнение метрик (замеров)
// =================================================================
function showCompareMetrics(idBefore, idAfter) {
    const report1 = state.reports.find(r => r.id === idBefore);
    const report2 = state.reports.find(r => r.id === idAfter);
    if (!report1 || !report2) return;

    const overlay = createElement('div');
    overlay.style.cssText = `
        position: fixed; top:0; left:0; width:100%; height:100%;
        background: rgba(0,0,0,0.85); display:flex; justify-content:center; align-items:center;
        z-index:1000; overflow:auto; padding:20px;
    `;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    const container = createElement('div');
    container.style.cssText = `
        background:#fff; padding:20px; border-radius:8px; max-width:90%; overflow-x:auto;
    `;

    container.appendChild(createElement('h4', null, `Сравнение замеров: ${report1.date} ↔ ${report2.date}`));

    const table = createElement('table');
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';

    const header = createElement('tr');
    header.append(
        createElement('th', null, 'Параметр'),
        createElement('th', null, report1.date),
        createElement('th', null, report2.date)
    );
    table.appendChild(header);

    const metricsSet = new Set([
        ...(report1.metrics || []).map(m => m.name),
        ...(report2.metrics || []).map(m => m.name)
    ]);

    metricsSet.forEach(name => {
        const row = createElement('tr');
        const m1 = (report1.metrics || []).find(m => m.name === name);
        const m2 = (report2.metrics || []).find(m => m.name === name);
        row.append(
            createElement('td', null, name),
            createElement('td', null, m1 ? m1.value : '-'),
            createElement('td', null, m2 ? m2.value : '-')
        );
        row.style.borderBottom = '1px solid #ccc';
        table.appendChild(row);
    });

    container.appendChild(table);
    overlay.appendChild(container);
    document.body.appendChild(overlay);
}


// =================================================================
// 🌟 Сравнение фото
// =================================================================
function showComparePhotos(idBefore, idAfter, numBefore, numAfter) {
    const report1 = state.reports.find(r => r.id === idBefore);
    const report2 = state.reports.find(r => r.id === idAfter);
    if (!report1 || !report2) return;

    const photo1 = (report1.photos || [])[Number(numBefore)];
    const photo2 = (report2.photos || [])[Number(numAfter)];
    if (!photo1?.url || !photo2?.url) {
        showToast('Не удалось открыть выбранные фото');
        return;
    }

    const overlay = createElement('div', 'reports-photo-compare-viewer');
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    const stage = createElement('div', 'reports-photo-compare-viewer__stage');
    const createPhoto = (photo, label, date) => {
        const figure = createElement('figure', 'reports-photo-compare-viewer__item');
        const frame = createElement('div', 'reports-photo-compare-viewer__frame');
        const img = createElement('img', 'reports-photo-compare-viewer__image');
        applyOfflineMediaSource(img, photo.url, 'photo');
        img.alt = label;
        const caption = createElement('figcaption', 'reports-photo-compare-viewer__caption', `${label} · ${date}`);
        frame.append(img);
        figure.append(frame, caption);
        return { figure, frame, img };
    };
    const before = createPhoto(photo1, `Фото ${Number(numBefore) + 1}`, report1.date || '');
    const after = createPhoto(photo2, `Фото ${Number(numAfter) + 1}`, report2.date || '');
    stage.append(before.figure, after.figure);
    bindReportPinchZoom(before.frame, before.img);
    bindReportPinchZoom(after.frame, after.img);

    const closeBtn = createElement('button', 'reports-photo-compare-viewer__close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.addEventListener('click', () => overlay.remove());
    overlay.append(stage, closeBtn);
    document.body.appendChild(overlay);
}

// -----------------------------------------------------------
// 🔥 НОВЫЕ ФУНКЦИИ РЕНДЕРИНГА ЭЛЕМЕНТОВ МОДАЛЬНОГО ОКНА
// -----------------------------------------------------------

export function renderMetricsList(metrics, container, focusLast = false) {
    container.innerHTML = ''; // очищаем список

    metrics.forEach((metric, index) => {
        const row = createElement('div', 'metric-row');

        const nameInput = createElement('input', 'metric-name-input');
        nameInput.type = 'text';
        nameInput.placeholder = 'Название';
        nameInput.value = metric.name || '';

        const separator = createElement('span', 'metric-separator', '-');

        const valueInput = createElement('input', 'metric-value-input');
        valueInput.type = 'text';
        valueInput.placeholder = 'Значение';
        valueInput.value = metric.value || '';

        // кнопка удаления замера
        const removeBtn = createElement('button', 'btn btn-small btn-danger', 'удалить');
        removeBtn.addEventListener('click', () => {
            metrics.splice(index, 1);
            renderMetricsList(metrics, container);
        });

        row.appendChild(nameInput);
        row.appendChild(separator);
        row.appendChild(valueInput);
        row.appendChild(removeBtn);

        container.appendChild(row);
    });

    // если нужно поставить фокус на последнюю строку
    if (focusLast && container.lastChild) {
        container.lastChild.querySelector('input')?.focus();
    }
}



function renderPhotoControls(photos, container, reportId, options = {}) {
    container.innerHTML = '';
    const previewContainer = createElement('div', 'photo-previews');

    const requestDeletePhoto = (photoIndex, afterDelete = null) => {
        const photo = photos[photoIndex];
        const url = normalizeReportPhotoUrl(photo?.url);
        if (!photo || !url) return;

        openConfirmModal('Удалить фото?', () => {
            if (options.initialPhotoUrls?.has(url)) {
                options.removedInitialPhotoUrls?.add(url);
            } else {
                cleanupReportPhotoUrl(url);
            }
            photos.splice(photoIndex, 1);
            options.onChange?.();
            if (typeof afterDelete === 'function') afterDelete();
            renderPhotoControls(photos, container, reportId, options);
        }, { overlayClass: 'modal-overlay--above-report-photo-viewer' });
    };

    const syncVisiblePhotoNumbers = (draggedItem = null) => {
        Array.from(previewContainer.querySelectorAll('.report-form-photo-item'))
            .filter((item) => item !== draggedItem && item.style.display !== 'none')
            .forEach((item, index) => {
            const label = item.querySelector('.report-form-photo-label');
            if (label) label.textContent = `Фото ${index + 1}`;
        });
    };

    const commitPhotoOrderFromDom = () => {
        const orderedPhotos = Array.from(previewContainer.querySelectorAll('.report-form-photo-item'))
            .map((item) => photos[Number(item.dataset.originalIndex)])
            .filter(Boolean);
        if (orderedPhotos.length !== photos.length) return;
        photos.splice(0, photos.length, ...orderedPhotos);
        options.onChange?.();
        renderPhotoControls(photos, container, reportId, options);
    };

    photos.forEach((photo, index) => {
        const isUploading = isReportPhotoUploading(photo);
        if (!isUploading && typeof photo?.url !== 'string') return;
        const item = createElement('div', `report-form-photo-item${isUploading ? ' report-form-photo-item--uploading' : ''}`);
        item.dataset.originalIndex = String(index);
        const preview = createElement('div', `photo-preview-item${isUploading ? ' photo-preview-item--uploading' : ''}`);
        if (isUploading) {
            preview.append(createElement('span', 'report-photo-upload-loader'));
        } else {
            applyOfflineMediaBackground(preview, photo.url);
        }
        preview.title = 'Нажмите для увеличения';
        const label = createElement('div', 'report-form-photo-label', `Фото ${index + 1}`);

        if (isUploading) {
            item.append(preview, label);
            previewContainer.append(item);
            return;
        }

        let pressTimer = 0;
        let dragging = false;
        let suppressClick = false;
        let startX = 0;
        let startY = 0;
        let pointerId = null;
        let touchId = null;
        let windowListenersBound = false;
        let reorderPlaceholder = null;
        let dragGhost = null;
        let dragRect = null;
        let unregisterTransientGestureCleanup = () => {};

        const clearPressTimer = () => {
            if (!pressTimer) return;
            window.clearTimeout(pressTimer);
            pressTimer = 0;
        };

        const updateDragGhostPosition = (clientX, clientY) => {
            if (!dragGhost || !dragRect) return;
            dragGhost.style.transform = `translate3d(${clientX - dragRect.width / 2}px, ${clientY - dragRect.height / 2}px, 0)`;
        };

        const getMoveTarget = (clientX, clientY) => {
            const directTarget = document.elementFromPoint(clientX, clientY)
                ?.closest?.('.report-form-photo-item');
            if (directTarget && directTarget !== item && directTarget.parentElement === previewContainer) {
                return directTarget;
            }

            const candidates = Array.from(previewContainer.querySelectorAll('.report-form-photo-item'))
                .filter((candidate) => candidate !== item && candidate.style.display !== 'none');
            let nearest = null;
            let nearestDistance = Number.POSITIVE_INFINITY;
            candidates.forEach((candidate) => {
                const rect = candidate.getBoundingClientRect();
                const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
                const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
                const distance = Math.hypot(dx, dy);
                if (distance < nearestDistance) {
                    nearestDistance = distance;
                    nearest = candidate;
                }
            });
            return nearest;
        };

        const moveDragPlaceholder = (clientX, clientY) => {
            if (!reorderPlaceholder) return;
            updateDragGhostPosition(clientX, clientY);

            const target = getMoveTarget(clientX, clientY);
            if (!target) return;
            const targetRect = target.getBoundingClientRect();
            const shouldInsertAfter = clientY > targetRect.top + targetRect.height / 2
                || (
                    Math.abs(clientY - (targetRect.top + targetRect.height / 2)) < targetRect.height / 3
                    && clientX > targetRect.left + targetRect.width / 2
                );
            const beforeNode = shouldInsertAfter ? target.nextSibling : target;
            if (beforeNode === reorderPlaceholder) return;
            previewContainer.insertBefore(reorderPlaceholder, beforeNode);
            syncVisiblePhotoNumbers(item);
        };

        const beginDrag = () => {
            if (dragging) return;
            dragging = true;
            suppressClick = true;
            container.dataset.suppressPhotoClickUntil = String(Date.now() + 500);
            dragRect = item.getBoundingClientRect();
            reorderPlaceholder = createElement('div', 'report-photo-reorder-placeholder');
            const placeholderHeight = `${Math.max(1, Math.round(dragRect.height))}px`;
            reorderPlaceholder.style.height = placeholderHeight;
            reorderPlaceholder.style.minHeight = placeholderHeight;
            previewContainer.insertBefore(reorderPlaceholder, item);

            dragGhost = item.cloneNode(true);
            dragGhost.classList.add('report-photo-reorder-ghost');
            dragGhost.style.width = `${Math.round(dragRect.width)}px`;
            dragGhost.style.height = `${Math.round(dragRect.height)}px`;
            document.body.append(dragGhost);
            item.style.display = 'none';
            item.classList.add('is-dragging');
            document.documentElement.classList.add('report-photo-reorder-lock');
            document.body.classList.add('report-photo-reorder-lock');
            updateDragGhostPosition(startX, startY);
            navigator.vibrate?.(8);
        };

        const getTrackedTouch = (touchList) => {
            if (touchId == null) return null;
            return Array.from(touchList || []).find(touch => touch.identifier === touchId) || null;
        };

        const handlePointerMove = (event) => {
            if (pointerId == null || event.pointerId !== pointerId) return;
            if (!dragging) {
                if (Math.abs(event.clientX - startX) > 9 || Math.abs(event.clientY - startY) > 9) {
                    clearPressTimer();
                }
                return;
            }
            if (event.cancelable) event.preventDefault();
            moveDragPlaceholder(event.clientX, event.clientY);
        };

        const handleTouchMove = (event) => {
            const touch = getTrackedTouch(event.touches);
            if (!touch) return;
            if (!dragging) {
                if (Math.abs(touch.clientX - startX) > 9 || Math.abs(touch.clientY - startY) > 9) {
                    clearPressTimer();
                }
                return;
            }
            if (event.cancelable) event.preventDefault();
            moveDragPlaceholder(touch.clientX, touch.clientY);
        };

        const removeWindowListeners = () => {
            if (!windowListenersBound) return;
            windowListenersBound = false;
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerEnd);
            window.removeEventListener('pointercancel', handlePointerCancel);
            window.removeEventListener('touchmove', handleTouchMove);
            window.removeEventListener('touchend', handleTouchEnd);
            window.removeEventListener('touchcancel', handleTouchCancel);
        };

        const finishDrag = (saveOrder) => {
            clearRegisteredTransientGestureCleanup();
            clearPressTimer();
            removeWindowListeners();
            pointerId = null;
            touchId = null;
            if (!dragging) return;
            dragging = false;
            suppressClick = true;
            if (saveOrder && reorderPlaceholder?.parentElement === previewContainer) {
                previewContainer.insertBefore(item, reorderPlaceholder);
            }
            reorderPlaceholder?.remove();
            reorderPlaceholder = null;
            dragGhost?.remove();
            dragGhost = null;
            dragRect = null;
            item.style.display = '';
            item.classList.remove('is-dragging');
            document.documentElement.classList.remove('report-photo-reorder-lock');
            document.body.classList.remove('report-photo-reorder-lock');
            container.dataset.suppressPhotoClickUntil = String(Date.now() + 350);
            if (saveOrder) commitPhotoOrderFromDom();
            else renderPhotoControls(photos, container, reportId, options);
            window.setTimeout(() => { suppressClick = false; }, 360);
        };

        const clearRegisteredTransientGestureCleanup = () => {
            const unregister = unregisterTransientGestureCleanup;
            unregisterTransientGestureCleanup = () => {};
            unregister();
        };

        const armTransientGestureCleanup = () => {
            clearRegisteredTransientGestureCleanup();
            unregisterTransientGestureCleanup = registerTransientGestureCleanup(() => {
                finishDrag(false);
            });
        };

        function handlePointerEnd(event) {
            if (pointerId == null || event.pointerId !== pointerId) return;
            finishDrag(true);
        }

        function handlePointerCancel(event) {
            if (pointerId == null || event.pointerId !== pointerId) return;
            finishDrag(false);
        }

        function handleTouchEnd(event) {
            const ended = touchId != null
                && Array.from(event.changedTouches || []).some(touch => touch.identifier === touchId);
            if (!ended) return;
            finishDrag(true);
        }

        function handleTouchCancel(event) {
            const cancelled = touchId != null
                && Array.from(event.changedTouches || []).some(touch => touch.identifier === touchId);
            if (!cancelled) return;
            finishDrag(false);
        }

        const bindWindowListeners = () => {
            if (windowListenersBound) return;
            windowListenersBound = true;
            window.addEventListener('pointermove', handlePointerMove, { passive: false });
            window.addEventListener('pointerup', handlePointerEnd);
            window.addEventListener('pointercancel', handlePointerCancel);
            window.addEventListener('touchmove', handleTouchMove, { passive: false });
            window.addEventListener('touchend', handleTouchEnd);
            window.addEventListener('touchcancel', handleTouchCancel);
        };

        item.addEventListener('pointerdown', (event) => {
            if (event.pointerType === 'touch') return;
            if (event.button != null && event.button !== 0) return;
            pointerId = event.pointerId;
            touchId = null;
            startX = event.clientX;
            startY = event.clientY;
            clearPressTimer();
            armTransientGestureCleanup();
            pressTimer = window.setTimeout(beginDrag, 420);
            bindWindowListeners();
        }, { passive: true });

        item.addEventListener('touchstart', (event) => {
            if (event.touches.length !== 1) return;
            const touch = event.changedTouches[0];
            touchId = touch.identifier;
            pointerId = null;
            startX = touch.clientX;
            startY = touch.clientY;
            clearPressTimer();
            armTransientGestureCleanup();
            pressTimer = window.setTimeout(beginDrag, 420);
            bindWindowListeners();
        }, { passive: true });
        item.addEventListener('contextmenu', (event) => event.preventDefault());

        preview.addEventListener('click', (event) => {
            const suppressUntil = Number(container.dataset.suppressPhotoClickUntil || 0);
            if (suppressClick || dragging || Date.now() < suppressUntil) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            openReportPhotoViewer(photo.url, {
                title: `Фото ${index + 1}`,
                photos,
                index,
                canDelete: true,
                onDelete: requestDeletePhoto
            });
        }, true);

        item.append(preview, label);
        previewContainer.append(item);
    });

    container.append(previewContainer);

    if (photos.length > 1) {
        container.append(
            createElement('div', 'reports-form-photo-order-hint', 'Чтобы изменить порядок, зажмите фото и перетащите.')
        );
    }

    const addPhotoBtn = createElement(
        'button',
        `btn btn-secondary btn-small ${options.addButtonClass || ''}`.trim()
    );
    if (options.showAddButtonIcon) {
        setReportFormAddActionContent(addPhotoBtn, options.addButtonText || 'добавить фото');
    } else {
        addPhotoBtn.textContent = options.addButtonText || '+';
    }
    addPhotoBtn.addEventListener('click', async (event) => {
        const files = await openImageGallery({
            multiple: true
        });
        await handleReportPhotoFiles(files);
    });

    const handleReportPhotoFiles = async (files = []) => {
        const selectedFiles = Array.from(files || []).filter(Boolean);
        if (!selectedFiles.length) return;

        const pendingUploads = selectedFiles.map((file) => ({
            file,
            photo: {
                __uploading: true,
                __tempId: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : `report-photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: file.name || `Фото ${photos.length + 1}`
            }
        }));

        photos.push(...pendingUploads.map((item) => item.photo));
        options.onChange?.();
        renderPhotoControls(photos, container, reportId, options);

        for (const { file, photo: pendingPhoto } of pendingUploads) {
            try {
                const permanentUrl = await uploadUserMediaFileOrQueueWithProgress(file, 'reports', (pct) => {
                    if (pct >= 99) showToast(file.name + ': почти готово...');
                });

                const pendingIndex = photos.findIndex((photo) => photo?.__tempId === pendingPhoto.__tempId);
                if (typeof permanentUrl !== 'string') {
                    console.error('Invalid report media URL:', permanentUrl);
                    showToast('Некорректный URL для ' + file.name, 'error');
                    if (pendingIndex >= 0) photos.splice(pendingIndex, 1);
                    continue;
                }

                const readyPhoto = { url: permanentUrl, name: `Фото ${Math.max(0, pendingIndex) + 1}` };
                if (pendingIndex >= 0) {
                    photos.splice(pendingIndex, 1, readyPhoto);
                } else {
                    photos.push(readyPhoto);
                }
                showToast(permanentUrl.startsWith('local-media://') ? 'Фото сохранено на устройстве и будет загружено, когда появится интернет.' : ('Фото ' + file.name + ' загружено.'));
                options.onChange?.();
                renderPhotoControls(photos, container, reportId, options);
                continue;
            } catch (error) {
                console.error(error);
                const pendingIndex = photos.findIndex((photo) => photo?.__tempId === pendingPhoto.__tempId);
                if (pendingIndex >= 0) photos.splice(pendingIndex, 1);
                showToast('Ошибка загрузки: ' + file.name, 'error');
            }
        }
        options.onChange?.();
        renderPhotoControls(photos, container, reportId, options);
    };

    container.append(addPhotoBtn);
}


function collectCurrentMetrics(metricsListDiv) {
    const metrics = [];
    const rows = metricsListDiv.querySelectorAll('.metric-row');
    rows.forEach(row => {
        const nameInput = row.querySelector('.metric-name-input');
        const valueInput = row.querySelector('.metric-value-input');
        metrics.push({
            name: nameInput.value.trim(),
            value: valueInput.value.trim()
        });
    });
    return metrics;
}



// 🔥 НОВАЯ ФУНКЦИЯ: Сохранение / Обновление отчета о прогрессе
async function saveProgressReport(reportData, reportId = null) {
    const reportsCollection = getReportsCollection();
    if (!reportsCollection) {
        showToast('Нет контекста цикла для сохранения отчёта.');
        return false;
    }
    try {
        const reportRef = reportId
            ? { id: reportId, path: reportsCollection.path + '/' + reportId }
            : await createReport(reportsCollection, reportData);

        if (reportId) {
            await updateReport(reportsCollection, reportId, reportData);
        }

        const currentReports = Array.isArray(state.reports) ? state.reports : [];
        if (reportId) {
            const nextReport = { ...reportData, id: reportId };
            const hasExistingReport = currentReports.some((report) => report?.id === reportId);
            state.reports = hasExistingReport
                ? currentReports.map((report) => report?.id === reportId ? { ...report, ...nextReport } : report)
                : [nextReport, ...currentReports];
        } else {
            state.reports = [{ ...reportData, id: reportRef.id }, ...currentReports];
        }

        await bindPendingMediaUrlsToTarget(
            (Array.isArray(reportData?.photos) ? reportData.photos : []).map((photo) => photo?.url),
            {
                type: 'report-photo',
                docPath: reportRef.path
            }
        );
        void flushPendingMediaUploadQueue();
        showToast(reportId ? 'Отчет о прогрессе обновлен!' : 'Отчет о прогрессе сохранен!');
        return true;
    } catch (error) {
        console.error('Ошибка сохранения отчета:', error);
        showToast('Не удалось сохранить отчет о прогрессе.');
        return false;
    }
}

// 🔥 НОВАЯ ФУНКЦИЯ: Удаление отчета
async function deleteReport(reportId) {
    const reportsCollection = getReportsCollection();
    if (!reportsCollection) {
        showToast('Нет контекста цикла для удаления.');
        return;
    }
    try {
        const reportToDelete = (Array.isArray(state.reports) ? state.reports : [])
            .find((report) => report?.id === reportId);
        const photoUrlsToCleanup = (Array.isArray(reportToDelete?.photos) ? reportToDelete.photos : [])
            .map((photo) => normalizeReportPhotoUrl(photo?.url))
            .filter(Boolean);

        await deleteReportDocument(reportsCollection, reportId);
        void discardPendingMediaTargetsForDocument(getReportDocumentPath(reportId));
        state.reports = (Array.isArray(state.reports) ? state.reports : [])
            .filter((report) => report?.id !== reportId);
        cleanupReportPhotoUrls(photoUrlsToCleanup, {
            guardDocPath: getReportDocumentPath(reportId)
        });
        showToast('Отчет удален.');
        render();
    } catch (error) {
        console.error("Ошибка удаления отчета:", error);
        showToast('Не удалось удалить отчет.');
    }
}

window.openReportsSummaryModal = openReportsSummaryModal;
window.openReportsCompareModal = openCompareModal;
window.isReportFormPageActive = isReportFormPageActive;
window.closeReportFormPage = closeReportFormPage;
window.closeReportDetailsPage = closeReportDetailsPage;
window.closeReportsSummaryPage = closeReportsSummaryPage;
window.printReportsSummaryPage = printReportsSummaryPage;
window.editSelectedReportDetailsPage = editSelectedReportDetailsPage;
window.submitReportFormPage = submitReportFormPage;
window.syncReportFormSaveButton = syncReportFormSaveButton;
