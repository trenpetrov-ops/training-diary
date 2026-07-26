(async function lockOrientationWithFallback() {
    try {
        if (screen.orientation?.lock) {
            await screen.orientation.lock('portrait');
        }
    } catch (_) {
        // iOS does not expose orientation locking to the web view.
    }

    const overlayId = 'rotate-overlay';
    let overlay = document.getElementById(overlayId);
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = overlayId;

        const box = document.createElement('div');
        box.className = 'rotate-box';

        const icon = document.createElement('div');
        icon.className = 'rotate-icon';
        icon.textContent = '📱↩️';

        const text = document.createElement('div');
        text.className = 'rotate-text';
        text.textContent = 'Пожалуйста, поверните устройство вертикально';

        box.append(icon, text);
        overlay.append(box);
        document.body.append(overlay);
    }

    const scrollLockSources = window.__TD_SCROLL_LOCK_SOURCES__ || new Set();
    window.__TD_SCROLL_LOCK_SOURCES__ = scrollLockSources;
    const unlockedStyles = {
        htmlOverflow: document.documentElement.style.overflow,
        bodyOverscrollBehavior: document.body.style.overscrollBehavior,
        bodyTouchAction: document.body.style.touchAction
    };

    window.__TD_SET_SCROLL_LOCK__ = function setScrollLocked(source, locked) {
        const key = String(source || 'unknown');
        if (locked) scrollLockSources.add(key);
        else scrollLockSources.delete(key);

        const shouldLock = scrollLockSources.size > 0;
        const shouldBlockTouches = scrollLockSources.has('orientation');
        document.documentElement.style.overflow = shouldLock ? 'hidden' : unlockedStyles.htmlOverflow;
        document.body.style.overscrollBehavior = shouldLock ? 'none' : unlockedStyles.bodyOverscrollBehavior;
        document.body.style.touchAction = shouldBlockTouches ? 'none' : unlockedStyles.bodyTouchAction;
        document.documentElement.classList.toggle('app-scroll-locked', shouldLock);
    };

    function updateOverlay() {
        const isLandscape = window.matchMedia('(orientation: landscape)').matches;
        overlay.style.display = isLandscape ? 'flex' : 'none';
        window.__TD_SET_SCROLL_LOCK__('orientation', isLandscape);
    }

    updateOverlay();
    window.addEventListener('orientationchange', updateOverlay);
    window.addEventListener('resize', updateOverlay);
})();

window.__TD_STARTUP_BOOT_TS__ = performance.now();
try {
    performance.mark('td-startup:index-before-module');
} catch (_) {
    // Performance marks are optional on older web views.
}

void import('./script.js');
