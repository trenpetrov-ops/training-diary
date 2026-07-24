export function debounce(callback, delay) {
    let timeoutId;
    return function debounced(...args) {
        const context = this;
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => callback.apply(context, args), delay);
    };
}
