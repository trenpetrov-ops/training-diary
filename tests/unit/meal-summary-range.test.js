import { describe, expect, it } from 'vitest';
import {
    MEAL_SUMMARY_RANGE_FILTERS,
    formatMealSummaryRangeLabel,
    getMealSummaryFooterRange,
    getMealSummaryRangeAnchor,
    getMealSummaryRangeDates,
    getMealSummaryRangeMonthKeys
} from '../../pages/meal/summary-range.js';

describe('meal summary footer ranges', () => {
    it('uses the selected day as an anchor only inside the visible month', () => {
        const month = new Date(2026, 6, 1);
        expect(getMealSummaryRangeAnchor(month, '2026-07-18', '2026-07-27')).toBe('2026-07-18');
        expect(getMealSummaryRangeAnchor(month, '2026-06-18', '2026-07-27')).toBe('2026-07-27');
        expect(getMealSummaryRangeAnchor(month, '2026-06-18', '2026-08-02')).toBe('2026-07-31');
    });

    it('builds inclusive seven and fourteen day ranges across month boundaries', () => {
        const visibleMonth = new Date(2026, 6, 1);
        expect(getMealSummaryFooterRange({
            filter: MEAL_SUMMARY_RANGE_FILTERS.SEVEN_DAYS,
            visibleMonth,
            anchorDate: '2026-07-03'
        })).toEqual({ start: '2026-06-27', end: '2026-07-03' });
        expect(getMealSummaryFooterRange({
            filter: MEAL_SUMMARY_RANGE_FILTERS.FOURTEEN_DAYS,
            visibleMonth,
            anchorDate: '2026-07-03'
        })).toEqual({ start: '2026-06-20', end: '2026-07-03' });
    });

    it('normalizes a custom range selected in reverse order', () => {
        expect(getMealSummaryFooterRange({
            filter: MEAL_SUMMARY_RANGE_FILTERS.CUSTOM,
            visibleMonth: new Date(2026, 6, 1),
            customStart: '2026-08-04',
            customEnd: '2026-07-29'
        })).toEqual({ start: '2026-07-29', end: '2026-08-04' });
    });

    it('lists every date and affected month exactly once', () => {
        expect(getMealSummaryRangeDates('2026-06-29', '2026-07-02')).toEqual([
            '2026-06-29',
            '2026-06-30',
            '2026-07-01',
            '2026-07-02'
        ]);
        expect(getMealSummaryRangeMonthKeys('2026-06-29', '2026-08-02')).toEqual([
            '2026-06',
            '2026-07',
            '2026-08'
        ]);
    });

    it('formats compact custom period labels', () => {
        expect(formatMealSummaryRangeLabel('2026-07-01', '2026-07-14')).toBe('01.07 — 14.07');
        expect(formatMealSummaryRangeLabel('2026-12-30', '2027-01-02')).toBe('30.12.26 — 02.01.27');
    });
});
