import {
    createElement,
    getCurrentAuthUid,
    refreshAppSyncDiagnostics,
    resolveAppSynchronizationConflict,
    retryAppSynchronization,
    showToast
} from '../script.js';
import {
    listSyncJournalEntries,
    subscribeSyncJournal
} from '../offline/sync-journal.js';
import { listPendingDurableFirestoreMutations } from '../offline/durable-mutation-queue.js';
import { listPendingMediaUploads } from '../offline/pending-media-queue.js';
import {
    filterSyncHistoryEntries,
    getSyncHistoryCounts,
    mergeSyncHistoryEntries
} from '../offline/sync-history-model.js';

let journalUnsubscribe = () => {};
let diagnosticsListener = null;
let renderGeneration = 0;
let activeDetailsOverlay = null;
let activeHistoryFilter = 'all';

const FIELD_LABELS = {
    activeCalories: 'активные калории',
    amount: 'количество',
    barcode: 'штрихкод',
    calories: 'калории',
    carbs: 'углеводы',
    comment: 'комментарий',
    comments: 'комментарии',
    date: 'дата',
    dosage: 'дозировка',
    exercises: 'упражнения',
    fat: 'жиры',
    foods: 'продукты',
    journal: 'журнал',
    meals: 'приёмы пищи',
    media: 'фотографии',
    name: 'название',
    note: 'уточнение',
    photos: 'фотографии',
    protein: 'белки',
    repetitions: 'повторения',
    reports: 'отчёты',
    sets: 'подходы',
    status: 'статус',
    steps: 'шаги',
    supplements: 'БАДы',
    title: 'название',
    trainingNote: 'комментарий к тренировке',
    updatedAt: 'время изменения',
    weight: 'вес'
};

function getEntryDetails(entry, liveRecord = null) {
    const conflictPaths = Array.isArray(liveRecord?.conflictPaths)
        ? liveRecord.conflictPaths
        : Array.isArray(entry.conflictPaths)
            ? entry.conflictPaths
            : [];
    const actionFields = Array.isArray(liveRecord?.actions)
        ? liveRecord.actions.flatMap((action) => action.changedFields || [])
        : [];
    const changedFields = Array.from(new Set([
        ...(Array.isArray(liveRecord?.changedFields) ? liveRecord.changedFields : []),
        ...actionFields,
        ...(Array.isArray(entry.changedFields) ? entry.changedFields : [])
    ].map((field) => String(field || '').trim()).filter(Boolean)));

    return {
        operation: String(liveRecord?.operation || entry.operation || '').trim(),
        path: String(liveRecord?.path || entry.path || '').trim(),
        quarantineReason: String(
            liveRecord?.quarantineReason
            || entry.quarantineReason
            || (entry.status === 'quarantined' ? entry.error : '')
            || ''
        ).trim(),
        conflictPaths,
        changedFields,
        changeSummary: liveRecord?.changeSummary || entry.changeSummary || null,
        attempts: Math.max(0, Number(liveRecord?.attempts ?? entry.attempts ?? 0) || 0),
        createdAt: Number(liveRecord?.createdAt || entry.createdAt || 0),
        fileName: String(liveRecord?.fileName || entry.fileName || entry.detail || '').trim(),
        fileSize: Math.max(0, Number(liveRecord?.size ?? entry.fileSize ?? 0) || 0),
        targetCount: Array.isArray(liveRecord?.targets) ? liveRecord.targets.length : 0,
        lastError: String(liveRecord?.lastError || entry.error || '').trim()
    };
}

function isContentConflict(details = {}) {
    const reason = String(details.quarantineReason || '').toLowerCase();
    return details.conflictPaths.length > 0
        || reason.includes('conflict')
        || reason.includes('diverged');
}

function getQuarantineCopy(details = {}) {
    if (isContentConflict(details)) {
        return {
            label: 'Нужно выбрать версию',
            short: 'На сервере и на этом устройстве есть разные изменения. Ничего не перезаписано.',
            explanation: 'Серверная и локальная версии изменились независимо друг от друга. Приложение не стало выбирать одну из них автоматически, чтобы не потерять данные.'
        };
    }
    return {
        label: 'Нужно проверить изменение',
        short: 'Изменение осталось только на этом устройстве и не было отправлено.',
        explanation: 'Изменение было сделано до переноса входа на другое устройство. Оно сохранено локально, но не отправлено на сервер, чтобы случайно не перезаписать более новые данные.'
    };
}

