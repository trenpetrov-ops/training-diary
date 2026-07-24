import { describe, expect, it } from 'vitest';
import {
    applySupplementDoseEditsOverlay,
    resolveLatestSupplementStructurePlan
} from '../../offline/repositories/supplements-repository.js';

function timestamp(milliseconds) {
    return { toMillis: () => milliseconds };
}

describe('supplement multi-device merge', () => {
    it('selects the newest server-confirmed dose writer', () => {
        const plan = {
            supplements: [{ name: 'Magnesium' }],
            data: [{ date: '24.07.2026', doses: { Magnesium: '100' } }],
            doseMerges: []
        };
        const merged = applySupplementDoseEditsOverlay(plan, {
            d_24072026: {
                cells: {
                    s_4d61676e657369756d: {
                        writers: {
                            first: {
                                value: '200',
                                clientUpdatedAt: 1000,
                                updatedAt: timestamp(1000)
                            },
                            second: {
                                value: '300',
                                clientUpdatedAt: 2000,
                                updatedAt: timestamp(2000)
                            }
                        }
                    }
                }
            }
        });

        expect(merged.data[0].doses.Magnesium).toBe('300');
    });

    it('selects the latest structural snapshot across devices', () => {
        const fallback = { supplements: [], data: [], doseMerges: [] };
        const resolved = resolveLatestSupplementStructurePlan(fallback, [
            {
                id: 'device-a',
                kind: 'structure-v2',
                plan: { supplements: [{ name: 'A' }], data: [], doseMerges: [] },
                updatedAt: timestamp(1000)
            },
            {
                id: 'device-b',
                kind: 'structure-v2',
                plan: { supplements: [{ name: 'B' }], data: [], doseMerges: [] },
                updatedAt: timestamp(2000)
            }
        ]);

        expect(resolved.supplements[0].name).toBe('B');
    });
});
