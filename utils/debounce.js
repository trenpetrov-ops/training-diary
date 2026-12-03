export function debounce(callback, delay) {
    let timeoutId = 0;
    function debounced(...args) {
        const context = this;
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
            timeoutId = 0;
            callback.apply(context, args);
        }, delay);
    }
    debounced.cancel = () => {
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = 0;
    };
    return debounced;
}