function formatDateTime(value) {
    const timestamp = Number(value || 0);
    if (!timestamp) return '';
    try {
        return new Intl.DateTimeFormat('ru-RU', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        }).format(new Date(timestamp));
    } catch (_) {
        return '';
    }
}

function formatRetryTime(value) {
    const timestamp = Number(value || 0);
    if (!timestamp || timestamp <= Date.now()) return 'Повторяем автоматически';
    try {
        const time = new Intl.DateTimeFormat('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }).format(new Date(timestamp));
        return `Повтор автоматически в ${time}`;
    } catch (_) {
        return 'Повторим автоматически';
    }
}

function getStatusMeta(entry, details = {}) {
    switch (entry.status) {
        case 'success':
            return { label: 'Выгружено', className: 'is-success' };
        case 'syncing':
            return {
                label: entry.kind === 'media' ? 'Загружается' : 'Сохраняется',
                className: 'is-syncing'
            };
        case 'error':
            return { label: 'Ошибка', className: 'is-error' };
        case 'retrying':
            return {
                label: formatRetryTime(entry.nextRetryAt),
                className: 'is-pending'
            };
        case 'cancelled':
            return { label: 'Отменено', className: 'is-cancelled' };
        case 'queued':
            return {
                label: 'Передано в очередь',
                className: 'is-cancelled'
            };
        case 'quarantined':
            return {
                label: getQuarantineCopy(details).label,
                className: 'is-cancelled'
            };
        default:
            return { label: 'В очереди', className: 'is-pending' };
    }
}

function formatFullDateTime(value) {
    const timestamp = Number(value || 0);
    if (!timestamp) return 'Не указано';
    try {
        return new Intl.DateTimeFormat('ru-RU', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }).format(new Date(timestamp));
    } catch (_) {
        return 'Не указано';
    }
}

function formatFileSize(value) {
    const bytes = Math.max(0, Number(value || 0) || 0);
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} МБ`;
}

function getOperationLabel(entry, details = {}) {
    if (entry.kind === 'media' || details.operation === 'upload') return 'Загрузка фотографии';
    if (details.operation === 'delete') return 'Удаление данных';
    if (details.operation === 'batch') return 'Несколько связанных изменений';
    if (details.operation === 'update') return 'Изменение данных';
    return 'Сохранение данных';
}

function getChangedFieldLabels(details = {}) {
    const source = details.conflictPaths.length
        ? details.conflictPaths
        : details.changedFields;
    const labels = source.map((path) => {
        const parts = String(path || '').split(/[./]/).filter(Boolean);
        const field = parts.at(-1) || '';
        return FIELD_LABELS[field] || '';
    }).filter(Boolean);
    return Array.from(new Set(labels));
}

function createDetailsRow(label, value) {
    const row = createElement('div', 'sync-history-details__row');
    row.append(
        createElement('span', 'sync-history-details__label', label),
        createElement('strong', 'sync-history-details__value', value)
    );
    return row;
}

function closeDetailsModal() {
    if (!activeDetailsOverlay) return;
    activeDetailsOverlay.classList.remove('is-visible');
    const overlay = activeDetailsOverlay;
    activeDetailsOverlay = null;
    setTimeout(() => overlay.remove(), 180);
}

function openDetailsModal(entry, details, status) {
    closeDetailsModal();

    const overlay = createElement('div', 'sync-history-details-overlay');
    const modal = createElement('section', 'sync-history-details-modal');
    const title = createElement('h3', 'sync-history-details__title', 'Подробности синхронизации');
    const description = createElement('p', 'sync-history-details__description');
    const changes = createElement('div', 'sync-history-details__changes');
    const rows = createElement('div', 'sync-history-details__rows');
    const closeButton = createElement('button', 'sync-history-details__close', 'Закрыть');
    closeButton.type = 'button';

    if (entry.status === 'quarantined') {
        description.textContent = getQuarantineCopy(details).explanation;
    } else if (entry.status === 'success') {
        description.textContent = 'Изменение успешно отправлено и сохранено на сервере.';
    } else if (entry.status === 'retrying') {
        description.textContent = 'Изменение сохранено на устройстве. Приложение повторит отправку автоматически.';
    } else if (entry.status === 'error') {
        description.textContent = 'Отправка не завершилась. Локальная копия сохранена, поэтому данные не потеряны.';
    } else {
        description.textContent = entry.detail || 'Запись сохранена в истории синхронизации.';
    }

    rows.append(
        createDetailsRow(
            'Раздел',
            details.changeSummary?.sectionTitle || entry.title || 'Данные приложения'
        ),
        createDetailsRow('Действие', getOperationLabel(entry, details)),
        createDetailsRow('Состояние', status.label),
        createDetailsRow('Время', formatFullDateTime(entry.updatedAt))
    );

    const changeSummary = details.changeSummary;
    if (Array.isArray(changeSummary?.lines) && changeSummary.lines.length) {
        changes.append(createElement(
            'strong',
            'sync-history-details__changes-title',
            'Что именно изменилось'
        ));
        changeSummary.lines.forEach((line) => {
            const item = createElement('div', 'sync-history-details__change');
            item.append(createElement('strong', '', line.title));
            if (line.detail) item.append(createElement('span', '', line.detail));
            changes.append(item);
        });
    }
    if (changeSummary?.dateLabel) {
        rows.append(createDetailsRow('Дата записи', changeSummary.dateLabel));
    }

    const changedLabels = getChangedFieldLabels(details);
    if (changedLabels.length) {
        rows.append(createDetailsRow('Что изменено', changedLabels.join(', ')));
    }
    if (details.fileName && entry.kind === 'media') {
        rows.append(createDetailsRow('Файл', details.fileName));
    }
    const fileSize = formatFileSize(details.fileSize);
    if (fileSize && entry.kind === 'media') {
        rows.append(createDetailsRow('Размер', fileSize));
    }
    if (details.targetCount > 1) {
        rows.append(createDetailsRow('Используется', `${details.targetCount} места`));
    }
    if (details.attempts > 0) {
        rows.append(createDetailsRow('Попыток отправки', String(details.attempts)));
    }
    if (entry.status === 'quarantined') {
        rows.append(createDetailsRow('Серверные данные', 'Не изменены'));
    }

    closeButton.onclick = closeDetailsModal;
    overlay.onclick = (event) => {
        if (event.target === overlay) closeDetailsModal();
    };
    modal.onclick = (event) => event.stopPropagation();
    modal.append(title, description);
    if (changes.childElementCount) modal.append(changes);
    modal.append(rows, closeButton);
    overlay.append(modal);
    document.body.append(overlay);
    activeDetailsOverlay = overlay;
    requestAnimationFrame(() => overlay.classList.add('is-visible'));
}

function createRetryIcon() {
    const button = createElement('button', 'sync-history-item__retry');
    button.type = 'button';
    button.setAttribute('aria-label', 'Повторить синхронизацию');
    button.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M12 4a8 8 0 0 1 7.45 5.08l-1.86.74A6 6 0 0 0 6.3 8H9v2H3V4h2v2.35A7.96 7.96 0 0 1 12 4m9 10v6h-2v-2.35A7.96 7.96 0 0 1 12 20a8 8 0 0 1-7.45-5.08l1.86-.74A6 6 0 0 0 17.7 16H15v-2z"/>
        </svg>
        <span class="media-upload-loader sync-history-item__retry-loader" aria-hidden="true"></span>
    `;
    return button;
}

