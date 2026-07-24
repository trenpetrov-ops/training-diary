const defaultHandlers = Object.freeze({
    cleanupTransientUi: () => {},
    handleBottomNavAttempt: () => false,
    isTableViewActive: () => false,
    preservePendingTableChanges: (plan) => plan,
    shouldBlockPageNavigation: () => false
});

let handlers = { ...defaultHandlers };

export function registerSupplementPageBridge(nextHandlers = {}) {
    handlers = {
        ...handlers,
        ...nextHandlers
    };
}

export function cleanupSupplementTransientUi() {
    handlers.cleanupTransientUi();
}

export function handleSupplementTableBottomNavAttempt() {
    return Boolean(handlers.handleBottomNavAttempt());
}

export function isSupplementsTableViewActive() {
    return Boolean(handlers.isTableViewActive());
}

export function preservePendingSupplementTableChanges(plan) {
    return handlers.preservePendingTableChanges(plan);
}

export function shouldBlockSupplementTablePageNavigation() {
    return Boolean(handlers.shouldBlockPageNavigation());
}
