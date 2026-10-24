const activeGestureCleanups = new Set();

export function registerTransientGestureCleanup(cleanup) {
    if (typeof cleanup !== 'function') return () => {};

    activeGestureCleanups.add(cleanup);
    let registered = true;
    return () => {
        if (!registered) return;
        registered = false;
        activeGestureCleanups.delete(cleanup);
    };
}

export function cancelTransientGestures(reason = 'cancelled') {
    const cleanups = Array.from(activeGestureCleanups);
    activeGestureCleanups.clear();

    cleanups.forEach((cleanup) => {
        try {
            cleanup(reason);
        } catch (error) {
            console.warn('[transient-gesture] cleanup failed:', error);
        }
    });

    return cleanups.length;
}

export function getActiveTransientGestureCount() {
    return activeGestureCleanups.size;
}
