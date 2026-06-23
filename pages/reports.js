import {
    createReport,
    deleteReportDocument,
    updateReport
} from '../offline/repositories/reports-repository.js';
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
    flushPendingMediaUploadQueue,
    uploadUserMediaFileOrQueueWithProgress,
    deleteUserFirebaseStorageFileByDownloadUrl
} from '../script.js';
import { openImageMediaPicker } from '../media-picker.js';

function normalizeReportPhotoUrl(url) {
    return typeof url === 'string' ? url.trim() : '';
}

function isLocalPendingReportPhotoUrl(url) {
    return normalizeReportPhotoUrl(url).startsWith('local-media://');
}

function cleanupReportPhotoUrl(url) {
    const normalizedUrl = normalizeReportPhotoUrl(url);
    if (!normalizedUrl) return;

    const cleanupTask = isLocalPendingReportPhotoUrl(normalizedUrl)
        ? discardPendingMediaDraftUrls([normalizedUrl])
        : deleteUserFirebaseStorageFileByDownloadUrl(normalizedUrl);

    void Promise.resolve(cleanupTask).catch((error) => {
        console.warn('[reports] photo cleanup failed:', error);
    });
}

function cleanupReportPhotoUrls(urls) {
    Array.from(new Set((urls || []).map(normalizeReportPhotoUrl).filter(Boolean)))
        .forEach(cleanupReportPhotoUrl);
}

const REPORTS_WEEKDAY_SHORT_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const REPORTS_MONTH_SHORT_NAMES = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const REPORTS_SWIPE_RIGHT = 164;
const REPORTS_SWIPE_RADIUS_CLASS = 'report-swipe--active';
const REPORTS_SWIPE_RADIUS_RESTORE_MS = 90;

let cleanupReportsTopBarBorder = null;
let activeReportFormSubmit = null;
let activeReportFormIsValid = null;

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
    const scrollRoot = document.querySelector('.reports-form-page, .reports-details-page, .reports-summary-page') || root;
    const summaryBarTitle = topBar.querySelector('.reports-summary-topbar-title');
    const summaryPageTitle = scrollRoot.querySelector?.('.reports-summary-title');
    const isSummaryView = isReportSummaryPageActive() && summaryBarTitle && summaryPageTitle;

    const update = () => {
        if (state.currentPage !== 'reports') return;
        topBar.classList.toggle('top-bar-stuck-border', scrollRoot.scrollTop > 1);

        if (isSummaryView) {
            const topBarRect = topBar.getBoundingClientRect();
            const titleRect = summaryPageTitle.getBoundingClientRect();
            const hiddenPx = topBarRect.bottom - titleRect.top;
            const threshold = Math.max(10, Math.round((titleRect.height || 34) * 0.3));
            const shouldSwapTitle = hiddenPx >= threshold;

            summaryBarTitle.style.opacity = shouldSwapTitle ? '1' : '0';
            summaryPageTitle.style.opacity = shouldSwapTitle ? '0' : '1';
        }
    };

    scrollRoot.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    if (isSummaryView) {
        summaryBarTitle.style.opacity = '0';
        summaryPageTitle.style.opacity = '1';
    }

    requestAnimationFrame(update);

    cleanupReportsTopBarBorder = () => {
        scrollRoot.removeEventListener('scroll', update);
        window.removeEventListener('resize', update);
        topBar.classList.remove('top-bar-stuck-border');
        if (isSummaryView) {
            summaryBarTitle.style.opacity = '0';
            summaryPageTitle.style.opacity = '1';
        }
    };
}