function createConflictActions(entry, list, summaryHost, generation) {
    const actions = createElement('div', 'sync-history-item__conflict-actions');
    const keepServer = createElement(
        'button',
        'sync-history-item__conflict-btn',
        'Оставить текущие данные'
    );
    const restoreLocal = createElement(
        'button',
        'sync-history-item__conflict-btn sync-history-item__conflict-btn--primary',
        'Применить это изменение'
    );
    keepServer.type = 'button';
    restoreLocal.type = 'button';

    const run = async (resolution, button, confirmationText) => {
        if (!window.confirm(confirmationText)) return;
        keepServer.disabled = true;
        restoreLocal.disabled = true;
        button.classList.add('is-loading');
        try {
            const result = await resolveAppSynchronizationConflict(
                entry.queueKey,
                resolution
            );
            if (result?.ok !== true) {
                showToast('Не удалось разрешить конфликт.');
                return;
            }
            if (result.superseded === true) {
                showToast('Более новая версия уже сохранена. Устаревшее изменение удалено.');
            } else {
                showToast(
                    resolution === 'keep-server'
                        ? 'Оставлена серверная версия.'
                        : 'Локальная версия восстановлена.'
                );
            }
            await refreshAppSyncDiagnostics();
        } catch (error) {
            console.error('[sync-history] conflict resolution failed:', error);
            showToast('Не удалось разрешить конфликт.');
        } finally {
            button.classList.remove('is-loading');
            keepServer.disabled = false;
            restoreLocal.disabled = false;
            void renderEntries(list, summaryHost, generation);
        }
    };

    keepServer.onclick = () => run(
        'keep-server',
        keepServer,
        'Оставить текущие данные в базе и удалить показанное несохранённое изменение?'
    );
    restoreLocal.onclick = () => run(
        'apply-local',
        restoreLocal,
        'Применить показанное изменение? Приложение сначала безопасно сравнит его с текущими данными.'
    );
    actions.append(keepServer, restoreLocal);
    return actions;
}

