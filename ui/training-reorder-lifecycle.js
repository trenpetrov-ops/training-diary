export const TRAINING_REORDER_SAFETY_TIMEOUT_MS = 15_000;

export function isTrainingReorderDomCurrent({ itemEl, parentEl, handleEl = null } = {}) {
    if (!itemEl || !parentEl) return false;
    if (itemEl.isConnected !== true || parentEl.isConnected !== true) return false;
    if (itemEl.parentElement !== parentEl) return false;
    if (handleEl && handleEl.isConnected !== true) return false;
    return true;
}
