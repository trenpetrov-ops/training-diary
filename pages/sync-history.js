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

let journalUnsubscribe = () => {};
let diagnosticsListener = null;
let renderGeneration = 0;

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

function getStatusMeta(entry) {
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
                label: 'Не отправлено: сессия перенесена',
                className: 'is-cancelled'
            };
        default:
            return { label: 'В очереди', className: 'is-pending' };
    }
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

function createConflictActions(entry, list, generation) {
    const actions = createElement('div', 'sync-history-item__conflict-actions');
    const keepServer = createElement(
        'button',
        'sync-history-item__conflict-btn',
        'Оставить сервер'
    );
    const restoreLocal = createElement(
        'button',
        'sync-history-item__conflict-btn sync-history-item__conflict-btn--primary',
        'Восстановить'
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
            showToast(
                resolution === 'keep-server'
                    ? 'Оставлена серверная версия.'
                    : 'Локальная версия восстановлена.'
            );
            await refreshAppSyncDiagnostics();
        } catch (error) {
            console.error('[sync-history] conflict resolution failed:', error);
            showToast('Не удалось разрешить конфликт.');
        } finally {
            button.classList.remove('is-loading');
            keepServer.disabled = false;
            restoreLocal.disabled = false;
            void renderEntries(list, generation);
        }
    };

    keepServer.onclick = () => run(
        'keep-server',
        keepServer,
        'Удалить локальное изменение и оставить данные с сервера?'
    );
    restoreLocal.onclick = () => run(
        'apply-local',
        restoreLocal,
        'Заменить конфликтующие данные локальной версией с этого устройства?'
    );
    actions.append(keepServer, restoreLocal);
    return actions;
}

function createSummaryCard(diagnostics = {}) {
    const card = createElement('section', 'sync-history-summary');
    const pendingCount = Number(diagnostics.dataPendingCount || 0)
        + Number(diagnostics.mediaPendingCount || 0);
    const errorCount = Number(diagnostics.dataErrorCount || 0)
        + Number(diagnostics.mediaErrorCount || 0);
    const quarantinedCount = Number(diagnostics.quarantinedCount || 0);

    const createMetric = (label, value, modifier = '') => {
        const item = createElement('div', `sync-history-summary__metric ${modifier}`.trim());
        item.append(
            createElement('strong', 'sync-history-summary__value', String(value)),
            createElement('span', 'sync-history-summary__label', label)
        );
        return item;
    };

    card.append(
        createMetric('в очереди', pendingCount),
        createMetric('ошибки', errorCount, errorCount ? 'has-error' : ''),
        createMetric('локально', quarantinedCount),
        createMetric('сеть', diagnostics.online === false ? 'нет' : 'есть')
    );
    return card;
}

async function renderEntries(list, generation) {
    const ownerUid = getCurrentAuthUid();
    const entries = await listSyncJournalEntries({ ownerUid, limit: 300 });
    if (
        generation !== renderGeneration
        || window.state?.currentPage !== 'syncHistory'
        || !list.isConnected
    ) {
        return;
    }

    list.replaceChildren();
    if (!entries.length) {
        const empty = createElement('div', 'sync-history-empty');
        empty.append(
            createElement('strong', '', 'История пока пуста'),
            createElement(
                'p',
                '',
                'Здесь появятся сохранённые изменения, загрузки фото и возможные ошибки.'
            )
        );
        list.append(empty);
        return;
    }

    entries.forEach((entry) => {
        const status = getStatusMeta(entry);
        const item = createElement('article', `sync-history-item ${status.className}`);
        const icon = createElement('span', 'sync-history-item__icon');
        icon.innerHTML = entry.kind === 'media'
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h14q.825 0 1.413.588T21 5v14q0 .825-.587 1.413T19 21zm1-4h12l-3.75-5l-3 4L9 13z"/></svg>'
            : '<svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 17h10v-2H7zm0-4h10v-2H7zm0-4h10V7H7zM5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h14q.825 0 1.413.588T21 5v14q0 .825-.587 1.413T19 21z"/></svg>';

        const copy = createElement('div', 'sync-history-item__copy');
        const head = createElement('div', 'sync-history-item__head');
        head.append(
            createElement('strong', 'sync-history-item__title', entry.title),
            createElement('time', 'sync-history-item__time', formatDateTime(entry.updatedAt))
        );
        const statusLine = createElement('div', 'sync-history-item__status', status.label);
        copy.append(head, statusLine);

        if (entry.status === 'quarantined') {
            copy.append(createElement(
                'p',
                'sync-history-item__detail',
                'Автоматически объединить версии не удалось. Выберите нужный вариант.'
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
        }

        item.append(icon, copy);
        if (
            entry.status === 'quarantined'
            && entry.kind === 'data'
            && entry.queueKey
        ) {
            copy.append(createConflictActions(entry, list, generation));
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
                    void renderEntries(list, generation);
                }
            };
            item.append(retry);
        }
        list.append(item);
    });
}

export function teardownSyncHistoryPage() {
    journalUnsubscribe();
    journalUnsubscribe = () => {};
    if (diagnosticsListener) {
        window.removeEventListener('training-diary:sync-diagnostics', diagnosticsListener);
        diagnosticsListener = null;
    }
}

export function renderSyncHistoryPage() {
    teardownSyncHistoryPage();
    const generation = ++renderGeneration;
    const root = document.getElementById('root');
    const page = createElement('main', 'sync-history-page');
    const title = createElement('h2', 'sync-history-title', 'История синхронизации');
    const summaryHost = createElement('div', 'sync-history-summary-host');
    const list = createElement('div', 'sync-history-list');

    const renderSummary = () => {
        summaryHost.replaceChildren(createSummaryCard(window.state?.syncDiagnostics || {}));
    };

    page.append(title, summaryHost, list);
    root.append(page);
    renderSummary();
    void renderEntries(list, generation);

    journalUnsubscribe = subscribeSyncJournal(() => {
        if (window.state?.currentPage === 'syncHistory') {
            void renderEntries(list, generation);
        }
    });
    diagnosticsListener = () => {
        if (window.state?.currentPage === 'syncHistory') renderSummary();
    };
    window.addEventListener('training-diary:sync-diagnostics', diagnosticsListener);
}