function createSummaryCard(entries = [], onFilterChange = () => {}) {
    const card = createElement('section', 'sync-history-summary');
    const counts = getSyncHistoryCounts(entries);

    const createMetric = (filter, label, value, modifier = '') => {
        const isActive = activeHistoryFilter === filter;
        const item = createElement(
            'button',
            `sync-history-summary__metric ${modifier}${isActive ? ' is-active' : ''}`.trim()
        );
        item.type = 'button';
        item.disabled = value === 0;
        item.setAttribute('aria-pressed', String(isActive));
        item.setAttribute('aria-label', `${label}: ${value}. ${isActive ? 'Показать всю историю' : 'Показать только эти записи'}`);
        item.append(
            createElement('strong', 'sync-history-summary__value', String(value)),
            createElement('span', 'sync-history-summary__label', label)
        );
        item.onclick = () => onFilterChange(isActive ? 'all' : filter);
        return item;
    };

    card.append(
        createMetric('pending', 'в очереди', counts.pending),
        createMetric('error', 'ошибки', counts.error, counts.error ? 'has-error' : ''),
        createMetric('review', 'проверить', counts.review, counts.review ? 'needs-review' : '')
    );
    return card;
}

function getFilteredEmptyCopy(filter) {
    switch (filter) {
        case 'pending':
            return ['Очередь пуста', 'Все ожидавшие изменения уже сохранены.'];
        case 'error':
            return ['Ошибок нет', 'Неудачных операций синхронизации сейчас нет.'];
        case 'review':
            return ['Проверять нечего', 'Нет изменений, для которых требуется ваше решение.'];
        default:
            return ['История пока пуста', 'Здесь появятся сохранённые изменения, загрузки фото и возможные ошибки.'];
    }
}

