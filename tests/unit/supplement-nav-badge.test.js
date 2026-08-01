import { describe, expect, it } from 'vitest';
import { getTodayPendingSupplementsCount } from '../../nav/bottom-nav.js';

describe('supplement bottom navigation badge', () => {
    const today = '01.08.2026';

    it('counts doses saved in the current text-based table format', () => {
        const plan = {
            data: [{
                date: today,
                doses: {
                    Creatine: { text: '5 г', times: ['09:00'] },
                    Magnesium: { text: '2 капсулы', taken: true }
                }
            }]
        };

        expect(getTodayPendingSupplementsCount(plan, today)).toBe(1);
    });

    it('continues to count legacy dose formats', () => {
        const plan = {
            data: [{
                date: today,
                doses: {
                    Zinc: '25 мг',
                    VitaminD: { dosage: '1 капсула' },
                    Empty: ''
                }
            }]
        };

        expect(getTodayPendingSupplementsCount(plan, today)).toBe(2);
    });

    it('returns zero when all scheduled supplements are taken', () => {
        const plan = {
            data: [{
                date: today,
                doses: {
                    Creatine: { text: '5 г', taken: true },
                    Zinc: { dosage: '25 мг', completed: true }
                }
            }]
        };

        expect(getTodayPendingSupplementsCount(plan, today)).toBe(0);
    });
});
