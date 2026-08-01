import { describe, expect, it } from 'vitest';
import {
    findMatchingPlannedJournalRecordIds,
    journalRecordsReferToSameTraining
} from '../../offline/repositories/journal-repository.js';

describe('journal training identity', () => {
    const completed = {
        id: 'completed-chest',
        date: '02.08.2026',
        isPlanned: false,
        cycleId: 'cycle-1',
        cycleName: 'Силовой цикл',
        programId: 'program-chest',
        programName: 'Грудь'
    };

    it('matches the same program in the same cycle', () => {
        expect(journalRecordsReferToSameTraining(completed, {
            cycleId: 'cycle-1',
            programId: 'program-chest',
            programName: 'Другое отображаемое название'
        })).toBe(true);
    });

    it('uses normalized names for legacy records without ids', () => {
        expect(journalRecordsReferToSameTraining(
            { programName: '  ГРУДЬ ', cycleName: ' Силовой   цикл ' },
            { programName: 'грудь', category: 'силовой цикл' }
        )).toBe(true);
    });

    it('does not match the same program from another cycle', () => {
        expect(journalRecordsReferToSameTraining(completed, {
            cycleId: 'cycle-2',
            programId: 'program-chest',
            programName: 'Грудь'
        })).toBe(false);
    });

    it('selects only matching planned records on the destination date', () => {
        const records = [
            completed,
            {
                id: 'planned-chest',
                date: '01.08.2026',
                isPlanned: true,
                cycleId: 'cycle-1',
                programId: 'program-chest',
                programName: 'Грудь'
            },
            {
                id: 'planned-back',
                date: '01.08.2026',
                isPlanned: true,
                cycleId: 'cycle-1',
                programId: 'program-back',
                programName: 'Спина'
            },
            {
                id: 'completed-chest-on-target',
                date: '01.08.2026',
                isPlanned: false,
                cycleId: 'cycle-1',
                programId: 'program-chest',
                programName: 'Грудь'
            },
            {
                id: 'planned-chest-other-day',
                date: '03.08.2026',
                isPlanned: true,
                cycleId: 'cycle-1',
                programId: 'program-chest',
                programName: 'Грудь'
            }
        ];

        expect(findMatchingPlannedJournalRecordIds(records, completed, '01.08.2026'))
            .toEqual(['planned-chest']);
    });
});
