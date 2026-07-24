const EAN_L_PATTERNS = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G_PATTERNS = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R_PATTERNS = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN_13_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function normalizeMealBarcode(value) {
    return String(value || '').replace(/\D+/g, '').slice(0, 32);
}

export function getGlobalBarcodeCatalogId(barcode) {
    const safe = normalizeMealBarcode(barcode);
    return safe ? `barcode_${safe}` : '';
}

function buildMealBarcodeBits(barcode) {
    let safe = normalizeMealBarcode(barcode);
    if (safe.length === 12) safe = `0${safe}`;

    if (safe.length === 13) {
        const parity = EAN_13_PARITY[Number(safe[0])] || EAN_13_PARITY[0];
        const left = safe.slice(1, 7).split('').map((digit, index) => (
            parity[index] === 'G' ? EAN_G_PATTERNS[Number(digit)] : EAN_L_PATTERNS[Number(digit)]
        )).join('');
        const right = safe.slice(7).split('').map(digit => EAN_R_PATTERNS[Number(digit)]).join('');
        return { bits: `101${left}01010${right}101`, guards: [[0, 2], [45, 49], [92, 94]] };
    }

    if (safe.length === 8) {
        const left = safe.slice(0, 4).split('').map(digit => EAN_L_PATTERNS[Number(digit)]).join('');
        const right = safe.slice(4).split('').map(digit => EAN_R_PATTERNS[Number(digit)]).join('');
        return { bits: `101${left}01010${right}101`, guards: [[0, 2], [31, 35], [64, 66]] };
    }

    const payload = safe.split('').map((digit, index) => {
        const pattern = EAN_L_PATTERNS[Number(digit)] || EAN_L_PATTERNS[0];
        return `${index ? '0' : ''}${pattern}`;
    }).join('');
    const bits = `101${payload}101`;
    return { bits, guards: [[0, 2], [Math.max(0, bits.length - 3), bits.length - 1]] };
}

function formatMealBarcodeDigits(barcode) {
    const safe = normalizeMealBarcode(barcode);
    if (safe.length === 13) return `${safe[0]}  ${safe.slice(1, 7)}  ${safe.slice(7)}`;
    if (safe.length === 12) return `${safe.slice(0, 1)}  ${safe.slice(1, 6)}  ${safe.slice(6, 11)}  ${safe.slice(11)}`;
    if (safe.length === 8) return `${safe.slice(0, 4)}  ${safe.slice(4)}`;
    return safe.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function buildMealBarcodeSummaryMarkup(barcode) {
    const safe = normalizeMealBarcode(barcode);
    if (!safe) return '';
    const { bits, guards } = buildMealBarcodeBits(safe);
    const offsetX = 8;
    const viewWidth = bits.length + (offsetX * 2);
    const isGuard = (index) => guards.some(([from, to]) => index >= from && index <= to);
    const bars = bits.split('').map((bit, index) => {
        if (bit !== '1') return '';
        const height = isGuard(index) ? 55 : 47;
        return `<rect x="${offsetX + index}" y="3" width="1" height="${height}" rx="0.15"></rect>`;
    }).join('');

    return `
        <div class="meal-barcode-summary">
            <svg class="meal-barcode-summary__svg" viewBox="0 0 ${viewWidth} 76" role="img" aria-label="Штрихкод ${safe}" preserveAspectRatio="xMidYMid meet">
                <g class="meal-barcode-summary__bars">${bars}</g>
                <text class="meal-barcode-summary__number" x="${viewWidth / 2}" y="72" text-anchor="middle">${formatMealBarcodeDigits(safe)}</text>
            </svg>
        </div>
    `;
}