function syncReportFormSaveButton(button = null) {
    const btn = button || document.querySelector('.reports-form-save-top-btn');
    if (!btn) return;

    const isValid = typeof activeReportFormIsValid === 'function'
        ? Boolean(activeReportFormIsValid())
        : Boolean(String(state.reportFormDraft?.weight || '').trim());

    btn.disabled = !isValid;
    btn.classList.toggle('active', isValid);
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
        const img = createElement('img');
        applyOfflineMediaSource(img, photo.url, 'photo');
        img.alt = photo.name || `Фото ${index + 1}`;
        btn.append(img);
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            openReportPhotoViewer(photo.url, {
                title: photo.name || `Фото ${index + 1}`,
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
    duplicateBtn.innerHTML = `<span class="action-plan-text">${createReportIconMarkup('duplicate')}</span>`;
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
    deleteBtn.innerHTML = createReportIconMarkup('delete');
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
    dateBlock.innerHTML = `
        <span class="report-summary-date__month">${dateParts.month}</span>
        <span class="report-summary-date__day">${dateParts.day}</span>
        <span class="report-summary-date__weekday">${dateParts.weekday}</span>
    `;

    const card = createElement('div', 'report-summary-card');
    const weight = formatReportWeight(report);
    const photos = Array.isArray(report?.photos) ? report.photos : [];
    const comment = String(report?.comment || '').trim();

    card.innerHTML = `
        <div class="report-summary-card__main">
            <div class="report-summary-weight">
                <span>Вес</span>
                <strong>${weight}</strong>
            </div>
        </div>
        <div class="report-summary-card__photos"></div>
        ${comment ? `<div class="report-summary-comment">${comment.length > 74 ? `${comment.slice(0, 74)}...` : comment}</div>` : ''}
    `;

    const thumbs = card.querySelector('.report-summary-card__photos');
    for (let i = 0; i < 4; i += 1) {
        thumbs.append(createReportPhotoThumb(photos[i], i));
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
            if (event.target?.closest?.('.report-photo-thumb, .action-btn')) return;
            openReportDetailsPage(report);
        },
        pureTapIf: () => true
    });

    return swipeRoot;
}

function createNewReportRow() {
    const row = createElement('div', 'report-summary-row report-summary-row--new');
    const spacer = createElement('div', 'report-summary-date report-summary-date--placeholder');
    const btn = createElement('button', 'report-summary-card report-summary-card--new');
    btn.type = 'button';
    btn.innerHTML = `
        <span class="report-summary-card--new__plus">+</span>
        <span class="report-summary-card--new__text">Новый отчет</span>
    `;
    btn.addEventListener('click', () => openReportFormPage());
    row.append(spacer, btn);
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

function renderReportFormPage() {
    const root = document.getElementById('root');
    const draft = getReportFormDraft();
    const page = createElement('div', 'reports-form-page create-food create-food-form-page create-food-form-page--keyboard-padding-only');
    const title = createElement('h3', 'reports-form-title create-food-sticky-h3', draft.id ? 'Редактировать отчет' : 'Новый отчет');
    const formCard = createElement('div', 'create-food-form-card reports-form-card');

    const dateBtn = createElement('button', 'create-food-input reports-form-date-btn');
    dateBtn.type = 'button';
    dateBtn.textContent = draft.date || getTodayDateString();
    dateBtn.addEventListener('click', () => {
        openDateModal(draft.date || getTodayDateString(), (newDate) => {
            if (!newDate) return;
            const [year, month, day] = String(newDate).split('-');
            draft.date = `${day}.${month}.${year}`;
            dateBtn.textContent = draft.date;
        });
    });

    const weightInput = createElement('input', 'create-food-input reports-form-weight-input');
    weightInput.type = 'number';
    weightInput.inputMode = 'decimal';
    weightInput.placeholder = '0';
    weightInput.value = draft.weight || '';

    const addMeasurementBtn = createElement('button', 'meal-search-main-action reports-form-add-measurement-btn');
    addMeasurementBtn.type = 'button';
    addMeasurementBtn.textContent = 'Добавить данные';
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
        addButtonText: 'Добавить фото'
    });
    photosControlsDiv.querySelector('.btn.btn-secondary.btn-small')?.replaceChildren(
        document.createTextNode('Добавить фото')
    );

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

    activeReportFormIsValid = () => !isSavingReportForm && String(weightInput.value || '').trim() !== '';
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
            photos: draft.photos,
            metricTemplate: finalMetrics.map(metric => ({ name: metric.name }))
        };

        const saved = await saveProgressReport(reportToSave, draft.id);
        if (!saved) {
            isSavingReportForm = false;
            syncReportFormSaveButton();
            return;
        }

        cleanupReportPhotoUrls(Array.from(draft.removedInitialPhotoUrls || []));
        closeReportFormPage({ saved: true });
    };

    const syncForm = () => {
        draft.weight = String(weightInput.value || '').trim();
        draft.comment = commentInput.value;
        syncReportFormSaveButton();
    };

    weightInput.addEventListener('input', syncForm);
    commentInput.addEventListener('input', syncForm);
    syncForm();

    page.append(title, formCard);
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

