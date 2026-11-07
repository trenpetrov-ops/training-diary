import {
    getActionHistoryView,
    hydrateActionHistoryFromServer,
    redoLatestActionHistoryEntry,
    subscribeActionHistoryView,
    undoLatestActionHistoryEntry
} from '../offline/action-history-service.js';

let createElement;
let showToast;
let getContext;
let updateControls;
let unsubscribe = () => {};
let renderGeneration = 0;
let refreshTimer = 0;
let transitionInFlight = false;

export function configureActionHistoryPage(api = {}) {
    ({ createElement, showToast, getContext, updateControls } = api);
}

function formatActionDateTime(timestamp) {
    const value = Number(timestamp) || 0;
    if (!value) return 'Время не указано';
    return new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    }).format(new Date(value));
}

function getExecutionStatus(entry) {
    if (entry.transition === 'undo') {
        return { label: 'Отмена в очереди', className: 'is-pending' };
    }
    if (entry.transition === 'redo') {
        return { label: 'Возврат в очереди', className: 'is-pending' };
    }
    if (entry.state === 'undone') {
        return { label: 'Отменено', className: 'is-undone' };
    }
    if (entry.state === 'undo-error') {
        return { label: 'Ошибка отмены', className: 'is-error' };
    }
    return { label: 'Выполнено', className: 'is-done' };
}

function getSyncStatus(entry) {
    if (entry.syncState === 'error') {
        return { label: 'Ошибка синхронизации', className: 'is-error' };
    }
    if (entry.syncState === 'pending') {
        return { label: 'Ожидает синхронизации', className: 'is-pending' };
    }
    return { label: 'Синхронизировано', className: 'is-synced' };
}

function createStatusBadge(status, extraClass = '') {
    return createElement(
        'span',
        `action-history-card__status ${status.className} ${extraClass}`.trim(),
        status.label
    );
}

function createActionCard(entry) {
    const card = createElement('article', `action-history-card state-${entry.state}`);
    const heading = createElement('div', 'action-history-card__heading');
    const section = createElement('span', 'action-history-card__section', entry.sectionTitle);
    const time = createElement(
        'time',
        'action-history-card__time',
        formatActionDateTime(entry.createdAt)
    );
    time.dateTime = new Date(Number(entry.createdAt) || Date.now()).toISOString();
    heading.append(section, time);

    const title = createElement('h3', 'action-history-card__title', entry.title);
    card.append(heading, title);
    if (entry.detail) {
        card.append(createElement('p', 'action-history-card__detail', entry.detail));
    }

    if (Array.isArray(entry.changes) && entry.changes.length > 1) {
        const changes = createElement('div', 'action-history-card__changes');
        entry.changes.forEach((change) => {
            const row = createElement('div', 'action-history-card__change');
            row.append(createElement('strong', '', change.title));
            if (change.detail) row.append(createElement('span', '', change.detail));
            changes.append(row);
        });
        card.append(changes);
    }

    const statuses = createElement('div', 'action-history-card__statuses');
    statuses.append(
        createStatusBadge(getExecutionStatus(entry)),
        createStatusBadge(getSyncStatus(entry), 'sync-status')
    );
    if (!entry.undoable) {
        statuses.append(createElement(
            'span',
            'action-history-card__status is-unavailable',
            'Отмена недоступна'
        ));
    }
    card.append(statuses);

    if (entry.state === 'undo-error') {
        const error = createElement('div', 'action-history-card__error');
        error.append(createElement(
            'strong',
            '',
            entry.errorMessage || 'Не удалось безопасно отменить изменение.'
        ));
        if (entry.diagnosticCode) {
            error.append(createElement(
                'code',
                '',
                `Код: ${entry.diagnosticCode}`
            ));
        }
        card.append(error);
    }
    return card;
}

async function renderEntries(list, generation) {
    const context = getContext?.() || {};
    const view = await getActionHistoryView(context);
    if (generation !== renderGeneration || !list.isConnected) return;
    updateControls?.({
        ...view.controls,
        busy: transitionInFlight
    });
    list.replaceChildren();
    if (!view.entries.length) {
        const empty = createElement('div', 'action-history-empty');
        empty.append(
            createElement('strong', '', 'История пока пуста'),
            createElement(
                'p',
                '',
                'Здесь появятся последние 50 изменений тренировок, питания, БАДов, отчётов и профиля.'
            )
        );
        list.append(empty);
        return;
    }
    view.entries.forEach((entry) => list.append(createActionCard(entry)));
}

function scheduleRefresh(list, generation, delayMs = 80) {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
        refreshTimer = 0;
        void renderEntries(list, generation).catch((error) => {
            console.error('[action-history] render failed:', error);
        });
    }, Math.max(0, Number(delayMs) || 0));
}

export function teardownActionHistoryPage() {
    unsubscribe();
    unsubscribe = () => {};
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = 0;
    renderGeneration += 1;
    updateControls?.({ canUndo: false, canRedo: false, busy: false });
}

export function renderActionHistoryPage() {
    teardownActionHistoryPage();
    const generation = ++renderGeneration;
    const root = document.getElementById('root');
    const page = createElement('main', 'action-history-page');
    const intro = createElement('div', 'action-history-intro');
    intro.append(
        createElement('h2', 'action-history-title', 'История действий'),
        createElement(
            'p',
            'action-history-subtitle',
            'Изменения сохраняются на устройстве, синхронизируются с аккаунтом и могут быть безопасно отменены.'
        )
    );
    const list = createElement('div', 'action-history-list');
    page.append(intro, list);
    root.append(page);

    updateControls?.({ canUndo: false, canRedo: false, busy: transitionInFlight });
    void renderEntries(list, generation).catch((error) => {
        console.error('[action-history] initial render failed:', error);
        list.replaceChildren(createElement(
            'div',
            'action-history-empty is-error',
            'Не удалось открыть историю. Записи не удалены.'
        ));
    });
    unsubscribe = subscribeActionHistoryView(() => scheduleRefresh(list, generation));

    const context = getContext?.() || {};
    void hydrateActionHistoryFromServer(context).then(() => {
        scheduleRefresh(list, generation, 0);
    });
}

async function performTransition(direction) {
    if (transitionInFlight) return false;
    transitionInFlight = true;
    updateControls?.({ busy: true });
    try {
        const context = getContext?.() || {};
        const result = direction === 'redo'
            ? await redoLatestActionHistoryEntry(context)
            : await undoLatestActionHistoryEntry(context);
        if (result?.skipped === 'empty') return false;
        showToast?.(direction === 'redo'
            ? 'Действие возвращено или поставлено в очередь'
            : 'Отмена выполнена или поставлена в очередь');
        return true;
    } catch (error) {
        console.error(`[action-history] ${direction} failed:`, error);
        const diagnostic = error?.diagnosticCode ? ` Код: ${error.diagnosticCode}` : '';
        showToast?.(`${error?.message || 'Не удалось изменить действие.'}${diagnostic}`);
        return false;
    } finally {
        transitionInFlight = false;
        window.dispatchEvent(new CustomEvent('training-diary:action-history-refresh'));
    }
}

export function undoLatestAction() {
    return performTransition('undo');
}

export function redoLatestAction() {
    return performTransition('redo');
}
