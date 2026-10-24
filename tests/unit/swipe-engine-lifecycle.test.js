import { afterEach, describe, expect, it } from 'vitest';
import { attachSwipeRow } from '../../swipe-engine.js';
import {
    cancelTransientGestures,
    getActiveTransientGestureCount
} from '../../ui/transient-gesture-registry.js';

function createClassList() {
    const values = new Set();
    return {
        add: (...names) => names.forEach((name) => values.add(name)),
        remove: (...names) => names.forEach((name) => values.delete(name)),
        contains: (name) => values.has(name)
    };
}

function createFakeElement() {
    const element = new EventTarget();
    element.classList = createClassList();
    element.style = {};
    element.closest = () => null;
    element.querySelector = () => null;
    element.setPointerCapture = () => {};
    element.hasPointerCapture = () => true;
    element.releasePointerCapture = () => {};
    return element;
}

function dispatchPointer(target, type, values) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.entries(values).forEach(([key, value]) => {
        Object.defineProperty(event, key, { configurable: true, value });
    });
    target.dispatchEvent(event);
}

afterEach(() => {
    cancelTransientGestures('test-cleanup');
    delete globalThis.document;
});

describe('swipe lifecycle recovery', () => {
    it('releases the global touch scroll blocker when the app interrupts a swipe', () => {
        const documentTarget = new EventTarget();
        documentTarget.querySelectorAll = () => [];
        globalThis.document = documentTarget;
        const item = createFakeElement();
        const content = createFakeElement();

        attachSwipeRow({
            swipeRoot: item,
            contentEl: content,
            maxSwipe: 120,
            addDocumentClickOutside: false
        });

        dispatchPointer(content, 'pointerdown', {
            pointerId: 1,
            pointerType: 'touch',
            button: 0,
            clientX: 180,
            clientY: 100
        });
        dispatchPointer(content, 'pointermove', {
            pointerId: 1,
            pointerType: 'touch',
            clientX: 110,
            clientY: 103
        });

        const blockedMove = new Event('touchmove', { bubbles: true, cancelable: true });
        documentTarget.dispatchEvent(blockedMove);
        expect(blockedMove.defaultPrevented).toBe(true);
        expect(getActiveTransientGestureCount()).toBe(1);

        cancelTransientGestures('background');

        const releasedMove = new Event('touchmove', { bubbles: true, cancelable: true });
        documentTarget.dispatchEvent(releasedMove);
        expect(releasedMove.defaultPrevented).toBe(false);
        expect(getActiveTransientGestureCount()).toBe(0);
    });
});