function openReportPhotoViewer(url, options = {}) {
    const normalizedUrl = normalizeReportPhotoUrl(url);
    if (!normalizedUrl) return;

    const overlay = createElement('div', 'report-photo-viewer');
    const img = createElement('img', 'report-photo-viewer__image');
    applyOfflineMediaSource(img, normalizedUrl, 'photo');
    img.alt = options.title || 'Фото отчета';

    const closeBtn = createElement('button', 'report-photo-viewer__close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.textContent = '×';

    closeBtn.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) overlay.remove();
    });

    overlay.append(img, closeBtn);

    if (options.canDelete && typeof options.onDelete === 'function') {
        const deleteBtn = createElement('button', 'report-photo-viewer__delete');
        deleteBtn.type = 'button';
        deleteBtn.textContent = 'Удалить';
        deleteBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            options.onDelete(() => overlay.remove());
        });
        overlay.append(deleteBtn);
    }

    document.body.append(overlay);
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

        cleanupReportPhotoUrl(url);
        if (typeof afterDelete === 'function') afterDelete();
        render();
    });
}

function openReportDetailsModal(report) {
    const latestReport = (Array.isArray(state.reports) ? state.reports : [])
        .find(item => item?.id === report?.id) || report;

    const overlay = createElement('div', 'modal-overlay report-details-overlay');
    overlay.classList.add('active');

    const modal = createElement('div', 'report-details-modal');
    const header = createElement('div', 'report-details-header');
    const titleWrap = createElement('div', 'report-details-title-wrap');
    titleWrap.innerHTML = `
        <div class="report-details-kicker">Отчет</div>
        <div class="report-details-title">${latestReport?.date || 'Без даты'}</div>
    `;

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
            photosGrid.append(createReportPhotoThumb(photo, index));
        });
        body.append(photosGrid);
    }

    const metricsBlock = createElement('div', 'report-details-section');
    metricsBlock.innerHTML = '<h4>Данные</h4>';
    const metricsList = createElement('div', 'report-details-metrics');
    if (metrics.length) {
        metrics.forEach(metric => {
            if (!metric?.name && !metric?.value) return;
            const row = createElement('div', 'report-details-metric-row');
            row.innerHTML = `<span>${metric.name || 'Параметр'}</span><strong>${metric.value || '—'}</strong>`;
            metricsList.append(row);
        });
    } else {
        metricsList.append(createElement('div', 'report-summary-muted', 'Замеры не добавлены'));
    }
    metricsBlock.append(metricsList);
    body.append(metricsBlock);

    if (comment) {
        const commentBlock = createElement('div', 'report-details-section report-details-comment');
        commentBlock.innerHTML = `<h4>Комментарий</h4><p>${comment}</p>`;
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
            photosGrid.append(createReportPhotoThumb(photo, index));
        });
        body.append(photosGrid);
    }

    const metricsBlock = createElement('div', 'report-details-section');
    metricsBlock.innerHTML = '<h4>Данные</h4>';
    const metricsList = createElement('div', 'report-details-metrics');
    if (metrics.length) {
        metrics.forEach(metric => {
            if (!metric?.name && !metric?.value) return;
            const row = createElement('div', 'report-details-metric-row');
            row.innerHTML = `<span>${metric.name || 'Параметр'}</span><strong>${metric.value || '—'}</strong>`;
            metricsList.append(row);
        });
    } else {
        metricsList.append(createElement('div', 'report-summary-muted', 'Замеры не добавлены'));
    }
    metricsBlock.append(metricsList);
    body.append(metricsBlock);

    if (comment) {
        const commentBlock = createElement('div', 'report-details-section report-details-comment');
        commentBlock.innerHTML = `<h4>Комментарий</h4><p>${comment}</p>`;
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
    const selectedCycle = state.cycles?.find(c => c.id === state.selectedCycleId);

    if (!selectedCycle) {
        contentContainer.appendChild(createElement('h3', 'reports-page-title', 'Отчеты'));
        contentContainer.appendChild(createElement('div', 'muted reports-empty-state', 'Выберите цикл на вкладке "Тренировки", чтобы создавать отчеты.'));
        root.appendChild(contentContainer);
        const nav = document.querySelector('.navigation');
        if (nav) nav.style.display = 'flex';
        return;
    }

    contentContainer.appendChild(createElement('h3', 'reports-page-title', `Отчеты: ${selectedCycle.name}`));

    const reportsList = createElement('div', 'reports-list');
    const reports = getSortedReports();

    if (!reports.length) {
        reportsList.append(createElement('div', 'reports-empty-state', 'Пока нет сохраненных отчетов.'));
    }

    reports.forEach(report => reportsList.append(createReportCard(report)));
    reportsList.append(createNewReportRow());

    contentContainer.appendChild(reportsList);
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
        const nav = document.querySelector('.navigation');
        if (nav) nav.style.display = 'flex';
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

        cleanupReportPhotoUrls(Array.from(removedInitialPhotoUrls));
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
        fromBtn.innerHTML = `<span>С даты</span><strong>${fromDate}</strong>`;
        toBtn.innerHTML = `<span>По дату</span><strong>${toDate}</strong>`;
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
export function openCompareModal() {
    if (!state.reports || state.reports.length < 2) {
        showToast('Для сравнения нужно минимум 2 отчета');
        return;
    }

    const overlay = createElement('div');
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.left = '0';
    overlay.style.width = '100%';
    overlay.style.height = '100%';
    overlay.style.backgroundColor = 'rgba(0,0,0,0.7)';
    overlay.style.display = 'flex';
    overlay.style.justifyContent = 'center';
    overlay.style.alignItems = 'center';
    overlay.style.zIndex = '1000';
    overlay.className = 'modal-overlay reports-compare-overlay active';
    overlay.removeAttribute('style');
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    const modal = createElement('div');
    modal.style.backgroundColor = '#fff';
    modal.style.padding = '20px';
    modal.style.borderRadius = '8px';
    modal.style.maxWidth = '90%';
    modal.style.maxHeight = '80%';
    modal.style.overflowY = 'auto';
    modal.style.display = 'flex';
    modal.style.flexDirection = 'column';
    modal.style.gap = '10px';
    modal.className = 'modal-content reports-compare-modal';
    modal.removeAttribute('style');

    modal.appendChild(createElement('h4', null, 'Что сравнивать?'));

    const selectType = createElement('select');
    selectType.style.padding = '10px';
    selectType.style.fontSize = '16px';
    selectType.style.borderRadius = '6px';
    selectType.innerHTML = `
            <option value="photos">Фото</option>
            <option value="metrics">Замеры</option>
        `;
    modal.appendChild(selectType);

    const selectBefore = createElement('select');
    const selectAfter = createElement('select');
    [selectBefore, selectAfter].forEach(s => {
        s.style.padding = '10px';
        s.style.fontSize = '16px';
        s.style.borderRadius = '6px';
        s.style.marginTop = '10px';
    });

    state.reports.forEach(report => {
        const option1 = createElement('option');
        option1.value = report.id;
        option1.textContent = report.date;
        selectBefore.appendChild(option1);

        const option2 = createElement('option');
        option2.value = report.id;
        option2.textContent = report.date;
        selectAfter.appendChild(option2);
    });

    modal.appendChild(createElement('div', null, 'До:'));
    modal.appendChild(selectBefore);
    modal.appendChild(createElement('div', null, 'После:'));
    modal.appendChild(selectAfter);

    // --- Селекты для выбора конкретного фото ---
    const photoBefore = createElement('select');
    const photoAfter = createElement('select');
    [photoBefore, photoAfter].forEach(s => {
        s.style.padding = '8px';
        s.style.fontSize = '14px';
        s.style.borderRadius = '6px';
        s.style.marginTop = '5px';
    });

    function updatePhotoSelect(reportSelect, photoSelect) {
        const report = state.reports.find(r => r.id === reportSelect.value);
        photoSelect.innerHTML = '';
        if (report && report.photos && report.photos.length > 0) {
            report.photos.forEach(p => {
                const opt = createElement('option');
                opt.value = p.number;
                opt.textContent = p.name || `Фото ${p.number}`;
                photoSelect.appendChild(opt);
            });
        } else {
            const opt = createElement('option');
            opt.value = -1;
            opt.textContent = 'Нет фото';
            photoSelect.appendChild(opt);
        }
    }

    selectBefore.addEventListener('change', () => updatePhotoSelect(selectBefore, photoBefore));
    selectAfter.addEventListener('change', () => updatePhotoSelect(selectAfter, photoAfter));
    updatePhotoSelect(selectBefore, photoBefore);
    updatePhotoSelect(selectAfter, photoAfter);

    modal.appendChild(createElement('div', null, 'Фото до:'));
    modal.appendChild(photoBefore);
    modal.appendChild(createElement('div', null, 'Фото после:'));
    modal.appendChild(photoAfter);

    const btnCompare = createElement('button', 'btn btn-primary', 'Сравнить');
    btnCompare.style.marginTop = '10px';
    btnCompare.addEventListener('click', () => {
        const idBefore = selectBefore.value;
        const idAfter = selectAfter.value;
        const numBefore = photoBefore.value;
        const numAfter = photoAfter.value;

        if (idBefore === idAfter && numBefore === numAfter) {
            showToast('Выберите разные фото');
            return;
        }

        if (selectType.value === 'photos') {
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
    header.innerHTML = `<th>Параметр</th><th>${report1.date}</th><th>${report2.date}</th>`;
    table.appendChild(header);

    const metricsSet = new Set([
        ...(report1.metrics || []).map(m => m.name),
        ...(report2.metrics || []).map(m => m.name)
    ]);

    metricsSet.forEach(name => {
        const row = createElement('tr');
        const m1 = (report1.metrics || []).find(m => m.name === name);
        const m2 = (report2.metrics || []).find(m => m.name === name);
        row.innerHTML = `
            <td>${name}</td>
            <td>${m1 ? m1.value : '-'}</td>
            <td>${m2 ? m2.value : '-'}</td>
        `;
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

    const photo1 = (report1.photos || []).find(p => p.number == numBefore);
    const photo2 = (report2.photos || []).find(p => p.number == numAfter);

    const overlay = createElement('div');
    overlay.style.cssText = `
        position: fixed; top:0; left:0; width:100%; height:100%;
        background: rgba(0,0,0,0.9); display:flex; justify-content:center; align-items:center;
        z-index:1000; gap:20px; flex-wrap:wrap;
    `;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    if (photo1 && photo1.url) {
        const img1 = createElement('img');
        applyOfflineMediaSource(img1, photo1.url, 'photo');
        img1.style.maxWidth = '45%';
        img1.style.borderRadius = '8px';
        overlay.appendChild(img1);
    }

    if (photo2 && photo2.url) {
        const img2 = createElement('img');
        applyOfflineMediaSource(img2, photo2.url, 'photo');
        img2.style.maxWidth = '45%';
        img2.style.borderRadius = '8px';
        overlay.appendChild(img2);
    }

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

    // 1️⃣ Превью фотографий
    const previewContainer = createElement('div', 'photo-previews');
    previewContainer.style.display = 'flex';
    previewContainer.style.flexWrap = 'wrap';
    previewContainer.style.gap = '10px';
    previewContainer.style.marginBottom = '10px';

    photos.forEach((photo, index) => {
        console.log("?? renderPhotoControls: photo.url =", photo.url, "type:", typeof photo.url);

        // Если url не строка — сразу предупреждаем
        if (typeof photo.url !== "string") {
            console.error("❌ Ошибка: photo.url не строка!", photo);
            return; // пропускаем этот элемент, чтобы не было [object Object]
        }

        const preview = createElement('div', 'photo-preview-item');
        preview.style.position = 'relative';
        preview.style.width = '60px';
        preview.style.height = '60px';
        applyOfflineMediaBackground(preview, photo.url);
        preview.style.backgroundSize = 'cover';
        preview.style.borderRadius = '5px';
        preview.title = "Нажмите для увеличения";

        // Кнопка удаления
        const deleteBtn = createElement('button', 'btn btn-delete-photo');
        deleteBtn.innerHTML = '?';

        const requestDeletePhoto = (afterDelete = null) => {
            const url = normalizeReportPhotoUrl(photo.url);
            openConfirmModal('Удалить фото?', () => {
                if (url) {
                    if (options.initialPhotoUrls?.has(url)) {
                        options.removedInitialPhotoUrls?.add(url);
                    } else {
                        cleanupReportPhotoUrl(url);
                    }
                }
                photos.splice(index, 1);
                if (typeof afterDelete === 'function') afterDelete();
                renderPhotoControls(photos, container, reportId, options);
            });
        };

        deleteBtn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            requestDeletePhoto();
        }, true);


        deleteBtn.addEventListener('click', () => {
            if (!confirm('Вы уверены, что хотите удалить это фото?')) return;
            const url = normalizeReportPhotoUrl(photo.url);
            if (url) {
                if (options.initialPhotoUrls?.has(url)) {
                    options.removedInitialPhotoUrls?.add(url);
                } else {
                    cleanupReportPhotoUrl(url);
                }
            }
            photos.splice(index, 1);
            renderPhotoControls(photos, container, reportId, options);
        });

        // Клик по превью — открытие полного фото
        preview.addEventListener('click', (event) => {
            if (event.target?.closest?.('.btn-delete-photo')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            openReportPhotoViewer(photo.url, {
                title: photo.name,
                canDelete: true,
                onDelete: requestDeletePhoto
            });
        }, true);
        bindReportLongPress(preview, () => requestDeletePhoto());
        preview.addEventListener('click', () => openPhotoFullScreen(photo.url, photo.name));

        if (options.showInlineDeleteButton !== false) {
            preview.append(deleteBtn);
        }
        previewContainer.append(preview);
    });

    container.append(previewContainer);

    // 2️⃣ Кнопка добавления новых фото
    const fileInput = createElement('input', 'photo-file-input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.multiple = true;
    fileInput.style.display = 'none';

    const addPhotoBtn = createElement('button', 'btn btn-secondary btn-small', options.addButtonText || '+');
    addPhotoBtn.addEventListener('click', async (event) => {
        const files = await openImageMediaPicker({
            anchorElement: event.currentTarget,
            title: 'Фото отчета',
            subtitle: 'Сделайте снимок или выберите фото для отчета.',
            multiple: true
        });
        await handleReportPhotoFiles(files);
    });

    const handleReportPhotoFiles = async (files = []) => {
        for (const file of files) {
            try {
                const permanentUrl = await uploadUserMediaFileOrQueueWithProgress(file, 'reports', (pct) => {
                    if (pct >= 99) showToast(file.name + ': почти готово...');
                });

                if (typeof permanentUrl !== 'string') {
                    console.error('Invalid report media URL:', permanentUrl);
                    showToast('Некорректный URL для ' + file.name, 'error');
                    continue;
                }

                photos.push({ url: permanentUrl, name: file.name });
                showToast(permanentUrl.startsWith('local-media://') ? 'Фото сохранено на устройстве и будет загружено, когда появится интернет.' : ('Фото ' + file.name + ' загружено.'));
            } catch (error) {
                console.error(error);
                showToast('Ошибка загрузки: ' + file.name, 'error');
            }
            }
        renderPhotoControls(photos, container, reportId, options);
    };

    fileInput.addEventListener('change', async (e) => {
        await handleReportPhotoFiles(Array.from(e.target.files || []));
        e.target.value = '';
    });

    container.append(addPhotoBtn);
    container.append(fileInput);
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
            void updateReport(reportsCollection, reportId, reportData).catch((error) => {
                console.error('[reports] update queue failed:', error);
            });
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
function deleteReport(reportId) {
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

        void deleteReportDocument(reportsCollection, reportId).catch((error) => {
            console.error('[reports] delete queue failed:', error);
        });
        state.reports = (Array.isArray(state.reports) ? state.reports : [])
            .filter((report) => report?.id !== reportId);
        cleanupReportPhotoUrls(photoUrlsToCleanup);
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