async function renderEntries(list, summaryHost, generation) {
    const ownerUid = getCurrentAuthUid();
    const [journalEntries, dataRecords, mediaRecords] = await Promise.all([
        listSyncJournalEntries({ ownerUid, limit: 300 }),
        listPendingDurableFirestoreMutations({ ownerUid }).catch(() => []),
        listPendingMediaUploads({ ownerUid }).catch(() => [])
    ]);
    if (
        generation !== renderGeneration
        || window.state?.currentPage !== 'syncHistory'
        || !list.isConnected
    ) {
        return;
    }

    const entries = mergeSyncHistoryEntries({ journalEntries, dataRecords, mediaRecords });
    const counts = getSyncHistoryCounts(entries);
    if (activeHistoryFilter !== 'all' && counts[activeHistoryFilter] === 0) {
        activeHistoryFilter = 'all';
    }
    const renderCurrentEntries = () => {
        summaryHost.replaceChildren(createSummaryCard(entries, (nextFilter) => {
            activeHistoryFilter = nextFilter;
            renderCurrentEntries();
        }));

        const visibleEntries = filterSyncHistoryEntries(entries, activeHistoryFilter);
        list.replaceChildren();
        if (!visibleEntries.length) {
            const [emptyTitle, emptyDetail] = getFilteredEmptyCopy(activeHistoryFilter);
            const empty = createElement('div', 'sync-history-empty');
            empty.append(
                createElement('strong', '', emptyTitle),
                createElement('p', '', emptyDetail)
            );
            list.append(empty);
            return;
        }

        renderEntryCards(visibleEntries);
    };

    const dataByKey = new Map(dataRecords.map((record) => [record.key, record]));
    const mediaByKey = new Map(mediaRecords.map((record) => [record.pendingUrl, record]));
    const renderEntryCards = (visibleEntries) => {
        list.replaceChildren();
        visibleEntries.forEach((entry) => {
        const liveRecord = entry.kind === 'media'
            ? mediaByKey.get(entry.queueKey)
            : dataByKey.get(entry.queueKey);
        const details = getEntryDetails(entry, liveRecord);
        const compactTitle = String(
            details.changeSummary?.compactTitle
            || entry.title
            || 'Данные приложения'
        ).trim();
        const compactDetail = String(details.changeSummary?.compactDetail || '').trim();
        const status = getStatusMeta(entry, details);
        const reviewClass = entry.status === 'quarantined' ? ' needs-review' : '';
        const item = createElement(
            'article',
            `sync-history-item ${status.className}${reviewClass}`
        );
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.setAttribute('aria-label', `${compactTitle}. ${status.label}. Открыть подробности`);
        const icon = createElement('span', 'sync-history-item__icon');
        icon.innerHTML = entry.kind === 'media'
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h14q.825 0 1.413.588T21 5v14q0 .825-.587 1.413T19 21zm1-4h12l-3.75-5l-3 4L9 13z"/></svg>'
            : '<svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 17h10v-2H7zm0-4h10v-2H7zm0-4h10V7H7zM5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h14q.825 0 1.413.588T21 5v14q0 .825-.587 1.413T19 21z"/></svg>';

        const copy = createElement('div', 'sync-history-item__copy');
        const head = createElement('div', 'sync-history-item__head');
        head.append(
            createElement('strong', 'sync-history-item__title', compactTitle),
            createElement('time', 'sync-history-item__time', formatDateTime(entry.updatedAt))
        );
        const statusLine = createElement('div', 'sync-history-item__status', status.label);
        copy.append(head, statusLine);

        if (entry.status === 'quarantined') {
            copy.append(createElement(
                'p',
                'sync-history-item__detail',
                getQuarantineCopy(details).short
            ));
        } else if (entry.status === 'retrying') {
            copy.append(createElement(
                'p',
                'sync-history-item__detail',
                'Данные сохранены на устройстве. Следующая попытка выполнится автоматически.'
            ));
        } else if (entry.error) {
            copy.append(createElement('p', 'sync-history-item__error', 'Не удалось выгрузить. Можно повторить.'));
        } else if (entry.detail && entry.kind === 'media') {
            copy.append(createElement('p', 'sync-history-item__detail', entry.detail));
        } else if (compactDetail) {
            copy.append(createElement('p', 'sync-history-item__detail', compactDetail));
        }

        item.append(icon, copy);
        if (
            entry.status === 'quarantined'
            && entry.kind === 'data'
            && entry.queueKey
        ) {
            copy.append(createConflictActions(entry, list, summaryHost, generation));
        }
        if (['error', 'retrying'].includes(entry.status) && entry.queueKey) {
            const retry = createRetryIcon();
            retry.onclick = async () => {
                if (retry.classList.contains('is-loading')) return;
                retry.classList.add('is-loading');
                retry.disabled = true;
                try {
                    const result = await retryAppSynchronization(entry.queueKey);
                    if (result?.ok === false) {
                        showToast('Повтор пока не выполнен.');
                    }
                    await refreshAppSyncDiagnostics();
                } catch (error) {
                    console.error('[sync-history] retry failed:', error);
                    showToast('Не удалось повторить синхронизацию.');
                } finally {
                    retry.classList.remove('is-loading');
                    retry.disabled = false;
                    void renderEntries(list, summaryHost, generation);
                }
            };
            item.append(retry);
        } else {
            item.append(createElement('span', 'sync-history-item__disclosure', '›'));
        }
        const openDetails = (event) => {
            if (event?.target instanceof Element && event.target.closest('button')) return;
            openDetailsModal(entry, details, status);
        };
        item.addEventListener('click', openDetails);
        item.addEventListener('keydown', (event) => {
            if (!['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            openDetails(event);
        });
            list.append(item);
        });
    };

    renderCurrentEntries();
}

export function teardownSyncHistoryPage() {
    closeDetailsModal();
    journalUnsubscribe();
    journalUnsubscribe = () => {};
    if (diagnosticsListener) {
        window.removeEventListener('training-diary:sync-diagnostics', diagnosticsListener);
        diagnosticsListener = null;
    }
}

export function renderSyncHistoryPage() {
    teardownSyncHistoryPage();
    activeHistoryFilter = 'all';
    const generation = ++renderGeneration;
    const root = document.getElementById('root');
    const page = createElement('main', 'sync-history-page');
    const title = createElement('h2', 'sync-history-title', 'История синхронизации');
    const summaryHost = createElement('div', 'sync-history-summary-host');
    const list = createElement('div', 'sync-history-list');

    page.append(title, summaryHost, list);
    root.append(page);
    summaryHost.replaceChildren(createSummaryCard());
    void renderEntries(list, summaryHost, generation);

    journalUnsubscribe = subscribeSyncJournal(() => {
        if (window.state?.currentPage === 'syncHistory') {
            void renderEntries(list, summaryHost, generation);
        }
    });
    diagnosticsListener = () => {
        if (window.state?.currentPage === 'syncHistory') {
            void renderEntries(list, summaryHost, generation);
        }
    };
    window.addEventListener('training-diary:sync-diagnostics', diagnosticsListener);
}
