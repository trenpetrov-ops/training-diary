import { describe, expect, it } from 'vitest';
import { prepareSupplementDoseForPaste } from '../../utils/supplement-dose-clipboard.js';

describe('supplement dose clipboard', () => {
    it('pastes a taken dose as planned', () => {
        expect(prepareSupplementDoseForPaste({
            text: '2 capsules',
            taken: true,
            style: { color: '#111827' }
        })).toEqual({
            text: '2 capsules',
            taken: false,
            completed: false,
            style: { color: '#111827' }
        });
    });

    it('also clears the legacy completed flag and keeps legacy text values', () => {
        expect(prepareSupplementDoseForPaste({ dosage: '5 g', completed: true })).toEqual({
            dosage: '5 g',
            completed: false,
            taken: false
        });
        expect(prepareSupplementDoseForPaste('5 g')).toBe('5 g');
    });
});
