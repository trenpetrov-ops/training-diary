import { describe, expect, it } from 'vitest';

import { buildDurableMutationChangeSummary } from '../../offline/sync-change-summary.js';

function mealRecord(data, baseData = {}, overrides = {}) {
    return {
        path: 'artifacts/app/users/user/cycles/cycle/meals/2026-07-27',
        operation: 'set',
        data,
        baseSnapshot: {
            captured: true,
            exists: true,
            data: baseData
        },
        ...overrides
    };
}

describe('sync change summary', () => {
    it('describes an added product with its meal, amount and date', () => {
        const result = buildDurableMutationChangeSummary(mealRecord({
            meal2: [{
                id: 'chicken-1',
                foodId: 'chicken',
                name: 'Куриная грудка',
                grams: 70,
                baseUnit: 'г'
            }]
        }));

        expect(result).toMatchObject({
            category: 'meal',
            dateLabel: '27.07.2026',
            exact: true,
            totalChanges: 1
        });
        expect(result.lines).toEqual([{
            title: 'Добавлено «Куриная грудка»',
            detail: 'Приём 2 · 70 г'
        }]);
    });

    it('shows the previous and new product amount', () => {
        const before = {
            id: 'chicken-1',
            foodId: 'chicken',
            name: 'Куриная грудка',
            grams: 50,
            baseUnit: 'г'
        };
        const result = buildDurableMutationChangeSummary(mealRecord(
            { meal1: [{ ...before, grams: 70 }] },
            { meal1: [before] }
        ));

        expect(result.lines).toEqual([{
            title: 'Изменено количество «Куриная грудка»',
            detail: 'Приём 1 · 50 г → 70 г'
        }]);
    });

    it('describes moving a product to another meal', () => {
        const chicken = {
            id: 'chicken-1',
            foodId: 'chicken',
            name: 'Куриная грудка',
            grams: 70,
            baseUnit: 'г'
        };
        const result = buildDurableMutationChangeSummary(mealRecord(
            { meal2: [chicken] },
            { meal1: [chicken] }
        ));

        expect(result.lines).toEqual([{
            title: 'Перенесено «Куриная грудка»',
            detail: 'Приём 1 → Приём 2 · 70 г'
        }]);
    });

    it('does not claim an addition when the original snapshot is unavailable', () => {
        const result = buildDurableMutationChangeSummary(mealRecord(
            {
                meal2: [{
                    id: 'rice-1',
                    name: 'Рис',
                    grams: 50,
                    baseUnit: 'г'
                }]
            },
            {},
            {
                baseSnapshot: {
                    captured: false,
                    exists: false,
                    data: null
                }
            }
        ));

        expect(result.exact).toBe(false);
        expect(result.lines[0]).toEqual({
            title: 'Сохранено «Рис»',
            detail: 'Приём 2 · 50 г'
        });
    });

    it('describes a supplement marked as taken without exposing the cycle document', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle-1',
            operation: 'update',
            data: {
                'supplementIntake.d_27072026.i_magnesium': {
                    taken: true,
                    updatedAt: 1000
                }
            },
            changeContext: {
                category: 'supplements',
                events: [{
                    key: 'intake:27.07.2026:magnesium',
                    type: 'intake',
                    dateStr: '27.07.2026',
                    supplementName: 'Магний',
                    supplementId: 'magnesium',
                    taken: true
                }]
            }
        });

        expect(result).toMatchObject({
            category: 'supplements',
            sectionTitle: 'БАДы',
            compactTitle: 'Принят «Магний»',
            compactDetail: 'Дата: 27.07.2026',
            dateLabel: '27.07.2026',
            exact: true,
            totalChanges: 1
        });
        expect(result.lines).toEqual([{
            title: 'Принят «Магний»',
            detail: 'Дата: 27.07.2026'
        }]);
    });

    it('describes cancelling supplement intake', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle-1',
            operation: 'update',
            data: {},
            changeContext: {
                category: 'supplements',
                events: [{
                    type: 'intake',
                    dateStr: '2026-07-27',
                    supplementName: 'Омега-3',
                    taken: false
                }]
            }
        });

        expect(result.compactTitle).toBe('Отменён приём «Омега-3»');
        expect(result.lines[0]).toEqual({
            title: 'Отменён приём «Омега-3»',
            detail: 'Дата: 27.07.2026'
        });
    });

    it('lists exact supplement dose changes', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle-1/supplements/d_27072026',
            operation: 'set',
            data: {
                kind: 'dose-day-v2',
                dateStr: '27.07.2026'
            },
            changeContext: {
                category: 'supplements',
                events: [{
                    type: 'dose',
                    dateStr: '27.07.2026',
                    supplementName: 'Витамин D',
                    value: '2000 МЕ'
                }]
            }
        });

        expect(result.compactTitle).toBe('Изменена дозировка «Витамин D»');
        expect(result.lines[0]).toEqual({
            title: 'Изменена дозировка «Витамин D»',
            detail: '27.07.2026 · 2000 МЕ'
        });
    });

    it('restores details for an older supplement intake queue record', () => {
        const supplementIdHex = Array.from(new TextEncoder().encode('magnesium'))
            .map((byte) => byte.toString(16).padStart(2, '0'))
            .join('');
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle-1',
            operation: 'update',
            data: {
                [`supplementIntake.d_27072026.i_${supplementIdHex}`]: {
                    taken: true,
                    updatedAt: 1000
                }
            },
            baseSnapshot: {
                captured: true,
                exists: true,
                data: {
                    supplementPlan: {
                        supplements: [{
                            id: 'magnesium',
                            name: 'Магний'
                        }]
                    }
                }
            }
        });

        expect(result.compactTitle).toBe('Принят «Магний»');
        expect(result.lines[0].detail).toBe('Дата: 27.07.2026');
    });

    it('describes a planned training with its name and date', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/journal/record-1',
            operation: 'set',
            data: {
                date: '28.07.2026',
                cycleName: 'Массонабор',
                programName: 'Ноги',
                isPlanned: true
            },
            baseSnapshot: { captured: true, exists: false, data: null }
        });

        expect(result).toMatchObject({
            category: 'journal',
            sectionTitle: 'Журнал',
            compactTitle: 'Запланирована тренировка «Ноги»',
            compactDetail: 'Дата: 28.07.2026 · Цикл: Массонабор',
            dateLabel: '28.07.2026'
        });
    });

    it('describes a completed training stored as a batch', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/journal/planned-1',
            operation: 'batch',
            actions: [{
                operation: 'delete',
                path: 'artifacts/app/users/user/journal/planned-1'
            }, {
                operation: 'set',
                path: 'artifacts/app/users/user/journal/completed-1',
                data: {
                    date: '29.07.2026',
                    cycleName: 'Силовой цикл',
                    programName: 'Спина',
                    isPlanned: false
                }
            }]
        });

        expect(result.compactTitle).toBe('Завершена тренировка «Спина»');
        expect(result.lines[0].detail).toBe('Дата: 29.07.2026 · Цикл: Силовой цикл');
    });

    it('shows the previous and new date when a training is moved', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/journal/record-2',
            operation: 'update',
            data: { date: '30.07.2026' },
            baseSnapshot: {
                captured: true,
                exists: true,
                data: {
                    date: '29.07.2026',
                    programName: 'Грудь',
                    isPlanned: true
                }
            }
        });

        expect(result.compactTitle).toBe('Перенесена тренировка «Грудь»');
        expect(result.compactDetail).toBe('29.07.2026 → 30.07.2026');
    });

    it('describes the exact deleted journal training', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/journal/record-3',
            operation: 'delete',
            baseSnapshot: {
                captured: true,
                exists: true,
                data: {
                    date: '31.07.2026',
                    programName: 'Плечи',
                    isPlanned: false
                }
            }
        });

        expect(result.compactTitle).toBe('Удалена завершённая тренировка «Плечи»');
        expect(result.compactDetail).toBe('Дата: 31.07.2026');
    });

    it('lists exact exercises added to a program', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle/programs/program-1',
            operation: 'update',
            data: {
                exercises: [{
                    id: 'bench',
                    name: 'Жим лёжа'
                }]
            },
            baseSnapshot: {
                captured: true,
                exists: true,
                data: {
                    name: 'Грудь',
                    exercises: []
                }
            }
        });

        expect(result.compactTitle).toBe('Добавлено упражнение «Жим лёжа»');
    });

    it('describes a report with date, weight and photo count', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle/reports/report-1',
            operation: 'set',
            data: {
                date: '2026-07-27',
                metrics: [{ name: 'Вес', value: '106' }],
                photos: [{ url: 'https://example.com/1.jpg' }]
            },
            baseSnapshot: { captured: true, exists: false, data: null }
        });

        expect(result.compactTitle).toBe('Создан отчёт за 27.07.2026');
        expect(result.compactDetail).toBe('Вес: 106 кг · Фото: 1');
    });

    it('describes cycle creation instead of treating its empty supplement plan as a supplement action', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/cycles/cycle-1',
            operation: 'set',
            data: {
                name: 'Новый цикл',
                startDateString: '27.07.2026',
                supplementPlan: { supplements: [], data: [] }
            },
            baseSnapshot: { captured: true, exists: false, data: null }
        });

        expect(result).toMatchObject({
            category: 'cycle',
            compactTitle: 'Создан цикл «Новый цикл»',
            compactDetail: 'Начало: 27.07.2026'
        });
    });

    it('describes private food creation by name and brand', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/mealLibraryFoods/food-1',
            operation: 'set',
            data: {
                name: 'Казеин',
                brand: 'Scitec Nutrition'
            },
            baseSnapshot: { captured: true, exists: false, data: null }
        });

        expect(result.compactTitle).toBe('Создан продукт «Казеин»');
        expect(result.compactDetail).toBe('Бренд: Scitec Nutrition');
    });

    it('describes a support request by its subject and category', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/supportTickets/ticket-1',
            operation: 'set',
            data: {
                subject: 'Не загружается фото',
                categoryLabel: 'Ошибка приложения'
            }
        });

        expect(result.compactTitle).toBe('Отправлено обращение «Не загружается фото»');
        expect(result.compactDetail).toBe('Категория: Ошибка приложения');
    });

    it('describes profile fields without exposing their values', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/account/settings',
            operation: 'update',
            data: {
                firstName: 'Иван',
                birthDate: '1990-01-01'
            }
        });

        expect(result.compactTitle).toBe('Обновлён профиль');
        expect(result.compactDetail).toBe('Изменено: имя, дата рождения');
    });

    it('describes trainer access changes from an atomic batch', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/user/linkedTrainers/trainer-1',
            operation: 'batch',
            actions: [],
            changeContext: {
                category: 'trainer-access',
                events: [{
                    type: 'access-updated',
                    trainerName: 'Анна Иванова',
                    fullCycleAccess: false,
                    cycleNames: ['Набор массы', 'Сушка']
                }]
            }
        });

        expect(result).toMatchObject({
            category: 'trainer-access',
            sectionTitle: 'Клиенты и доступ',
            compactTitle: 'Изменены права тренера «Анна Иванова»',
            compactDetail: 'Доступные циклы: Набор массы, Сушка'
        });
    });

    it('describes client cycle creation from an atomic trainer batch', () => {
        const result = buildDurableMutationChangeSummary({
            path: 'artifacts/app/users/client/cycles/cycle-1',
            operation: 'batch',
            actions: [],
            changeContext: {
                category: 'cycle',
                events: [{
                    type: 'cycle-created',
                    cycleName: 'Подготовка к старту'
                }]
            }
        });

        expect(result).toMatchObject({
            category: 'cycle',
            sectionTitle: 'Тренировки',
            compactTitle: 'Создан цикл «Подготовка к старту»'
        });
    });
});
