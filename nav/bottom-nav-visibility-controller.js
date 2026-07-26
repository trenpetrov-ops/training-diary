const blockers = new Map();
const SUPPRESS_FADE_MS = 90;

let policyVisible = false;
let suppressCommitTimer = 0;

function getTimerApi() {
    return typeof window !== 'undefined' ? window : globalThis;
}

function getElements() {
    if (typeof document === 'undefined') return {};
    return {
        nav: document.querySelector('.navigation'),
        backdrop: document.querySelector('.navigation-fon')
    };
}

function clearSuppressTimer() {
    if (!suppressCommitTimer) return;
    getTimerApi().clearTimeout(suppressCommitTimer);
    suppressCommitTimer = 0;
}

function clearSuppressedClasses(nav, backdrop) {
    clearSuppressTimer();
    nav?.classList.remove(
        'navigation--suppressed',
        'navigation--suppressed-enter',
        'navigation--suppressed-fade-only'
    );
    backdrop?.classList.remove(
        'navigation-fon--suppressed',
        'navigation-fon--suppressed-enter',
        'navigation-fon--suppressed-fade-only'
    );
}

function commitSuppressedClasses(nav, backdrop) {
    nav?.classList.add('navigation--suppressed-enter', 'navigation--suppressed');
    backdrop?.classList.add('navigation-fon--suppressed-enter', 'navigation-fon--suppressed');
    nav?.classList.remove('navigation--suppressed-fade-only');
    backdrop?.classList.remove('navigation-fon--suppressed-fade-only');
}

function applyBottomNavVisibility() {
    const { nav, backdrop } = getElements();
    if (!nav && !backdrop) return getBottomNavVisibilitySnapshot();

    if (!policyVisible) {
        clearSuppressedClasses(nav, backdrop);
        if (nav) nav.style.display = 'none';
        if (backdrop) backdrop.style.display = 'none';
        return getBottomNavVisibilitySnapshot();
    }

    if (nav) nav.style.display = 'flex';
    if (backdrop) backdrop.style.display = '';

    if (blockers.size === 0) {
        clearSuppressedClasses(nav, backdrop);
        return getBottomNavVisibilitySnapshot();
    }

    const shouldAnimate = Array.from(blockers.values()).some((entry) => entry.animate === true);
    const alreadySuppressed = nav?.classList.contains('navigation--suppressed')
        || nav?.classList.contains('navigation--suppressed-fade-only');
    if (alreadySuppressed) return getBottomNavVisibilitySnapshot();

    clearSuppressTimer();
    if (!shouldAnimate) {
        commitSuppressedClasses(nav, backdrop);
        return getBottomNavVisibilitySnapshot();
    }

    nav?.classList.add('navigation--suppressed-fade-only');
    backdrop?.classList.add('navigation-fon--suppressed-fade-only');
    suppressCommitTimer = getTimerApi().setTimeout(() => {
        suppressCommitTimer = 0;
        if (policyVisible && blockers.size > 0) {
            commitSuppressedClasses(nav, backdrop);
        }
    }, SUPPRESS_FADE_MS);
    return getBottomNavVisibilitySnapshot();
}

export function setBottomNavPolicyVisible(visible) {
    policyVisible = Boolean(visible);
    return applyBottomNavVisibility();
}

export function setBottomNavBlocker(reason, blocked, options = {}) {
    const normalizedReason = String(reason || '').trim();
    if (!normalizedReason) return getBottomNavVisibilitySnapshot();
    if (blocked) {
        blockers.set(normalizedReason, {
            animate: options.animate === true,
            createdAt: Date.now()
        });
    } else {
        blockers.delete(normalizedReason);
    }
    return applyBottomNavVisibility();
}

export function releaseBottomNavBlocker(reason) {
    return setBottomNavBlocker(reason, false);
}

export function refreshBottomNavVisibility() {
    return applyBottomNavVisibility();
}

export function getBottomNavVisibilitySnapshot() {
    return {
        policyVisible,
        blockers: Array.from(blockers.keys()),
        visible: policyVisible && blockers.size === 0
    };
}

export function resetBottomNavVisibilityForTests() {
    blockers.clear();
    policyVisible = false;
    clearSuppressTimer();
}
