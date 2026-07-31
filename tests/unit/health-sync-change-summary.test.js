import { describe, expect, it } from 'vitest';

import { buildDurableMutationChangeSummary } from '../../offline/sync-change-summary.js';

describe('manual health sync change summary', () => {
    it('shows the exact date and manually entered activity values', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/healthDaily/2026-07-31',
            operation: 'set',
            data: {
                restingKcal: 1780,
                activeKcal: 640,
                steps: 8400,
                source: 'manual'
            }
        });

        expect(result).toMatchObject({
            category: 'health',
            sectionTitle: 'Активность',
            dateLabel: '31.07.2026',
            exact: true,
            totalChanges: 4
        });
        expect(result.lines.map((line) => line.title)).toEqual([
            'Активность введена вручную',
            'Базовый расход',
            'Активные калории',
            'Шаги'
        ]);
        expect(result.lines.map((line) => line.detail)).toEqual([
            'За 31.07.2026',
            '1 780 ккал',
            '640 ккал',
            '8 400'
        ]);
    });
});
