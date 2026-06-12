const STYLE_ID = 'plus-check-animation-style';
const SELECTOR = '.food-add-btn:not(.meal-search-add-btn)';
const ANIMATING_SELECTOR = '.food-add-btn.plus-check-animating:not(.meal-search-add-btn)';

function ensurePlusCheckAnimationStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
        ${ANIMATING_SELECTOR} {
            position: relative;
            overflow: hidden;
        }

        ${ANIMATING_SELECTOR} .plus-check-svg {
            width: 17px;
            height: 17px;
            display: block;
            overflow: visible;
        }

        ${ANIMATING_SELECTOR} .plus-check-line,
        ${ANIMATING_SELECTOR} .plus-check-mark {
            fill: none;
            stroke: currentColor;
            stroke-linecap: round;
            stroke-linejoin: round;
            vector-effect: non-scaling-stroke;
        }

        ${ANIMATING_SELECTOR} .plus-check-line {
            stroke-width: 2;
            stroke-dasharray: 16;
            stroke-dashoffset: 0;
            opacity: 1;
            transform-origin: 12px 12px;
            transition:
                stroke-dashoffset 170ms cubic-bezier(.4, 0, .2, 1),
                opacity 130ms ease,
                transform 170ms cubic-bezier(.4, 0, .2, 1);
        }

        ${ANIMATING_SELECTOR} .plus-check-mark {
            stroke-width: 2.3;
            stroke-dasharray: 22;
            stroke-dashoffset: 22;
            opacity: 0;
            transform-origin: 12px 12px;
            transform: scale(.92);
            transition:
                stroke-dashoffset 260ms 125ms cubic-bezier(.22, 1, .36, 1),
                opacity 80ms 125ms ease,
                transform 260ms 125ms cubic-bezier(.22, 1, .36, 1);
        }

        ${ANIMATING_SELECTOR}.is-checked .plus-check-line {
            stroke-dashoffset: 16;
            opacity: 0;
            transform: scale(.82) rotate(45deg);
        }

        ${ANIMATING_SELECTOR}.is-checked .plus-check-mark {
            stroke-dashoffset: 0;
            opacity: 1;
            transform: scale(1);
        }
    `;
    document.head.appendChild(style);
}

function setPlusCheckIcon(button) {
    button.classList.remove('is-checked');
    button.classList.add('plus-check-animating');
    button.setAttribute('aria-pressed', 'true');
    button.innerHTML = `
        <svg class="plus-check-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
            <path class="plus-check-line plus-check-line-v" d="M12 4v16"></path>
            <path class="plus-check-line plus-check-line-h" d="M4 12h16"></path>
            <path class="plus-check-mark" d="M5.5 12.5l4.2 4.2L18.8 7.6"></path>
        </svg>
    `;

    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            button.classList.add('is-checked');
        });
    });
}

document.addEventListener('click', (event) => {
    const button = event.target?.closest?.(SELECTOR);
    if (!button || button.disabled || button.classList.contains('plus-check-animating')) return;

    ensurePlusCheckAnimationStyles();
    setPlusCheckIcon(button);
}, true);
