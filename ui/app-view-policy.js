const MEAL_VIEWS_WITH_HIDDEN_NATIVE_STATUSBAR = new Set([
    'search',
    'quickAdd',
    'create',
    'recipe',
    'editFood',
    'editRecipe',
    'foodDetails',
    'recipeDetails',
    'recipeFoodSearch',
    'recipeFoodPreview',
    'monthSummary',
    'burnedSummary',
    'goal'
]);

export function deriveAppViewPolicy(state = {}, context = {}) {
    const page = String(state.currentPage || 'auth');
    const mealView = String(state.mealView || 'main');
    const reportsView = String(state.reportsView || 'list');
    const authenticated = context.authenticated === true;
    const modeSelected = context.modeSelected === true;
    const mealOverlayActive = page === 'meal' && mealView !== 'main';
    const mealStatusBarHidden = page === 'meal' && (
        state.mealBarcodeScannerOpen === true
        || MEAL_VIEWS_WITH_HIDDEN_NATIVE_STATUSBAR.has(mealView)
    );
    const supplementsDetailActive = page === 'supplements'
        && Boolean(state.supplementCalendarDetailDate);
    const supplementsTableActive = context.supplementsTableActive === true;
    const journalDetailsActive = page === 'journal'
        && Boolean(state.selectedJournalRecord);
    const reportsFullscreen = page === 'reports'
        && ['form', 'details'].includes(reportsView);

    const bottomNavVisible = authenticated
        && modeSelected
        && !(
            ['cycleReport', 'mealsReport', 'profile', 'syncHistory', 'actionHistory', 'support', 'accountSecurity', 'modeSelect', 'auth'].includes(page)
            || reportsFullscreen
            || supplementsDetailActive
        );

    let nativeStatusBarVisible = authenticated && modeSelected;
    if (
        ['auth', 'modeSelect', 'profile', 'syncHistory', 'actionHistory', 'support', 'accountSecurity', 'journalRecordDetails'].includes(page)
        || reportsFullscreen
        || journalDetailsActive
        || mealStatusBarHidden
        || mealOverlayActive
        || supplementsTableActive
        || supplementsDetailActive
    ) {
        nativeStatusBarVisible = false;
    } else {
        nativeStatusBarVisible = [
            'programs',
            'programsInCycle',
            'programDetails',
            'journal',
            'reports',
            'cycleReport',
            'mealsReport',
            'meal',
            'supplements'
        ].includes(page);
    }

    const standaloneTopGap = (
        ['auth', 'modeSelect', 'syncHistory', 'actionHistory', 'support', 'accountSecurity', 'journalRecordDetails'].includes(page)
        || reportsFullscreen
        || journalDetailsActive
        || mealStatusBarHidden
        || mealOverlayActive
        || supplementsTableActive
        || supplementsDetailActive
    );

    return {
        bottomNavVisible,
        journalDetailsActive,
        mealOverlayActive,
        mealStatusBarHidden,
        nativeStatusBarVisible,
        reportsFullscreen,
        standaloneTopGap,
        supplementsDetailActive,
        supplementsTableActive
    };
}
