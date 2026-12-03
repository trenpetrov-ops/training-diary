import {
    doc,
    getDoc,
    getDocFromCache,
    getDocFromServer,
    getDocs,
    getDocsFromCache,
    getDocsFromServer,
    collection,
    onSnapshot,
    deleteField,
    query,
    where,
    documentId,
    orderBy,
    limit,
    startAfter,
    startAt,
    endAt,
    writeBatch
} from "../offline/firestore-ops.js";
import { Capacitor } from '@capacitor/core';
const mealOpenState = JSON.parse(localStorage.getItem('mealOpenState') || '{}');
import {
    getCycleDocRef,
    getCurrentAuthUid,
    getCurrentUserHealthDailyCollection,
    getCurrentUserHealthDailyDocRef,
    getGlobalFoodCatalogCollection,
    getMealLibraryContextKey,
    getMealLibraryFoodsCollection,
    getMealLibraryRecipesCollection,
    isAppleShortcutsLaunchSupported,
    isStandalonePwaDisplayMode,
    launchAppleHealthShortcut,
    openCycleSelectModal,
    openAppSynchronizationReview,
    openConfirmModal,
    openDateModal,
    openMediaFullScreen,
    renderTopBar,
    ensureCycleSelected,
    render,
    getAuthenticatedApiHeaders,
    resolveServerApiUrl,
    supersedeAppleHealthSyncForManualEntry,
    requestAppChromeSync,
    requestAppViewportHeightSync,
    showToast,
    isOfflineModeActive,
    applyOfflineMediaSource,
    bindPendingMediaUrlsToTarget,
    discardPendingMediaDraftUrls,
    flushPendingMediaUploadQueue,
    uploadUserMediaFileOrQueueWithProgress,
    releaseUserMediaReference
} from '../script.js';
import { debounce } from '../utils/debounce.js';
import {
    escapeHtml as escapeUserHtml,
    sanitizeMediaUrl
} from '../utils/security.js';
import {
    buildAppleHealthCardSignature,
    buildAppleHealthDataSignature,
    isAppleHealthSyncFresh,
    selectFreshestAppleHealthDaily,
    createAppleHealthRefreshGuard
} from './meal/apple-health-cache-first.js';
import {
    cloneMealItemsArray,
    clearMealGoalConfig,
    MEAL_NOTES_FIELD,
    normalizeMealsDataSnapshot,
    queueMealsDataSave as queueMealsDataSaveViaRepository,
    saveMealGoalConfigPatch
} from '../offline/repositories/meals-repository.js';
import { saveManualHealthDaily } from '../offline/repositories/health-repository.js';
import {
    createMealLibraryFood,
    createMealLibraryRecipe,
    deleteGlobalMealFoodRecord,
    deleteMealLibraryFood,
    deleteMealLibraryRecipe,
    setGlobalMealFoodRecord,
    updateGlobalMealFoodRecord,
    updateMealLibraryFood,
    updateMealLibraryRecipe
} from '../offline/repositories/meal-library-repository.js';
import { resolveSwipePanAxis } from '../gestures.js';
import { registerTransientGestureCleanup } from '../ui/transient-gesture-registry.js';
import { attachMonthCarouselSwipe } from '../calendar-month-carousel.js';
import { bindSwipeBlock, closeSwipeRowVisual } from '../swipe-engine.js';
import {
    syncMealSearchBottomNavFromOverlay,
    setMealBottomNavOverlayMode,
    clearMealBottomNavOverlayMode,
    setMealBottomNavSuppressed
} from '../nav/bottom-nav.js';
import { openImageGallery, openImageMediaPicker } from '../media-picker.js';
import { calculateMealMonthStats } from '../domain/meal-summary-stats.js';
import {
    deleteMealIndexedCacheRecord,
    getMealIndexedCacheRecordSync,
    hydrateMealIndexedCache,
    listMealIndexedCacheKeys,
    reconcileMealCycleDaySnapshots,
    setMealIndexedCacheRecord
} from '../offline/meal-indexed-cache.js';
import {
    listPendingDurableFirestoreMutations,
    projectPendingDurableCollectionSnapshot,
    projectPendingDurableDocumentSnapshot
} from '../offline/durable-mutation-queue.js';
import {
    collectMealSyncReviewTargets,
    mealSyncReviewTargetMatches
} from '../offline/sync-review-model.js';
import {
    areMealSnapshotsEqual,
    clearOptimisticMealSnapshot,
    rememberOptimisticMealSnapshot,
    resolveIncomingMealSnapshot
} from '../offline/meal-write-coordinator.js';
import {
    isOfflineWorkEnabled,
    isOnlineOnlyWorkMode
} from '../offline/offline-work-policy.js';
import {
    canQueueSessionBoundLocalMutation,
    getSessionAdjustedNow,
    isSessionWriteSyncAllowed
} from '../offline/session-write-gate.js';
import {
    buildMealBarcodeSummaryMarkup,
    getGlobalBarcodeCatalogId,
    normalizeMealBarcode
} from './meal/barcode-view.js';
import {
    MEAL_SEARCH_INDEX_VERSION,
    buildMealSearchTokens,
    filterMealSearchRowsByText,
    getMealSearchPrimaryToken,
    getMealSearchWords,
    mealSearchTextMatchesQuery,
    normalizeMealSearchText as normalizeSearchText
} from './meal/search-query.js';
import {
    areSameMealGoalDays as areSameDays,
    getMealGoalProgress,
    haveMealGoalDaysOverlap as hasDaysOverlap,
    normalizeMealActivityTargets,
    normalizeMealGoal as normalizeGoal,
    normalizeMealGoalDays as normalizeDays,
    resolveMealIntervalGoal as resolveIntervalGoal,
    resolveMealWeekdayGoal as resolveWeekdayGoal
} from './meal/goal-model.js';
import {
    buildFoodNutritionPayload,
    FOOD_LOCKED_PORTION_AMOUNT,
    FOOD_NUTRITION_BASIS_OPTIONS,
    FOOD_PORTION_MEASURE_OPTIONS,
    normalizeFoodPortionUnit,
    resolveFoodNutritionBasis
} from './meal/editor-model.js';
import {
    buildMealHistoryFoodPreview,
    collectMealHistoryEntries
} from './meal/search-history-model.js';
import {
    formatMealSummaryMonthLabel,
    formatMealSummaryStubDateLabel,
    getMealSummaryMonthDays,
    getMealSummaryMonthKey,
    MEAL_SUMMARY_MONTH_NAMES,
    MEAL_SUMMARY_MONTH_SHORT_NAMES,
    MEAL_SUMMARY_WEEKDAY_SHORT_NAMES,
    parseMealSummaryMonthKey
} from './meal/summary-date.js';
import {
    MEAL_SUMMARY_RANGE_FILTERS,
    formatMealSummaryRangeLabel,
    getMealSummaryFooterRange,
    getMealSummaryRangeAnchor,
    getMealSummaryRangeDates,
    getMealSummaryRangeMonthKeys
} from './meal/summary-range.js';
import {
    getMealSearchSortOptions,
    sortMealSearchFoods,
    sortMealSearchRecipes
} from './meal/search-sort.js';
import {
    MEAL_LIBRARY_INDEX_MIGRATION_VERSION,
    buildLocalFoodIndexMigrationPatch,
    buildLocalRecipeIndexMigrationPatch
} from './meal/library-index-migration.js';
import {
    buildCanonicalMealFoodItem,
    findMealItemIndex,
    getCompleteMealItemFoodSnapshot
} from './meal/meal-item-model.js';
let unsubscribeMeals = null;
let foodsMapCache = null;
let foodsMapLibraryKey = null;
let foodsMapCachePromise = null;
let foodsMapCachePromiseKey = null;
let foodsMapCacheGeneration = 0;
let recipesCache = null;
let recipesCacheLibraryKey = null;
let recipesCachePromise = null;
let foodsPreviewCache = null;
let foodsPreviewCacheKey = null;
let recipesPreviewCache = null;
let recipesPreviewCacheKey = null;
let historyPreviewCache = null;
let historyPreviewCacheKey = null;
let historyPreviewSourceSignature = '';
const mealHistoryLiveRefreshInFlight = new Map();
const mealLibraryIndexMigrationInFlight = new Map();
let mealSearchReloadCurrent = null;
let lastRenderedMealStructure = '';
let mealListRenderRevision = 0;
let mealTotalsCache = {};
let mealSwipeDocumentBound = false;
let mealSyncReviewTargets = [];
let mealSyncReviewTargetsLoaded = false;
let mealSyncReviewRefreshGeneration = 0;
let mealSyncReviewListenerInstalled = false;
let mealSyncReviewOwnerUid = '';

function getMealSyncReviewsForItem(item, index, mealId, food = {}) {
    const contextItem = {
        ...(item || {}),
        name: item?.name || food?.name || ''
    };
    return mealSyncReviewTargets.filter((target) => mealSyncReviewTargetMatches(target, {
        date: state.selectedDate,
        cycleId: state.selectedCycleId,
        mealId,
        index,
        item: contextItem,
        name: contextItem.name
    }));
}

function getMealSyncReviewSignature(item, index, mealId, food = {}) {
    return getMealSyncReviewsForItem(item, index, mealId, food)
        .map((target) => target.queueKey)
        .filter(Boolean)
        .sort()
        .join('|');
}

function createMealSyncReviewWarning(reviews = []) {
    const review = reviews[0];
    if (!review?.queueKey) return null;
    const button = createElement('button', 'meal-sync-review-warning');
    button.type = 'button';
    button.dataset.syncReviewKey = review.queueKey;
    button.setAttribute(
        'aria-label',
        reviews.length > 1
            ? `Проверить синхронизацию продукта: ${reviews.length} уведомления`
            : 'Проверить синхронизацию продукта'
    );
    button.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M12 2.75a2.2 2.2 0 0 1 1.91 1.1l8.01 13.9A2.2 2.2 0 0 1 20.01 21H3.99a2.2 2.2 0 0 1-1.91-3.25l8.01-13.9A2.2 2.2 0 0 1 12 2.75m0 5.1a1 1 0 0 0-1 1v4.7a1 1 0 1 0 2 0v-4.7a1 1 0 0 0-1-1m0 9a1.15 1.15 0 1 0 0 2.3a1.15 1.15 0 0 0 0-2.3"/>
        </svg>
    `;
    button.onclick = (event) => {
        event.stopPropagation();
        openAppSynchronizationReview(review.queueKey);
    };
    return button;
}

function preparePendingMealSyncReview() {
    const pending = state.pendingMealSyncReview;
    if (!pending) return;
    if (
        String(pending.date || '') !== String(state.selectedDate || '')
        || String(pending.cycleId || '') !== String(state.selectedCycleId || '')
    ) {
        return;
    }
    const mealId = String(pending.mealId || '').trim();
    if (!mealId) return;
    mealOpenState[getMealOpenKey(state.selectedDate, mealId)] = true;
    localStorage.setItem('mealOpenState', JSON.stringify(mealOpenState));
}

function focusPendingMealSyncReview() {
    const pending = state.pendingMealSyncReview;
    if (!pending || state.currentPage !== 'meal' || state.mealView !== 'main') return;
    if (
        String(pending.date || '') !== String(state.selectedDate || '')
        || String(pending.cycleId || '') !== String(state.selectedCycleId || '')
    ) {
        return;
    }

    const queueKey = String(pending.queueKey || '').trim();
    const warning = Array.from(document.querySelectorAll('.meal-sync-review-warning'))
        .find((element) => element.dataset.syncReviewKey === queueKey);
    let targetElement = warning?.closest('.food-swipe--meal-item') || null;
    if (!targetElement && pending.mealId) {
        if (!mealSyncReviewTargetsLoaded) return;
        const reviewStillExists = mealSyncReviewTargets.some((target) => (
            target.queueKey === queueKey
            && target.date === pending.date
            && target.cycleId === pending.cycleId
        ));
        if (mealSyncReviewTargetsLoaded && !reviewStillExists) {
            state.pendingMealSyncReview = null;
            showToast('Это уведомление уже обработано.');
            return;
        }
        targetElement = document.querySelector(
            `.meal-swipe[data-meal-id="${String(pending.mealId).replaceAll('"', '')}"]`
        );
    }
    if (!targetElement) return;

    targetElement.classList.add('meal-sync-review-highlight');
    requestAnimationFrame(() => {
        targetElement.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    });
    setTimeout(() => targetElement.classList.remove('meal-sync-review-highlight'), 2400);
    state.pendingMealSyncReview = null;
}

async function refreshMealSyncReviewTargets() {
    const generation = ++mealSyncReviewRefreshGeneration;
    const ownerUid = String(getCurrentAuthUid() || '').trim();
    if (ownerUid !== mealSyncReviewOwnerUid) {
        mealSyncReviewOwnerUid = ownerUid;
        mealSyncReviewTargets = [];
        mealSyncReviewTargetsLoaded = false;
    }
    const records = ownerUid
        ? await listPendingDurableFirestoreMutations({ ownerUid }).catch(() => [])
        : [];
    if (generation !== mealSyncReviewRefreshGeneration) return;

    const nextTargets = collectMealSyncReviewTargets(records);
    const previousSignature = mealSyncReviewTargets
        .map((target) => [
            target.queueKey,
            target.date,
            target.cycleId,
            target.mealId,
            target.itemId,
            target.foodId,
            target.recipeId,
            target.itemIndex
        ].join(':'))
        .sort()
        .join('|');
    const nextSignature = nextTargets
        .map((target) => [
            target.queueKey,
            target.date,
            target.cycleId,
            target.mealId,
            target.itemId,
            target.foodId,
            target.recipeId,
            target.itemIndex
        ].join(':'))
        .sort()
        .join('|');
    mealSyncReviewTargets = nextTargets;
    mealSyncReviewTargetsLoaded = true;

    if (
        state.currentPage === 'meal'
        && (!state.mealView || state.mealView === 'main')
        && previousSignature !== nextSignature
    ) {
        const foodsMap = foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()
            ? foodsMapCache
            : null;
        renderMealsFromData(state.mealsData || {}, foodsMap);
    }
    focusPendingMealSyncReview();
}

function ensureMealSyncReviewListener() {
    if (mealSyncReviewListenerInstalled) return;
    mealSyncReviewListenerInstalled = true;
    window.addEventListener('training-diary:sync-diagnostics', () => {
        if (state.currentPage === 'meal') {
            void refreshMealSyncReviewTargets();
        }
    });
}

function invalidateMealHistoryPreviewCache() {
    historyPreviewCache = null;
    historyPreviewCacheKey = null;
    historyPreviewSourceSignature = '';
}

function requestActiveMealSearchRefresh(options = {}) {
    invalidateMealHistoryPreviewCache();
    if (typeof mealSearchReloadCurrent === 'function') {
        void mealSearchReloadCurrent(options);
    }
}
let monthMealsPresenceCache = {};
let monthMealsPresenceCycleId = null;
let monthMealsDailySummaryCache = {};
let monthMealsDailySummaryCycleId = null;
let mealPageScrollY = 0;
let mealScrollRestorePending = false;
let __activeMealSectionReorder = null;
let mealMainMounted = false;
let mealMainEl = null;
let mealOverlayEl = null;
let mealShellEl = null;
let mealOverlayStack = [];
let mealForegroundRecoveryFrame = 0;
let cleanupMealMacrosBorderObserver = null;
let cleanupTopBarMealBorderObserver = null;
let weekMealsPresenceCache = {};
let mealsDataLoadedDate = null;
const mealMonthRefreshInFlight = new Map();
const mealCycleMealsWarmInFlight = new Map();
const mealCycleMealsWarmCompletedAt = new Map();
const mealDailyHealthCache = new Map();
const mealMacrosHealthLoadInFlight = new Map();
const mealMacrosHealthLoadCompletedAt = new Map();
const APPLE_HEALTH_ONLINE_ONLY_MESSAGE = 'Apple Health доступен только онлайн. Подключитесь к интернету и повторите.';
const APPLE_HEALTH_MEAL_MAIN_TARGET = 'mealMainBurned';
const APPLE_HEALTH_DAILY_CACHE_PREFIX = 'appleHealthDaily:v1';
const GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE = 'Общая база продуктов доступна только онлайн. В офлайн-режиме используйте ваши локальные продукты и рецепты.';
const MEAL_NO_GOAL_SUMMARY_VIEW_KEY = 'mealNoGoalSummaryView';
let mealNoGoalSummaryCurrentMode = localStorage.getItem(MEAL_NO_GOAL_SUMMARY_VIEW_KEY) === 'current';
const MEAL_GOAL_SUMMARY_VIEW_KEY = 'mealGoalSummaryView';
let mealGoalSummaryCurrentMode = localStorage.getItem(MEAL_GOAL_SUMMARY_VIEW_KEY) === 'current';
const MEAL_GOAL_MAIN_TABS = ['nutrition', 'activity'];
const MEAL_GOAL_NUTRITION_TABS = ['daily', 'weekday', 'interval'];
const MEAL_GOAL_NUTRITION_TAB_META = {
    daily: {
        title: 'На каждый день',
        description: 'Одна цель по рациону для всех дней.'
    },
    weekday: {
        title: 'По дням',
        description: 'Отдельная цель для выбранных дней недели.'
    },
    interval: {
        title: 'Чередование',
        description: 'Несколько периодов с разными целями.'
    }
};
const MEAL_NOTE_MAX_LENGTH = 40;
const MEAL_CACHE_LIVE_FALLBACK_TIMEOUT_MS = 2600;
const MEAL_DAY_SNAPSHOT_CACHE_PREFIX = 'mealDaySnapshot:v1';
const MEAL_MONTH_INDEX_CACHE_PREFIX = 'mealMonthIndex:v1';
const MEAL_MONTH_INDEX_UPDATED_EVENT = 'meal-month-index-updated';
const MEAL_CYCLE_WARM_RECENT_MS = 90 * 1000;

function getMealDaySnapshotCacheKey(dateStr = state.selectedDate, cycleId = state.selectedCycleId) {
    const safeCycleId = String(cycleId || '').trim();
    const safeDate = String(dateStr || '').trim();
    if (!safeCycleId || !safeDate) return '';
    return `${MEAL_DAY_SNAPSHOT_CACHE_PREFIX}:${safeCycleId}:${safeDate}`;
}

function readMealDaySnapshotCache(dateStr = state.selectedDate, cycleId = state.selectedCycleId) {
    if (!isOfflineWorkEnabled()) return { hit: false, data: null };
    const key = getMealDaySnapshotCacheKey(dateStr, cycleId);
    if (!key) return { hit: false, data: null };

    try {
        const indexedKey = `day:${String(cycleId || '')}:${String(dateStr || '')}`;
        let parsed = getMealIndexedCacheRecordSync(indexedKey);
        if (!parsed) {
            const raw = localStorage.getItem(key);
            if (!raw) return { hit: false, data: null };
            parsed = JSON.parse(raw);
            void setMealIndexedCacheRecord(indexedKey, parsed);
            localStorage.removeItem(key);
        }
        if (String(parsed?.cycleId || '') !== String(cycleId || '')) return { hit: false, data: null };
        if (String(parsed?.dateStr || '') !== String(dateStr || '')) return { hit: false, data: null };

        return {
            hit: true,
            data: normalizeMealsDataForMealUi(parsed?.data || {}),
            pendingWrite: parsed?.pendingWrite === true,
            updatedAt: Number(parsed?.updatedAt || 0) || 0
        };
    } catch (error) {
        console.warn('meal day snapshot cache read failed', error);
        return { hit: false, data: null };
    }
}

function writeMealDaySnapshotCache(dateStr = state.selectedDate, mealsData = {}, cycleId = state.selectedCycleId, options = {}) {
    if (!isOfflineWorkEnabled()) return;
    const key = getMealDaySnapshotCacheKey(dateStr, cycleId);
    if (!key) return;

    const indexedKey = `day:${String(cycleId || '')}:${String(dateStr || '')}`;
    const previous = getMealIndexedCacheRecordSync(indexedKey);
    const pendingWrite = typeof options.pendingWrite === 'boolean'
        ? options.pendingWrite
        : previous?.pendingWrite === true;
    const snapshot = {
        cycleId: String(cycleId || ''),
        dateStr: String(dateStr || ''),
        updatedAt: Date.now(),
        pendingWrite,
        data: normalizeMealsDataForMealUi(mealsData || {}, options)
    };
    void setMealIndexedCacheRecord(
        indexedKey,
        snapshot
    );
    try {
        localStorage.removeItem(key);
    } catch (_) {}
}

function getMealMonthIndexStorageKey(monthKey, cycleId = state.selectedCycleId) {
    const safeCycleId = String(cycleId || '').trim();
    const safeMonth = String(monthKey || '').trim();
    if (!safeCycleId || !/^\d{4}-\d{2}$/.test(safeMonth)) return '';
    return `${MEAL_MONTH_INDEX_CACHE_PREFIX}:${safeCycleId}:${safeMonth}`;
}

function roundMealMacroValue(value) {
    const numeric = Number(value || 0);
    if (!Number.isFinite(numeric)) return 0;
    return Math.round(numeric * 10) / 10;
}

function buildMealMonthIndexEntry(dateStr, mealsDoc = {}, foodsMap = null) {
    const normalized = normalizeMealsDataForMealUi(mealsDoc || {});
    const { total } = calcMealsTotalsFast(normalized, foodsMap);

    return {
        date: String(dateStr || ''),
        hasFood: hasAnyFoodInDoc(normalized),
        eatenCalories: Math.round(Number(total.cal || 0) || 0),
        protein: roundMealMacroValue(total.p),
        fat: roundMealMacroValue(total.f),
        carbs: roundMealMacroValue(total.c),
        updatedAt: Date.now()
    };
}

function normalizeMealMonthIndexEntry(dateStr, entry = {}) {
    const source = typeof entry === 'boolean'
        ? { hasFood: entry }
        : (entry && typeof entry === 'object' ? entry : {});
    const eatenCalories = Math.round(Number(source.eatenCalories ?? source.calories ?? 0) || 0);

    return {
        date: String(source.date || dateStr || ''),
        hasFood: Boolean(source.hasFood || eatenCalories > 0),
        eatenCalories,
        protein: roundMealMacroValue(source.protein),
        fat: roundMealMacroValue(source.fat),
        carbs: roundMealMacroValue(source.carbs),
        updatedAt: Number(source.updatedAt || 0) || 0
    };
}

function normalizeMealMonthIndexCache(parsed, monthKey, cycleId) {
    if (!parsed || typeof parsed !== 'object') return null;
    if (String(parsed.cycleId || '') !== String(cycleId || '')) return null;
    if (String(parsed.monthKey || '') !== String(monthKey || '')) return null;

    const days = {};
    Object.entries(parsed.days || {}).forEach(([dateStr, entry]) => {
        if (!String(dateStr || '').startsWith(`${monthKey}-`)) return;
        days[dateStr] = normalizeMealMonthIndexEntry(dateStr, entry);
    });

    return {
        cycleId: String(cycleId || ''),
        monthKey: String(monthKey || ''),
        savedAt: Number(parsed.savedAt || 0) || 0,
        days
    };
}

function writeMealMonthIndexCache(monthKey, index, cycleId = state.selectedCycleId) {
    if (!isOfflineWorkEnabled()) return;
    const key = getMealMonthIndexStorageKey(monthKey, cycleId);
    if (!key || !index) return;

    const normalized = normalizeMealMonthIndexCache({
        cycleId,
        monthKey,
        savedAt: Date.now(),
        days: index.days || {}
    }, monthKey, cycleId);
    if (!normalized) return;

    void setMealIndexedCacheRecord(
        `month:${String(cycleId || '')}:${String(monthKey || '')}`,
        normalized
    );
    try {
        localStorage.removeItem(key);
    } catch (_) {}
}

function buildMealMonthIndexFromDaySnapshots(monthKey, cycleId = state.selectedCycleId, options = {}) {
    const monthDate = parseMealSummaryMonthKey(monthKey);
    if (!monthDate) return null;

    const days = {};
    getMealSummaryMonthDays(monthDate).forEach((dateStr) => {
        const cached = readMealDaySnapshotCache(dateStr, cycleId);
        if (!cached.hit) return;
        days[dateStr] = buildMealMonthIndexEntry(dateStr, cached.data || {}, options.foodsMap || null);
    });

    if (Object.keys(days).length === 0) return null;

    const index = {
        cycleId: String(cycleId || ''),
        monthKey,
        savedAt: Date.now(),
        days
    };
    writeMealMonthIndexCache(monthKey, index, cycleId);
    return index;
}

function readMealMonthIndexCache(monthKey, cycleId = state.selectedCycleId, options = {}) {
    if (!isOfflineWorkEnabled()) return null;
    const key = getMealMonthIndexStorageKey(monthKey, cycleId);
    let parsedIndex = null;

    if (key) {
        try {
            const indexedKey = `month:${String(cycleId || '')}:${String(monthKey || '')}`;
            let rawIndex = getMealIndexedCacheRecordSync(indexedKey);
            if (!rawIndex) {
                const raw = localStorage.getItem(key);
                if (raw) {
                    rawIndex = JSON.parse(raw);
                    void setMealIndexedCacheRecord(indexedKey, rawIndex);
                    localStorage.removeItem(key);
                }
            }
            if (rawIndex) {
                parsedIndex = normalizeMealMonthIndexCache(rawIndex, monthKey, cycleId);
            }
        } catch (error) {
            console.warn('meal month index cache read failed', error);
        }
    }

    if (parsedIndex) return parsedIndex;
    if (options.hydrateFromDaySnapshots === false) return null;
    return buildMealMonthIndexFromDaySnapshots(monthKey, cycleId, options);
}

function upsertMealMonthIndexDate(dateStr, mealsDoc = {}, options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    const normalizedDate = String(dateStr || '').trim();
    const monthKey = normalizedDate.slice(0, 7);
    if (!cycleId || !/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) return null;

    const current = readMealMonthIndexCache(monthKey, cycleId, { hydrateFromDaySnapshots: false }) || {
        cycleId: String(cycleId || ''),
        monthKey,
        savedAt: 0,
        days: {}
    };

    current.days = {
        ...(current.days || {}),
        [normalizedDate]: buildMealMonthIndexEntry(normalizedDate, mealsDoc, options.foodsMap || null)
    };
    current.savedAt = Date.now();
    writeMealMonthIndexCache(monthKey, current, cycleId);
    return current.days[normalizedDate];
}

function getMealMonthPresenceFromLocalIndex(monthDate, options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    const monthKey = getMealSummaryMonthKey(monthDate);
    const index = readMealMonthIndexCache(monthKey, cycleId, options);
    if (!index) return null;

    const result = {};
    Object.entries(index.days || {}).forEach(([dateStr, entry]) => {
        result[dateStr] = Boolean(entry?.hasFood);
    });

    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        const selectedMonthKey = state.selectedDate.slice(0, 7);
        if (selectedMonthKey === monthKey) {
            result[state.selectedDate] = hasAnyFoodInDoc(state.mealsData);
        }
    }

    return result;
}

function buildMonthMealsDailySummaryEntryFromIndex(dateStr, indexEntry = {}, healthDaily = null) {
    const eatenCalories = Math.round(Number(indexEntry.eatenCalories || 0) || 0);
    const hasFood = Boolean(indexEntry.hasFood || eatenCalories > 0);
    const activeGoal = getActiveMealGoalForDate(dateStr);
    const goalCalories = Number(activeGoal?.calories || 0);
    const eatenPercent = hasFood && goalCalories > 0
        ? Math.max(0, Math.round((eatenCalories / goalCalories) * 100))
        : null;

    return {
        date: dateStr,
        hasFood,
        eatenCalories,
        burnedCalories: healthDaily?.totalBurned ?? null,
        healthDaily,
        goalCalories,
        eatenPercent
    };
}

function getMealMonthDailySummaryFromLocalIndex(monthDate, foodsMap = null, healthMap = {}, options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    const monthKey = getMealSummaryMonthKey(monthDate);
    const index = readMealMonthIndexCache(monthKey, cycleId, { ...options, foodsMap });
    if (!index) return null;

    const result = {};
    getMealSummaryMonthDays(monthDate).forEach((dateStr) => {
        const entry = index.days?.[dateStr];
        const healthDaily = healthMap?.[dateStr] || null;
        if (entry) {
            const cachedDay = readMealDaySnapshotCache(dateStr, cycleId);
            result[dateStr] = cachedDay.hit
                ? buildMonthMealsDailySummaryEntry(dateStr, cachedDay.data || {}, foodsMap, healthDaily)
                : buildMonthMealsDailySummaryEntryFromIndex(dateStr, entry, healthDaily);
            return;
        }

        if (healthDaily) {
            result[dateStr] = buildMonthMealsDailySummaryEntry(dateStr, {}, foodsMap, healthDaily);
        }
    });

    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        if (state.selectedDate.slice(0, 7) === monthKey) {
            result[state.selectedDate] = buildMonthMealsDailySummaryEntry(
                state.selectedDate,
                state.mealsData,
                foodsMap,
                healthMap?.[state.selectedDate] || null
            );
        }
    }

    return result;
}

function dispatchMealMonthIndexUpdated(monthKey, cycleId = state.selectedCycleId) {
    if (!monthKey || typeof document === 'undefined') return;
    document.dispatchEvent(new CustomEvent(MEAL_MONTH_INDEX_UPDATED_EVENT, {
        detail: {
            cycleId: String(cycleId || ''),
            monthKey: String(monthKey || '')
        }
    }));
}

function updateMealLocalIndexesForDate(dateStr, mealsData = {}, options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    if (!cycleId || !dateStr) return mealsData;

    const normalized = normalizeMealsDataForMealUi(mealsData || {}, options);
    const hasFood = hasAnyFoodInDoc(normalized);
    const monthKey = String(dateStr || '').slice(0, 7);

    if (options.writeDaySnapshot !== false) {
        writeMealDaySnapshotCache(dateStr, normalized, cycleId, options);
    }

    updateCachedWeekPresenceForDate(dateStr, hasFood, cycleId);
    upsertMealMonthIndexDate(dateStr, normalized, {
        cycleId,
        foodsMap: options.foodsMap || null
    });

    if (cycleId === state.selectedCycleId) {
        if (monthMealsPresenceCycleId === cycleId && monthMealsPresenceCache[monthKey]) {
            monthMealsPresenceCache[monthKey] = {
                ...monthMealsPresenceCache[monthKey],
                [dateStr]: hasFood
            };
        }
        updateCachedMonthMealsDailySummaryForDate(dateStr, normalized);
    }

    if (options.emit !== false) {
        dispatchMealMonthIndexUpdated(monthKey, cycleId);
    }

    return normalized;
}

function hasSelectedDateMealsReady(dateStr = state.selectedDate) {
    return Boolean(
        dateStr &&
        mealsDataLoadedDate === dateStr &&
        state.mealsData &&
        typeof state.mealsData === 'object'
    );
}

function hydrateSelectedDateMealsFromLocalSnapshot(dateStr = state.selectedDate) {
    if (!dateStr || hasSelectedDateMealsReady(dateStr)) return hasSelectedDateMealsReady(dateStr);

    const cached = readMealDaySnapshotCache(dateStr);
    if (!cached.hit) return false;

    state.mealsData = cached.data || {};
    mealsDataLoadedDate = dateStr;

    updateMealLocalIndexesForDate(dateStr, state.mealsData, {
        writeDaySnapshot: false,
        emit: false
    });

    return true;
}

function createMealLiveReadTimeoutError(timeoutMs) {
    const error = new Error(`meal_live_read_timeout_${timeoutMs}`);
    error.code = 'offline/live-read-timeout';
    return error;
}

function getMealDocsLiveWithTimeout(refOrQuery, timeoutMs = MEAL_CACHE_LIVE_FALLBACK_TIMEOUT_MS) {
    const normalizedTimeoutMs = Number.isFinite(timeoutMs) ? Math.max(0, Number(timeoutMs)) : 0;
    if (normalizedTimeoutMs <= 0) {
        return getDocs(refOrQuery);
    }

    return Promise.race([
        getDocs(refOrQuery),
        new Promise((_, reject) => {
            window.setTimeout(() => reject(createMealLiveReadTimeoutError(normalizedTimeoutMs)), normalizedTimeoutMs);
        })
    ]);
}

function getMealDocLiveWithTimeout(ref, timeoutMs = MEAL_CACHE_LIVE_FALLBACK_TIMEOUT_MS) {
    const normalizedTimeoutMs = Number.isFinite(timeoutMs) ? Math.max(0, Number(timeoutMs)) : 0;
    if (normalizedTimeoutMs <= 0) {
        return getDoc(ref);
    }

    return Promise.race([
        getDoc(ref),
        new Promise((_, reject) => {
            window.setTimeout(() => reject(createMealLiveReadTimeoutError(normalizedTimeoutMs)), normalizedTimeoutMs);
        })
    ]);
}

async function getMealDocsCacheAware(refOrQuery, options = {}) {
    if (isOnlineOnlyWorkMode()) {
        // There is intentionally no disk cache in this mode. A short cache
        // fallback timeout would turn a slow server response into a false
        // empty/error state, so wait for the authoritative server result.
        return getDocs(refOrQuery);
    }
    try {
        const cacheSnap = await getDocsFromCache(refOrQuery);
        const cacheDocs = Array.isArray(cacheSnap?.docs) ? cacheSnap.docs : [];
        if (cacheDocs.length > 0 || isOfflineModeActive() || options.liveWhenCacheEmpty === false) {
            return cacheSnap;
        }

        try {
            const timeoutMs = Number.isFinite(options.liveTimeoutMs)
                ? Number(options.liveTimeoutMs)
                : MEAL_CACHE_LIVE_FALLBACK_TIMEOUT_MS;
            return await getMealDocsLiveWithTimeout(refOrQuery, timeoutMs);
        } catch (liveError) {
            console.warn('meal cache-aware live fallback skipped', liveError?.code || liveError);
            return cacheSnap;
        }
    } catch (cacheError) {
        if (isOfflineModeActive() || options.cacheOnly === true) {
            throw cacheError;
        }
        const timeoutMs = Number.isFinite(options.liveTimeoutMs)
            ? Number(options.liveTimeoutMs)
            : MEAL_CACHE_LIVE_FALLBACK_TIMEOUT_MS;
        return getMealDocsLiveWithTimeout(refOrQuery, timeoutMs);
    }
}

async function getMealDocCacheFirst(ref, options = {}) {
    try {
        return await getDocFromCache(ref);
    } catch (cacheError) {
        if (isOfflineModeActive() || options.cacheOnly === true) throw cacheError;
        const timeoutMs = Number.isFinite(options.liveTimeoutMs)
            ? Number(options.liveTimeoutMs)
            : MEAL_CACHE_LIVE_FALLBACK_TIMEOUT_MS;
        return getMealDocLiveWithTimeout(ref, timeoutMs);
    }
}

async function getMealDocsCacheFirst(refOrQuery) {
    try {
        return await getDocsFromCache(refOrQuery);
    } catch (cacheError) {
        if (isOfflineModeActive()) throw cacheError;
        return getDocs(refOrQuery);
    }
}

function syncMealAppChrome() {
    try {
        requestAppChromeSync();
    } catch (_) {}
}

const MEAL_PRESS_EFFECT_CLASSES = [
    'meal-control-pressed',
    'meal-surface-pressed',
    'meal-food-item-pressed',
    'meal-action-plan-pressed',
    'meal-action-delete-pressed',
    'meal-action-note-pressed',
    'meal-action-stub-pressed'
];
const MEAL_CARD_PRESS_DELAY_MS = 42;
const MEAL_SWIPE_PRESS_MOVE_CANCEL_PX = 6;
const MEAL_FOOD_SWIPE_EDGE_WIDTH = 40;
const MEAL_PRESS_NAVIGATION_DELAY_MS = 90;
const MEAL_SEARCH_ADD_CONFIRM_MS = 700;
const MEAL_SEARCH_ADD_PENDING_SYNC_CONFIRM_MS = 1_400;
const MEAL_SEARCH_ADD_CONFIRM_PRESS_MS = 90;
const mealSearchAddButtonTimerStates = new WeakMap();

function getMealSearchAddButtonPlusMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24">
            <title>Plus SVG Icon</title>
            <path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M12 20v-8m0 0V4m0 8h8m-8 0H4"></path>
        </svg>
    `;
}

function getMealSearchAddButtonConfirmMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
            <title>Confirm SVG Icon</title>
            <path fill="none" stroke="currentColor" stroke-dasharray="26" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 11l6 6l10 -10">
                <animate fill="freeze" attributeName="stroke-dashoffset" dur="0.6s" values="26;0"></animate>
            </path>
        </svg>
    `;
}

function getMealSearchAddButtonPendingMarkup() {
    return `
        <svg class="meal-search-add-spinner" xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="34 18"></circle>
        </svg>
    `;
}

function clearMealSearchAddButtonTimers(button) {
    if (!(button instanceof HTMLElement)) return;
    const timerState = mealSearchAddButtonTimerStates.get(button);
    const timerId = Number(button.dataset.mealSearchAddConfirmTimer || 0);
    if (timerId) {
        window.clearTimeout(timerId);
    }
    const startTimerId = Number(button.dataset.mealSearchAddConfirmStartTimer || 0);
    if (startTimerId) {
        window.clearTimeout(startTimerId);
    }
    delete button.dataset.mealSearchAddConfirmTimer;
    delete button.dataset.mealSearchAddConfirmStartTimer;
    mealSearchAddButtonTimerStates.delete(button);
    timerState?.resolve?.();
}

function attachMealSearchAddButtonPressEffect(button) {
    if (!(button instanceof HTMLElement) || button.dataset.mealSearchAddPressBound === '1') return;

    const press = (event) => {
        if (button.disabled || button.getAttribute('aria-disabled') === 'true') return;
        if (event?.button != null && event.button !== 0) return;
        button.classList.remove('meal-search-add-btn--restoring');
        button.classList.add('meal-search-add-btn--pressed');
    };
    const release = () => {
        if (button.classList.contains('meal-search-add-btn--confirmed')) return;
        button.classList.remove('meal-search-add-btn--pressed');
    };

    button.addEventListener('pointerdown', press, { passive: true });
    button.addEventListener('pointerup', release, { passive: true });
    button.addEventListener('pointercancel', release, { passive: true });
    button.addEventListener('pointerleave', release, { passive: true });
    button.addEventListener('blur', release);
    button.addEventListener('dragstart', release);
    button.dataset.mealSearchAddPressBound = '1';
}

function setMealSearchAddButtonIdle(button, options = {}) {
    if (!(button instanceof HTMLElement)) return;
    const animateRestore = options.animateRestore === true;
    clearMealSearchAddButtonTimers(button);
    button.classList.remove('meal-search-add-btn--confirmed');
    button.classList.remove('meal-search-add-btn--pending');
    button.classList.remove('meal-search-add-btn--awaiting-sync');
    button.classList.remove('meal-search-add-btn--pressed');
    button.classList.remove('meal-search-add-btn--restoring');
    button.removeAttribute('aria-busy');
    button.setAttribute('aria-label', 'Добавить');
    button.innerHTML = getMealSearchAddButtonPlusMarkup();
    attachMealSearchAddButtonPressEffect(button);

    if (animateRestore) {
        button.classList.add('meal-search-add-btn--restoring');
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                button.classList.remove('meal-search-add-btn--restoring');
            });
        });
    }
}

function setMealSearchAddButtonPending(button) {
    if (!(button instanceof HTMLElement)) return;
    clearMealSearchAddButtonTimers(button);
    button.disabled = true;
    button.classList.remove(
        'meal-search-add-btn--confirmed',
        'meal-search-add-btn--pressed',
        'meal-search-add-btn--restoring'
    );
    button.classList.add('meal-search-add-btn--pending');
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-label', 'Добавление');
    button.innerHTML = getMealSearchAddButtonPendingMarkup();
}

function showMealSearchAddButtonConfirm(button, options = {}) {
    if (!(button instanceof HTMLElement)) return Promise.resolve();
    if (!button.isConnected) {
        clearMealSearchAddButtonTimers(button);
        return Promise.resolve();
    }
    const awaitingSync = options.awaitingSync === true;
    const durationMs = Number.isFinite(options.durationMs)
        ? Math.max(0, Number(options.durationMs))
        : awaitingSync
            ? MEAL_SEARCH_ADD_PENDING_SYNC_CONFIRM_MS
            : MEAL_SEARCH_ADD_CONFIRM_MS;
    clearMealSearchAddButtonTimers(button);
    button.classList.remove(
        'meal-search-add-btn--confirmed',
        'meal-search-add-btn--pending',
        'meal-search-add-btn--restoring'
    );
    button.removeAttribute('aria-busy');
    button.classList.toggle('meal-search-add-btn--awaiting-sync', awaitingSync);
    button.setAttribute(
        'aria-label',
        awaitingSync ? 'Добавлено, ожидает синхронизации' : 'Добавлено'
    );
    button.classList.add('meal-search-add-btn--pressed');
    button.innerHTML = getMealSearchAddButtonPlusMarkup();

    return new Promise((resolvePromise) => {
        let settled = false;
        const resolve = () => {
            if (settled) return;
            settled = true;
            mealSearchAddButtonTimerStates.delete(button);
            resolvePromise();
        };
        mealSearchAddButtonTimerStates.set(button, { resolve });
        const startTimerId = window.setTimeout(() => {
            if (!button.isConnected) {
                clearMealSearchAddButtonTimers(button);
                return;
            }
            button.classList.remove('meal-search-add-btn--pressed', 'meal-search-add-btn--restoring');
            button.classList.add('meal-search-add-btn--confirmed');
            button.innerHTML = getMealSearchAddButtonConfirmMarkup();

            const nextTimerId = window.setTimeout(() => {
                mealSearchAddButtonTimerStates.delete(button);
                setMealSearchAddButtonIdle(button, { animateRestore: true });
                resolve();
            }, Math.max(0, Number(durationMs) || 0));
            button.dataset.mealSearchAddConfirmTimer = String(nextTimerId);
        }, MEAL_SEARCH_ADD_CONFIRM_PRESS_MS);
        button.dataset.mealSearchAddConfirmStartTimer = String(startTimerId);
    });
}

function clearMealPressedState(element) {
    if (!(element instanceof HTMLElement)) return;
    MEAL_PRESS_EFFECT_CLASSES.forEach((className) => element.classList.remove(className));
    const currentClass = element.dataset.mealPressClass;
    if (currentClass) {
        element.classList.remove(currentClass);
    }
}

function attachMealPressedClassEffect(element, pressedClass, options = {}) {
    if (!(element instanceof HTMLElement) || !pressedClass) return;
    const activationDelayMs = Number.isFinite(options.activationDelayMs)
        ? Math.max(0, Number(options.activationDelayMs))
        : 0;
    const activateOnPointerUpOnly = options.activateOnPointerUpOnly === true;
    const moveCancelPx = Number.isFinite(options.moveCancelPx)
        ? Math.max(1, Number(options.moveCancelPx))
        : 10;
    const skipPressStart = typeof options.skipPressStart === 'function' ? options.skipPressStart : null;

    element.dataset.mealPressClass = pressedClass;
    element.classList.add('meal-press-ready');

    if (element.dataset.mealPressBound === '1') {
        clearMealPressedState(element);
        return;
    }

    let startX = 0;
    let startY = 0;
    let isPressed = false;
    let activationTimer = 0;
    let hasMovedBeyondTap = false;
    const MOVE_CANCEL_PX = moveCancelPx;

    const addPressedClass = () => {
        if (!isPressed) return;
        clearMealPressedState(element);
        element.classList.add(element.dataset.mealPressClass || pressedClass);
    };

    const clearActivationTimer = () => {
        if (!activationTimer) return;
        window.clearTimeout(activationTimer);
        activationTimer = 0;
    };

    const activate = (event) => {
        if (element.disabled || element.getAttribute('aria-disabled') === 'true') return;
        if (event?.button != null && event.button !== 0) return;
        const nestedPressTarget = event?.target instanceof Element
            ? event.target.closest('.meal-press-ready')
            : null;
        if (nestedPressTarget && nestedPressTarget !== element && element.contains(nestedPressTarget)) return;
        const nestedInteractiveTarget = event?.target instanceof Element
            ? event.target.closest('button, input, textarea, select, a, [role="button"]')
            : null;
        if (nestedInteractiveTarget && nestedInteractiveTarget !== element && element.contains(nestedInteractiveTarget)) return;
        if (skipPressStart) {
            try {
                if (skipPressStart(event, element)) return;
            } catch (_) {}
        }
        startX = event?.clientX ?? 0;
        startY = event?.clientY ?? 0;
        isPressed = true;
        hasMovedBeyondTap = false;
        clearMealPressedState(element);
        clearActivationTimer();

        if (activateOnPointerUpOnly) return;

        if (activationDelayMs > 0) {
            activationTimer = window.setTimeout(() => {
                activationTimer = 0;
                addPressedClass();
            }, activationDelayMs);
        } else {
            addPressedClass();
        }
    };

    const deactivate = () => {
        isPressed = false;
        hasMovedBeyondTap = false;
        clearActivationTimer();
        clearMealPressedState(element);
    };

    const completePress = (event) => {
        if (!isPressed) return;

        const movedX = Math.abs((event?.clientX ?? startX) - startX);
        const movedY = Math.abs((event?.clientY ?? startY) - startY);
        const isTap = !hasMovedBeyondTap && movedX <= MOVE_CANCEL_PX && movedY <= MOVE_CANCEL_PX;

        if (activateOnPointerUpOnly) {
            if (isTap) addPressedClass();
            window.setTimeout(deactivate, isTap ? 120 : 0);
            return;
        }

        if (activationDelayMs > 0 && activationTimer) {
            clearActivationTimer();
            if (isTap) addPressedClass();
        }
        window.setTimeout(deactivate, 120);
    };

    element.addEventListener('pointerdown', activate, { passive: true });
    element.addEventListener('pointermove', (event) => {
        if (!isPressed) return;
        if (Math.abs((event?.clientX ?? 0) - startX) <= MOVE_CANCEL_PX && Math.abs((event?.clientY ?? 0) - startY) <= MOVE_CANCEL_PX) return;
        hasMovedBeyondTap = true;
        deactivate();
    }, { passive: true });
    element.addEventListener('pointerup', completePress, { passive: true });
    element.addEventListener('pointercancel', deactivate, { passive: true });
    element.addEventListener('pointerleave', deactivate, { passive: true });
    element.addEventListener('blur', deactivate);
    element.addEventListener('dragstart', deactivate);
    element.addEventListener('click', () => window.setTimeout(deactivate, 120));

    element.dataset.mealPressBound = '1';
}

function isMealFoodSwipePressSuppressed(event, element) {
    const swipeRoot = element?.closest?.('.food-swipe.food-swipe--meal-item');
    if (!(swipeRoot instanceof HTMLElement)) return false;
    if (swipeRoot.classList.contains('open') || swipeRoot.classList.contains('open-left')) return true;

    const rect = swipeRoot.getBoundingClientRect();
    const edgeWidth = Number(swipeRoot.dataset.swipePressEdgeWidth || MEAL_FOOD_SWIPE_EDGE_WIDTH);
    return rect.right - (event?.clientX ?? rect.right) <= edgeWidth;
}

function scheduleMealPressedNavigation(callback, delayMs = MEAL_PRESS_NAVIGATION_DELAY_MS) {
    if (typeof callback !== 'function') return;
    window.setTimeout(callback, Math.max(0, Number(delayMs) || 0));
}

function applySelectedDateMealsData(mealsData = {}, dateStr = state.selectedDate, options = {}) {
    const normalized = normalizeMealsDataForMealUi(mealsData, options);
    state.mealsData = normalized;
    mealsDataLoadedDate = dateStr || null;
    weekMealsPresenceCache = {};

    if (dateStr) {
        updateMealLocalIndexesForDate(dateStr, normalized, {
            ...options,
            cycleId: state.selectedCycleId
        });
    }

    return normalized;
}

function refreshMountedMealMainFromLocalData(mealsData, dateStr = state.selectedDate) {
    if (!dateStr || String(dateStr) !== String(state.selectedDate || '')) return;

    syncMealSectionStructure(mealsData);
    applyWeekRowPresence({ [dateStr]: hasAnyFoodInDoc(mealsData) });
    void renderMeals(mealsData);
}

function rollbackSelectedMealSnapshot(dateStr, expectedSnapshot, previousSnapshot, options = {}) {
    if (String(dateStr || '') !== String(state.selectedDate || '')) return false;
    if (!areMealSnapshotsEqual(state.mealsData || {}, expectedSnapshot || {})) return false;

    const restored = applySelectedDateMealsData(previousSnapshot || {}, dateStr, options);
    refreshMountedMealMainFromLocalData(restored, dateStr);
    return true;
}

function normalizeMealSectionNoteValue(note) {
    return String(note ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MEAL_NOTE_MAX_LENGTH);
}

function getMealNotesMap(mealsData = {}) {
    const source = mealsData?.[MEAL_NOTES_FIELD];
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
        return {};
    }

    const normalized = {};
    Object.keys(source).forEach((mealId) => {
        if (!/^meal\d+$/.test(mealId)) return;
        const note = normalizeMealSectionNoteValue(source[mealId]);
        if (!note) return;
        normalized[mealId] = note;
    });
    return normalized;
}

function getMealSectionNote(mealsData = {}, mealId = '') {
    const normalizedMealId = String(mealId || '').trim();
    if (!normalizedMealId) return '';
    return getMealNotesMap(mealsData)[normalizedMealId] || '';
}

function setMealSectionNoteInSnapshot(mealsData = {}, mealId, note) {
    const normalizedMealId = String(mealId || '').trim();
    if (!normalizedMealId) {
        return normalizeMealsDataForMealUi(mealsData || {});
    }

    const preserveEmptyMealIds = getMealKeysFromData(mealsData || {}).filter((mealKey) => !['meal1', 'meal2', 'meal3'].includes(mealKey));
    const nextMealsData = normalizeMealsDataForMealUi(mealsData || {}, {
        preserveEmptyMealIds
    });
    const nextNotes = getMealNotesMap(nextMealsData);
    const normalizedNote = normalizeMealSectionNoteValue(note);

    if (normalizedNote) {
        nextNotes[normalizedMealId] = normalizedNote;
    } else {
        delete nextNotes[normalizedMealId];
    }

    if (Object.keys(nextNotes).length > 0) {
        nextMealsData[MEAL_NOTES_FIELD] = nextNotes;
    } else {
        delete nextMealsData[MEAL_NOTES_FIELD];
    }

    return nextMealsData;
}

function syncMealSectionNoteDom(mealId, note) {
    const noteEl = document.getElementById(`${mealId}-header-note`);
    if (!noteEl) return;

    const normalizedNote = normalizeMealSectionNoteValue(note);
    noteEl.textContent = normalizedNote;
    if (normalizedNote) {
        noteEl.title = normalizedNote;
    } else {
        noteEl.removeAttribute('title');
    }
}

function queueMealsDataSave(cycleRef, dateStr, mealsData, options = {}) {
    const preserveEmptyMealIds = Array.from(new Set([
        ...getExtraMealKeysFromData(mealsData || {}),
        ...(Array.isArray(options.preserveEmptyMealIds) ? options.preserveEmptyMealIds : [])
    ]));
    const normalizedMealsData = normalizeMealsDataForMealUi(mealsData || {}, {
        preserveEmptyMealIds
    });
    const mealPath = cycleRef?.path && dateStr
        ? `${cycleRef.path}/meals/${dateStr}`
        : '';
    const cycleId = String(cycleRef?.id || options.cycleId || state.selectedCycleId || '').trim();

    if (mealPath && isOfflineWorkEnabled()) {
        rememberOptimisticMealSnapshot(mealPath, normalizedMealsData);
    }
    if (cycleId && dateStr && isOfflineWorkEnabled()) {
        writeMealDaySnapshotCache(dateStr, normalizedMealsData, cycleId, {
            preserveEmptyMealIds,
            pendingWrite: true
        });
    }

    return queueMealsDataSaveViaRepository(cycleRef, dateStr, normalizedMealsData, {
        ...options,
        preserveEmptyMealIds,
        onError: (error) => {
            console.error('[meal-save] failed:', error);
            if (error && typeof error === 'object') {
                try {
                    Object.defineProperty(error, 'mealWriteHandled', {
                        configurable: true,
                        value: true
                    });
                } catch (_) {}
            }
            if (mealPath) {
                clearOptimisticMealSnapshot(mealPath, normalizedMealsData);
            }
            options.onError?.(error);
            showToast(
                options.localFallbackMessage
                || (isOnlineOnlyWorkMode()
                    ? 'Не удалось сохранить изменение. Проверьте интернет и повторите.'
                    : 'Не удалось сохранить изменение на устройстве. Освободите место и повторите.')
            );
        }
    });
}

function saveSelectedDateMealsData(cycleRef, dateStr, mealsData, options = {}) {
    return queueMealsDataSave(cycleRef, dateStr, mealsData, {
        ...options,
        propagateError: true,
        delayMs: Number.isFinite(options.delayMs) ? Math.max(0, Number(options.delayMs)) : 0
    });
}

async function saveSelectedMealItems(mealId, items, options = {}) {
    const cycleRef = getCycleDocRef();
    const dateStr = options.dateStr || state.selectedDate;
    if (!cycleRef || !dateStr || !mealId) return;

    const preserveEmptyMealIds = new Set(
        [
            ...getExtraMealKeysFromData(state.mealsData || {}),
            ...(Array.isArray(options.preserveEmptyMealIds) ? options.preserveEmptyMealIds : [])
        ]
            .map((value) => String(value || '').trim())
            .filter(Boolean)
    );
    const previousMealsData = normalizeMealsDataForMealUi(state.mealsData || {}, {
        preserveEmptyMealIds: [...preserveEmptyMealIds]
    });
    const nextMealsData = normalizeMealsDataForMealUi(previousMealsData, {
        preserveEmptyMealIds: [...preserveEmptyMealIds]
    });
    const nextItems = cloneMealItemsArray(items);

    if (nextItems.length > 0 || preserveEmptyMealIds.has(mealId)) {
        nextMealsData[mealId] = nextItems;
    } else {
        delete nextMealsData[mealId];
    }

    applySelectedDateMealsData(nextMealsData, dateStr, {
        preserveEmptyMealIds: [...preserveEmptyMealIds]
    });
    refreshMountedMealMainFromLocalData(nextMealsData, dateStr);
    try {
        await saveSelectedDateMealsData(cycleRef, dateStr, nextMealsData, {
            preserveEmptyMealIds: [...preserveEmptyMealIds]
        });
    } catch (error) {
        rollbackSelectedMealSnapshot(dateStr, nextMealsData, previousMealsData, {
            preserveEmptyMealIds: [...preserveEmptyMealIds]
        });
        throw error;
    }
}

async function saveMealSectionNote(mealId, note) {
    const cycleRef = getCycleDocRef();
    const dateStr = state.selectedDate;
    if (!cycleRef || !dateStr || !mealId) return;

    const previousMealsData = normalizeMealsDataForMealUi(state.mealsData || {});
    const preserveEmptyMealIds = getMealKeysFromData(previousMealsData).filter((mealKey) => !['meal1', 'meal2', 'meal3'].includes(mealKey));
    const nextMealsData = setMealSectionNoteInSnapshot(previousMealsData, mealId, note);

    applySelectedDateMealsData(nextMealsData, dateStr, {
        preserveEmptyMealIds: [...preserveEmptyMealIds]
    });
    syncMealSectionNoteDom(mealId, note);

    try {
        return await queueMealsDataSave(cycleRef, dateStr, nextMealsData, {
            preserveEmptyMealIds,
            delayMs: 0,
            propagateError: true,
            localFallbackMessage: 'Комментарий сохранен на устройстве. Выгрузим его автоматически.'
        });
    } catch (error) {
        rollbackSelectedMealSnapshot(dateStr, nextMealsData, previousMealsData, {
            preserveEmptyMealIds
        });
        throw error;
    }
}

function openMealSectionNoteModal(meal) {
    if (!meal?.id) return;

    const currentNote = getMealSectionNote(state.mealsData || {}, meal.id);
    const overlay = createElement('div', 'modal-overlay active');
    const modal = createElement('div', 'modal-content modal-compact modal-text-input');
    modal.style.maxWidth = '420px';
    modal.style.width = 'calc(100% - 32px)';

    const title = createElement('h3', 'modal-title', 'Комментарий к приему');
    const textarea = document.createElement('textarea');
    textarea.className = 'comment-input meal-note-modal-input';
    textarea.rows = 3;
    textarea.placeholder = 'Например: после тренировки, перед тренировкой, 18:30';
    textarea.maxLength = MEAL_NOTE_MAX_LENGTH;
    textarea.value = currentNote;

    const hint = createElement('p', 'muted', `Ограничение: до ${MEAL_NOTE_MAX_LENGTH} символов`);

    const controls = createElement('div', 'modal-controls');
    const cancelBtn = createElement('button', 'btn btn-secondary cancel-btn', 'Отмена');
    const saveBtn = createElement('button', 'btn btn-primary', 'Сохранить');
    controls.append(cancelBtn, saveBtn);

    modal.append(title, textarea, hint, controls);
    overlay.append(modal);
    document.body.append(overlay);

    const close = () => {
        overlay.classList.remove('active');
        setTimeout(() => overlay.remove(), 180);
    };

    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
            close();
        }
    });

    cancelBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
    });

    saveBtn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();

        const nextNote = normalizeMealSectionNoteValue(textarea.value);
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        textarea.disabled = true;

        try {
            await saveMealSectionNote(meal.id, nextNote);
            close();
        } catch (error) {
            console.error('Не удалось сохранить комментарий к приему:', error);
            if (error?.mealWriteHandled !== true) {
                showToast('Не удалось сохранить комментарий к приему');
            }
            saveBtn.disabled = false;
            cancelBtn.disabled = false;
            textarea.disabled = false;
        }
    });
}

async function deleteMealSectionAndPersist(mealId) {
    const cycleRef = getCycleDocRef();
    if (!cycleRef || !state.selectedDate || !mealId) return;

    const previousMealsData = normalizeMealsDataForMealUi(state.mealsData || {});
    const preserveEmptyMealIds = getExtraMealKeysFromData(previousMealsData).filter((key) => key !== mealId);
    const nextMealsData = normalizeMealsDataForMealUi(previousMealsData, {
        preserveEmptyMealIds
    });
    delete nextMealsData[mealId];
    const nextNotes = getMealNotesMap(nextMealsData);
    delete nextNotes[mealId];
    if (Object.keys(nextNotes).length > 0) {
        nextMealsData[MEAL_NOTES_FIELD] = nextNotes;
    } else {
        delete nextMealsData[MEAL_NOTES_FIELD];
    }
    applySelectedDateMealsData(nextMealsData, state.selectedDate, {
        preserveEmptyMealIds
    });
    syncMealSectionStructure(nextMealsData);
    try {
        await saveSelectedDateMealsData(cycleRef, state.selectedDate, nextMealsData, {
            preserveEmptyMealIds
        });
    } catch (error) {
        rollbackSelectedMealSnapshot(state.selectedDate, nextMealsData, previousMealsData, {
            preserveEmptyMealIds
        });
        throw error;
    }
}

// функция сброса
function resetMealsListener() {
    if (unsubscribeMeals) {
        unsubscribeMeals();
        unsubscribeMeals = null;
    }
}
//  Когда меняею цикл, надо ещё сбрасывать подписку и кэш продуктов.
export function resetMealsState() {
    resetMealsListener();
    foodsMapCache = null;
    foodsMapLibraryKey = null;
    foodsMapCachePromise = null;
    foodsMapCachePromiseKey = null;
    foodsMapCacheGeneration += 1;
    recipesCache = null;
    recipesCacheLibraryKey = null;
    recipesCachePromise = null;
    weekMealsPresenceCache = {};
    mealsDataLoadedDate = null;
    monthMealsPresenceCache = {};
    monthMealsPresenceCycleId = null;
    monthMealsDailySummaryCache = {};
    monthMealsDailySummaryCycleId = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;
    foodsPreviewCache = null;
    foodsPreviewCacheKey = null;
    recipesPreviewCache = null;
    recipesPreviewCacheKey = null;
}

export function destroyMealShellState() {
    discardMealOverlayStack();
    if (mealOverlayEl) {
        mealOverlayEl.classList.remove('meal-overlay-layer--search');
        mealOverlayEl.classList.remove('meal-overlay-layer--contained-scroll');
        mealOverlayEl.innerHTML = '';
        mealOverlayEl.style.display = 'none';
    }
    if (mealForegroundRecoveryFrame) {
        cancelAnimationFrame(mealForegroundRecoveryFrame);
        mealForegroundRecoveryFrame = 0;
    }
    mealMainMounted = false;
    mealMainEl = null;
    mealOverlayEl = null;
    mealShellEl = null;
    clearMealBottomNavOverlayMode();
}

function clearStaleMealScrollLocks() {
    if (__activeMealSectionReorder) return;

    document.getElementById('root')?.classList.remove('root-no-scroll', 'meal-calendar-root-locked');
    document.documentElement.classList.remove('meal-reorder-lock');
    document.body.classList.remove('meal-reorder-lock');
}

function getMealScrollTarget() {
    return document.getElementById('root')
        || document.scrollingElement
        || document.documentElement
        || document.body;
}

function getMealScrollY() {
    const target = getMealScrollTarget();
    return target ? target.scrollTop : (window.scrollY || window.pageYOffset || 0);
}

function setMealScrollY(y) {
    const target = getMealScrollTarget();

    if (target) {
        target.scrollTop = y;
    }

    window.scrollTo(0, y);
}

function saveMealPageScroll() {
    const searchScreen = document.querySelector('.meal-search-screen');
    if (searchScreen && state.mealSearchScrollByTab) {
        const tab = state.mealSearchTab || 'all';
        const panel = searchScreen.querySelector(`.meal-search-tab-panel[data-tab="${tab}"]`);
        const scrollHost = panel?.querySelector('.meal-search-list');
        if (scrollHost) {
            state.mealSearchScrollByTab[tab] = scrollHost.scrollTop;
        }
    }
    mealPageScrollY = getMealScrollY();
}

function restoreMealPageScroll() {
    if (!mealScrollRestorePending) return;

    const y = Number(mealPageScrollY || 0);

    requestAnimationFrame(() => {
        setMealScrollY(y);

        requestAnimationFrame(() => {
            setMealScrollY(y);

            setTimeout(() => setMealScrollY(y), 0);
            setTimeout(() => setMealScrollY(y), 40);
            setTimeout(() => {
                setMealScrollY(y);
                mealScrollRestorePending = false;
            }, 120);
        });
    });
}

function resetMealSearchStateOnExit() {
    if (!state.mealSearchQueryByTab || typeof state.mealSearchQueryByTab !== 'object') {
        state.mealSearchQueryByTab = { all: '', products: '', recipes: '', base: '' };
    } else {
        state.mealSearchQueryByTab.all = '';
        state.mealSearchQueryByTab.products = '';
        state.mealSearchQueryByTab.recipes = '';
        state.mealSearchQueryByTab.base = '';
    }

    state.mealSearchQueryNonBase = '';
    state.mealSearchQueryBase = '';

    const searchInputs = document.querySelectorAll('.meal-search-screen:not(.recipe-food-search-screen) .meal-search-input');
    searchInputs.forEach((input) => {
        if (!(input instanceof HTMLInputElement)) return;
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

function syncMealRootScrollAvailability() {
    const root = document.getElementById('root');
    if (!root) return;

    const hasScrollableOverflow = root.scrollHeight > root.clientHeight + 1;
    root.classList.remove('root-no-scroll');

    if (!hasScrollableOverflow) {
        root.scrollTop = 0;
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
    }
}

function scheduleMealRootScrollAvailabilitySync() {
    requestAnimationFrame(() => {
        syncMealRootScrollAvailability();
        requestAnimationFrame(syncMealRootScrollAvailability);
    });
    window.setTimeout(syncMealRootScrollAvailability, 160);
    window.setTimeout(syncMealRootScrollAvailability, 360);
}

function getWeekDates(dateStr) {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    const weekday = (date.getDay() + 6) % 7;

    const monday = new Date(year, month - 1, day);
    monday.setDate(monday.getDate() - weekday);

    const week = [];

    for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        week.push(formatLocalDate(d));
    }

    return week;
}

const WEEK_DAY_CHECK_MARKUP = `
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 512 512">
        <title>Checkmark-sharp SVG Icon</title>
        <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="44" d="M416 128L192 384l-96-96"></path>
    </svg>
`;

function getWeekPresenceCacheKey(weekDates = [], cycleId = state.selectedCycleId) {
    const first = weekDates[0] || 'no-start';
    const last = weekDates[weekDates.length - 1] || 'no-end';
    return `${cycleId || 'no-cycle'}__${first}__${last}`;
}

function getWeekPresenceStorageKey(cacheKey) {
    return `mealWeekPresence:${cacheKey}`;
}

function normalizeWeekPresenceForDates(weekDates = [], presence = {}) {
    const normalized = {};
    weekDates.forEach(date => {
        normalized[date] = Boolean(presence?.[date]);
    });
    return normalized;
}

function readWeekMealsPresenceCache(weekDates = [], cycleId = state.selectedCycleId) {
    if (!isOfflineWorkEnabled()) return null;
    if (!weekDates.length) return null;

    const cacheKey = getWeekPresenceCacheKey(weekDates, cycleId);
    if (weekMealsPresenceCache[cacheKey]) {
        return normalizeWeekPresenceForDates(weekDates, weekMealsPresenceCache[cacheKey]);
    }

    try {
        const raw = localStorage.getItem(getWeekPresenceStorageKey(cacheKey));
        if (raw) {
            const parsed = JSON.parse(raw);
            const presence = parsed?.presence || parsed;
            if (presence && typeof presence === 'object') {
                weekMealsPresenceCache[cacheKey] = normalizeWeekPresenceForDates(weekDates, presence);
                return weekMealsPresenceCache[cacheKey];
            }
        }
    } catch (_) {
        // fallback ниже соберет неделю из месячного индекса
    }

    const indexedPresence = readWeekMealsPresenceFromMonthIndexes(weekDates, cycleId);
    if (!indexedPresence) return null;
    weekMealsPresenceCache[cacheKey] = indexedPresence;
    writeWeekMealsPresenceCache(weekDates, indexedPresence, cycleId);
    return indexedPresence;
}

function writeWeekMealsPresenceCache(weekDates = [], presence = {}, cycleId = state.selectedCycleId) {
    if (!isOfflineWorkEnabled()) return;
    if (!weekDates.length) return;

    const cacheKey = getWeekPresenceCacheKey(weekDates, cycleId);
    const normalized = normalizeWeekPresenceForDates(weekDates, presence);
    weekMealsPresenceCache[cacheKey] = normalized;

    try {
        localStorage.setItem(
            getWeekPresenceStorageKey(cacheKey),
            JSON.stringify({ savedAt: Date.now(), presence: normalized })
        );
    } catch (_) {}
}

function readWeekMealsPresenceFromMonthIndexes(weekDates = [], cycleId = state.selectedCycleId) {
    const result = normalizeWeekPresenceForDates(weekDates);
    let hasKnownDay = false;

    weekDates.forEach((dateStr) => {
        const monthKey = String(dateStr || '').slice(0, 7);
        const index = readMealMonthIndexCache(monthKey, cycleId);
        const entry = index?.days?.[dateStr];
        if (!entry) return;
        hasKnownDay = true;
        result[dateStr] = Boolean(entry.hasFood);
    });

    return hasKnownDay ? result : null;
}

function updateCachedWeekPresenceForDate(dateStr, hasFood, cycleId = state.selectedCycleId) {
    if (!dateStr) return;
    const weekDates = getWeekDates(dateStr);
    const cached = readWeekMealsPresenceCache(weekDates, cycleId) || normalizeWeekPresenceForDates(weekDates);
    cached[dateStr] = Boolean(hasFood);
    writeWeekMealsPresenceCache(weekDates, cached, cycleId);
}

function applyWeekRowPresence(presence = {}, root = mealMainEl) {
    const scope = root || document;
    scope.querySelectorAll?.('.week-day-item').forEach(btn => {
        const date = btn.dataset.date;
        if (!date || !(date in presence)) return;
        btn.classList.toggle('has-food', Boolean(presence[date]));

        const check = btn.querySelector('.week-day-check');
        if (check && check.innerHTML.trim() !== WEEK_DAY_CHECK_MARKUP.trim()) {
            check.innerHTML = WEEK_DAY_CHECK_MARKUP;
        }
    });
}


function getMealKeysFromData(mealsData = {}) {
    const defaultKeys = ['meal1', 'meal2', 'meal3'];

    const extraKeys = Object.keys(mealsData)
        .filter(key => /^meal\d+$/.test(key))
        .filter(key => !defaultKeys.includes(key))
        .sort((a, b) => {
            const aNum = parseInt(a.replace('meal', ''), 10);
            const bNum = parseInt(b.replace('meal', ''), 10);
            return aNum - bNum;
        });

    return [...defaultKeys, ...extraKeys];
}

function getExplicitExtraMealKeysFromSnapshot(mealsData = {}) {
    const defaultKeys = ['meal1', 'meal2', 'meal3'];
    const keys = new Set();

    Object.keys(mealsData || {}).forEach((key) => {
        if (/^meal\d+$/.test(key) && !defaultKeys.includes(key) && Array.isArray(mealsData[key])) {
            keys.add(key);
        }
    });

    const notes = mealsData?.[MEAL_NOTES_FIELD];
    if (notes && typeof notes === 'object' && !Array.isArray(notes)) {
        Object.keys(notes).forEach((key) => {
            if (/^meal\d+$/.test(key) && !defaultKeys.includes(key)) {
                keys.add(key);
            }
        });
    }

    return [...keys].sort((a, b) => {
        const aNum = parseInt(a.replace('meal', ''), 10);
        const bNum = parseInt(b.replace('meal', ''), 10);
        return aNum - bNum;
    });
}

function getExtraMealKeysFromData(mealsData = {}) {
    return getMealKeysFromData(mealsData || {}).filter((mealKey) => !['meal1', 'meal2', 'meal3'].includes(mealKey));
}

function normalizeMealsDataForMealUi(mealsData = {}, options = {}) {
    const preserveEmptyMealIds = Array.from(new Set([
        ...getExplicitExtraMealKeysFromSnapshot(mealsData || {}),
        ...(Array.isArray(options.preserveEmptyMealIds) ? options.preserveEmptyMealIds : [])
    ]));

    return normalizeMealsDataSnapshot(mealsData || {}, {
        ...options,
        preserveEmptyMealIds
    });
}

function formatLocalDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}
function parseLocalDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
}

function getMonthStart(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date, delta) {
    return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function isSameDay(dateA, dateB) {
    return (
        dateA.getFullYear() === dateB.getFullYear() &&
        dateA.getMonth() === dateB.getMonth() &&
        dateA.getDate() === dateB.getDate()
    );
}

function isSameMonth(dateA, dateB) {
    return (
        dateA.getFullYear() === dateB.getFullYear() &&
        dateA.getMonth() === dateB.getMonth()
    );
}

function getCalendarMonthMatrix(monthDate) {
    const firstDay = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // понедельник = 0
    const gridStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1 - startWeekday);

    const cells = [];

    for (let i = 0; i < 42; i++) {
        const d = new Date(gridStart);
        d.setDate(gridStart.getDate() + i);
        cells.push(d);
    }

    return cells;
}

function getCalendarMonthTitle(date) {
    const months = [
        'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
        'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'
    ];
    return months[date.getMonth()];
}

function getMealSummaryVisibleMonth() {
    const parsed = parseMealSummaryMonthKey(state.mealSummaryMonth);
    if (parsed) return parsed;

    const fallback = state.mealSummarySelectedDate ? parseLocalDate(state.mealSummarySelectedDate) : new Date();
    return getMonthStart(fallback);
}

function setMealSummaryVisibleMonth(monthDate) {
    state.mealSummaryMonth = getMealSummaryMonthKey(getMonthStart(monthDate));
}

function formatMacro(value, digits = 1) {
    const num = Number(value || 0);
    return num.toFixed(digits).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
}

function getSelectedCycle() {
    return state.cycles?.find(c => c.id === state.selectedCycleId) || null;
}

function patchMealGoalConfigInLocalState(nextMealGoalConfig) {
    if (!Array.isArray(state.cycles)) return;

    const normalizedConfig = nextMealGoalConfig
        ? normalizeMealGoalConfigForState(nextMealGoalConfig)
        : null;

    state.cycles = state.cycles.map(cycle => {
        if (cycle.id !== state.selectedCycleId) return cycle;

        return {
            ...cycle,
            mealGoalConfig: normalizedConfig
        };
    });
}

function normalizeMealGoalConfigForState(config = {}) {
    const next = { ...config };

    if (typeof next.baseGoal === 'undefined') {
        delete next.baseGoal;
    }

    if (typeof next.intervalPreset === 'undefined') {
        delete next.intervalPreset;
    }

    if (!Array.isArray(next.weekdayPresets)) {
        next.weekdayPresets = [];
    }

    if (next.activityTargets && typeof next.activityTargets === 'object') {
        const activityTargets = normalizeMealActivityTargets(next.activityTargets);
        if (activityTargets.activeKcal || activityTargets.steps) {
            next.activityTargets = activityTargets;
        } else {
            delete next.activityTargets;
        }
    }

    return next;
}

function getMealGoalActivityTargets(config = getMealGoalConfigFromSelectedCycle()) {
    return normalizeMealActivityTargets(config?.activityTargets || {});
}

function getMealGoalConfigFromSelectedCycle() {
    const currentCycle = getSelectedCycle();
    return currentCycle?.mealGoalConfig || null;
}

function getActiveMealGoalForDate(dateStr = state.selectedDate) {
    const config = getMealGoalConfigFromSelectedCycle();
    if (!config) return null;

    if (config.intervalPreset) {
        const intervalGoal = resolveIntervalGoal(config.intervalPreset, dateStr);
        if (intervalGoal?.calories) return intervalGoal;
    }

    const weekdayGoal = resolveWeekdayGoal(config.weekdayPresets || [], dateStr);
    if (weekdayGoal?.calories) return weekdayGoal;

    if (config.baseGoal?.calories) {
        return normalizeGoal(config.baseGoal);
    }

    return null;
}

function getSavedMealGoalFromSelectedCycle() {
    return getActiveMealGoalForDate(state.selectedDate);
}

function clampMealPercent(value) {
    return Math.max(0, Math.min(100, Number(value || 0)));
}

function buildMealProgressArc({ eaten, target }) {
    const percent = target > 0 ? clampMealPercent((eaten / target) * 100) : 0;

    const arcPath = `
        M 62 122
        A 60 60 0 1 1 158 122
    `;

    return `
        <div class="meal-summary-arc-wrap">
            <svg class="meal-summary-arc" viewBox="0 0 220 150" width="220" height="150" aria-hidden="true">
                <path
                    class="meal-summary-arc-track"
                    d="${arcPath}"
                    pathLength="100"
                ></path>
                <path
                    class="meal-summary-arc-progress"
                    d="${arcPath}"
                    pathLength="100"
                    stroke-dasharray="${percent} 100"
                ></path>
            </svg>
        </div>
    `;
}

function buildMealSplitArc({ carbsKcal, fatKcal, proteinKcal, totalKcal }) {
    const total = Math.max(1, Number(totalKcal || 0));

    const carbsPct = (Number(carbsKcal || 0) / total) * 100;
    const fatPct = (Number(fatKcal || 0) / total) * 100;
    const proteinPct = (Number(proteinKcal || 0) / total) * 100;

    const safeCarbs = clampMealPercent(carbsPct);
    const safeFat = clampMealPercent(fatPct);
    const safeProtein = clampMealPercent(proteinPct);

    const arcPath = `
        M 62 122
        A 60 60 0 1 1 158 122
    `;

    return `
        <div class="meal-summary-arc-wrap">
            <svg class="meal-summary-arc" viewBox="0 0 220 150" width="220" height="150" aria-hidden="true">
                <path
                    class="meal-summary-arc-track"
                    d="${arcPath}"
                    pathLength="100"
                ></path>

                <path
                    class="meal-summary-arc-progress meal-summary-arc-carbs"
                    d="${arcPath}"
                    pathLength="100"
                    stroke-dasharray="${safeCarbs} 100"
                    stroke-dashoffset="0"
                ></path>

                <path
                    class="meal-summary-arc-progress meal-summary-arc-fat"
                    d="${arcPath}"
                    pathLength="100"
                    stroke-dasharray="${safeFat} 100"
                    stroke-dashoffset="-${safeCarbs}"
                ></path>

                <path
                    class="meal-summary-arc-progress meal-summary-arc-protein"
                    d="${arcPath}"
                    pathLength="100"
                    stroke-dasharray="${safeProtein} 100"
                    stroke-dashoffset="-${safeCarbs + safeFat}"
                ></path>
            </svg>
        </div>
    `;
}

function buildMealSummaryCurrentCard({
    eatenCalories,
    eatenProtein,
    eatenFat,
    eatenCarbs,
    carbsPercent,
    fatPercent,
    proteinPercent
}) {
    const circumference = 301.59;
    const carbsLen = (clampMealPercent(carbsPercent) / 100) * circumference;
    const fatLen = (clampMealPercent(fatPercent) / 100) * circumference;
    const proteinLen = (clampMealPercent(proteinPercent) / 100) * circumference;

    return `
        <div class="meal-summary-current-card food-current-card">
            <div class="food-current-ring-block">
                <div class="food-current-ring">
                    <svg viewBox="0 0 120 120" class="food-ring-svg">
                        <circle class="food-ring-bg" cx="60" cy="60" r="48"></circle>

                        <circle
                            class="food-ring-segment food-ring-carbs"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${carbsLen} ${circumference}"
                            stroke-dashoffset="0"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-fat"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${fatLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen}"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-protein"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${proteinLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen + fatLen}"
                        ></circle>
                    </svg>

                    <div class="food-ring-center">
                        <div class="food-ring-kcal">${eatenCalories}</div>
                        <div class="food-ring-label">ккал</div>
                    </div>
                </div>
            </div>

            <div class="food-current-macros">
                <div class="food-current-macro food-current-macro-carbs">
                    <div class="food-current-percent">${Math.round(carbsPercent)} %</div>
                    <div class="food-current-grams">${String(formatMacro(eatenCarbs, 1)).replace('.', ',')} г</div>
                    <div class="food-current-name">Углев.</div>
                </div>

                <div class="food-current-macro food-current-macro-fat">
                    <div class="food-current-percent">${Math.round(fatPercent)} %</div>
                    <div class="food-current-grams">${String(formatMacro(eatenFat, 1)).replace('.', ',')} г</div>
                    <div class="food-current-name">Жиры</div>
                </div>

                <div class="food-current-macro food-current-macro-protein">
                    <div class="food-current-percent">${Math.round(proteinPercent)} %</div>
                    <div class="food-current-grams">${String(formatMacro(eatenProtein, 1)).replace('.', ',')} г</div>
                    <div class="food-current-name">Белки</div>
                </div>
            </div>
        </div>
    `;
}

function bindMealNoGoalSummaryToggle(root = document) {
    const card = root.querySelector?.('.meal-summary-card-no-goal');
    if (!card) return;

    const setMode = (enabled) => {
        mealNoGoalSummaryCurrentMode = Boolean(enabled);
        localStorage.setItem(
            MEAL_NO_GOAL_SUMMARY_VIEW_KEY,
            mealNoGoalSummaryCurrentMode ? 'current' : 'arc'
        );
        card.classList.toggle('meal-summary-card-no-goal--current', mealNoGoalSummaryCurrentMode);
        card.setAttribute('aria-pressed', mealNoGoalSummaryCurrentMode ? 'true' : 'false');
    };

    card.addEventListener('click', () => {
        setMode(!mealNoGoalSummaryCurrentMode);
    });

    card.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        setMode(!mealNoGoalSummaryCurrentMode);
    });
}

function formatMealCompactValue(value) {
    return String(formatMacro(value, 1)).replace('.', ',');
}

function buildMealGoalCompactMacro({ title, eaten, target, percent }) {
    return `
        <div class="meal-summary-goal-compact-macro">
            <div class="meal-summary-goal-compact-title">${title}</div>
            <div class="meal-summary-bar-track meal-summary-goal-compact-track">
                <div class="meal-summary-bar-fill" style="width:${clampMealPercent(percent)}%;"></div>
            </div>
            <div class="meal-summary-goal-compact-eaten">${formatMealCompactValue(eaten)}</div>
            <div class="meal-summary-goal-compact-target">
                <span>/</span>
                <strong>${formatMealCompactValue(target)}</strong>
            </div>
        </div>
    `;
}

function buildMealGoalCompactCard({
    eatenCalories,
    caloriesGoal,
    caloriesData,
    proteinData,
    fatData,
    carbsData
}) {
    return `
        <div class="meal-summary-goal-compact-card">
            <div class="meal-summary-goal-compact-energy">
                <div class="meal-summary-center meal-summary-goal-compact-center">
                    ${buildMealProgressArc({
                        eaten: caloriesData.eaten,
                        target: caloriesData.target
                    })}
                    <div class="meal-summary-center-text meal-summary-goal-compact-center-text">
                        <div class="meal-summary-center-value">${eatenCalories}</div>
                        <div class="meal-summary-center-label">Ккал</div>
                    </div>
                </div>
                <div class="meal-summary-goal-compact-energy-target">
                    <span>/</span>
                    <strong>${Math.round(Number(caloriesGoal || 0))}</strong>
                </div>
            </div>

            ${buildMealGoalCompactMacro({
                title: 'Белки',
                eaten: proteinData.eaten,
                target: proteinData.target,
                percent: proteinData.percent
            })}

            ${buildMealGoalCompactMacro({
                title: 'Жиры',
                eaten: fatData.eaten,
                target: fatData.target,
                percent: fatData.percent
            })}

            ${buildMealGoalCompactMacro({
                title: 'Углеводы',
                eaten: carbsData.eaten,
                target: carbsData.target,
                percent: carbsData.percent
            })}
        </div>
    `;
}

function buildMealGoalTopSection({
    eatenCalories,
    caloriesGoal,
    caloriesData,
    burnedCalories = null
}) {
    const hasBurnedCalories = Number.isFinite(Number(burnedCalories)) && Number(burnedCalories) > 0;
    const burnedLabel = hasBurnedCalories ? Math.round(Number(burnedCalories)) : '—';

    return `
        <div class="meal-summary-side meal-summary-side-left">
            <div class="meal-summary-side-value">${eatenCalories}</div>
            <div class="meal-summary-side-label">Съедено</div>
        </div>

        <div class="meal-summary-center">
            ${buildMealProgressArc({
                eaten: caloriesData.eaten,
                target: caloriesData.target
            })}
            <div class="meal-summary-center-text">
                <div class="meal-summary-center-value">${caloriesGoal}</div>
                <div class="meal-summary-center-label">Цель</div>
            </div>
        </div>

        <div class="meal-summary-side meal-summary-side-right">
            <button
                type="button"
                class="meal-summary-side-value meal-summary-burned-btn"
                data-meal-health-sync-btn="1"
                aria-label="${hasBurnedCalories ? 'Обновить расход калорий из Apple Health' : 'Получить расход калорий из Apple Health'}"
            >${burnedLabel}</button>
            <div class="meal-summary-side-label">Потрачено</div>
        </div>
    `;
}

function buildMealGoalBarsSection({
    proteinData,
    fatData,
    carbsData
}) {
    return `
        ${buildMealGoalBar({
            title: 'Белки',
            eaten: proteinData.eaten,
            target: proteinData.target,
            percent: proteinData.percent
        })}

        ${buildMealGoalBar({
            title: 'Жиры',
            eaten: fatData.eaten,
            target: fatData.target,
            percent: fatData.percent
        })}

        ${buildMealGoalBar({
            title: 'Углеводы',
            eaten: carbsData.eaten,
            target: carbsData.target,
            percent: carbsData.percent
        })}
    `;
}

function buildMealGoalCompactCardContent({
    eatenCalories,
    caloriesGoal,
    caloriesData,
    proteinData,
    fatData,
    carbsData
}) {
    return `
        <div class="meal-summary-goal-compact-energy">
            <div class="meal-summary-center meal-summary-goal-compact-center">
                ${buildMealProgressArc({
                    eaten: caloriesData.eaten,
                    target: caloriesData.target
                })}
                <div class="meal-summary-center-text meal-summary-goal-compact-center-text">
                    <div class="meal-summary-center-value">${eatenCalories}</div>
                    <div class="meal-summary-center-label">Ккал</div>
                </div>
            </div>
            <div class="meal-summary-goal-compact-energy-target">
                <span>/</span>
                <strong>${Math.round(Number(caloriesGoal || 0))}</strong>
            </div>
        </div>

        ${buildMealGoalCompactMacro({
            title: 'Белки',
            eaten: proteinData.eaten,
            target: proteinData.target,
            percent: proteinData.percent
        })}

        ${buildMealGoalCompactMacro({
            title: 'Жиры',
            eaten: fatData.eaten,
            target: fatData.target,
            percent: fatData.percent
        })}

        ${buildMealGoalCompactMacro({
            title: 'Углеводы',
            eaten: carbsData.eaten,
            target: carbsData.target,
            percent: carbsData.percent
        })}
    `;
}

function handleMealMacrosHealthSync() {
    const dateStr = state.selectedDate || formatLocalDate(new Date());

    if (state.currentMode !== 'own') {
        showToast('Apple Health доступен только в личном режиме');
        return;
    }

    if (isOfflineModeActive()) {
        showToast(APPLE_HEALTH_ONLINE_ONLY_MESSAGE);
        return;
    }

    const result = launchAppleHealthShortcut({
        date: dateStr,
        target: APPLE_HEALTH_MEAL_MAIN_TARGET,
        baselineSignature: buildAppleHealthDataSignature(
            getCachedMealHealthDailyForDate(dateStr)
                || readPersistedAppleHealthDaily(dateStr)
        )
    });

    if (!result?.ok) {
        if (result?.reason === 'unsupported_platform') {
            showToast('Запуск команды доступен через iPhone или iPad');
            return;
        }
        if (result?.reason === 'missing_uid') {
            showToast('Не удалось определить пользователя');
            return;
        }
        showToast('Не удалось запустить команду');
        return;
    }

    if (isStandalonePwaDisplayMode()) {
        showToast('После выполнения команды вернитесь в приложение Training Diary');
    }
}

function attachMealGoalSummaryHealthActions(root = document) {
    const buttons = root.querySelectorAll?.('[data-meal-health-sync-btn="1"]') || [];

    buttons.forEach((button) => {
        if (!(button instanceof HTMLElement)) return;
        attachMealPressedClassEffect(button, 'meal-control-pressed');
        if (button.dataset.mealHealthSyncBound === '1') return;
        button.dataset.mealHealthSyncBound = '1';
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            handleMealMacrosHealthSync();
        });
    });
}

function bindMealGoalSummaryToggle(root = document) {
    const card = root.querySelector?.('.meal-summary-card-goal');
    if (!card) return;

    const setMode = (enabled) => {
        mealGoalSummaryCurrentMode = Boolean(enabled);
        localStorage.setItem(
            MEAL_GOAL_SUMMARY_VIEW_KEY,
            mealGoalSummaryCurrentMode ? 'current' : 'arc'
        );
        card.classList.toggle('meal-summary-card-goal--current', mealGoalSummaryCurrentMode);
        card.setAttribute('aria-pressed', mealGoalSummaryCurrentMode ? 'true' : 'false');
    };

    card.querySelectorAll('.meal-summary-top-goal, .meal-summary-goal-compact-card').forEach((target) => {
        target.addEventListener('click', () => {
            setMode(!mealGoalSummaryCurrentMode);
        });
    });

    card.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        setMode(!mealGoalSummaryCurrentMode);
    });
}

function buildMealGoalBar({ title, eaten, target, percent }) {
    return `
        <div class="meal-summary-bar-item">
            <div class="meal-summary-bar-title">${title}</div>
            <div class="meal-summary-bar-track">
                <div class="meal-summary-bar-fill" style="width:${clampMealPercent(percent)}%;"></div>
            </div>
            <div class="meal-summary-bar-value">
                <span class="meal-summary-bar-value-current">
                ${formatMacro(eaten, 1)}
                </span>
                <span class="meal-summary-bar-value-separator"> / </span>
                <span class="meal-summary-bar-value-target">
                ${formatMacro(target, 1)} г
                </span>
            </div>
        </div>
    `;
}

function buildMealFactBar({ title, value, percent }) {
    return `
        <div class="meal-summary-bar-item meal-summary-bar-item-fact">
            <div class="meal-summary-bar-title">${title}</div>

            <div class="meal-summary-bar-value meal-summary-bar-value-fact">
                ${String(formatMacro(value, 1)).replace('.', ',')} г
            </div>

            <div class="meal-summary-bar-percent meal-summary-bar-percent-fact">
                ${Math.round(percent)} %
            </div>
        </div>
    `;
}

function buildMealNoGoalTopSection({
    eatenCalories,
    carbsKcal,
    fatKcal,
    proteinKcal
}) {
    return `
        <div class="meal-summary-center meal-summary-center-no-goal">
            ${buildMealSplitArc({
                carbsKcal,
                fatKcal,
                proteinKcal,
                totalKcal: eatenCalories
            })}
            <div class="meal-summary-center-text">
                <div class="meal-summary-center-value">${eatenCalories}</div>
                <div class="meal-summary-center-label">Всего</div>
            </div>
        </div>
    `;
}

function buildMealFactBarsSection({
    eatenProtein,
    eatenFat,
    eatenCarbs,
    proteinPercent,
    fatPercent,
    carbsPercent
}) {
    return `
        ${buildMealFactBar({
            title: 'Белки',
            value: eatenProtein,
            percent: proteinPercent
        })}

        ${buildMealFactBar({
            title: 'Жиры',
            value: eatenFat,
            percent: fatPercent
        })}

        ${buildMealFactBar({
            title: 'Углеводы',
            value: eatenCarbs,
            percent: carbsPercent
        })}
    `;
}

function buildMealSummaryCurrentCardContent({
    eatenCalories,
    eatenProtein,
    eatenFat,
    eatenCarbs,
    carbsPercent,
    fatPercent,
    proteinPercent
}) {
    const circumference = 301.59;
    const carbsLen = (clampMealPercent(carbsPercent) / 100) * circumference;
    const fatLen = (clampMealPercent(fatPercent) / 100) * circumference;
    const proteinLen = (clampMealPercent(proteinPercent) / 100) * circumference;

    return `
        <div class="food-current-ring-block">
            <div class="food-current-ring">
                <svg viewBox="0 0 120 120" class="food-ring-svg">
                    <circle class="food-ring-bg" cx="60" cy="60" r="48"></circle>

                    <circle
                        class="food-ring-segment food-ring-carbs"
                        cx="60"
                        cy="60"
                        r="48"
                        stroke-dasharray="${carbsLen} ${circumference}"
                        stroke-dashoffset="0"
                    ></circle>

                    <circle
                        class="food-ring-segment food-ring-fat"
                        cx="60"
                        cy="60"
                        r="48"
                        stroke-dasharray="${fatLen} ${circumference}"
                        stroke-dashoffset="-${carbsLen}"
                    ></circle>

                    <circle
                        class="food-ring-segment food-ring-protein"
                        cx="60"
                        cy="60"
                        r="48"
                        stroke-dasharray="${proteinLen} ${circumference}"
                        stroke-dashoffset="-${carbsLen + fatLen}"
                    ></circle>
                </svg>

                <div class="food-ring-center">
                    <div class="food-ring-kcal">${eatenCalories}</div>
                    <div class="food-ring-label">ккал</div>
                </div>
            </div>
        </div>

        <div class="food-current-macros">
            <div class="food-current-macro food-current-macro-carbs">
                <div class="food-current-percent">${Math.round(carbsPercent)} %</div>
                <div class="food-current-grams">${String(formatMacro(eatenCarbs, 1)).replace('.', ',')} г</div>
                <div class="food-current-name">Углев.</div>
            </div>

            <div class="food-current-macro food-current-macro-fat">
                <div class="food-current-percent">${Math.round(fatPercent)} %</div>
                <div class="food-current-grams">${String(formatMacro(eatenFat, 1)).replace('.', ',')} г</div>
                <div class="food-current-name">Жиры</div>
            </div>

            <div class="food-current-macro food-current-macro-protein">
                <div class="food-current-percent">${Math.round(proteinPercent)} %</div>
                <div class="food-current-grams">${String(formatMacro(eatenProtein, 1)).replace('.', ',')} г</div>
                <div class="food-current-name">Белки</div>
            </div>
        </div>
    `;
}

function patchMealGoalSummaryCard(card, data) {
    if (!card) return false;

    card.classList.toggle('meal-summary-card-goal--current', mealGoalSummaryCurrentMode);
    card.setAttribute('aria-pressed', mealGoalSummaryCurrentMode ? 'true' : 'false');

    const top = card.querySelector('.meal-summary-top-goal');
    if (top) {
        top.innerHTML = buildMealGoalTopSection(data);
    }

    const bars = card.querySelector('.meal-summary-bars');
    if (bars) {
        bars.innerHTML = buildMealGoalBarsSection(data);
    }

    const compact = card.querySelector('.meal-summary-goal-compact-card');
    if (compact) {
        compact.innerHTML = buildMealGoalCompactCardContent(data);
    }

    attachMealGoalSummaryHealthActions(card);

    return true;
}

function patchMealNoGoalSummaryCard(card, data) {
    if (!card) return false;

    card.classList.toggle('meal-summary-card-no-goal--current', mealNoGoalSummaryCurrentMode);
    card.setAttribute('aria-pressed', mealNoGoalSummaryCurrentMode ? 'true' : 'false');

    const top = card.querySelector('.meal-summary-top-no-goal');
    if (top) {
        top.innerHTML = buildMealNoGoalTopSection(data);
    }

    const bars = card.querySelector('.meal-summary-bars-fact');
    if (bars) {
        bars.innerHTML = buildMealFactBarsSection(data);
    }

    const currentCard = card.querySelector('.meal-summary-current-card');
    if (currentCard) {
        currentCard.innerHTML = buildMealSummaryCurrentCardContent(data);
    }

    return true;
}

function getMealMacrosSkeletonHtml() {
    return `
        <div class="meal-summary-card meal-summary-skeleton">
            <div class="meal-summary-top meal-summary-top-goal">
                <div class="meal-summary-side meal-summary-side-left">
                    <div class="meal-summary-side-value"></div>
                    <div class="meal-summary-side-label"></div>
                </div>

                <div class="meal-summary-center">
                    <div class="meal-summary-arc-wrap"></div>
                </div>

                <div class="meal-summary-side meal-summary-side-right">
                    <div class="meal-summary-side-value"></div>
                    <div class="meal-summary-side-label"></div>
                </div>
            </div>

            <div class="meal-summary-bars">
                <div class="meal-summary-bar-item"></div>
                <div class="meal-summary-bar-item"></div>
                <div class="meal-summary-bar-item"></div>
            </div>
        </div>
    `;
}


function renderMealMacrosRow(total = { p: 0, f: 0, c: 0, cal: 0 }) {
    const row = document.getElementById('meal-macros-row');
    if (!row) return;

    const goal = getSavedMealGoalFromSelectedCycle();

    const eatenCalories = Math.round(Number(total.cal || 0));
    const eatenProtein = Number(total.p || 0);
    const eatenFat = Number(total.f || 0);
    const eatenCarbs = Number(total.c || 0);

    const hasGoal = !!Number(goal?.calories || 0);

    if (hasGoal) {
        const caloriesGoal = Number(goal.calories || 0);
        const proteinGoal = Number(goal.protein || 0);
        const fatGoal = Number(goal.fat || 0);
        const carbsGoal = Number(goal.carbs || 0);

        const caloriesData = getMealGoalProgress(eatenCalories, caloriesGoal);
        const proteinData = getMealGoalProgress(eatenProtein, proteinGoal);
        const fatData = getMealGoalProgress(eatenFat, fatGoal);
        const carbsData = getMealGoalProgress(eatenCarbs, carbsGoal);
        const burnedCalories = getMealHealthBurnedCaloriesForDate(state.selectedDate);

        const goalViewData = {
            eatenCalories,
            caloriesGoal,
            caloriesData,
            proteinData,
            fatData,
            carbsData,
            burnedCalories
        };

        const existingCard = row.querySelector('.meal-summary-card-goal');
        if (existingCard && !row.querySelector('.meal-summary-skeleton') && !row.querySelector('.meal-summary-card-no-goal')) {
            patchMealGoalSummaryCard(existingCard, goalViewData);
            scheduleMealMacrosHealthLoad(state.selectedDate);
            return;
        }

        row.innerHTML = `
            <div
                class="meal-summary-card meal-summary-card-goal ${mealGoalSummaryCurrentMode ? 'meal-summary-card-goal--current' : ''}"
                role="button"
                tabindex="0"
                aria-label="Переключить вид цели питания"
                aria-pressed="${mealGoalSummaryCurrentMode ? 'true' : 'false'}"
            >
                <div class="meal-summary-top meal-summary-top-goal">
                    ${buildMealGoalTopSection(goalViewData)}
                </div>

                <div class="meal-summary-bars">
                    ${buildMealGoalBar({
                        title: 'Белки',
                        eaten: proteinData.eaten,
                        target: proteinData.target,
                        percent: proteinData.percent
                    })}

                    ${buildMealGoalBar({
                        title: 'Жиры',
                        eaten: fatData.eaten,
                        target: fatData.target,
                        percent: fatData.percent
                    })}

                    ${buildMealGoalBar({
                        title: 'Углеводы',
                        eaten: carbsData.eaten,
                        target: carbsData.target,
                        percent: carbsData.percent
                    })}
                </div>

                ${buildMealGoalCompactCard({
                    ...goalViewData
                })}
            </div>
        `;
        bindMealGoalSummaryToggle(row);
        attachMealGoalSummaryHealthActions(row);
        scheduleMealMacrosHealthLoad(state.selectedDate);
        return;
    }

    const carbsKcal = eatenCarbs * 4;
    const fatKcal = eatenFat * 9;
    const proteinKcal = eatenProtein * 4;

    const totalFactKcal = Math.max(1, proteinKcal + fatKcal + carbsKcal);

    const proteinPercent = (proteinKcal / totalFactKcal) * 100;
    const fatPercent = (fatKcal / totalFactKcal) * 100;
    const carbsPercent = (carbsKcal / totalFactKcal) * 100;

    const noGoalViewData = {
        eatenCalories,
        eatenProtein,
        eatenFat,
        eatenCarbs,
        carbsKcal,
        fatKcal,
        proteinKcal,
        carbsPercent,
        fatPercent,
        proteinPercent
    };

    const existingCard = row.querySelector('.meal-summary-card-no-goal');
    if (existingCard && !row.querySelector('.meal-summary-skeleton') && !row.querySelector('.meal-summary-card-goal')) {
        patchMealNoGoalSummaryCard(existingCard, noGoalViewData);
        return;
    }

    row.innerHTML = `
        <div
            class="meal-summary-card meal-summary-card-no-goal ${mealNoGoalSummaryCurrentMode ? 'meal-summary-card-no-goal--current' : ''}"
            role="button"
            tabindex="0"
            aria-label="Переключить вид БЖУ"
            aria-pressed="${mealNoGoalSummaryCurrentMode ? 'true' : 'false'}"
        >
            <div class="meal-summary-top meal-summary-top-no-goal">
                <div class="meal-summary-center meal-summary-center-no-goal">
                    ${buildMealSplitArc({
                        carbsKcal: noGoalViewData.carbsKcal,
                        fatKcal: noGoalViewData.fatKcal,
                        proteinKcal: noGoalViewData.proteinKcal,
                        totalKcal: eatenCalories
                    })}
                    <div class="meal-summary-center-text">
                        <div class="meal-summary-center-value">${eatenCalories}</div>
                        <div class="meal-summary-center-label">Всего</div>
                    </div>
                </div>
            </div>

            <div class="meal-summary-bars meal-summary-bars-fact">


                ${buildMealFactBar({
                    title: 'Белки',
                    value: eatenProtein,
                    percent: proteinPercent
                })}

                ${buildMealFactBar({
                    title: 'Жиры',
                    value: eatenFat,
                    percent: fatPercent
                })}

                ${buildMealFactBar({
                    title: 'Углеводы',
                    value: eatenCarbs,
                    percent: carbsPercent
                })}
            </div>

            ${buildMealSummaryCurrentCard({
                ...noGoalViewData
            })}
        </div>
    `;

    bindMealNoGoalSummaryToggle(row);
}


function calcFoodMacrosByAmount(food, amount) {
    const baseAmount = Number(food?.baseAmount || 100) || 100;
    const currentAmount = Number(amount || 0);

    const factor = currentAmount / baseAmount;

    return {
        calories: (Number(food?.calories || 0) * factor),
        protein: (Number(food?.protein || 0) * factor),
        fat: (Number(food?.fat || 0) * factor),
        carbs: (Number(food?.carbs || 0) * factor)
    };
}

async function projectMealDocumentSnapshot(reference, snapshot) {
    const projected = await projectPendingDurableDocumentSnapshot(
        reference.path,
        snapshot?.exists?.() ? snapshot.data() || {} : null,
        { ownerUid: getCurrentAuthUid(), exists: snapshot?.exists?.() === true }
    );
    return {
        id: snapshot?.id || reference.id,
        exists: () => projected.exists,
        data: () => projected.data || {}
    };
}

/** Документ продукта: библиотека пользователя, иначе старый путь внутри цикла. */
async function getFoodDocumentRef(foodId) {
    if (!foodId) return null;
    const libCol = getMealLibraryFoodsCollection();
    const cycleRef = getCycleDocRef();
    if (libCol) {
        const r = doc(libCol, foodId);
        try {
            const cached = await projectMealDocumentSnapshot(r, await getDocFromCache(r));
            if (cached.exists()) return r;
        } catch (_) {}
        if (isOfflineModeActive()) return r;
        try {
            const s = await projectMealDocumentSnapshot(r, await getDoc(r));
            if (s.exists()) return r;
        } catch (_) {}
    }
    if (cycleRef) return doc(cycleRef, 'foods', foodId);
    return null;
}

/** Документ рецепта: библиотека пользователя, иначе старый путь внутри цикла. */
async function getRecipeDocumentRef(recipeId) {
    if (!recipeId) return null;
    const libCol = getMealLibraryRecipesCollection();
    const cycleRef = getCycleDocRef();
    if (libCol) {
        const r = doc(libCol, recipeId);
        try {
            const cached = await projectMealDocumentSnapshot(r, await getDocFromCache(r));
            if (cached.exists()) return r;
        } catch (_) {}
        if (isOfflineModeActive()) return r;
        try {
            const s = await projectMealDocumentSnapshot(r, await getDoc(r));
            if (s.exists()) return r;
        } catch (_) {}
    }
    if (cycleRef) return doc(cycleRef, 'recipes', recipeId);
    return null;
}

async function saveFoodEntity(foodId, payload) {
    if (!foodId) return null;

    const cleanPayload = {
        name: String(payload.name || '').trim(),
        nameLower: normalizeSearchText(payload.name),
        searchTokens: buildMealSearchTokens([
            payload.name,
            payload.description,
            payload.brand,
            payload.barcode
        ].filter(Boolean).join(' ')),
        searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
        description: String(payload.description || '').trim(),
        baseAmount: Number(payload.baseAmount || 0),
        baseUnit: String(payload.baseUnit || 'г').trim(),
        defaultAmount: Number(payload.defaultAmount || payload.baseAmount || 0),
        nutritionBasis: String(payload.nutritionBasis || payload.baseUnit || 'г').trim(),
        portionSizeUnit: String(payload.portionSizeUnit || payload.baseUnit || 'г').trim(),
        protein: Number(payload.protein || 0),
        fat: Number(payload.fat || 0),
        carbs: Number(payload.carbs || 0),
        calories: Number(payload.calories || 0)
    };

    const foodRef = await getFoodDocumentRef(foodId);
    if (!foodRef) return null;
    await updateMealLibraryFood(foodRef, cleanPayload);
    await syncSharedFoodToGlobalCatalogIfNeeded(foodId, cleanPayload);

    if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()) {
        foodsMapCache[foodId] = {
            ...(foodsMapCache[foodId] || {}),
            ...cleanPayload
        };
    }

    return cleanPayload;
}

function getFoodGlobalCatalogId(food = {}) {
    return String(food.sharedGlobalCatalogId || food.globalCatalogSourceId || '').trim();
}

function isFoodLinkedToGlobalCatalog(food = {}) {
    return getFoodGlobalCatalogId(food).length > 0 || food.source === 'globalCatalogImport';
}

function isFoodImportedFromGlobalCatalog(food = {}) {
    return food.source === 'globalCatalogImport' || Boolean(food.globalCatalogImported);
}

function getMealSearchSharedBadgeMarkup() {
    return `
        <span class="meal-search-shared-badge" title="В общей базе" aria-label="В общей базе">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M9.55 18.55 3.8 12.8l1.4-1.4 4.35 4.35 9.25-9.25 1.4 1.4z"/>
            </svg>
        </span>
    `;
}

function getMealSearchBarcodeBadgeMarkup(barcode) {
    const safe = normalizeMealBarcode(barcode);
    if (!safe) return '';
    return `
        <span class="meal-search-barcode-badge" title="Есть штрихкод" aria-label="Есть штрихкод">
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M3 5h2v14H3zm3 0h1v14H6zm3 0h2v14H9zm3 0h1v14h-1zm3 0h3v14h-3zm4 0h2v14h-2z"/>
            </svg>
        </span>
    `;
}

function escapeMealHtml(value) {
    return escapeUserHtml(value);
}

function buildMealSearchFoodNameMarkup(name, isShared = false, barcode = '') {
    const badges = `
        ${isShared ? getMealSearchSharedBadgeMarkup() : ''}
        ${getMealSearchBarcodeBadgeMarkup(barcode)}
    `.trim();
    return `
        <div class="meal-search-item-name">
            <span class="meal-search-item-name-text">${escapeMealHtml(name || 'Продукт')}</span>
            ${badges ? `<span class="meal-search-item-badges">${badges}</span>` : ''}
        </div>
    `;
}

function invalidateFoodPreviewCaches() {
    foodsPreviewCache = null;
    foodsPreviewCacheKey = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;
}

function getCurrentMealLibraryCachedFood(foodId) {
    const id = String(foodId || '').trim();
    if (
        !id
        || !foodsMapCache
        || foodsMapLibraryKey !== getMealLibraryContextKey()
    ) {
        return null;
    }
    return foodsMapCache[id] || null;
}

function patchFoodSearchCardSharedBadge(foodId) {
    if (!mealOverlayEl || !foodId) return;
    const food = getCurrentMealLibraryCachedFood(foodId);
    if (!food) return;

    mealOverlayEl.querySelectorAll(`.meal-search-item[data-food-id="${foodId}"]`).forEach(card => {
        const nameEl = card.querySelector('.meal-search-item-name');
        if (!nameEl) return;
        nameEl.outerHTML = buildMealSearchFoodNameMarkup(food.name, isFoodLinkedToGlobalCatalog(food), food.barcode);
    });
}

async function findLocalFoodIdByGlobalCatalogId(catalogId) {
    const id = String(catalogId || '').trim();
    if (!id) return null;

    const foodsMap = await getFoodsMap();
    const entry = Object.entries(foodsMap || {}).find(([, row]) => getFoodGlobalCatalogId(row) === id);
    return entry ? entry[0] : null;
}

function buildGlobalCatalogImportPayload(row = {}, catalogId, defaultAmount = null) {
    const amount = defaultAmount != null
        ? Number(defaultAmount)
        : Number(row.defaultAmount ?? row.baseAmount ?? 100);
    const barcode = normalizeMealBarcode(row.barcode);

    const payload = {
        name: String(row.name || 'Продукт').trim(),
        description: String(row.description || '').trim(),
        baseAmount: Number(row.baseAmount || 100),
        baseUnit: String(row.baseUnit || 'г'),
        protein: Number(row.protein || 0),
        fat: Number(row.fat || 0),
        carbs: Number(row.carbs || 0),
        calories: Number(row.calories || 0),
        defaultAmount: Number(amount || row.baseAmount || 100),
        source: 'globalCatalogImport',
        globalCatalogImported: true,
        globalCatalogSourceId: String(catalogId || '').trim(),
        sharedGlobalCatalogId: String(catalogId || '').trim(),
        sharedGlobalImportedAt: Date.now(),
        globalCatalogCreatedByUid: String(row.createdByUid || '').trim()
    };

    if (barcode) {
        payload.barcode = barcode;
    }

    return payload;
}

async function ensureGlobalCatalogFoodSaved(row = {}, catalogId, defaultAmount = null) {
    if (isOfflineModeActive()) {
        throw new Error('global_catalog_offline_unavailable');
    }
    const existingId = await findLocalFoodIdByGlobalCatalogId(catalogId);
    if (existingId) return existingId;

    return addFood(buildGlobalCatalogImportPayload(row, catalogId, defaultAmount), { skipGlobalMirror: true });
}

async function unlinkLocalFoodFromGlobalCatalog(foodId) {
    const libCol = getMealLibraryFoodsCollection();
    const id = String(foodId || '').trim();
    if (!libCol || !id) return;

    const libRef = doc(libCol, id);
    await updateMealLibraryFood(libRef, {
        sharedGlobalCatalogId: deleteField(),
        sharedGlobalSharedAt: deleteField(),
        sharedGlobalCreatedByUid: deleteField()
    });

    if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey() && foodsMapCache[id]) {
        delete foodsMapCache[id].sharedGlobalCatalogId;
        delete foodsMapCache[id].sharedGlobalSharedAt;
        delete foodsMapCache[id].sharedGlobalCreatedByUid;
    }

    invalidateFoodPreviewCaches();
    patchFoodSearchCardSharedBadge(id);
}

async function syncSharedFoodToGlobalCatalogIfNeeded(foodId, patch) {
    try {
        if (isOfflineModeActive()) return;
        const libCol = getMealLibraryFoodsCollection();
        const gCol = getGlobalFoodCatalogCollection();
        const uid = getCurrentAuthUid();
        if (!libCol || !gCol || !uid || !foodId) return;

        const libRef = doc(libCol, foodId);
        const libSnap = await projectMealDocumentSnapshot(libRef, await getDoc(libRef));
        if (!libSnap.exists()) return;
        const data = libSnap.data() || {};
        if (isFoodImportedFromGlobalCatalog(data)) return;

        const ownerUid = String(data.sharedGlobalCreatedByUid || '').trim();
        if (ownerUid && ownerUid !== uid) return;

        const sharedId = getFoodGlobalCatalogId(data);
        if (!sharedId) return;

        const upd = { ...(patch || {}) };
        if (upd.name != null) {
            upd.nameLower = normalizeSearchText(upd.name);
        }
        if (upd.name != null || upd.description != null || upd.brand != null || upd.barcode != null) {
            const nextData = { ...data, ...upd };
            const tokenSource = [
                nextData.name,
                nextData.description,
                nextData.brand,
                normalizeMealBarcode(nextData.barcode)
            ].map(value => String(value || '').trim()).filter(Boolean).join(' ');
            upd.searchTokens = buildMealSearchTokens(tokenSource);
            upd.searchTokensVersion = MEAL_SEARCH_INDEX_VERSION;
        }
        if (upd.defaultAmount != null) upd.defaultAmount = Number(upd.defaultAmount || 0);
        await updateGlobalMealFoodRecord(gCol, sharedId, upd);
    } catch (e) {
        console.warn('syncSharedFoodToGlobalCatalogIfNeeded failed', e?.code || e);
    }
}

function canAppendItemToSelectedMeal() {
    try {
        const guard = window.__TRAINING_DIARY_WRITE_GUARD__?.();
        if (
            !guard?.blocked
            || guard.reason === 'offline-held'
            || canQueueSessionBoundLocalMutation(getCurrentAuthUid())
        ) {
            return true;
        }
        showToast(
            guard.message
            || 'Проверяем активную сессию. Попробуйте ещё раз через несколько секунд.'
        );
        return false;
    } catch (_) {
        return true;
    }
}

async function waitForMealWriteAccess() {
    // Never keep a button handler alive until a remote session check finishes:
    // otherwise the product can be added seconds later on another screen.
    return canAppendItemToSelectedMeal();
}

function captureMealWriteTarget(mealId = state.currentMealId) {
    const cycleRef = getCycleDocRef();
    return {
        cycleRef,
        cycleId: String(cycleRef?.id || state.selectedCycleId || '').trim(),
        dateStr: String(state.selectedDate || '').trim(),
        mealId: String(mealId || '').trim()
    };
}

function isCurrentMealWriteTarget(target = {}) {
    return Boolean(
        target.cycleId
        && target.dateStr
        && target.cycleId === String(state.selectedCycleId || '')
        && target.dateStr === String(state.selectedDate || '')
    );
}

function getMealsDataForWriteTarget(target = {}) {
    if (isCurrentMealWriteTarget(target)) {
        return normalizeMealsDataForMealUi(state.mealsData || {});
    }

    const cached = readMealDaySnapshotCache(target.dateStr, target.cycleId);
    return normalizeMealsDataForMealUi(cached.hit ? cached.data || {} : {});
}

async function appendItemToSelectedMeal(item, mealId = state.currentMealId, options = {}) {
    const target = options.target || captureMealWriteTarget(mealId);
    const cycleRef = options.cycleRef || target.cycleRef;
    const cycleId = String(options.cycleId || target.cycleId || cycleRef?.id || '').trim();
    const dateStr = String(options.dateStr || target.dateStr || '').trim();
    const targetMealId = String(mealId || target.mealId || '').trim();
    if (!cycleRef || !cycleId || !targetMealId || !dateStr || !item) return false;
    if (!canAppendItemToSelectedMeal()) return false;

    const resolvedTarget = { ...target, cycleRef, cycleId, dateStr, mealId: targetMealId };
    const previousMealsData = getMealsDataForWriteTarget(resolvedTarget);
    const nextMealsData = normalizeMealsDataForMealUi(previousMealsData);
    const currentItems = cloneMealItemsArray(nextMealsData[targetMealId]);
    currentItems.push({ ...item });
    nextMealsData[targetMealId] = currentItems;
    if (isCurrentMealWriteTarget(resolvedTarget)) {
        const appliedMealsData = applySelectedDateMealsData(nextMealsData, dateStr);
        refreshMountedMealMainFromLocalData(appliedMealsData, dateStr);
    } else {
        updateMealLocalIndexesForDate(dateStr, nextMealsData, { cycleId });
    }
    const rollbackLocalAppend = () => {
        if (isCurrentMealWriteTarget(resolvedTarget)) {
            rollbackSelectedMealSnapshot(dateStr, nextMealsData, previousMealsData);
        } else if (isOfflineWorkEnabled()) {
            updateMealLocalIndexesForDate(dateStr, previousMealsData, { cycleId });
        }
        invalidateMealHistoryPreviewCache();
    };
    let saveResult;
    try {
        saveResult = await queueMealsDataSave(cycleRef, dateStr, nextMealsData, {
            ...options,
            cycleId,
            propagateError: true
        });
    } catch (_) {
        rollbackLocalAppend();
        return false;
    }

    rememberMealHistoryIndexItem(item, cycleId);
    invalidateMealHistoryPreviewCache();
    const storedLocally = saveResult?.persisted === true;
    const committed = saveResult?.committed === true;
    const awaitingSync = storedLocally && (
        isOfflineModeActive()
        || !isSessionWriteSyncAllowed(getCurrentAuthUid())
    );
    return {
        accepted: true,
        storedLocally,
        committed,
        awaitingSync,
        syncState: committed
            ? 'synced'
            : awaitingSync
                ? 'pending'
                : storedLocally
                    ? 'queued'
                    : 'accepted',
        queueKey: String(saveResult?.key || ''),
        revision: String(saveResult?.revision || '')
    };
}

function showMealProductAddedToast(result) {
    showToast(
        result?.awaitingSync === true
            ? 'Продукт добавлен. Ожидает синхронизации.'
            : 'Продукт добавлен в прием'
    );
}

function getMealHistoryIndexPrefix(
    cycleId = state.selectedCycleId,
    ownerUid = getCurrentAuthUid()
) {
    const normalizedCycleId = String(cycleId || '').trim();
    const normalizedOwnerUid = String(ownerUid || '').trim();
    return normalizedCycleId && normalizedOwnerUid
        ? `history:${normalizedOwnerUid}:${normalizedCycleId}:`
        : '';
}

export async function clearMealCycleIndexedCache(cycleId) {
    const normalizedCycleId = String(cycleId || '').trim();
    if (!normalizedCycleId) return 0;
    await hydrateMealIndexedCache();
    const prefixes = [
        `day:${normalizedCycleId}:`,
        `month:${normalizedCycleId}:`,
        `history:${normalizedCycleId}:`,
        `history:${String(getCurrentAuthUid() || '').trim()}:${normalizedCycleId}:`
    ];
    const keys = listMealIndexedCacheKeys()
        .filter((key) => prefixes.some((prefix) => key.startsWith(prefix)));
    await Promise.allSettled(keys.map((key) => deleteMealIndexedCacheRecord(key)));
    return keys.length;
}

function rememberMealHistoryIndexItem(item, cycleId = state.selectedCycleId) {
    if (!item || typeof item !== 'object' || isMealPhotoItem(item)) return;
    const type = item.recipeId || item.isRecipe ? 'recipe' : 'food';
    const id = String(type === 'recipe' ? item.recipeId : item.foodId || '').trim();
    const prefix = getMealHistoryIndexPrefix(cycleId);
    if (!prefix || !id) return;
    const lastUsedAt = Number(item.addedAt || item.usedAt || item.createdAt || Date.now());
    void setMealIndexedCacheRecord(`${prefix}${type}:${id}`, {
        type,
        id,
        item: { ...item },
        lastUsedAt: Number.isFinite(lastUsedAt) && lastUsedAt > 0 ? lastUsedAt : Date.now()
    });
}

function buildMealFoodItemSnapshot(food = {}, options = {}) {
    const resolvedFoodId = String(options.foodId || food.id || state.currentFoodId || '').trim();
    const resolvedGrams = Number(
        options.grams ?? food.defaultAmount ?? food.baseAmount ?? 100
    );
    const libraryOwnerUid = String(
        food.libraryOwnerUid || getCurrentAuthUid() || ''
    ).trim();
    const libraryContextKey = String(
        food.libraryContextKey || getMealLibraryContextKey() || ''
    ).trim();
    const globalCatalogSourceId = String(
        food.globalCatalogSourceId || food.sharedGlobalCatalogId || ''
    ).trim();

    return {
        id: crypto.randomUUID(),
        foodId: resolvedFoodId,
        addedAt: Date.now(),
        grams: resolvedGrams,
        name: food.name || '',
        description: food.description || '',
        barcode: normalizeMealBarcode(food.barcode),
        baseAmount: Number(food.baseAmount || 100),
        baseUnit: food.baseUnit || 'г',
        protein: Number(food.protein || 0),
        fat: Number(food.fat || 0),
        carbs: Number(food.carbs || 0),
        calories: Number(food.calories || 0),
        source: String(food.source || (globalCatalogSourceId ? 'globalCatalogImport' : 'user')),
        foodLibraryOwnerUid: libraryOwnerUid,
        foodLibraryContextKey: libraryContextKey,
        ...(globalCatalogSourceId ? {
            globalCatalogSourceId,
            sharedGlobalCatalogId: globalCatalogSourceId,
            globalCatalogImported: true
        } : {})
    };
}

function getMealItemLibraryFoodFallback(item = {}, foodsMap = null) {
    if (!foodsMap || !item?.foodId) return null;

    const snapshotOwnerUid = String(item.foodLibraryOwnerUid || '').trim();
    const snapshotLibraryKey = String(item.foodLibraryContextKey || '').trim();
    const currentOwnerUid = String(getCurrentAuthUid() || '').trim();
    const currentLibraryKey = String(getMealLibraryContextKey() || '').trim();

    if (snapshotOwnerUid && snapshotOwnerUid !== currentOwnerUid) return null;
    if (snapshotLibraryKey && snapshotLibraryKey !== currentLibraryKey) return null;
    return foodsMap[item.foodId] || null;
}

function getMealItemFoodForCalculation(item = {}, foodsMap = null) {
    return getCompleteMealItemFoodSnapshot(item)
        || getCompleteMealItemFoodSnapshot(getMealItemLibraryFoodFallback(item, foodsMap) || {});
}

function recordMealLibraryFoodUsage(foodId, fallbackFood = {}) {
    const id = String(foodId || '').trim();
    const libCol = getMealLibraryFoodsCollection();
    const currentLibraryKey = getMealLibraryContextKey();
    const cached = getCurrentMealLibraryCachedFood(id);
    const food = cached || fallbackFood || {};
    if (
        !id
        || !libCol
        || String(food.libraryContextKey || '') !== currentLibraryKey
    ) {
        return;
    }

    const usageCount = Math.max(0, Number(food.usageCount || 0)) + 1;
    const lastUsedAt = Date.now();
    food.usageCount = usageCount;
    food.lastUsedAt = lastUsedAt;
    if (cached) {
        cached.usageCount = usageCount;
        cached.lastUsedAt = lastUsedAt;
    }
    foodsPreviewCache = null;
    foodsPreviewCacheKey = null;

    void updateMealLibraryFood(doc(libCol, id), { usageCount, lastUsedAt })
        .catch((error) => {
            console.warn('recordMealLibraryFoodUsage failed', error?.code || error);
        });
}

async function addFoodSnapshotToCurrentMeal(food, grams, options = {}) {
    const target = options.target || captureMealWriteTarget();
    const foodId = String(options.foodId || food?.id || state.currentFoodId || '').trim();
    if (!(await waitForMealWriteAccess())) return false;
    const saved = await appendItemToSelectedMeal(buildMealFoodItemSnapshot(food, {
        foodId,
        grams
    }), target.mealId, {
        target,
        delayMs: 260,
        deferActionHistory: true,
        errorMessage: 'Не удалось сохранить продукт в приёме'
    });
    if (saved) recordMealLibraryFoodUsage(foodId, food);
    return saved;
}

function parseMealDecimalInput(value, fallback = null) {
    const raw = String(value ?? '').trim().replace(',', '.');
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
}

async function addQuickFoodToCurrentMeal(payload = {}) {
    if (!state.currentMealId || !state.selectedDate) return false;
    if (!(await waitForMealWriteAccess())) return false;

    const name = String(payload.name || '').trim();
    if (!name) return false;

    const portionSize = parseMealDecimalInput(payload.portionSize, null);
    const protein = Math.max(0, parseMealDecimalInput(payload.protein, 0) || 0);
    const fat = Math.max(0, parseMealDecimalInput(payload.fat, 0) || 0);
    const carbs = Math.max(0, parseMealDecimalInput(payload.carbs, 0) || 0);
    const manualCalories = parseMealDecimalInput(payload.calories, null);
    const hasPortionSize = portionSize != null && portionSize > 0;
    const baseAmount = hasPortionSize ? portionSize : 1;
    const baseUnit = hasPortionSize ? 'г' : 'порц';
    const calories = Math.max(
        0,
        manualCalories != null
            ? manualCalories
            : Number((protein * 4 + fat * 9 + carbs * 4).toFixed(1))
    );

    return appendItemToSelectedMeal({
        id: crypto.randomUUID(),
        isQuickAdded: true,
        hideWeightDisplay: !hasPortionSize,
        planned: false,
        name,
        description: '',
        grams: baseAmount,
        baseAmount,
        baseUnit,
        protein,
        fat,
        carbs,
        calories,
        createdAt: Date.now()
    }, state.currentMealId, {
        delayMs: 260,
        deferActionHistory: true,
        errorMessage: 'Не удалось сохранить быстрый продукт'
    });

}

async function addRecipeToCurrentMeal(recipe, servings) {
    if (!state.currentMealId) return false;
    if (!(await waitForMealWriteAccess())) return false;

    const baseServings = Math.max(0.1, Number(recipe.servings || 1));
    const currentServings = Math.max(0.1, Number(servings || baseServings));
    const factor = currentServings / baseServings;

    const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];

    const totals = ingredients.reduce((acc, item) => {
        acc.protein += Number(item.protein || 0) * factor;
        acc.fat += Number(item.fat || 0) * factor;
        acc.carbs += Number(item.carbs || 0) * factor;
        acc.calories += Number(item.calories || 0) * factor;
        return acc;
    }, {
        protein: 0,
        fat: 0,
        carbs: 0,
        calories: 0
    });

    const saved = await appendItemToSelectedMeal({
        id: crypto.randomUUID(),
        recipeId: recipe.id,
        isRecipe: true,
        addedAt: Date.now(),
        name: recipe.title || '',
        description: recipe.description || '',
        servings: currentServings,
        baseServings,
        grams: currentServings,
        baseAmount: 1,
        baseUnit: 'порц',
        protein: totals.protein / currentServings,
        fat: totals.fat / currentServings,
        carbs: totals.carbs / currentServings,
        calories: totals.calories / currentServings,
        ingredients: ingredients
    }, state.currentMealId, {
        delayMs: 260,
        errorMessage: 'Не удалось сохранить рецепт в приёме'
    });
    if (!saved) return false;

    const currentLibraryKey = getMealLibraryContextKey();
    const canUpdateLibraryRecipe = String(recipe.libraryContextKey || '') === currentLibraryKey;
    const recipeRef = canUpdateLibraryRecipe && getMealLibraryRecipesCollection()
        ? doc(getMealLibraryRecipesCollection(), recipe.id)
        : null;
    const usageCount = Math.max(0, Number(recipe.usageCount || 0)) + 1;
    const lastUsedAt = Date.now();
    recipe.usageCount = usageCount;
    recipe.lastUsedAt = lastUsedAt;
    if (recipeRef) {
        void updateMealLibraryRecipe(recipeRef, {
            defaultServings: currentServings,
            usageCount,
            lastUsedAt
        }).catch((error) => {
            console.warn('recordMealLibraryRecipeUsage failed', error?.code || error);
        });
    }
    if (recipesCache && recipesCacheLibraryKey === getMealLibraryContextKey()) {
        const cached = recipesCache.find(r => r && r.id === recipe.id);
        if (cached) {
            cached.defaultServings = currentServings;
            if (recipeRef) {
                cached.usageCount = usageCount;
                cached.lastUsedAt = lastUsedAt;
            }
        }
    }
    recipesPreviewCache = null;
    recipesPreviewCacheKey = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;
    return true;
}

function isMealPhotoItem(item = {}) {
    return item?.isMealPhoto === true && typeof item?.photoUrl === 'string' && item.photoUrl.trim().length > 0;
}

async function addMealPhotoToCurrentMeal(mealId, photoUrl) {
    if (!mealId || !state.selectedDate || !photoUrl) return;
    if (!(await waitForMealWriteAccess())) return;
    const cycleRef = getCycleDocRef();
    const dateStr = state.selectedDate;
    if (!cycleRef || !dateStr) return;

    const saved = await appendItemToSelectedMeal({
        id: crypto.randomUUID(),
        isMealPhoto: true,
        photoUrl: String(photoUrl).trim(),
        name: 'Фото продукта',
        planned: false,
        createdAt: Date.now()
    }, mealId, {
        delayMs: 260,
        errorMessage: 'Не удалось сохранить фото в приёме'
    });

    if (!saved) return;

    await bindPendingMediaUrlsToTarget([photoUrl], {
        type: 'meal-photo',
        docPath: doc(cycleRef, 'meals', dateStr).path,
        mealId
    });
    void flushPendingMediaUploadQueue();
}

function getMealSectionNoteIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 17 12" aria-hidden="true"><g><path fill="none" fill-rule="evenodd" d="M6.5,12.39 L6.5,12.39 L6.44,12.4 L6.43,12.4 L6.43,12.4 L6.38,12.39 C6.38,12.37 6.38,12.39 6.37,12.39 L6.37,12.39 L6.36,12.64 L6.37,12.65 L6.37,12.65 L6.43,12.7 L6.44,12.7 L6.44,12.7 L6.51,12.65 L6.51,12.65 L6.52,12.64 L6.51,12.39 C6.51,12.39 6.5,12.39 6.5,12.39 M6.65,12.31 L6.65,12.31 L6.53,12.37 L6.53,12.37 L6.53,12.39 L6.53,12.62 L6.54,12.64 L6.54,12.64 L6.66,12.69 C6.68,12.7 6.68,12.7 6.69,12.69 L6.69,12.68 L6.66,12.32 C6.66,12.32 6.66,12.31 6.65,12.31 M6.23,12.31 C6.23,12.31 6.22,12.31 6.22,12.32 L6.22,12.32 L6.19,12.68 C6.19,12.69 6.2,12.69 6.2,12.7 L6.22,12.69 L6.34,12.64 L6.35,12.64 L6.35,12.62 L6.35,12.39 L6.35,12.37 L6.35,12.37 Z"></path></g><g><path fill="none" fill-rule="evenodd" d="M6.44,12.09 L6.44,12.09 L6.39,12.1 L6.38,12.1 L6.38,12.1 L6.34,12.09 C6.34,12.08 6.34,12.09 6.31,12.09 L6.31,12.09 L6.3,12.34 L6.31,12.36 L6.31,12.36 L6.38,12.4 L6.39,12.4 L6.39,12.4 L6.46,12.36 L6.46,12.36 L6.47,12.34 L6.46,12.09 C6.46,12.09 6.44,12.09 6.44,12.09 M6.6,12.02 L6.6,12.02 L6.48,12.08 L6.48,12.08 L6.48,12.09 L6.48,12.32 L6.49,12.34 L6.49,12.34 L6.61,12.39 C6.63,12.4 6.63,12.4 6.63,12.39 L6.63,12.38 L6.61,12.03 C6.61,12.03 6.61,12.02 6.6,12.02 M6.18,12.02 C6.18,12.02 6.17,12.02 6.17,12.03 L6.17,12.03 L6.15,12.38 C6.15,12.39 6.16,12.39 6.16,12.4 L6.17,12.39 L6.29,12.34 L6.29,12.34 L6.29,12.32 L6.29,12.09 L6.29,12.08 L6.29,12.08 Z"></path><g><path fill="none" fill-rule="evenodd" d="M6.35,12.48 L6.35,12.48 L6.29,12.51 L6.28,12.51 L6.28,12.51 L6.24,12.48 C6.24,12.47 6.24,12.48 6.23,12.48 L6.23,12.48 L6.22,12.74 L6.23,12.75 L6.23,12.75 L6.28,12.8 L6.29,12.8 L6.29,12.8 L6.36,12.75 L6.36,12.75 L6.37,12.74 L6.36,12.48 C6.36,12.48 6.35,12.48 6.35,12.48 M6.51,12.41 L6.51,12.41 L6.38,12.47 L6.38,12.47 L6.38,12.48 L6.38,12.73 L6.39,12.74 L6.39,12.74 L6.52,12.79 C6.54,12.8 6.54,12.8 6.55,12.79 L6.55,12.78 L6.52,12.43 C6.52,12.43 6.52,12.41 6.51,12.41 M6.08,12.41 C6.08,12.41 6.06,12.41 6.06,12.43 L6.06,12.43 L6.04,12.78 C6.04,12.79 6.05,12.79 6.05,12.8 L6.06,12.79 L6.18,12.74 L6.2,12.74 L6.2,12.73 L6.2,12.48 L6.2,12.47 L6.2,12.47 Z"></path></g></g><g><path fill="none" fill-rule="evenodd" d="M5.3,10.73 L5.3,10.73 L5.26,10.75 L5.26,10.75 L5.25,10.75 L5.21,10.73 C5.21,10.73 5.21,10.73 5.2,10.74 L5.2,10.74 L5.19,10.95 L5.2,10.96 L5.2,10.96 L5.25,11 L5.26,11 L5.26,11 L5.31,10.96 L5.32,10.95 L5.32,10.95 L5.31,10.74 C5.31,10.74 5.31,10.73 5.3,10.73 M5.43,10.68 L5.42,10.68 L5.34,10.72 L5.33,10.73 L5.33,10.73 L5.34,10.94 L5.34,10.95 L5.35,10.95 L5.44,10.99 C5.45,11 5.45,11 5.46,10.99 L5.46,10.98 L5.44,10.69 C5.44,10.68 5.44,10.68 5.43,10.68 M5.09,10.68 C5.08,10.68 5.08,10.68 5.08,10.68 L5.07,10.69 L5.06,10.98 C5.06,10.99 5.06,10.99 5.06,11 L5.07,10.99 L5.17,10.95 L5.17,10.95 L5.17,10.94 L5.18,10.73 L5.18,10.73 L5.18,10.72 Z"></path><path fill="currentColor" fill-rule="evenodd" d="M11.31,9.45 C11.56,9.2 11.99,9.19 12.26,9.41 C12.53,9.65 12.56,10.04 12.35,10.33 L12.28,10.4 L11.25,11.39 C10.4,12.2 9.04,12.2 8.19,11.39 C7.92,11.11 7.47,11.1 7.18,11.32 L7.1,11.39 L6.75,11.74 C6.49,11.98 6.08,11.98 5.81,11.76 C5.53,11.52 5.47,11.11 5.72,10.84 L5.78,10.79 L6.12,10.46 C6.95,9.64 8.31,9.64 9.17,10.46 C9.44,10.72 9.89,10.74 10.21,10.5 L10.26,10.46 Z M10.04,.58 C10.72,-.05 11.78,-.06 12.46,.55 C13.12,1.16 13.19,2.19 12.58,2.86 L12.49,2.94 L4.49,10.65 C4.39,10.74 4.27,10.83 4.14,10.86 L4.04,10.92 L2.07,11.44 C1.84,11.51 1.59,11.46 1.42,11.3 C1.26,11.14 1.18,10.92 1.21,10.69 L1.22,10.61 L1.78,8.73 C1.82,8.59 1.89,8.47 1.98,8.37 L2.04,8.29 Z M11.68,1.19 C11.56,1.08 11.23,1.1 11.1,1.19 L10.67,1.46 L2.89,8.93 L2.31,10.33 L3.76,9.91 L11.82,2.15 C11.96,2.03 11.96,1.86 11.96,1.46"></path></g></svg>
    `;
}

function getMealCameraIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Outline-photo-camera SVG Icon</title><path fill="currentColor" d="m14.12 4l1.83 2H20v12H4V6h4.05l1.83-2zM15 2H9L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17zm-3 7c1.65 0 3 1.35 3 3s-1.35 3-3 3s-3-1.35-3-3s1.35-3 3-3m0-2c-2.76 0-5 2.24-5 5s2.24 5 5 5s5-2.24 5-5s-2.24-5-5-5"/></svg>
    `;
}

function getMealQuickAddIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" id="Иконка 7" viewBox="0 0 17 12">
          <g>
            <path fill="none" fill-rule="evenodd" d="M6.5,12.39 L6.5,12.39 L6.44,12.4 L6.43,12.4 L6.43,12.4 L6.38,12.39 C6.38,12.37 6.38,12.39 6.37,12.39 L6.37,12.39 L6.36,12.64 L6.37,12.65 L6.37,12.65 L6.43,12.7 L6.44,12.7 L6.44,12.7 L6.51,12.65 L6.51,12.65 L6.52,12.64 L6.51,12.39 C6.51,12.39 6.5,12.39 6.5,12.39 M6.65,12.31 L6.65,12.31 L6.53,12.37 L6.53,12.37 L6.53,12.39 L6.53,12.62 L6.54,12.64 L6.54,12.64 L6.66,12.69 C6.68,12.7 6.68,12.7 6.69,12.69 L6.69,12.68 L6.66,12.32 C6.66,12.32 6.66,12.31 6.65,12.31 M6.23,12.31 C6.23,12.31 6.22,12.31 6.22,12.32 L6.22,12.32 L6.19,12.68 C6.19,12.69 6.2,12.69 6.2,12.7 L6.22,12.69 L6.34,12.64 L6.35,12.64 L6.35,12.62 L6.35,12.39 L6.35,12.37 L6.35,12.37 Z"/>
          </g>
          <path fill="currentColor" d="M14.26,0C14.61,0,14.83,.25,14.83,.57L14.83,2.03L16.39,2.03C16.75,2.03,17,2.26,17,2.61C17,2.94,16.75,3.18,16.39,3.18L14.83,3.18L14.83,4.65C14.83,4.97,14.61,5.22,14.26,5.22C13.89,5.22,13.65,4.97,13.65,4.65L13.65,3.18L12.1,3.18C11.74,3.18,11.49,2.94,11.49,2.61C11.49,2.26,11.74,2.03,12.1,2.03L13.65,2.03L13.65,.57C13.65,.25,13.89,0,14.26,0"/>
          <g>
            <path fill="none" fill-rule="evenodd" d="M6.44,12.09 L6.44,12.09 L6.39,12.1 L6.38,12.1 L6.38,12.1 L6.34,12.09 C6.34,12.08 6.34,12.09 6.31,12.09 L6.31,12.09 L6.3,12.34 L6.31,12.36 L6.31,12.36 L6.38,12.4 L6.39,12.4 L6.39,12.4 L6.46,12.36 L6.46,12.36 L6.47,12.34 L6.46,12.09 C6.46,12.09 6.44,12.09 6.44,12.09 M6.6,12.02 L6.6,12.02 L6.48,12.08 L6.48,12.08 L6.48,12.09 L6.48,12.32 L6.49,12.34 L6.49,12.34 L6.61,12.39 C6.63,12.4 6.63,12.4 6.63,12.39 L6.63,12.38 L6.61,12.03 C6.61,12.03 6.61,12.02 6.6,12.02 M6.18,12.02 C6.18,12.02 6.17,12.02 6.17,12.03 L6.17,12.03 L6.15,12.38 C6.15,12.39 6.16,12.39 6.16,12.4 L6.17,12.39 L6.29,12.34 L6.29,12.34 L6.29,12.32 L6.29,12.09 L6.29,12.08 L6.29,12.08 Z"/>
            <g>
              <path fill="none" fill-rule="evenodd" d="M6.35,12.48 L6.35,12.48 L6.29,12.51 L6.28,12.51 L6.28,12.51 L6.24,12.48 C6.24,12.47 6.24,12.48 6.23,12.48 L6.23,12.48 L6.22,12.74 L6.23,12.75 L6.23,12.75 L6.28,12.8 L6.29,12.8 L6.29,12.8 L6.36,12.75 L6.36,12.75 L6.37,12.74 L6.36,12.48 C6.36,12.48 6.35,12.48 6.35,12.48 M6.51,12.41 L6.51,12.41 L6.38,12.47 L6.38,12.47 L6.38,12.48 L6.38,12.73 L6.39,12.74 L6.39,12.74 L6.52,12.79 C6.54,12.8 6.54,12.8 6.55,12.79 L6.55,12.78 L6.52,12.43 C6.52,12.43 6.52,12.41 6.51,12.41 M6.08,12.41 C6.08,12.41 6.06,12.41 6.06,12.43 L6.06,12.43 L6.04,12.78 C6.04,12.79 6.05,12.79 6.05,12.8 L6.06,12.79 L6.18,12.74 L6.2,12.74 L6.2,12.73 L6.2,12.48 L6.2,12.47 L6.2,12.47 Z"/>
              <path fill="currentColor" fill-rule="evenodd" d="M3.5,1.4L1.5,5.6L3.6,5.6C4,5.6,4.32,5.83,4.2,6.2L3.1,9.3L7.7,4.8L6.1,4.8C5.89,4.8,5.69,4.77,5.58,4.61C5.47,4.44,5.47,4.23,5.56,4.05L7,1.4zM2.6,.65C2.7,.44,2.9,.3,3.15,.3L7.82,.3C8.27,.3,8.56,.74,8.36,1.14L7.04,3.75L9.01,3.75C9.53,3.75,9.81,4.37,9.42,4.73L2.39,11.57C1.96,12.01,1.21,11.56,1.41,10.99L2.91,6.6L.8,6.6C.59,6.6,.4,6.5,.3,6.34C.19,6.18,.17,5.97,.24,5.78z"/>
            </g>
          </g>
        </svg>
    `;
}

function getMealAddIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14"><title>Add-1-solid SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 1 0 0-2H8z" clip-rule="evenodd"/></svg>
    `;
}

function getMealBarcodeIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M3 5h2v14H3zm3 0h1v14H6zm3 0h2v14H9zm3 0h1v14h-1zm3 0h3v14h-3zm4 0h2v14h-2z"/>
        </svg>
    `;
}

function getMealKeyboardIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM6.5 6A.5.5 0 0 0 6 6.5v11a.5.5 0 0 0 .5.5h11a.5.5 0 0 0 .5-.5v-11a.5.5 0 0 0-.5-.5zM7 8h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2zm-8 4h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2zm-6 4h6v1.5H9z"/>
        </svg>
    `;
}

function getMealGalleryIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M5 5v14h14V5zm0-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m2 12l2.5-3.2l2 2.4l2.8-3.7L18 15zm2-5.5A1.5 1.5 0 1 1 9 6a1.5 1.5 0 0 1 0 3.5"/>
        </svg>
    `;
}

const MEAL_BARCODE_WEB_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];
let mealBarcodeScannerModule = null;
let mealBarcodeScannerModulePromise = null;

function loadMealBarcodeScannerModule() {
    if (mealBarcodeScannerModule) return Promise.resolve(mealBarcodeScannerModule);
    if (!mealBarcodeScannerModulePromise) {
        mealBarcodeScannerModulePromise = import('./meal/barcode-scanner.js')
            .then((module) => {
                mealBarcodeScannerModule = module;
                return module;
            })
            .catch((error) => {
                mealBarcodeScannerModulePromise = null;
                throw error;
            });
    }
    return mealBarcodeScannerModulePromise;
}

function isMealNativeBarcodeScannerAvailable() {
    try {
        if (!Capacitor?.isNativePlatform?.()) return false;
        const platform = Capacitor.getPlatform?.();
        return platform === 'ios' || platform === 'android';
    } catch (_) {
        return false;
    }
}

function getBarcodeValueFromNativeResult(result) {
    const barcode = result?.barcode
        || result?.barcodes?.find(item => normalizeMealBarcode(item?.rawValue || item?.displayValue))
        || ((result?.rawValue || result?.displayValue) ? result : null);
    return normalizeMealBarcode(barcode?.rawValue || barcode?.displayValue);
}

async function ensureMealBarcodeNativePermission() {
    const isGranted = (state) => state === 'granted' || state === 'limited';
    try {
        const { mealBarcodeScanner } = await loadMealBarcodeScannerModule();
        const current = await mealBarcodeScanner.checkPermissions();
        if (isGranted(current?.camera)) return true;

        const requested = await mealBarcodeScanner.requestPermissions();
        return isGranted(requested?.camera);
    } catch (error) {
        console.warn('barcode scanner permission failed', error);
        return false;
    }
}

function createMealBarcodeSummary(barcode) {
    const wrap = createElement('div', 'meal-barcode-summary-wrap');
    wrap.innerHTML = buildMealBarcodeSummaryMarkup(barcode);
    return wrap;
}

function openMealBarcodeDetailsModal(barcode) {
    const safe = normalizeMealBarcode(barcode);
    if (!safe) return;

    const overlay = createElement('div', 'modal-overlay active meal-barcode-details-modal-overlay');
    const modal = createElement('div', 'modal-content modal-compact meal-barcode-details-modal');
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) overlay.remove();
    });

    modal.append(createMealBarcodeSummary(safe));
    overlay.append(modal);
    document.body.append(overlay);
}

function createMealBarcodeDetailsButton(barcode) {
    const safe = normalizeMealBarcode(barcode);
    if (!safe) return null;

    const button = createElement('button', 'meal-barcode-details-btn');
    button.type = 'button';
    button.innerHTML = `
        <span class="meal-barcode-details-btn__icon">${getMealBarcodeIconMarkup()}</span>
        <span class="meal-barcode-details-btn__text">Показать штрихкод</span>
    `;
    button.addEventListener('click', () => openMealBarcodeDetailsModal(safe));
    attachMealPressedClassEffect(button, 'meal-control-pressed');
    return button;
}

function createMealBarcodeFormControl(getBarcode, onRequestBarcode) {
    const root = createElement('div', 'create-food-barcode-form-control');
    const renderControl = () => {
        root.innerHTML = '';
        const barcode = normalizeMealBarcode(getBarcode?.());
        const action = createElement(
            'button',
            `create-food-barcode-form-action${barcode ? ' has-barcode' : ''}`,
            barcode ? 'Изменить штрихкод' : 'Добавить штрихкод'
        );
        action.type = 'button';
        action.addEventListener('click', () => onRequestBarcode?.());

        if (barcode) root.append(createMealBarcodeSummary(barcode), action);
        else {
            action.prepend(createElement('span', 'create-food-barcode-form-action__icon'));
            action.querySelector('.create-food-barcode-form-action__icon').innerHTML = getMealBarcodeIconMarkup();
            root.append(action);
        }
    };
    renderControl();
    return { element: root, render: renderControl };
}

async function findGlobalFoodByBarcode(barcode) {
    const safe = normalizeMealBarcode(barcode);
    if (!safe) return null;
    if (isOfflineModeActive()) {
        const error = new Error('meal_barcode_global_offline');
        error.code = 'offline/global-catalog';
        throw error;
    }

    const gCol = getGlobalFoodCatalogCollection();
    if (!gCol) return null;

    const stableId = getGlobalBarcodeCatalogId(safe);
    if (stableId) {
        const stableSnap = await getDoc(doc(gCol, stableId));
        if (stableSnap.exists()) {
            return { id: stableSnap.id, data: stableSnap.data() || {} };
        }
    }

    const snap = await getDocs(query(gCol, where('barcode', '==', safe), limit(1)));
    const first = snap.docs?.[0] || null;
    return first ? { id: first.id, data: first.data() || {} } : null;
}

function buildGlobalFoodPayloadFromFood(food = {}, foodId = '') {
    const barcode = normalizeMealBarcode(food.barcode);
    const tokenSource = [
        food.name,
        food.description,
        food.brand,
        barcode
    ].map(value => String(value || '').trim()).filter(Boolean).join(' ');
    const payload = {
        name: String(food.name || '').trim(),
        nameLower: normalizeSearchText(food.name),
        searchTokens: buildMealSearchTokens(tokenSource),
        searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
        description: String(food.description || '').trim(),
        baseAmount: Number(food.baseAmount || 100),
        baseUnit: String(food.baseUnit || 'г'),
        protein: Number(food.protein || 0),
        fat: Number(food.fat || 0),
        carbs: Number(food.carbs || 0),
        calories: Number(food.calories || 0),
        defaultAmount: Number(food.defaultAmount ?? food.baseAmount ?? 100),
        createdAt: Date.now(),
        createdByUid: getCurrentAuthUid(),
        mirroredLibraryContext: getMealLibraryContextKey(),
        mirroredLibraryFoodId: String(foodId || '').trim()
    };

    if (barcode) {
        payload.barcode = barcode;
    }

    return payload;
}

async function publishBarcodeFoodToGlobalCatalog(foodId, food = {}) {
    const barcode = normalizeMealBarcode(food.barcode);
    if (!barcode) return null;
    if (isOfflineModeActive()) {
        const error = new Error('meal_barcode_global_offline');
        error.code = 'offline/global-catalog';
        throw error;
    }

    const libCol = getMealLibraryFoodsCollection();
    const gCol = getGlobalFoodCatalogCollection();
    const uid = getCurrentAuthUid();
    const fid = String(foodId || '').trim();
    if (!libCol || !gCol || !uid || !fid) {
        throw new Error('meal_barcode_global_context_missing');
    }

    const existing = await findGlobalFoodByBarcode(barcode);
    if (existing) {
        const error = new Error('meal_barcode_duplicate');
        error.code = 'meal/barcode-duplicate';
        error.existing = existing;
        throw error;
    }

    const globalId = getGlobalBarcodeCatalogId(barcode);
    const payload = buildGlobalFoodPayloadFromFood(food, fid);
    await setGlobalMealFoodRecord(gCol, globalId, payload, { merge: true });
    await updateMealLibraryFood(doc(libCol, fid), {
        sharedGlobalCatalogId: globalId,
        sharedGlobalSharedAt: Date.now(),
        sharedGlobalCreatedByUid: uid
    });

    if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey() && foodsMapCache[fid]) {
        foodsMapCache[fid].sharedGlobalCatalogId = globalId;
        foodsMapCache[fid].sharedGlobalSharedAt = Date.now();
        foodsMapCache[fid].sharedGlobalCreatedByUid = uid;
    }

    return globalId;
}

function openGlobalCatalogFoodDetails(catalogId) {
    const id = String(catalogId || '').trim();
    if (!id) return;
    if (isOfflineModeActive()) {
        showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
        return;
    }

    saveMealPageScroll();
    mealScrollRestorePending = true;

    state.mealSearchReturnTab = state.mealSearchTab || 'base';
    state.foodDetailsSource = 'globalCatalog';
    state.currentFoodId = id;
    state.currentMealItemIndex = null;
    state.currentMealDetailsId = null;
    state.mealView = 'foodDetails';
    renderMealPage();
}

function closeCurrentMealOverlayThen(callback) {
    const top = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;
    const isSearch = top?.classList?.contains('meal-search-screen');
    const dur = top ? getMealTransitionMs(isSearch ? '--meal-search-disappear' : '--meal-detail-disappear') : 0;
    popMealOverlay();
    setTimeout(() => {
        if (typeof callback === 'function') callback();
    }, dur + 20);
}

function createGlobalCatalogFoodCard(catalogId, row = {}, { allowAdd = true } = {}) {
    const pseudoFood = {
        name: String(row.name || 'Продукт').trim(),
        description: String(row.description || '').trim(),
        baseAmount: Number(row.baseAmount || 100),
        baseUnit: String(row.baseUnit || 'г'),
        calories: Number(row.calories || 0),
        protein: Number(row.protein || 0),
        fat: Number(row.fat || 0),
        carbs: Number(row.carbs || 0),
        defaultAmount: Number(row.defaultAmount ?? row.baseAmount ?? 100),
        barcode: normalizeMealBarcode(row.barcode)
    };

    const itemEl = createElement('div', 'food-item meal-search-item meal-barcode-result-card');
    itemEl.dataset.globalFoodCatalogId = catalogId;

    const contentHeader = createElement('div', 'food-info-header-content');
    const header = createElement('div', 'food-info-header');
    const info = createElement('div', 'food-info meal-search-item-info');

    const amount = Number(pseudoFood.defaultAmount || pseudoFood.baseAmount || 100);
    const unit = pseudoFood.baseUnit || 'г';
    const macros = calcFoodMacrosByAmount(pseudoFood, amount);

    info.innerHTML = `
        ${buildMealSearchFoodNameMarkup(pseudoFood.name, true, pseudoFood.barcode)}
        ${pseudoFood.description ? `<div class="meal-search-item-desc">${escapeMealHtml(pseudoFood.description)}</div>` : ''}
        <div class="meal-search-item-macros"><span class="meal-search-item-weight">${amount}${escapeMealHtml(unit)}</span>Б ${formatMacro(macros.protein, 1)} · Ж ${formatMacro(macros.fat, 1)} · У ${formatMacro(macros.carbs, 1)} · ${Math.round(macros.calories)} ккал</div>
    `;

    info.onclick = (e) => {
        e.stopPropagation();
        closeCurrentMealOverlayThen(() => openGlobalCatalogFoodDetails(catalogId));
    };

    header.append(info);

    if (allowAdd) {
        const addBtn = createElement('button', 'food-add-btn meal-search-add-btn');
        addBtn.type = 'button';
        setMealSearchAddButtonIdle(addBtn);
        addBtn.onclick = async (e) => {
            e.stopPropagation();
            if (addBtn.disabled) return;
            const target = captureMealWriteTarget();
            try {
                setMealSearchAddButtonPending(addBtn);
                const foodId = await ensureGlobalCatalogFoodSaved(row, catalogId);
                if (!foodId) return;
                const saved = await addFoodToMeal({ id: foodId, ...pseudoFood }, { target });
                if (!saved) return;
                showMealProductAddedToast(saved);
                await showMealSearchAddButtonConfirm(addBtn, {
                    awaitingSync: saved.awaitingSync === true
                });
            } catch (error) {
                console.error(error);
                showToast('Не удалось добавить продукт');
            } finally {
                if (addBtn.classList.contains('meal-search-add-btn--pending')) {
                    setMealSearchAddButtonIdle(addBtn, { animateRestore: true });
                }
                addBtn.disabled = false;
            }
        };
        header.append(addBtn);
    }

    contentHeader.append(header);
    itemEl.append(contentHeader);
    return itemEl;
}

function openMealBarcodeScreen({
    purpose = 'search',
    backTarget = 'search',
    mealId = null,
    baseMode = 'user',
    preloadedCreate = false,
    onResolved = null
} = {}) {
    ensureMealShell();
    if (mealId) state.currentMealId = mealId;

    const isCreate = purpose === 'create';
    const shouldRestoreBaseTopBarOnClose =
        !mealOverlayStack.length &&
        (!state.mealView || state.mealView === 'main');

    state.mealBarcodeScannerOpen = true;
    requestAppChromeSync();
    setMealBaseTopBarVisible(false);

    const screen = createElement('div', 'meal-barcode-screen meal-overlay-subpage');
    let activeMode = 'scanner';
    let videoStream = null;
    let scanRaf = 0;
    let detector = null;
    let scannerResolved = false;
    let nativeScanActive = false;
    let nativeScanListener = null;
    let scannerRunId = 0;
    let barcodeScreenDisposed = false;

    const stopScanner = () => {
        scannerRunId += 1;
        scannerResolved = true;
        screen.classList.remove('meal-barcode-screen--native-scanning');
        document.body.classList.remove('meal-barcode-native-scanner-active');
        if (nativeScanListener) {
            const listener = nativeScanListener;
            nativeScanListener = null;
            try {
                const removePromise = listener.remove?.();
                removePromise?.catch?.(() => {});
            } catch (_) {}
        }
        if (nativeScanActive) {
            nativeScanActive = false;
            try {
                const stopPromise = mealBarcodeScannerModule?.mealBarcodeScanner?.stopScan?.();
                stopPromise?.catch?.(() => {});
            } catch (_) {}
        }
        if (scanRaf) {
            cancelAnimationFrame(scanRaf);
            scanRaf = 0;
        }
        if (videoStream) {
            videoStream.getTracks().forEach(track => track.stop());
            videoStream = null;
        }
    };

    const isBarcodeScreenActive = () => (
        !barcodeScreenDisposed &&
        screen.isConnected &&
        mealOverlayStack.includes(screen)
    );

    const isScannerRunCurrent = (runId) => (
        runId === scannerRunId &&
        isBarcodeScreenActive() &&
        activeMode === 'scanner' &&
        !scannerResolved
    );

    const disposeBarcodeScreen = () => {
        barcodeScreenDisposed = true;
        stopScanner();
        state.mealBarcodeScannerOpen = false;
        requestAppChromeSync();
    };

    const popBarcodeOverlay = () => {
        if (shouldRestoreBaseTopBarOnClose) {
            restoreMealBaseTopBarWithoutBorderFlash();
        }
        popMealOverlay();
    };

    const closePreloadedCreateFlowToSearch = () => {
        if (!mealOverlayEl || mealOverlayStack.length < 2) {
            popBarcodeOverlay();
            return;
        }

        const barcodeLayer = mealOverlayStack[mealOverlayStack.length - 1];
        const createLayer = mealOverlayStack[mealOverlayStack.length - 2];
        const revealLayer = mealOverlayStack[mealOverlayStack.length - 3] || null;
        const isSearch = barcodeLayer?.classList?.contains('meal-search-screen');
        const dur = getMealTransitionMs(isSearch ? '--meal-search-disappear' : '--meal-detail-disappear');

        const cleanup = () => {
            cleanupMealOverlayNode(barcodeLayer);
            cleanupMealOverlayNode(createLayer);
            try { barcodeLayer?.remove?.(); } catch (_) {}
            try { createLayer?.remove?.(); } catch (_) {}

            mealOverlayStack = mealOverlayStack.filter(node => node !== barcodeLayer && node !== createLayer);

            if (revealLayer?.style) {
                revealLayer.style.display = '';
            }

            if (!mealOverlayStack.length) {
                mealOverlayEl.classList.remove('meal-overlay-layer--search');
                mealOverlayEl.classList.remove('meal-overlay-layer--contained-scroll');
                mealOverlayEl.innerHTML = '';
                mealOverlayEl.style.display = 'none';
            } else {
                const hasSearch = mealOverlayStack.some((node) => node?.classList?.contains('meal-search-screen'));
                mealOverlayEl.classList.toggle('meal-overlay-layer--search', Boolean(hasSearch));
                syncMealOverlayScrollMode();
            }

            syncMealOverlayBottomNav();
            syncMealAppChrome();
        };

        if (dur > 0 && barcodeLayer?.style) {
            barcodeLayer.style.transition = `opacity ${dur}ms ease`;
            barcodeLayer.style.pointerEvents = 'none';
            barcodeLayer.style.opacity = '0';
            setTimeout(cleanup, dur);
        } else {
            cleanup();
        }
    };

    const handleBack = () => {
        disposeBarcodeScreen();
        if (isCreate && preloadedCreate) {
            state.createFoodBarcodeDraft = '';
            state.createFoodBackTarget = null;
            state.mealView = 'search';
            closePreloadedCreateFlowToSearch();
            return;
        }
        popBarcodeOverlay();
    };

    const { topBar } = createMealOverlayInlineTopbar({ onBack: handleBack });
    topBar.classList.add('meal-barcode-topbar');

    const body = createElement('div', 'meal-barcode-body');
    const title = createElement('h3', 'meal-barcode-title', isCreate ? 'Сканировать штрихкод' : 'Найти по штрихкоду');
    const subtitle = createElement(
        'div',
        'meal-barcode-subtitle',
        isCreate
            ? 'Штрихкод необязателен. Если добавить его, продукт сразу попадет в общую базу.'
            : 'Сканируйте или введите штрихкод вручную.'
    );

    const scannerBox = createElement('div', 'meal-barcode-scanner-box');
    const scannerVideo = document.createElement('video');
    scannerVideo.className = 'meal-barcode-video';
    scannerVideo.muted = true;
    scannerVideo.playsInline = true;

    const scannerFallback = createElement('div', 'meal-barcode-scanner-fallback');
    scannerFallback.textContent = 'Запуск сканера...';
    const scannerLine = createElement('div', 'meal-barcode-scanner-line');
    scannerBox.append(scannerVideo, scannerFallback, scannerLine);

    const manualBox = createElement('div', 'meal-barcode-manual-box');
    const manualInput = createElement('input', 'meal-barcode-input');
    manualInput.type = 'text';
    manualInput.inputMode = 'numeric';
    manualInput.autocomplete = 'off';
    manualInput.placeholder = 'Введите цифры штрихкода';
    const manualSubmit = createElement('button', 'meal-barcode-primary-btn', isCreate ? 'Добавить штрихкод' : 'Найти');
    manualBox.append(manualInput, manualSubmit);

    const resultBox = createElement('div', 'meal-barcode-result');

    const modeSwitch = createElement('div', 'meal-barcode-mode-switch');
    const keyboardBtn = createElement('button', 'meal-barcode-mode-btn');
    keyboardBtn.type = 'button';
    keyboardBtn.setAttribute('aria-label', 'Ввести вручную');
    keyboardBtn.innerHTML = getMealKeyboardIconMarkup();

    const photoBtn = createElement('button', 'meal-barcode-mode-btn');
    photoBtn.type = 'button';
    photoBtn.setAttribute('aria-label', 'Выбрать фото');
    photoBtn.innerHTML = getMealGalleryIconMarkup();

    const scannerBtn = createElement('button', 'meal-barcode-mode-btn active');
    scannerBtn.type = 'button';
    scannerBtn.setAttribute('aria-label', 'Сканер');
    scannerBtn.innerHTML = getMealBarcodeIconMarkup();

    modeSwitch.append(keyboardBtn, photoBtn, scannerBtn);

    const skipBtn = null;
    if (skipBtn) {
        skipBtn.type = 'button';
    }

    const setMode = (mode) => {
        if (barcodeScreenDisposed) return;
        activeMode = mode;
        keyboardBtn.classList.toggle('active', mode === 'manual');
        photoBtn.classList.toggle('active', mode === 'photo');
        scannerBtn.classList.toggle('active', mode === 'scanner');
        scannerBox.style.display = mode === 'scanner' ? '' : 'none';
        manualBox.style.display = mode === 'manual' ? '' : 'none';
        if (mode === 'scanner') {
            if (!isBarcodeScreenActive()) return;
            scannerResolved = false;
            void startScanner();
        } else {
            stopScanner();
        }
        if (mode === 'manual') {
            setTimeout(() => manualInput.focus(), 60);
        }
    };

    const renderResult = ({ title: resultTitle, text = '', barcode = '', card = null, actions = [] } = {}) => {
        resultBox.innerHTML = '';
        if (resultTitle) {
            resultBox.append(createElement('div', 'meal-barcode-result__title', resultTitle));
        }
        if (text) {
            resultBox.append(createElement('div', 'meal-barcode-result__text', text));
        }
        if (barcode) {
            resultBox.append(createMealBarcodeSummary(barcode));
        }
        if (card) {
            resultBox.append(card);
        }
        if (actions.length) {
            const row = createElement('div', 'meal-barcode-result__actions');
            actions.forEach(action => row.append(action));
            resultBox.append(row);
        }
    };

    const openCreateFoodWithBarcode = (barcode) => {
        if (typeof onResolved === 'function') {
            disposeBarcodeScreen();
            popBarcodeOverlay();
            onResolved(normalizeMealBarcode(barcode));
            return;
        }
        state.createFoodBarcodeDraft = normalizeMealBarcode(barcode);
        state.createFoodBackTarget = backTarget || 'search';
        state.mealSearchReturnTab = state.mealSearchTab || 'products';
        state.mealView = 'create';
        if (preloadedCreate) {
            closeCurrentMealOverlayThen(() => {
                popMealOverlay();
                const top = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;
                const isSearch = top?.classList?.contains('meal-search-screen');
                const dur = top ? getMealTransitionMs(isSearch ? '--meal-search-disappear' : '--meal-detail-disappear') : 0;
                setTimeout(() => renderMealPage(), dur + 20);
            });
            return;
        }
        closeCurrentMealOverlayThen(() => renderMealPage());
    };

    const handleResolvedBarcode = async (rawBarcode) => {
        const barcode = normalizeMealBarcode(rawBarcode);
        if (!barcode) {
            showToast('Введите штрихкод');
            return;
        }

        stopScanner();
        manualSubmit.disabled = true;
        renderResult({ title: 'Проверяем штрихкод...', text: barcode });

        try {
            if (isCreate) {
                const existing = await findGlobalFoodByBarcode(barcode);
                if (existing) {
                    const card = createGlobalCatalogFoodCard(existing.id, existing.data, { allowAdd: false });
                    renderResult({
                        title: 'Такой штрихкод уже есть в общей базе',
                        text: 'Можно открыть карточку продукта и добавить его из базы.',
                        barcode,
                        card
                    });
                    return;
                }
                openCreateFoodWithBarcode(barcode);
                return;
            }

            const found = await findGlobalFoodByBarcode(barcode);
            if (found) {
                renderResult({
                    title: 'Найдено в базе пользователей',
                    barcode,
                    card: createGlobalCatalogFoodCard(found.id, found.data, { allowAdd: Boolean(state.currentMealId) })
                });
                return;
            }

            const createBtn = createElement('button', 'meal-barcode-secondary-btn', 'Создать новый продукт');
            createBtn.type = 'button';
            createBtn.onclick = () => openCreateFoodWithBarcode(barcode);

            renderResult({
                title: 'В общей базе пользователей ничего не найдено',
                barcode,
                text: 'Можно добавить продукт и сохранить этот штрихкод.',
                actions: [createBtn]
            });
        } catch (error) {
            console.error(error);
            const message = error?.code === 'offline/global-catalog'
                ? GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE
                : 'Не удалось проверить штрихкод';
            renderResult({ title: message, barcode });
            showToast(message);
        } finally {
            manualSubmit.disabled = false;
        }
    };

    async function startScanner() {
        if (activeMode !== 'scanner' || !isBarcodeScreenActive()) return;
        const runId = ++scannerRunId;
        scannerFallback.textContent = 'Запуск сканера...';
        scannerVideo.style.display = 'none';

        if (isMealNativeBarcodeScannerAvailable()) {
            if (nativeScanActive) return;
            nativeScanActive = true;
            scannerFallback.textContent = 'Открываем камеру...';

            try {
                const {
                    mealBarcodeBackLens,
                    mealBarcodeNativeFormats,
                    mealBarcodeScanner
                } = await loadMealBarcodeScannerModule();
                const support = await mealBarcodeScanner.isSupported();
                if (!isScannerRunCurrent(runId)) return;
                if (!support?.supported) {
                    nativeScanActive = false;
                    scannerFallback.textContent = 'Сканер камеры недоступен на этом устройстве. Введите штрихкод вручную.';
                    return;
                }

                const hasPermission = await ensureMealBarcodeNativePermission();
                if (!isScannerRunCurrent(runId)) return;
                if (!hasPermission) {
                    nativeScanActive = false;
                    scannerFallback.textContent = 'Разрешите доступ к камере в настройках iPhone или введите штрихкод вручную.';
                    showToast('Нет доступа к камере');
                    return;
                }

                if (!isScannerRunCurrent(runId)) return;

                screen.classList.add('meal-barcode-screen--native-scanning');
                document.body.classList.add('meal-barcode-native-scanner-active');

                nativeScanListener = await mealBarcodeScanner.addListener('barcodeScanned', async (result) => {
                    if (!isScannerRunCurrent(runId)) return;
                    const value = getBarcodeValueFromNativeResult(result);
                    if (!value) return;
                    scannerResolved = true;
                    await handleResolvedBarcode(value);
                });
                if (!isScannerRunCurrent(runId)) {
                    const listener = nativeScanListener;
                    nativeScanListener = null;
                    try {
                        const removePromise = listener?.remove?.();
                        removePromise?.catch?.(() => {});
                    } catch (_) {}
                    return;
                }

                await mealBarcodeScanner.startScan({
                    formats: mealBarcodeNativeFormats,
                    lensFacing: mealBarcodeBackLens
                });
                if (!isScannerRunCurrent(runId)) return;

                scannerFallback.textContent = '';
            } catch (error) {
                console.warn('native barcode scanner failed', error);
                const shouldShowError = isScannerRunCurrent(runId);
                screen.classList.remove('meal-barcode-screen--native-scanning');
                document.body.classList.remove('meal-barcode-native-scanner-active');
                if (nativeScanListener) {
                    const listener = nativeScanListener;
                    nativeScanListener = null;
                    try {
                        const removePromise = listener.remove?.();
                        removePromise?.catch?.(() => {});
                    } catch (_) {}
                }
                nativeScanActive = false;
                try {
                    const stopPromise = mealBarcodeScannerModule?.mealBarcodeScanner?.stopScan?.();
                    stopPromise?.catch?.(() => {});
                } catch (_) {}
                if (shouldShowError) {
                    scannerFallback.textContent = 'Сканирование отменено или недоступно. Попробуйте снова или введите вручную.';
                }
            }
            return;
        }

        if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
            scannerFallback.textContent = 'Сканер камеры недоступен на этом устройстве. Введите штрихкод вручную.';
            return;
        }

        try {
            detector = detector || new window.BarcodeDetector({
                formats: MEAL_BARCODE_WEB_FORMATS
            });
            videoStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false
            });
            if (!isScannerRunCurrent(runId)) {
                videoStream.getTracks().forEach(track => track.stop());
                videoStream = null;
                return;
            }
            scannerVideo.srcObject = videoStream;
            await scannerVideo.play();
            scannerVideo.style.display = '';
            scannerFallback.textContent = '';
            scannerResolved = false;

            const tick = async () => {
                if (!isScannerRunCurrent(runId)) return;
                try {
                    const codes = await detector.detect(scannerVideo);
                    const value = codes?.[0]?.rawValue || '';
                    if (value) {
                        scannerResolved = true;
                        await handleResolvedBarcode(value);
                        return;
                    }
                } catch (_) {}
                scanRaf = requestAnimationFrame(tick);
            };
            tick();
        } catch (error) {
            console.warn('barcode scanner start failed', error);
            if (isScannerRunCurrent(runId)) {
                scannerFallback.textContent = 'Не удалось открыть камеру. Введите штрихкод вручную.';
            }
        }
    }

    keyboardBtn.onclick = () => setMode('manual');
    scannerBtn.onclick = () => setMode('scanner');
    photoBtn.onclick = async () => {
        setMode('photo');
        const [file] = await openImageGallery({
            multiple: false,
            quality: 92,
            limit: 1
        });
        if (!isBarcodeScreenActive() || activeMode !== 'photo') return;
        await handleBarcodePhotoFile(file);
    };

    const handleBarcodePhotoFile = async (file) => {
        if (!isBarcodeScreenActive()) return;
        if (!file) {
            setMode('manual');
            return;
        }

        const nativeImagePath = String(file.__nativePath || '').trim();
        if (nativeImagePath && isMealNativeBarcodeScannerAvailable()) {
            try {
                const {
                    mealBarcodeNativeFormats,
                    mealBarcodeScanner
                } = await loadMealBarcodeScannerModule();
                const result = await mealBarcodeScanner.readBarcodesFromImage({
                    path: nativeImagePath,
                    formats: mealBarcodeNativeFormats
                });
                const value = getBarcodeValueFromNativeResult(result?.barcodes?.[0]);
                if (value) {
                    await handleResolvedBarcode(value);
                    return;
                }
                renderResult({ title: 'Штрихкод на фото не найден' });
            } catch (error) {
                console.error(error);
                renderResult({ title: 'Не удалось распознать фото' });
            }
            return;
        }

        if (!('BarcodeDetector' in window)) {
            renderResult({
                title: 'Распознавание с фото недоступно',
                text: 'На этом устройстве нет BarcodeDetector. Введите штрихкод вручную.'
            });
            return;
        }
        try {
            const bitmap = await createImageBitmap(file);
            detector = detector || new window.BarcodeDetector({
                formats: MEAL_BARCODE_WEB_FORMATS
            });
            const codes = await detector.detect(bitmap);
            bitmap.close?.();
            const value = codes?.[0]?.rawValue || '';
            if (!value) {
                renderResult({ title: 'Штрихкод на фото не найден' });
                return;
            }
            await handleResolvedBarcode(value);
        } catch (error) {
            console.error(error);
            renderResult({ title: 'Не удалось распознать фото' });
        }
    };

    manualSubmit.onclick = () => handleResolvedBarcode(manualInput.value);
    manualInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            manualSubmit.click();
        }
    });

    if (skipBtn) {
        skipBtn.onclick = () => {
            if (isCreate) {
                if (typeof onResolved === 'function') {
                    handleBack();
                    return;
                }
                state.createFoodBarcodeDraft = '';
                state.createFoodBackTarget = backTarget || 'search';
                state.mealSearchReturnTab = state.mealSearchTab || 'products';
                state.mealView = 'create';
                if (preloadedCreate) {
                    disposeBarcodeScreen();
                    popMealOverlay();
                    return;
                }
                closeCurrentMealOverlayThen(() => renderMealPage());
                return;
            }
            handleBack();
        };
    }

    manualBox.style.display = 'none';
    body.append(title, subtitle, scannerBox, manualBox, modeSwitch, resultBox);
    if (skipBtn) {
        body.append(skipBtn);
    }
    screen.append(topBar, body);
    screen._mealOverlayCleanup = disposeBarcodeScreen;

    attachMealOverlayTopbarMode(screen);
    pushMealOverlay(screen);
    setMode('scanner');
}

function openQuickAddForm(backTarget = 'search', mealId = null) {
    if (mealId) {
        state.currentMealId = mealId;
    }
    state.quickAddBackTarget = backTarget;
    state.mealView = 'quickAdd';
    renderMealPage();
}

function openMealSearchForMeal(mealId) {
    if (!mealId) return;

    const now = Date.now();
    if (
        lastMealSearchOpenFromCardMealId === mealId &&
        now - lastMealSearchOpenFromCardAt < 380
    ) {
        return;
    }

    lastMealSearchOpenFromCardAt = now;
    lastMealSearchOpenFromCardMealId = mealId;

    saveMealPageScroll();
    mealScrollRestorePending = true;

    state.currentMealId = mealId;
    state.mealView = 'search';
    renderMealPage();
    installMealHeaderSearchGhostClickGuard();
}

function openMealPhotoCaptureFlow(mealId, anchorElement = null) {
    if (!mealId) return;

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.capture = 'environment';
    fileInput.style.display = 'none';
    document.body.append(fileInput);

    let overlay = null;
    let currentFile = null;
    let currentPreviewUrl = '';

    const cleanupPreviewUrl = () => {
        if (currentPreviewUrl) {
            URL.revokeObjectURL(currentPreviewUrl);
            currentPreviewUrl = '';
        }
    };

    const closeFlow = () => {
        cleanupPreviewUrl();
        overlay?.remove();
        overlay = null;
        fileInput.remove();
    };

    const handleSelectedMealPhotoFile = (file) => {
        if (!file) {
            if (!overlay) {
                closeFlow();
            }
            return;
        }

        currentFile = file;
        cleanupPreviewUrl();
        currentPreviewUrl = URL.createObjectURL(file);

        const currentOverlay = ensureOverlay();
        const previewEl = currentOverlay._previewEl;
        if (previewEl) {
            const safePreviewUrl = sanitizeMediaUrl(currentPreviewUrl, { allowPending: false });
            if (safePreviewUrl) previewEl.src = safePreviewUrl;
        }
    };

    const openPicker = async (pickerAnchor = anchorElement) => {
        const [file] = await openImageMediaPicker({
            anchorElement: pickerAnchor,
            title: 'Фото приема пищи',
            subtitle: 'Сделайте снимок или выберите фото из галереи.',
            allowFiles: false
        });
        handleSelectedMealPhotoFile(file);
    };

    const ensureOverlay = () => {
        if (overlay) return overlay;

        overlay = createElement('div', 'modal-overlay');
        const modal = createElement('div', 'modal-content modal-compact');
        modal.style.maxWidth = '420px';
        modal.style.width = 'calc(100% - 32px)';

        const title = createElement('h3', null, 'Фото продукта');
        const hint = createElement('p', 'muted', 'Подтвердите снимок или сделайте новый.');

        const preview = createElement('img');
        preview.className = 'meal-photo-capture-preview';
        preview.style.width = '100%';
        preview.style.maxHeight = '320px';
        preview.style.objectFit = 'cover';
        preview.style.borderRadius = '14px';
        preview.style.display = 'block';
        preview.style.margin = '0 0 14px 0';
        preview.style.background = '#f3f4f6';

        const controls = createElement('div', 'modal-controls');
        const retakeBtn = createElement('button', 'btn btn-outline', 'Сделать новый');
        const saveBtn = createElement('button', 'btn btn-primary', 'Сохранить');
        controls.append(retakeBtn, saveBtn);

        retakeBtn.onclick = (e) => {
            e.stopPropagation();
            void openPicker(retakeBtn);
        };

        saveBtn.onclick = async (e) => {
            e.stopPropagation();
            if (!currentFile) return;

            retakeBtn.disabled = true;
            saveBtn.disabled = true;

            try {
                const uploadedUrl = await uploadUserMediaFileOrQueueWithProgress(currentFile, 'meal-photos', (percent) => {
                    saveBtn.textContent = percent >= 100 ? 'Сохранение...' : `Загрузка ${percent}%`;
                });

                await addMealPhotoToCurrentMeal(mealId, uploadedUrl);
                closeFlow();
                showToast(
                    String(uploadedUrl || '').startsWith('local-media://')
                        ? 'Фото сохранено на устройстве и загрузится при появлении интернета'
                        : 'Фото добавлено в прием'
                );
            } catch (error) {
                console.error(error);
                showToast('Не удалось сохранить фото');
                retakeBtn.disabled = false;
                saveBtn.disabled = false;
                saveBtn.textContent = 'Сохранить';
            }
        };

        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) {
                closeFlow();
            }
        });
        modal.addEventListener('click', (event) => event.stopPropagation());

        modal.append(title, hint, preview, controls);
        overlay.append(modal);
        overlay._previewEl = preview;
        document.body.append(overlay);
        return overlay;
    };

    fileInput.addEventListener('change', () => {
        handleSelectedMealPhotoFile(fileInput.files?.[0]);
        fileInput.value = '';
    });

    void openPicker(anchorElement);
}

function calcMealsTotalsFast(mealsData = {}, foodsMap = null) {
    const total = { cal: 0, p: 0, f: 0, c: 0 };
    const mealTotals = {};

    Object.keys(mealsData || {}).forEach(mealId => {
        if (!/^meal\d+$/.test(mealId)) return;

        mealTotals[mealId] = { cal: 0, p: 0, f: 0, c: 0 };

        (mealsData[mealId] || []).forEach(item => {
            if (isMealPhotoItem(item)) return;

            const food = getMealItemFoodForCalculation(item, foodsMap);
            if (!food) return;

            let cal, p, f, c;

            if (item.isRecipe && Number(item.grams) === 0) {
                cal = Number(item.calories || 0);
                p = Number(item.protein || 0);
                f = Number(item.fat || 0);
                c = Number(item.carbs || 0);
            } else {
                const amount = Number(item.grams);
                const baseAmount = Number(food.baseAmount);
                if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(baseAmount) || baseAmount <= 0) {
                    return;
                }
                const factor = amount / baseAmount;

                cal = (Number(food.calories) || 0) * factor;
                p = (Number(food.protein) || 0) * factor;
                f = (Number(food.fat) || 0) * factor;
                c = (Number(food.carbs) || 0) * factor;
            }

            total.cal += cal;
            total.p += p;
            total.f += f;
            total.c += c;

            mealTotals[mealId].cal += cal;
            mealTotals[mealId].p += p;
            mealTotals[mealId].f += f;
            mealTotals[mealId].c += c;
        });
    });

    return { total, mealTotals };
}
function setupMealMacrosBorderObserver() {
    const macrosRow = document.getElementById('meal-macros-row');
    const mealsContainer = document.getElementById('meals-container');
    const scrollRoot = document.getElementById('root');

    if (typeof cleanupMealMacrosBorderObserver === 'function') {
        cleanupMealMacrosBorderObserver();
        cleanupMealMacrosBorderObserver = null;
    }
    if (!macrosRow || !mealsContainer || !scrollRoot) return;

    let ticking = false;
    let isBorderVisible = false;

    const EPS = 0.5;

    const updateBorderState = () => {
        ticking = false;

        const macrosRect = macrosRow.getBoundingClientRect();
        const mealsRect = mealsContainer.getBoundingClientRect();

        const hasOverlap = mealsRect.top < macrosRect.bottom - EPS;

        if (hasOverlap !== isBorderVisible) {
            isBorderVisible = hasOverlap;
            macrosRow.classList.toggle('meal-macros-row-stuck-border', hasOverlap);
        }
    };

    const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(updateBorderState);
    };

    const onTouchEnd = () => {
        requestAnimationFrame(updateBorderState);
    };

    const onResize = () => {
        updateBorderState();
    };

    updateBorderState();

    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
    scrollRoot.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('resize', onResize);

    cleanupMealMacrosBorderObserver = () => {
        scrollRoot.removeEventListener('scroll', onScroll);
        scrollRoot.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('resize', onResize);
        macrosRow.classList.remove('meal-macros-row-stuck-border');
    };
}

function setupTopBarMealBorderObserver() {
    const topBar = document.querySelector('.top-bar');
    const scrollRoot = document.getElementById('root');

    if (typeof cleanupTopBarMealBorderObserver === 'function') {
        cleanupTopBarMealBorderObserver();
        cleanupTopBarMealBorderObserver = null;
    }
    if (!topBar || !scrollRoot) return;

    const title = document.querySelector('.meal-page > h3');
    const weekHeader = document.querySelector('.week-strip-header');
    const weekRow = document.querySelector('.week-row');
    const macrosRow = document.getElementById('meal-macros-row');

    if (!title) return;

    let ticking = false;
    let isBorderVisible = false;
    let latched = false;
    let prevMacrosIsStuck = false;
    const EPS = 0.5;

    const updateBorderState = () => {
        ticking = false;

        const topRect = topBar.getBoundingClientRect();
        const topBottom = topRect.bottom;

        const macrosRect = macrosRow ? macrosRow.getBoundingClientRect() : null;
        const macrosIsStuck = !!(macrosRect && macrosRect.top <= topBottom + EPS);

        const titleRect = title.getBoundingClientRect();
        const titleIsUnderTopBar = titleRect.top < topBottom - EPS; // как только заголовок "заехал" под top-bar
        const titleFullyOutFromUnder = titleRect.top >= topBottom - EPS; // полностью вышел из-под top-bar (сверху)

        // 1) Пристыкованный macrosRow имеет приоритет: бордер у top-bar скрываем.
        if (macrosIsStuck) {
            latched = false;
        } else {
            // 2) Как только h3 заехал под top-bar — защёлкиваем бордер.
            if (titleIsUnderTopBar) {
                latched = true;
            }

            // 3) При обратном скролле: как только macrosRow отстыковался — бордер включаем сразу,
            //    но держим его только до момента, когда h3 полностью выйдет из-под top-bar.
            if (prevMacrosIsStuck && !macrosIsStuck) {
                latched = !titleFullyOutFromUnder;
            }

            // 4) Если h3 полностью вышел из-под top-bar — можно отпустить защёлку.
            if (latched && titleFullyOutFromUnder) {
                latched = false;
            }
        }

        const shouldShow = latched && !macrosIsStuck;

        if (shouldShow !== isBorderVisible) {
            isBorderVisible = shouldShow;
            topBar.classList.toggle('top-bar-stuck-border', shouldShow);
        }

        prevMacrosIsStuck = macrosIsStuck;
    };

    const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(updateBorderState);
    };

    const onTouchEnd = () => {
        requestAnimationFrame(updateBorderState);
    };

    const onResize = () => {
        updateBorderState();
    };

    updateBorderState();

    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
    scrollRoot.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('resize', onResize);

    cleanupTopBarMealBorderObserver = () => {
        scrollRoot.removeEventListener('scroll', onScroll);
        scrollRoot.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('resize', onResize);
        topBar.classList.remove('top-bar-stuck-border');
    };
}

function teardownMealBorderObservers() {
    if (typeof cleanupMealMacrosBorderObserver === 'function') {
        cleanupMealMacrosBorderObserver();
        cleanupMealMacrosBorderObserver = null;
    }
    if (typeof cleanupTopBarMealBorderObserver === 'function') {
        cleanupTopBarMealBorderObserver();
        cleanupTopBarMealBorderObserver = null;
    }
    document.getElementById('meal-macros-row')?.classList.remove('meal-macros-row-stuck-border');
    document.querySelector('.top-bar')?.classList.remove('top-bar-stuck-border');
}

function renderMealMacrosImmediately() {
    const row = document.getElementById('meal-macros-row');
    if (!row) return false;

    const cacheKey = getMealTotalsCacheKey();
    const cached = mealTotalsCache[cacheKey];

    if (cached) {
        renderMealMacrosRow(cached);
        return true;
    }

    const localMealsData = state.mealsData || {};
    const mealKeys = Object.keys(localMealsData).filter(key => /^meal\d+$/.test(key));

    if (mealKeys.length > 0) {
        const { total } = calcMealsTotalsFast(localMealsData);
        renderMealMacrosRow(total);
        return true;
    }

    renderMealMacrosRow({ cal: 0, p: 0, f: 0, c: 0 });
    return true;
}



function getFoodSubtitleByAmount(food, amount) {
    const currentAmount = Number(amount || food?.defaultAmount || food?.baseAmount || 100);
    const unit = food?.baseUnit || 'г';
    const macros = calcFoodMacrosByAmount(food, currentAmount);

    return `${Math.round(macros.calories)} ккал, ${currentAmount}${unit}`;
}

function getMealTotalsCacheKey(dateStr = state.selectedDate) {
    return `${state.selectedCycleId || 'no-cycle'}__${dateStr || 'no-date'}`;
}

function getSelectedDayTitle(dateStr) {
    const today = new Date();
    const yesterday = new Date();
    const tomorrow = new Date();

    yesterday.setDate(today.getDate() - 1);
    tomorrow.setDate(today.getDate() + 1);

    const todayStr = formatLocalDate(today);
    const yesterdayStr = formatLocalDate(yesterday);
    const tomorrowStr = formatLocalDate(tomorrow);

    if (dateStr === todayStr) return 'Сегодня';
    if (dateStr === yesterdayStr) return 'Вчера';
    if (dateStr === tomorrowStr) return 'Завтра';

    const d = new Date(`${dateStr}T00:00:00`);
    const days = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

    return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}`;
}

function hasAnyFoodInDoc(data = {}) {
    return Object.keys(data).some(key => {
        return /^meal\d+$/.test(key) && Array.isArray(data[key]) && data[key].length > 0;
    });
}

function getMonthPresenceKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
}

function getMonthDateRange(monthDate) {
    const start = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
    const end = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);

    return {
        startStr: formatLocalDate(start),
        endStr: formatLocalDate(end)
    };
}

function getMealMonthRefreshKey(monthDate, cycleId = state.selectedCycleId) {
    return `${cycleId || 'no-cycle'}__${getMealSummaryMonthKey(monthDate)}`;
}

function invalidateMealMonthRuntimeCaches(monthDate, cycleId = state.selectedCycleId) {
    const monthKey = getMealSummaryMonthKey(monthDate);

    if (monthMealsPresenceCycleId === cycleId) {
        const localPresence = getMealMonthPresenceFromLocalIndex(monthDate, { cycleId });
        if (localPresence) {
            monthMealsPresenceCache[monthKey] = localPresence;
        } else {
            delete monthMealsPresenceCache[monthKey];
        }
    }

    if (monthMealsDailySummaryCycleId === cycleId) {
        delete monthMealsDailySummaryCache[`${cycleId || 'no-cycle'}__${monthKey}`];
    }
}

function applyMealDocsToLocalCache(mealDocs = [], options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    if (!cycleId || !Array.isArray(mealDocs) || mealDocs.length === 0) {
        return { count: 0, months: [] };
    }

    const touchedMonths = new Set();
    let count = 0;

    mealDocs.forEach((entry) => {
        const dateStr = String(entry?.id || entry?.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        if (options.skipDateIds?.has?.(dateStr)) return;

        const data = typeof entry?.data === 'function'
            ? entry.data()
            : (entry?.data || entry?.mealsData || {});

        updateMealLocalIndexesForDate(dateStr, data, {
            cycleId,
            foodsMap: options.foodsMap || null,
            emit: false
        });
        touchedMonths.add(dateStr.slice(0, 7));
        count += 1;
    });

    touchedMonths.forEach((monthKey) => {
        const monthDate = parseMealSummaryMonthKey(monthKey);
        if (!monthDate) return;
        invalidateMealMonthRuntimeCaches(monthDate, cycleId);
    });

    return {
        count,
        months: [...touchedMonths]
    };
}

async function getPendingMealMutationDates(cycleRef, monthKey = '') {
    if (!cycleRef?.path) return new Set();
    const pathPrefix = `${cycleRef.path}/meals/`;
    const pendingDates = new Set();
    const records = await listPendingDurableFirestoreMutations();

    const rememberAction = (operation, path) => {
        if (operation === 'delete' || !String(path || '').startsWith(pathPrefix)) return;
        const dateStr = String(path).slice(pathPrefix.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        if (monthKey && !dateStr.startsWith(`${monthKey}-`)) return;
        pendingDates.add(dateStr);
    };

    records.forEach((record) => {
        if (record.operation === 'batch') {
            record.actions.forEach((action) => rememberAction(action.operation, action.path));
            return;
        }
        rememberAction(record.operation, record.path);
    });
    return pendingDates;
}

function removeMealDatesFromLocalIndexes(dateStrings = [], cycleId = state.selectedCycleId) {
    const datesByMonth = new Map();
    (Array.isArray(dateStrings) ? dateStrings : []).forEach((dateStr) => {
        const normalized = String(dateStr || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return;
        const monthKey = normalized.slice(0, 7);
        if (!datesByMonth.has(monthKey)) datesByMonth.set(monthKey, []);
        datesByMonth.get(monthKey).push(normalized);
    });

    datesByMonth.forEach((dates, monthKey) => {
        const index = readMealMonthIndexCache(monthKey, cycleId, {
            hydrateFromDaySnapshots: false
        });
        if (index) {
            dates.forEach((dateStr) => {
                delete index.days[dateStr];
            });
            index.savedAt = Date.now();
            writeMealMonthIndexCache(monthKey, index, cycleId);
        }
        const monthDate = parseMealSummaryMonthKey(monthKey);
        if (monthDate) invalidateMealMonthRuntimeCaches(monthDate, cycleId);
        dispatchMealMonthIndexUpdated(monthKey, cycleId);
    });
}

async function refreshMealMonthFromServer(monthDate, options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    if (!cycleId || cycleId !== state.selectedCycleId || isOfflineModeActive()) return null;

    const cycleRef = getCycleDocRef();
    if (!cycleRef) return null;

    const mealsCol = collection(cycleRef, 'meals');
    const { startStr, endStr } = getMonthDateRange(monthDate);
    const q = query(
        mealsCol,
        where(documentId(), '>=', startStr),
        where(documentId(), '<=', endStr)
    );

    const [snap, foodsMap] = await Promise.all([
        getDocs(q),
        getFoodsMap().catch(() => null)
    ]);
    const monthKey = getMealSummaryMonthKey(monthDate);
    const pendingDates = await getPendingMealMutationDates(cycleRef, monthKey);
    const removedDates = await reconcileMealCycleDaySnapshots({
        cycleId,
        monthKey,
        remoteDateIds: (snap.docs || []).map((item) => item.id),
        preserveDateIds: Array.from(pendingDates)
    });
    removeMealDatesFromLocalIndexes(removedDates, cycleId);

    const applied = applyMealDocsToLocalCache(snap.docs || [], {
        cycleId,
        foodsMap,
        skipDateIds: pendingDates
    });
    invalidateMealMonthRuntimeCaches(monthDate, cycleId);
    dispatchMealMonthIndexUpdated(monthKey, cycleId);
    return applied;
}

function scheduleMealMonthLiveRefresh(monthDate, options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    if (!cycleId || isOfflineModeActive()) return;

    const refreshKey = getMealMonthRefreshKey(monthDate, cycleId);
    if (mealMonthRefreshInFlight.has(refreshKey)) return;

    const run = refreshMealMonthFromServer(monthDate, { cycleId }).catch((error) => {
        console.warn('[meal-month-refresh] failed:', error);
    }).finally(() => {
        if (mealMonthRefreshInFlight.get(refreshKey) === run) {
            mealMonthRefreshInFlight.delete(refreshKey);
        }
    });

    mealMonthRefreshInFlight.set(refreshKey, run);
}

export async function primeMealCycleLocalCacheFromDocs(mealDocs = [], options = {}) {
    const cycleId = options.cycleId || state.selectedCycleId;
    if (!cycleId || !Array.isArray(mealDocs)) {
        return { ok: false, skipped: 'missing-cycle-or-docs' };
    }

    let foodsMap = options.foodsMap || null;
    if (!foodsMap) {
        try {
            foodsMap = await getFoodsMap();
        } catch (_) {
            foodsMap = null;
        }
    }

    if (options.reconcile === true) {
        const cycleRef = getCycleDocRef();
        const pendingDates = await getPendingMealMutationDates(cycleRef);
        const removedDates = await reconcileMealCycleDaySnapshots({
            cycleId,
            remoteDateIds: mealDocs.map((item) => item?.id),
            preserveDateIds: Array.from(pendingDates)
        });
        removeMealDatesFromLocalIndexes(removedDates, cycleId);
        options = {
            ...options,
            pendingDates
        };
    }

    const applied = applyMealDocsToLocalCache(mealDocs, {
        cycleId,
        foodsMap,
        skipDateIds: options.pendingDates
    });

    applied.months.forEach((monthKey) => {
        dispatchMealMonthIndexUpdated(monthKey, cycleId);
    });

    if (cycleId === state.selectedCycleId) {
        const cycleRef = getCycleDocRef();
        const preloadKey = cycleRef?.path || cycleId;
        mealCycleMealsWarmCompletedAt.set(preloadKey, Date.now());
    }

    return {
        ok: true,
        cycleId,
        count: applied.count,
        months: applied.months
    };
}

async function warmMealCycleLocalCache(options = {}) {
    const cycleId = state.selectedCycleId;
    if (!cycleId || isOfflineModeActive()) return { ok: false, skipped: 'offline-or-missing-cycle' };

    const cycleRef = getCycleDocRef();
    if (!cycleRef) return { ok: false, skipped: 'missing-cycle-ref' };

    const preloadKey = cycleRef.path || cycleId;
    const completedAt = mealCycleMealsWarmCompletedAt.get(preloadKey) || 0;
    if (options.force !== true && completedAt && Date.now() - completedAt < MEAL_CYCLE_WARM_RECENT_MS) {
        return { ok: true, skipped: 'recently-warmed', at: completedAt };
    }

    if (mealCycleMealsWarmInFlight.has(preloadKey)) {
        return mealCycleMealsWarmInFlight.get(preloadKey);
    }

    const run = (async () => {
        const snap = await getDocs(collection(cycleRef, 'meals'));
        return primeMealCycleLocalCacheFromDocs(snap.docs || [], {
            cycleId,
            force: options.force === true,
            reconcile: true
        });
    })();

    mealCycleMealsWarmInFlight.set(preloadKey, run);

    try {
        return await run;
    } finally {
        if (mealCycleMealsWarmInFlight.get(preloadKey) === run) {
            mealCycleMealsWarmInFlight.delete(preloadKey);
        }
    }
}

function scheduleMealCycleLocalCacheWarm(options = {}) {
    void warmMealCycleLocalCache(options).catch((error) => {
        console.warn('[meal-cycle-warm] failed:', error);
    });
}

async function getMonthMealsPresence(monthDate) {
    const cycleId = state.selectedCycleId;
    const monthKey = getMonthPresenceKey(monthDate);

    if (monthMealsPresenceCycleId !== cycleId) {
        monthMealsPresenceCache = {};
        monthMealsPresenceCycleId = cycleId;
    }

    if (monthMealsPresenceCache[monthKey]) {
        return monthMealsPresenceCache[monthKey];
    }

    const localPresence = getMealMonthPresenceFromLocalIndex(monthDate, { cycleId });
    if (localPresence) {
        monthMealsPresenceCache[monthKey] = localPresence;
        scheduleMealMonthLiveRefresh(monthDate, { cycleId });
        return monthMealsPresenceCache[monthKey];
    }

    const cycleRef = getCycleDocRef();
    const mealsCol = collection(cycleRef, 'meals');
    const { startStr, endStr } = getMonthDateRange(monthDate);

    const result = {};

    const q = query(
        mealsCol,
        where(documentId(), '>=', startStr),
        where(documentId(), '<=', endStr)
    );

    scheduleMealMonthLiveRefresh(monthDate, { cycleId });

    const snap = await getMealDocsCacheAware(q, { liveWhenCacheEmpty: false });
    const projectedMeals = await projectPendingDurableCollectionSnapshot(
        mealsCol.path,
        snap.docs.map((mealDoc) => ({ id: mealDoc.id, ...mealDoc.data() })),
        { ownerUid: getCurrentAuthUid() }
    );

    projectedMeals
        .filter((mealDoc) => mealDoc.id >= startStr && mealDoc.id <= endStr)
        .forEach((mealDoc) => {
            result[mealDoc.id] = hasAnyFoodInDoc(mealDoc);
            updateMealLocalIndexesForDate(mealDoc.id, mealDoc, {
                cycleId,
                writeDaySnapshot: true,
                emit: false
            });
        });

    // чтобы текущий выбранный день сразу был актуален,
    // даже если он еще не совпал с серверным состоянием
    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        const selectedMonthKey = state.selectedDate.slice(0, 7);
        if (selectedMonthKey === monthKey) {
            result[state.selectedDate] = hasAnyFoodInDoc(state.mealsData);
        }
    }

    monthMealsPresenceCache[monthKey] = result;
    return result;
}

function buildMonthMealsDailySummaryEntry(dateStr, mealsDoc = {}, foodsMap = null, healthDaily = null) {
    const { total } = calcMealsTotalsFast(mealsDoc, foodsMap);
    const hasFood = hasAnyFoodInDoc(mealsDoc);
    const eatenCalories = Math.round(Number(total.cal || 0));
    const activeGoal = getActiveMealGoalForDate(dateStr);
    const goalCalories = Number(activeGoal?.calories || 0);
    const eatenPercent = hasFood && goalCalories > 0
        ? Math.max(0, Math.round((eatenCalories / goalCalories) * 100))
        : null;

    return {
        date: dateStr,
        hasFood,
        eatenCalories,
        burnedCalories: healthDaily?.totalBurned ?? null,
        healthDaily,
        goalCalories,
        eatenPercent
    };
}

function normalizeAppleHealthUpdatedAt(value) {
    if (!value) return null;

    try {
        const date = typeof value?.toDate === 'function'
            ? value.toDate()
            : Number.isFinite(Number(value?.seconds))
                ? new Date(
                    (Number(value.seconds) * 1000)
                    + (Number(value.nanoseconds || 0) / 1_000_000)
                )
                : new Date(value);
        return Number.isNaN(date.getTime()) ? null : date.toISOString();
    } catch (_) {
        return null;
    }
}

function getAppleHealthDailyPersistentCacheKey(dateStr) {
    const uid = String(getCurrentAuthUid() || '').trim();
    const normalizedDate = String(dateStr || '').trim();
    if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) return '';
    return `${APPLE_HEALTH_DAILY_CACHE_PREFIX}:${uid}:${normalizedDate}`;
}

function readPersistedAppleHealthDaily(dateStr) {
    if (!isOfflineWorkEnabled()) return null;
    const key = getAppleHealthDailyPersistentCacheKey(dateStr);
    if (!key) return null;

    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        return normalizeAppleHealthDailyEntry(dateStr, parsed);
    } catch (_) {
        return null;
    }
}

function persistAppleHealthDaily(dateStr, healthDaily) {
    if (!isOfflineWorkEnabled()) return;
    const key = getAppleHealthDailyPersistentCacheKey(dateStr);
    if (!key || !healthDaily) return;

    try {
        localStorage.setItem(key, JSON.stringify(healthDaily));
    } catch (error) {
        console.warn('apple health local cache write failed', error);
    }
}

function rememberAppleHealthDaily(dateStr, healthDaily) {
    if (!healthDaily) return readPersistedAppleHealthDaily(dateStr);
    const cacheKey = getMealHealthCacheKey(dateStr);
    const incoming = normalizeAppleHealthDailyEntry(dateStr, healthDaily);
    const normalized = selectFreshestAppleHealthDaily(
        mealDailyHealthCache.get(cacheKey),
        readPersistedAppleHealthDaily(dateStr),
        incoming
    ) || incoming;
    mealDailyHealthCache.set(cacheKey, normalized);
    persistAppleHealthDaily(dateStr, normalized);
    return normalized;
}

function getPersistedAppleHealthMonthMap(monthDate) {
    if (state.currentMode !== 'own') return {};
    const result = {};
    getMealSummaryMonthDays(monthDate).forEach((dateStr) => {
        const cached = mealDailyHealthCache.get(getMealHealthCacheKey(dateStr))
            || readPersistedAppleHealthDaily(dateStr);
        if (!cached) return;
        result[dateStr] = cached;
        mealDailyHealthCache.set(getMealHealthCacheKey(dateStr), cached);
    });
    return result;
}

function normalizeAppleHealthDailyEntry(dateStr, raw = {}) {
    const steps = Math.max(0, Math.round(Number(raw?.steps || 0) || 0));
    const activeKcalRaw = Number(raw?.activeKcal || 0);
    const activeKcal = Number.isFinite(activeKcalRaw) && activeKcalRaw > 0
        ? Math.round(activeKcalRaw * 10) / 10
        : 0;
    const restingKcalRaw = Number(raw?.restingKcal || 0);
    const restingKcal = Number.isFinite(restingKcalRaw) && restingKcalRaw > 0
        ? Math.round(restingKcalRaw * 10) / 10
        : 0;
    const exerciseMinutes = Math.max(0, Math.round(Number(raw?.exerciseMinutes || 0) || 0));
    const distanceKmRaw = Number(raw?.distanceKm || 0);
    const distanceKm = Number.isFinite(distanceKmRaw) && distanceKmRaw > 0
        ? Math.round(distanceKmRaw * 100) / 100
        : 0;
    const heartRateAvg = Math.max(0, Math.round(Number(raw?.heartRateAvg || 0) || 0));
    const standHoursRaw = Number(raw?.standHours);
    const standHours = Number.isFinite(standHoursRaw) && standHoursRaw >= 0
        ? Math.round(standHoursRaw)
        : null;
    const calculatedTotalBurned = Math.round((activeKcal + restingKcal) * 10) / 10;
    const explicitTotalBurnedRaw = Number(raw?.totalBurned);
    const explicitTotalBurned = Number.isFinite(explicitTotalBurnedRaw) && explicitTotalBurnedRaw > 0
        ? Math.round(explicitTotalBurnedRaw * 10) / 10
        : 0;

    return {
        date: dateStr,
        steps,
        activeKcal,
        restingKcal,
        totalBurned: explicitTotalBurned > 0 ? explicitTotalBurned : calculatedTotalBurned,
        exerciseMinutes,
        distanceKm,
        heartRateAvg,
        standHours,
        updatedAt: normalizeAppleHealthUpdatedAt(raw?.updatedAt),
        source: raw?.source || ''
    };
}

async function getAppleHealthDailyForDate(dateStr) {
    if (state.currentMode !== 'own') return null;
    const ref = getCurrentUserHealthDailyDocRef(dateStr);
    if (!ref) return null;

    let fallback = mealDailyHealthCache.get(getMealHealthCacheKey(dateStr))
        || readPersistedAppleHealthDaily(dateStr)
        || null;

    const applyPendingHealth = async (data, exists) => {
        const projected = await projectPendingDurableDocumentSnapshot(
            ref.path,
            data,
            { ownerUid: getCurrentAuthUid(), exists }
        );
        if (!projected.exists) return null;
        return rememberAppleHealthDaily(dateStr, projected.data || {});
    };

    try {
        const cachedSnap = await getDocFromCache(ref);
        fallback = await applyPendingHealth(
            cachedSnap.exists() ? cachedSnap.data() || {} : fallback,
            cachedSnap.exists() || Boolean(fallback)
        ) || fallback;
    } catch (_) {}

    fallback = await applyPendingHealth(fallback, Boolean(fallback)) || fallback;

    if (isOfflineModeActive()) return fallback;

    try {
        const snap = await getDoc(ref);
        return await applyPendingHealth(
            snap.exists() ? snap.data() || {} : fallback,
            snap.exists() || Boolean(fallback)
        ) || fallback;
    } catch (error) {
        if (fallback) return fallback;
        throw error;
    }
}

const APPLE_HEALTH_SYNC_REFRESH_TIMEOUT_MS = 12000;
const APPLE_HEALTH_SYNC_REFRESH_INTERVAL_MS = 700;

function waitForAppleHealthRefreshDelay(delayMs) {
    return new Promise((resolve) => {
        window.setTimeout(resolve, Math.max(0, Number(delayMs) || 0));
    });
}

async function waitForFreshAppleHealthDaily(dateStr, pendingSync, options = {}) {
    const deadline = Date.now() + APPLE_HEALTH_SYNC_REFRESH_TIMEOUT_MS;
    let latestHealthDaily = getCachedMealHealthDailyForDate(dateStr)
        || readPersistedAppleHealthDaily(dateStr)
        || null;

    while (true) {
        if (typeof options.isCancelled === 'function' && options.isCancelled()) {
            return { healthDaily: latestHealthDaily, fresh: false, cancelled: true };
        }

        latestHealthDaily = await getAppleHealthDailyForDate(dateStr) || latestHealthDaily;
        if (isAppleHealthSyncFresh(latestHealthDaily, pendingSync)) {
            return { healthDaily: latestHealthDaily, fresh: true, cancelled: false };
        }
        if (Date.now() >= deadline) {
            return { healthDaily: latestHealthDaily, fresh: false, cancelled: false };
        }

        await waitForAppleHealthRefreshDelay(APPLE_HEALTH_SYNC_REFRESH_INTERVAL_MS);
    }
}

function getCachedMealHealthDailyForDate(dateStr) {
    if (!dateStr || state.currentMode !== 'own') return null;

    if (monthMealsDailySummaryCycleId !== state.selectedCycleId) {
        return selectFreshestAppleHealthDaily(
            mealDailyHealthCache.get(getMealHealthCacheKey(dateStr)),
            readPersistedAppleHealthDaily(dateStr)
        );
    }

    const monthDate = getMonthStart(parseLocalDate(dateStr));
    const cacheKey = getMonthMealsDailySummaryCacheKey(monthDate);
    return selectFreshestAppleHealthDaily(
        monthMealsDailySummaryCache?.[cacheKey]?.[dateStr]?.healthDaily,
        mealDailyHealthCache.get(getMealHealthCacheKey(dateStr)),
        readPersistedAppleHealthDaily(dateStr)
    );
}

function getMealHealthCacheKey(dateStr) {
    return `${getCurrentAuthUid() || 'no-user'}__${dateStr || 'no-date'}`;
}

function getMealHealthLoadKey(dateStr) {
    return `${getCurrentAuthUid() || 'no-user'}__${state.selectedCycleId || 'no-cycle'}__${dateStr || 'no-date'}`;
}

function getMealHealthBurnedCaloriesForDate(dateStr) {
    const cachedHealth = getCachedMealHealthDailyForDate(dateStr);
    const burned = Number(cachedHealth?.totalBurned);
    return Number.isFinite(burned) && burned > 0 ? Math.round(burned) : null;
}

function isAppleHealthSyncReturnForMealMain(dateStr) {
    const pending = state.appleHealthSyncReturn;
    return Boolean(
        pending &&
        pending.target === APPLE_HEALTH_MEAL_MAIN_TARGET &&
        (!pending.date || pending.date === dateStr) &&
        !pending._mealMacrosLoaded
    );
}

function scheduleMealMacrosHealthLoad(dateStr = state.selectedDate) {
    if (!dateStr || state.currentMode !== 'own') return;
    if (isOfflineModeActive()) return;

    const key = getMealHealthLoadKey(dateStr);
    const force = isAppleHealthSyncReturnForMealMain(dateStr);
    const completedAt = Number(mealMacrosHealthLoadCompletedAt.get(key) || 0);
    if (!force && completedAt && Date.now() - completedAt < 15000) return;
    if (mealMacrosHealthLoadInFlight.has(key)) return;

    const pendingSync = force ? state.appleHealthSyncReturn : null;
    const healthLoadPromise = pendingSync?.status === 'done'
        ? waitForFreshAppleHealthDaily(dateStr, pendingSync)
        : getAppleHealthDailyForDate(dateStr).then((healthDaily) => ({
            healthDaily,
            fresh: false,
            cancelled: false
        }));

    const loadPromise = healthLoadPromise
        .then(({ healthDaily, fresh }) => {
            const stableHealthDaily = healthDaily
                ? rememberAppleHealthDaily(dateStr, healthDaily)
                : getCachedMealHealthDailyForDate(dateStr);
            updateCachedMonthMealsDailySummaryHealthForDate(dateStr, stableHealthDaily);

            if (pendingSync && isAppleHealthSyncReturnForMealMain(dateStr)) {
                pendingSync._mealMacrosLoaded = true;
                if (pendingSync.status === 'cancel' && !state.appleHealthSyncToastShown) {
                    showToast('Синхронизация Apple Health отменена');
                    state.appleHealthSyncToastShown = true;
                } else if (pendingSync.status === 'error' && !state.appleHealthSyncToastShown) {
                    showToast('Не удалось получить данные Apple Health');
                    state.appleHealthSyncToastShown = true;
                } else if (fresh && !state.appleHealthSyncToastShown) {
                    showToast('Данные Apple Health обновлены');
                    state.appleHealthSyncToastShown = true;
                } else if (pendingSync.status === 'done' && !fresh && !state.appleHealthSyncToastShown) {
                    showToast('Новые данные Apple Health не получены');
                    state.appleHealthSyncToastShown = true;
                }
            }

            if (
                state.currentPage === 'meal' &&
                (!state.mealView || state.mealView === 'main') &&
                state.selectedDate === dateStr
            ) {
                renderMealMacrosImmediately();
            }
        })
        .catch((error) => {
            console.warn('meal macros health read failed', error?.code || error);
        })
        .finally(() => {
            mealMacrosHealthLoadInFlight.delete(key);
            mealMacrosHealthLoadCompletedAt.set(key, Date.now());
        });

    mealMacrosHealthLoadInFlight.set(key, loadPromise);
}

async function getAppleHealthMonthMap(monthDate) {
    if (state.currentMode !== 'own') return {};
    const healthCol = getCurrentUserHealthDailyCollection();
    const result = getPersistedAppleHealthMonthMap(monthDate);
    if (!healthCol) return result;
    const cycleId = state.selectedCycleId;

    const { startStr, endStr } = getMonthDateRange(monthDate);
    const q = query(
        healthCol,
        where(documentId(), '>=', startStr),
        where(documentId(), '<=', endStr)
    );

    const mergeSnapshot = async (snap) => {
        const projectedDays = await projectPendingDurableCollectionSnapshot(
            healthCol.path,
            snap.docs.map((healthDoc) => ({ id: healthDoc.id, ...healthDoc.data() })),
            { ownerUid: getCurrentAuthUid() }
        );
        projectedDays
            .filter((healthDay) => healthDay.id >= startStr && healthDay.id <= endStr)
            .forEach((healthDay) => {
                result[healthDay.id] = rememberAppleHealthDaily(healthDay.id, healthDay);
            });
    };

    try {
        await mergeSnapshot(await getDocsFromCache(q));
    } catch (_) {}

    if (isOfflineModeActive()) return result;

    if (Object.keys(result).length > 0) {
        void getDocs(q).then(async (snap) => {
            await mergeSnapshot(snap);
            mergeAppleHealthMonthIntoRuntimeCache(monthDate, result, cycleId);
        }).catch((error) => {
            console.warn('apple health month live refresh failed; using local cache', error?.code || error);
        });
        return result;
    }

    try {
        await mergeSnapshot(await getDocs(q));
    } catch (error) {
        if (Object.keys(result).length === 0) throw error;
        console.warn('apple health month live refresh failed; using local cache', error?.code || error);
    }
    return result;
}

function mergeAppleHealthMonthIntoRuntimeCache(monthDate, healthMap, cycleId = state.selectedCycleId) {
    if (monthMealsDailySummaryCycleId !== cycleId) return;
    const monthKey = getMealSummaryMonthKey(monthDate);
    const cacheKey = `${cycleId || 'no-cycle'}__${monthKey}`;
    const cachedSummary = monthMealsDailySummaryCache[cacheKey];
    if (!cachedSummary) return;

    const mergedSummary = mergeAppleHealthIntoMonthSummary(monthDate, cachedSummary, healthMap);
    const previousBurnedSignature = getMealSummaryMonthDays(monthDate)
        .map((dateStr) => Math.round(Number(cachedSummary[dateStr]?.burnedCalories || 0)))
        .join('|');
    const nextBurnedSignature = getMealSummaryMonthDays(monthDate)
        .map((dateStr) => Math.round(Number(mergedSummary[dateStr]?.burnedCalories || 0)))
        .join('|');

    monthMealsDailySummaryCache[cacheKey] = mergedSummary;
    if (previousBurnedSignature !== nextBurnedSignature) {
        dispatchMealMonthIndexUpdated(monthKey, cycleId);
    }
}

function getMonthMealsDailySummaryCacheKey(monthDate) {
    return `${state.selectedCycleId || 'no-cycle'}__${getMealSummaryMonthKey(monthDate)}`;
}

function updateCachedMonthMealsDailySummaryForDate(dateStr, mealsDoc = {}) {
    if (!dateStr) return;

    const cycleId = state.selectedCycleId;
    if (monthMealsDailySummaryCycleId !== cycleId) {
        monthMealsDailySummaryCache = {};
        monthMealsDailySummaryCycleId = cycleId;
        return;
    }

    const monthDate = getMonthStart(parseLocalDate(dateStr));
    const cacheKey = getMonthMealsDailySummaryCacheKey(monthDate);
    if (!monthMealsDailySummaryCache[cacheKey]) return;

    const foodsMap = foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()
        ? foodsMapCache
        : null;
    const cachedHealth = monthMealsDailySummaryCache[cacheKey]?.[dateStr]?.healthDaily
        || mealDailyHealthCache.get(getMealHealthCacheKey(dateStr))
        || readPersistedAppleHealthDaily(dateStr)
        || null;

    monthMealsDailySummaryCache[cacheKey] = {
        ...monthMealsDailySummaryCache[cacheKey],
        [dateStr]: buildMonthMealsDailySummaryEntry(dateStr, mealsDoc, foodsMap, cachedHealth)
    };
}

function updateCachedMonthMealsDailySummaryHealthForDate(dateStr, healthDaily = null) {
    if (!dateStr || !healthDaily) return;

    const stableHealthDaily = rememberAppleHealthDaily(dateStr, healthDaily);
    if (!stableHealthDaily) return;

    const cycleId = state.selectedCycleId;
    if (monthMealsDailySummaryCycleId !== cycleId) {
        monthMealsDailySummaryCache = {};
        monthMealsDailySummaryCycleId = cycleId;
        return;
    }

    const monthDate = getMonthStart(parseLocalDate(dateStr));
    const cacheKey = getMonthMealsDailySummaryCacheKey(monthDate);
    const cachedMonthSummary = monthMealsDailySummaryCache[cacheKey];
    if (!cachedMonthSummary) return;

    const existingEntry = cachedMonthSummary[dateStr] || null;
    if (existingEntry) {
        monthMealsDailySummaryCache[cacheKey] = {
            ...cachedMonthSummary,
            [dateStr]: {
                ...existingEntry,
                burnedCalories: stableHealthDaily.totalBurned ?? existingEntry.burnedCalories ?? null,
                healthDaily: stableHealthDaily
            }
        };
        return;
    }

    const foodsMap = foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()
        ? foodsMapCache
        : null;
    const localMealsDoc =
        state.selectedDate === dateStr &&
        mealsDataLoadedDate === state.selectedDate &&
        state.mealsData
            ? state.mealsData
            : {};

    monthMealsDailySummaryCache[cacheKey] = {
        ...cachedMonthSummary,
        [dateStr]: buildMonthMealsDailySummaryEntry(dateStr, localMealsDoc, foodsMap, stableHealthDaily)
    };
}

function mergeAppleHealthIntoMonthSummary(monthDate, dailySummary = {}, healthMap = {}) {
    const merged = { ...(dailySummary || {}) };
    Object.entries(healthMap || {}).forEach(([dateStr, healthDaily]) => {
        if (!healthDaily) return;
        const stableHealthDaily = rememberAppleHealthDaily(dateStr, healthDaily);
        const existingEntry = merged[dateStr];
        if (existingEntry) {
            merged[dateStr] = {
                ...existingEntry,
                burnedCalories: stableHealthDaily.totalBurned ?? existingEntry.burnedCalories ?? null,
                healthDaily: stableHealthDaily
            };
            return;
        }

        merged[dateStr] = buildMonthMealsDailySummaryEntry(dateStr, {}, null, stableHealthDaily);
    });
    return merged;
}

async function getMonthMealsDailySummary(monthDate) {
    const cycleId = state.selectedCycleId;
    const monthKey = getMealSummaryMonthKey(monthDate);

    if (monthMealsDailySummaryCycleId !== cycleId) {
        monthMealsDailySummaryCache = {};
        monthMealsDailySummaryCycleId = cycleId;
    }

    const cacheKey = getMonthMealsDailySummaryCacheKey(monthDate);
    if (monthMealsDailySummaryCache[cacheKey]) {
        const mergedCachedSummary = mergeAppleHealthIntoMonthSummary(
            monthDate,
            monthMealsDailySummaryCache[cacheKey],
            getPersistedAppleHealthMonthMap(monthDate)
        );
        monthMealsDailySummaryCache[cacheKey] = mergedCachedSummary;
        return mergedCachedSummary;
    }

    const cycleRef = getCycleDocRef();
    if (!cycleRef) return {};

    const [foodsMap, healthMap] = await Promise.all([
        getFoodsMap(),
        getAppleHealthMonthMap(monthDate).catch((error) => {
            console.warn('meal monthly summary health read failed', error?.code || error);
            return {};
        })
    ]);

    const localSummary = getMealMonthDailySummaryFromLocalIndex(monthDate, foodsMap, healthMap, { cycleId });
    if (localSummary) {
        monthMealsDailySummaryCache[cacheKey] = mergeAppleHealthIntoMonthSummary(monthDate, localSummary, healthMap);
        scheduleMealMonthLiveRefresh(monthDate, { cycleId });
        return monthMealsDailySummaryCache[cacheKey];
    }

    const mealsCol = collection(cycleRef, 'meals');
    const { startStr, endStr } = getMonthDateRange(monthDate);
    const result = {};

    const q = query(
        mealsCol,
        where(documentId(), '>=', startStr),
        where(documentId(), '<=', endStr)
    );

    scheduleMealMonthLiveRefresh(monthDate, { cycleId });

    const snap = await getMealDocsCacheAware(q, { liveWhenCacheEmpty: false });
    const projectedMeals = await projectPendingDurableCollectionSnapshot(
        mealsCol.path,
        snap.docs.map((mealDoc) => ({ id: mealDoc.id, ...mealDoc.data() })),
        { ownerUid: getCurrentAuthUid() }
    );
    projectedMeals
        .filter((mealDoc) => mealDoc.id >= startStr && mealDoc.id <= endStr)
        .forEach((mealDoc) => {
            result[mealDoc.id] = buildMonthMealsDailySummaryEntry(
                mealDoc.id,
                mealDoc,
                foodsMap,
                healthMap[mealDoc.id] || null
            );
            updateMealLocalIndexesForDate(mealDoc.id, mealDoc, {
                cycleId,
                foodsMap,
                writeDaySnapshot: true,
                emit: false
            });
        });

    Object.entries(healthMap).forEach(([dateStr, healthDaily]) => {
        if (result[dateStr]) return;
        result[dateStr] = buildMonthMealsDailySummaryEntry(dateStr, {}, foodsMap, healthDaily);
    });

    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        if (state.selectedDate.slice(0, 7) === monthKey) {
            result[state.selectedDate] = buildMonthMealsDailySummaryEntry(
                state.selectedDate,
                state.mealsData,
                foodsMap,
                healthMap[state.selectedDate] || null
            );
        }
    }

    monthMealsDailySummaryCache[cacheKey] = mergeAppleHealthIntoMonthSummary(monthDate, result, healthMap);
    return monthMealsDailySummaryCache[cacheKey];
}

function getMonthMealsDailySummaryStats(monthDate, dailySummary = {}, throughDate = '') {
    let dateStrings = getMealSummaryMonthDays(monthDate);
    const normalizedThroughDate = String(throughDate || '').trim();
    if (
        /^\d{4}-\d{2}-\d{2}$/.test(normalizedThroughDate)
        && normalizedThroughDate.slice(0, 7) === getMealSummaryMonthKey(monthDate)
    ) {
        dateStrings = dateStrings.filter((dateStr) => dateStr <= normalizedThroughDate);
    }
    return calculateMealMonthStats(
        dateStrings,
        dailySummary
    );
}

async function getWeekMealsPresence(weekDates) {
    const cycleRef = getCycleDocRef();
    const mealsCol = collection(cycleRef, 'meals');

    const result = {};
    weekDates.forEach(date => {
        result[date] = false;
    });

    if (!weekDates.length) return result;

    const q = query(mealsCol, where(documentId(), 'in', weekDates));
    const snap = await getMealDocsCacheAware(q);
    const projectedMeals = await projectPendingDurableCollectionSnapshot(
        mealsCol.path,
        snap.docs.map((mealDoc) => ({ id: mealDoc.id, ...mealDoc.data() })),
        { ownerUid: getCurrentAuthUid() }
    );
    projectedMeals
        .filter((mealDoc) => weekDates.includes(mealDoc.id))
        .forEach((mealDoc) => {
            result[mealDoc.id] = hasAnyFoodInDoc(mealDoc);
        });

    // чтобы текущий выбранный день сразу был актуален, даже если снапшот еще не дошел
    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        result[state.selectedDate] = hasAnyFoodInDoc(state.mealsData);
    }

    writeWeekMealsPresenceCache(weekDates, result);
    return result;
}

function getMealKeysForRender() {
    return getMealKeysFromData(state.mealsData || {});
}

function getMealWeekPresenceForRender(weekDates = []) {
    const cachedWeekPresence = readWeekMealsPresenceCache(weekDates);
    const weekPresence = cachedWeekPresence || normalizeWeekPresenceForDates(weekDates);

    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        weekPresence[state.selectedDate] = hasAnyFoodInDoc(state.mealsData);
    }

    return weekPresence;
}

function renderMealWeekRowContent(weekRow, weekDates = [], todayStr, weekPresence = {}) {
    if (!weekRow) return;

    weekRow.innerHTML = '';

    weekDates.forEach(date => {
        const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
        const d = new Date(`${date}T00:00:00`);
        const dayIndex = (d.getDay() + 6) % 7;
        const dateStr = formatLocalDate(d);
        const hasFood = !!weekPresence[dateStr];

        const item = createElement('button', 'week-day-item');
        item.type = 'button';
        item.dataset.date = dateStr;

        const circle = createElement('div', 'week-day-circle');
        const check = createElement('div', 'week-day-check');
        check.innerHTML = WEEK_DAY_CHECK_MARKUP;
        circle.append(check);

        const label = createElement('div', 'week-day-name', dayNames[dayIndex]);
        item.append(circle, label);

        if (dateStr === state.selectedDate) item.classList.add('active');
        if (dateStr === todayStr) item.classList.add('today');
        if (hasFood) item.classList.add('has-food');

        item.onclick = () => switchMealDate(dateStr);
        weekRow.append(item);
    });
}

function ensureMealMainLoadingOverlay() {
    const wrap = mealMainEl?.querySelector('.meals-container-wrap');
    if (!wrap) return null;

    wrap.style.position = 'relative';

    let overlay = wrap.querySelector('.meal-day-loading-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'meal-day-loading-overlay';
        Object.assign(overlay.style, {
            position: 'absolute',
            inset: '0',
            display: 'none',
            background: 'rgba(238, 239, 243, 0.58)',
            backdropFilter: 'blur(2px)',
            WebkitBackdropFilter: 'blur(2px)',
            borderRadius: '8px',
            zIndex: '5',
            pointerEvents: 'auto'
        });
        wrap.append(overlay);
    }

    return overlay;
}

function setMealMainLoadingState(isLoading) {
    const page = mealMainEl?.querySelector('.meal-page');
    const overlay = ensureMealMainLoadingOverlay();
    const addMealBtn = document.getElementById('add-meal-section-btn');

    if (page) {
        page.setAttribute('aria-busy', isLoading ? 'true' : 'false');
    }

    if (overlay) {
        overlay.style.display = isLoading ? 'block' : 'none';
    }

    if (addMealBtn) {
        addMealBtn.disabled = Boolean(isLoading);
        addMealBtn.style.pointerEvents = isLoading ? 'none' : '';
        addMealBtn.style.opacity = isLoading ? '0.65' : '';
    }
}

function syncMealAddSectionButton(mealKeys = []) {
    const mealsContainer = document.getElementById('meals-container');
    if (!mealsContainer) return;

    const page = mealMainEl?.querySelector('.meal-page') || mealsContainer.closest('.meal-page') || mealMainEl;
    const mealsContainerWrap = mealsContainer.closest('.meals-container-wrap') || mealsContainer;
    const shouldShowAddBtn = mealKeys.length < 6;
    const existingWraps = [...(page?.querySelectorAll?.('.add-meal-wrap') || [])];
    let canonicalWrap = existingWraps.find((wrap) => wrap.querySelector('#add-meal-section-btn')) || existingWraps[0] || null;

    if (shouldShowAddBtn) {
        if (!canonicalWrap) {
            canonicalWrap = createElement('div', 'add-meal-wrap');
            const addMealSectionBtn = createElement('button', 'tab-shape-btn');
            addMealSectionBtn.id = 'add-meal-section-btn';
            addMealSectionBtn.innerHTML = ` добавить прием `;
            addMealSectionBtn.onclick = handleAddMealSection;
            canonicalWrap.append(addMealSectionBtn);
        }

        const canonicalBtn = canonicalWrap.querySelector('#add-meal-section-btn');
        if (canonicalBtn) {
            canonicalBtn.onclick = handleAddMealSection;
            attachMealPressedClassEffect(canonicalBtn, 'meal-surface-pressed');
        }

        existingWraps.forEach((wrap) => {
            if (wrap !== canonicalWrap) wrap.remove();
        });

        if (canonicalWrap.previousElementSibling !== mealsContainerWrap) {
            mealsContainerWrap.insertAdjacentElement('afterend', canonicalWrap);
        }
    } else {
        existingWraps.forEach((wrap) => wrap.remove());
    }
}

function syncMealSectionStructure(mealsData = {}) {
    const mealsContainer = document.getElementById('meals-container');
    if (!mealsContainer) return false;

    const mealKeys = getMealKeysFromData(mealsData || {});
    const nextStructure = mealKeys.join('|');
    const currentItems = [...mealsContainer.querySelectorAll(':scope > .meal-swipe--inline-header')];
    const currentIds = currentItems
        .map((itemEl) => String(itemEl.dataset.mealId || '').trim())
        .filter(Boolean);

    if (currentIds.join('|') === nextStructure) {
        lastRenderedMealStructure = nextStructure;
        syncMealAddSectionButton(mealKeys);
        return false;
    }

    const desiredIds = new Set(mealKeys);
    currentItems.forEach((itemEl) => {
        const mealId = String(itemEl.dataset.mealId || '').trim();
        if (!desiredIds.has(mealId)) {
            itemEl.remove();
        }
    });

    mealKeys.forEach((mealId, index) => {
        const mealName = `Прием ${index + 1}`;
        let itemEl = mealsContainer.querySelector(`.meal-swipe[data-meal-id="${mealId}"]`);

        if (!itemEl) {
            itemEl = createMealCard({ id: mealId, name: mealName });
        } else {
            itemEl.dataset.mealName = mealName;
            const titleEl = itemEl.querySelector('.meal-title');
            if (titleEl) {
                titleEl.textContent = mealName;
            }
        }

        mealsContainer.append(itemEl);
    });

    lastRenderedMealStructure = nextStructure;
    syncMealAddSectionButton(mealKeys);

    setTimeout(() => {
        initMealSwipe();
        scheduleMealRootScrollAvailabilitySync();
    }, 0);

    return true;
}

function refreshMealMainScreenForDateChange() {
    if (!mealMainEl) return false;

    const contentContainer = mealMainEl.querySelector('.meal-page');
    if (!contentContainer) return false;

    const currentCycle = state.cycles?.find(c => c.id === state.selectedCycleId);
    if (!currentCycle) return false;

    const title = contentContainer.querySelector('h3');
    if (title) {
        title.replaceChildren(
            document.createTextNode('Питание: '),
            createElement('span', null, currentCycle.name || '')
        );
    }

    const weekDates = getWeekDates(state.selectedDate);
    const todayStr = formatLocalDate(new Date());
    const weekPresence = getMealWeekPresenceForRender(weekDates);

    const weekTitle = contentContainer.querySelector('#week-strip-title');
    if (weekTitle) {
        weekTitle.textContent = getSelectedDayTitle(state.selectedDate);
    }

    const goTodayBtn = contentContainer.querySelector('#week-strip-today-btn');
    if (goTodayBtn) {
        goTodayBtn.style.display = state.selectedDate === todayStr ? 'none' : 'inline-flex';
        goTodayBtn.onclick = () => switchMealDate(todayStr);
    }

    const weekRow = contentContainer.querySelector('.week-row');
    renderMealWeekRowContent(weekRow, weekDates, todayStr, weekPresence);
    applyWeekRowPresence(weekPresence, contentContainer);

    const hasImmediateMealsData = hasSelectedDateMealsReady();
    const immediateMealsData = hasImmediateMealsData ? (state.mealsData || {}) : {};
    syncMealSectionStructure(immediateMealsData);
    if (hasImmediateMealsData) {
        void renderMeals(immediateMealsData);
    } else {
        renderMealsFromData({}, null);
    }

    bindMealCalendarButton();
    scheduleMealRootScrollAvailabilitySync();

    return true;
}

function switchMealDate(newDate) {
    if (!newDate || state.selectedDate === newDate) return;

    state.selectedDate = newDate;

    // ❗ 1. сбрасываем старую подписку
    resetMealsListener();

    // Берем локальный снимок выбранного дня до Firestore-подписки, чтобы не показывать старый день под blur.
    const hasCachedDaySnapshot = hydrateSelectedDateMealsFromLocalSnapshot(newDate);
    if (!hasCachedDaySnapshot) {
        state.mealsData = {};
        mealsDataLoadedDate = null;
    }

    // ❗ 3. перерисовываем экран
    if (
        state.currentPage === 'meal' &&
        (!state.mealView || state.mealView === 'main') &&
        refreshMealMainScreenForDateChange()
    ) {
        setMealMainLoadingState(!hasSelectedDateMealsReady(newDate));
        subscribeMeals();

        const weekDates = getWeekDates(state.selectedDate);
        const expectedWeekCacheKey = getWeekPresenceCacheKey(weekDates);
        getWeekMealsPresence(weekDates).then((presence) => {
            const currentWeekDates = getWeekDates(state.selectedDate);
            if (expectedWeekCacheKey !== getWeekPresenceCacheKey(currentWeekDates)) return;
            applyWeekRowPresence(presence);
        });
        return;
    }

    renderMealMainScreen();
}

function closeMealPageSwipesForReorder() {
    const onSwipeClosedVisual = (rootEl) => setMealHeaderSwipeRadiusDuringSwipe(rootEl, false);

    document.querySelectorAll('.meal-swipe.open, .meal-swipe.open-left, .meal-swipe.open-right').forEach((el) => {
        closeSwipeRowVisual(el, onSwipeClosedVisual);
    });

    document.querySelectorAll('.food-swipe.food-swipe--meal-item.open, .food-swipe.food-swipe--meal-item.open-left, .food-swipe.food-swipe--meal-item.open-right').forEach((el) => {
        closeSwipeRowVisual(el, onSwipeClosedVisual);
    });
}

function __mealSectionReorderLayoutItems(parentEl, draggedEl = null) {
    return [...parentEl.querySelectorAll(':scope > .meal-swipe--inline-header')].filter((el) => el !== draggedEl);
}

function __createMealSectionReorderPlaceholder(itemEl) {
    const rect = itemEl.getBoundingClientRect();
    const placeholderEl = createElement('div', 'meal-reorder-placeholder');
    placeholderEl.style.height = `${Math.round(rect.height)}px`;
    return placeholderEl;
}

function __createMealSectionReorderGhost(itemEl, rect) {
    const ghostEl = itemEl.cloneNode(true);
    ghostEl.classList.add('meal-reorder-ghost');
    ghostEl.style.width = `${Math.round(rect.width)}px`;
    ghostEl.style.height = `${Math.round(rect.height)}px`;
    ghostEl.style.left = `${Math.round(rect.left)}px`;
    ghostEl.style.top = `${Math.round(rect.top)}px`;
    document.body.append(ghostEl);
    return ghostEl;
}

function __updateMealSectionReorderGhostPos(active, clientY) {
    if (!active?.ghostEl) return;
    const top = Math.round(clientY - active.pointerOffsetY + active.ghostLiftPx);
    active.ghostEl.style.top = `${top}px`;
}

function __mealSectionPlaceholderSlotIndex(parentEl, placeholderEl, draggedEl) {
    const layoutItems = __mealSectionReorderLayoutItems(parentEl, draggedEl);
    const orderedNodes = [...parentEl.children].filter((child) =>
        child === placeholderEl || layoutItems.includes(child)
    );
    return orderedNodes.indexOf(placeholderEl);
}

function updateMealSectionReorderVisual(active) {
    if (!active?.itemEl || !active?.parentEl || !active?.placeholderEl) return;

    const layoutItems = __mealSectionReorderLayoutItems(active.parentEl, active.itemEl);
    const currentIndex = __mealSectionPlaceholderSlotIndex(active.parentEl, active.placeholderEl, active.itemEl);
    const lastIndex = Math.max(0, layoutItems.length);

    active.itemEl.classList.toggle('meal-swipe--can-move-up', currentIndex > 0);
    active.itemEl.classList.toggle('meal-swipe--can-move-down', currentIndex >= 0 && currentIndex < lastIndex);
}

function moveMealSectionInReorder(active, direction) {
    if (!active?.parentEl || !active?.placeholderEl || !direction) return false;

    const parentEl = active.parentEl;
    const placeholderEl = active.placeholderEl;
    const layoutItems = __mealSectionReorderLayoutItems(parentEl, active.itemEl);
    const currentIndex = __mealSectionPlaceholderSlotIndex(parentEl, placeholderEl, active.itemEl);
    const targetIndex = currentIndex + direction;

    if (targetIndex < 0 || targetIndex > layoutItems.length) return false;

    const referenceNode = layoutItems[targetIndex] || null;
    parentEl.insertBefore(placeholderEl, referenceNode);
    active.didChange = true;
    updateMealSectionReorderVisual(active);
    return true;
}

function getMealSectionVisualOrder(parentEl, placeholderEl, draggedEl) {
    const order = [];
    const draggedMealId = String(draggedEl?.dataset?.mealId || '').trim();

    [...parentEl.children].forEach((child) => {
        if (child === draggedEl) return;
        if (child === placeholderEl) {
            if (draggedMealId) order.push(draggedMealId);
            return;
        }
        if (!child.classList?.contains('meal-swipe--inline-header')) return;
        const mealId = String(child.dataset.mealId || '').trim();
        if (mealId) order.push(mealId);
    });

    return order;
}

function syncMealOpenStateForVisualOrder(mealKeys, visualOrder, dateStr = state.selectedDate) {
    if (!dateStr) return;

    const previousStates = new Map(
        mealKeys.map((mealId) => [mealId, Boolean(mealOpenState[getMealOpenKey(dateStr, mealId)])])
    );

    mealKeys.forEach((targetMealId, index) => {
        const sourceMealId = visualOrder[index];
        mealOpenState[getMealOpenKey(dateStr, targetMealId)] = Boolean(previousStates.get(sourceMealId));
    });

    localStorage.setItem('mealOpenState', JSON.stringify(mealOpenState));
}

function applyMealSectionVisualOrder(visualOrder = []) {
    const cycleRef = getCycleDocRef();
    const dateStr = state.selectedDate;
    if (!cycleRef || !dateStr) return false;

    const mealKeys = getMealKeysFromData(state.mealsData || {});
    if (mealKeys.length < 2 || visualOrder.length !== mealKeys.length) return false;

    const canonicalKey = mealKeys.slice().sort().join('|');
    const visualKey = visualOrder.slice().sort().join('|');
    if (canonicalKey !== visualKey) return false;

    if (mealKeys.every((mealId, index) => mealId === visualOrder[index])) {
        return false;
    }

    const preserveEmptyMealIds = mealKeys.filter((mealId) => !['meal1', 'meal2', 'meal3'].includes(mealId));
    const currentMealsData = normalizeMealsDataForMealUi(state.mealsData || {}, {
        preserveEmptyMealIds
    });
    const nextMealsData = {};
    const currentNotes = getMealNotesMap(currentMealsData);
    const nextNotes = {};

    mealKeys.forEach((targetMealId, index) => {
        const sourceMealId = visualOrder[index];
        const sourceItems = cloneMealItemsArray(currentMealsData[sourceMealId]);
        if (sourceItems.length > 0 || preserveEmptyMealIds.includes(targetMealId)) {
            nextMealsData[targetMealId] = sourceItems;
        }
        const sourceNote = normalizeMealSectionNoteValue(currentNotes[sourceMealId]);
        if (sourceNote) {
            nextNotes[targetMealId] = sourceNote;
        }
    });

    if (Object.keys(nextNotes).length > 0) {
        nextMealsData[MEAL_NOTES_FIELD] = nextNotes;
    }

    syncMealOpenStateForVisualOrder(mealKeys, visualOrder, dateStr);

    const normalizedNextMealsData = applySelectedDateMealsData(nextMealsData, dateStr, {
        preserveEmptyMealIds
    });
    void renderMeals(normalizedNextMealsData);
    void queueMealsDataSave(cycleRef, dateStr, normalizedNextMealsData, {
        preserveEmptyMealIds,
        delayMs: 220,
        propagateError: true,
        errorMessage: 'Не удалось сохранить порядок приемов'
    }).catch(() => {
        rollbackSelectedMealSnapshot(dateStr, normalizedNextMealsData, currentMealsData, {
            preserveEmptyMealIds
        });
    });

    return true;
}

function cleanupMealSectionReorder(active) {
    if (!active) return;

    active.itemEl.classList.remove('meal-swipe--reorder-active', 'meal-swipe--can-move-up', 'meal-swipe--can-move-down', 'meal-swipe--dragging-source');
    active.itemEl.style.opacity = active.restoreStyle.opacity;
    active.itemEl.style.display = active.restoreStyle.display;
    active.itemEl.style.visibility = active.restoreStyle.visibility;
    active.itemEl.style.pointerEvents = active.restoreStyle.pointerEvents;
    active.itemEl.style.transform = active.restoreStyle.transform;
    active.itemEl.style.transition = active.restoreStyle.transition;
    active.itemEl.style.willChange = active.restoreStyle.willChange;

    active.placeholderEl?.remove();
    active.ghostEl?.remove();

    document.documentElement.classList.remove('meal-reorder-lock');
    document.body.classList.remove('meal-reorder-lock');
    __activeMealSectionReorder = null;
}

function finishMealSectionReorder(commit = true) {
    const active = __activeMealSectionReorder;
    if (!active) return false;

    const visualOrder = commit
        ? getMealSectionVisualOrder(active.parentEl, active.placeholderEl, active.itemEl)
        : [];

    cleanupMealSectionReorder(active);

    if (!commit || !active.didChange) {
        return false;
    }

    return applyMealSectionVisualOrder(visualOrder);
}

function attachMealSectionReorderLongPress({ handleEl, headerEl, itemEl }) {
    if (!handleEl || !headerEl || !itemEl || handleEl.dataset.mealReorderBound === '1') return;
    handleEl.dataset.mealReorderBound = '1';

    let pointerId = null;
    let touchId = null;
    let pressTimer = null;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let reorderStarted = false;
    let unregisterTransientGestureCleanup = () => {};
    const STEP_COOLDOWN_MS = 140;
    const MID_CROSS_PADDING_PX = 6;

    const clearPressTimer = () => {
        if (!pressTimer) return;
        clearTimeout(pressTimer);
        pressTimer = null;
    };

    const suppressNextToggle = () => {
        headerEl.dataset.suppressClick = '1';
        itemEl.dataset.suppressPureTap = '1';
    };

    const shouldStepNow = (active, now) => {
        const last = active?.lastStepAt || 0;
        if (now - last < STEP_COOLDOWN_MS) return false;
        active.lastStepAt = now;
        return true;
    };

    const tryStepByPointerY = (active, pointerY) => {
        if (!active?.itemEl || !active?.parentEl || !active.placeholderEl) return;

        const layoutItems = __mealSectionReorderLayoutItems(active.parentEl, active.itemEl);
        const slot = __mealSectionPlaceholderSlotIndex(active.parentEl, active.placeholderEl, active.itemEl);
        const prev = slot > 0 ? layoutItems[slot - 1] : null;
        const next = slot < layoutItems.length ? layoutItems[slot] : null;

        if (prev) {
            const rect = prev.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (pointerY < mid - MID_CROSS_PADDING_PX) {
                moveMealSectionInReorder(active, -1);
                return;
            }
        }

        if (next) {
            const rect = next.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (pointerY > mid + MID_CROSS_PADDING_PX) {
                moveMealSectionInReorder(active, 1);
            }
        }
    };

    const beginReorder = () => {
        if (__activeMealSectionReorder || !itemEl.parentElement) return;
        if (mealMainEl?.querySelector('.meal-page[aria-busy="true"]')) return;

        reorderStarted = true;
        suppressNextToggle();
        closeMealPageSwipesForReorder();

        try {
            if (pointerId != null) handleEl.setPointerCapture?.(pointerId);
        } catch (_) {}

        const parentEl = itemEl.parentElement;
        const rect = itemEl.getBoundingClientRect();
        const placeholderEl = __createMealSectionReorderPlaceholder(itemEl);
        parentEl.insertBefore(placeholderEl, itemEl);
        const ghostEl = __createMealSectionReorderGhost(itemEl, rect);

        __activeMealSectionReorder = {
            itemEl,
            parentEl,
            headerEl,
            placeholderEl,
            ghostEl,
            pointerOffsetY: Math.max(0, startY - rect.top),
            ghostLiftPx: -6,
            lastStepAt: 0,
            didChange: false,
            restoreStyle: {
                opacity: itemEl.style.opacity,
                display: itemEl.style.display,
                visibility: itemEl.style.visibility,
                pointerEvents: itemEl.style.pointerEvents,
                transform: itemEl.style.transform,
                transition: itemEl.style.transition,
                willChange: itemEl.style.willChange
            }
        };

        itemEl.classList.add('meal-swipe--reorder-active', 'meal-swipe--dragging-source');
        itemEl.style.opacity = '0';
        itemEl.style.pointerEvents = 'none';
        itemEl.style.display = 'none';
        document.documentElement.classList.add('meal-reorder-lock');
        document.body.classList.add('meal-reorder-lock');

        __updateMealSectionReorderGhostPos(__activeMealSectionReorder, lastY);
        updateMealSectionReorderVisual(__activeMealSectionReorder);
    };

    const removePointerWindowListeners = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerEnd);
        window.removeEventListener('pointercancel', handlePointerEnd);
    };

    const removeTouchWindowListeners = () => {
        window.removeEventListener('touchmove', handleTouchMove);
        window.removeEventListener('touchend', handleTouchEnd);
        window.removeEventListener('touchcancel', handleTouchEnd);
    };

    const releasePointer = () => {
        if (pointerId == null) return;
        try {
            handleEl.releasePointerCapture?.(pointerId);
        } catch (_) {}
        pointerId = null;
    };

    const getTrackedTouch = (touchList) => {
        if (touchId == null) return null;
        return [...touchList].find((touch) => touch.identifier === touchId) || null;
    };

    const handlePointerDown = (event) => {
        if (event.pointerType === 'touch') return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (event.target.closest('.meal-add-icon, .action-btn, input, textarea, select, a, button')) return;
        if (itemEl.classList.contains('open') || itemEl.classList.contains('open-left') || itemEl.classList.contains('open-right')) return;
        if (__activeMealSectionReorder) return;

        pointerId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        lastY = event.clientY;
        reorderStarted = false;
        clearPressTimer();
        armTransientGestureCleanup();
        pressTimer = setTimeout(beginReorder, 320);
        window.addEventListener('pointermove', handlePointerMove, { passive: false });
        window.addEventListener('pointerup', handlePointerEnd);
        window.addEventListener('pointercancel', handlePointerEnd);
    };

    const handlePointerMove = (event) => {
        if (event.pointerId !== pointerId) return;
        lastY = event.clientY;

        if (!reorderStarted) {
            if (Math.abs(event.clientX - startX) > 10 || Math.abs(event.clientY - startY) > 10) {
                clearPressTimer();
            }
            return;
        }

        const active = __activeMealSectionReorder;
        if (!active) return;

        if (event.cancelable) event.preventDefault();
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        if (shouldStepNow(active, now)) {
            tryStepByPointerY(active, event.clientY);
        }
        __updateMealSectionReorderGhostPos(active, event.clientY);
    };

    const handleTouchStart = (event) => {
        if (event.touches.length !== 1) return;
        if (event.target.closest('.meal-add-icon, .action-btn, input, textarea, select, a, button')) return;
        if (itemEl.classList.contains('open') || itemEl.classList.contains('open-left') || itemEl.classList.contains('open-right')) return;
        if (__activeMealSectionReorder) return;

        const touch = event.changedTouches[0];
        touchId = touch.identifier;
        startX = touch.clientX;
        startY = touch.clientY;
        lastY = touch.clientY;
        reorderStarted = false;
        clearPressTimer();
        armTransientGestureCleanup();
        pressTimer = setTimeout(beginReorder, 320);
        window.addEventListener('touchmove', handleTouchMove, { passive: false });
        window.addEventListener('touchend', handleTouchEnd);
        window.addEventListener('touchcancel', handleTouchEnd);
    };

    const handleTouchMove = (event) => {
        const touch = getTrackedTouch(event.touches);
        if (!touch) return;
        lastY = touch.clientY;

        if (!reorderStarted) {
            if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) {
                clearPressTimer();
            }
            return;
        }

        const active = __activeMealSectionReorder;
        if (!active) return;

        if (event.cancelable) event.preventDefault();
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        if (shouldStepNow(active, now)) {
            tryStepByPointerY(active, touch.clientY);
        }
        __updateMealSectionReorderGhostPos(active, touch.clientY);
    };

    const handlePointerEnd = () => {
        clearRegisteredTransientGestureCleanup();
        clearPressTimer();
        removePointerWindowListeners();
        releasePointer();

        const didReorder = reorderStarted;
        reorderStarted = false;
        finishMealSectionReorder(didReorder);
    };

    const handleTouchEnd = (event) => {
        const trackedTouchEnded = touchId != null && [...event.changedTouches].some((touch) => touch.identifier === touchId);
        if (!trackedTouchEnded) return;

        clearRegisteredTransientGestureCleanup();
        clearPressTimer();
        removeTouchWindowListeners();
        touchId = null;

        const didReorder = reorderStarted;
        reorderStarted = false;
        finishMealSectionReorder(didReorder);
    };

    const clearRegisteredTransientGestureCleanup = () => {
        const unregister = unregisterTransientGestureCleanup;
        unregisterTransientGestureCleanup = () => {};
        unregister();
    };

    const cancelTransientGesture = () => {
        clearRegisteredTransientGestureCleanup();
        clearPressTimer();
        removePointerWindowListeners();
        removeTouchWindowListeners();
        releasePointer();
        touchId = null;
        reorderStarted = false;
        finishMealSectionReorder(false);
    };

    const armTransientGestureCleanup = () => {
        clearRegisteredTransientGestureCleanup();
        unregisterTransientGestureCleanup = registerTransientGestureCleanup(cancelTransientGesture);
    };

    handleEl.addEventListener('pointerdown', handlePointerDown);
    handleEl.addEventListener('touchstart', handleTouchStart, { passive: true });
}


function animateMealArrow(arrow, isOpen) {
    if (!arrow) return;

    arrow.classList.remove('arrow-rotate-open', 'arrow-rotate-close');

    // форсим перезапуск анимации
    void arrow.offsetWidth;

    if (isOpen) {
        arrow.classList.add('arrow-rotate-open');
    } else {
        arrow.classList.add('arrow-rotate-close');
    }
}

async function handleAddMealSection() {
    const currentKeys = getMealKeysFromData(state.mealsData || {});

    if (currentKeys.length >= 6) return;

    const nextNumber = Math.max(
        ...currentKeys.map(k => parseInt(k.replace('meal', ''), 10))
    ) + 1;

    const newMealId = `meal${nextNumber}`;

    const cycleRef = getCycleDocRef();
    if (!cycleRef || !state.selectedDate) return;

    const preserveEmptyMealIds = Array.from(new Set([
        ...getExtraMealKeysFromData(state.mealsData || {}),
        newMealId
    ]));
    const nextMealsData = normalizeMealsDataForMealUi(state.mealsData || {}, {
        preserveEmptyMealIds
    });
    nextMealsData[newMealId] = [];
    applySelectedDateMealsData(nextMealsData, state.selectedDate, {
        preserveEmptyMealIds
    });
    syncMealSectionStructure(nextMealsData);
    renderMealsFromData(nextMealsData, foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()
        ? foodsMapCache
        : null);
    await saveSelectedDateMealsData(cycleRef, state.selectedDate, nextMealsData, {
        preserveEmptyMealIds
    });
}

/** Не открывать поиск дважды за один жест (pointer pure-tap + click) для той же карточки. */
let lastMealSearchOpenFromCardAt = 0;
let lastMealSearchOpenFromCardMealId = null;

/** pure-tap + click по meal-card-header — один toggle за жест. */
let lastMealHeaderToggleAt = 0;
let lastMealHeaderToggleMealId = null;

/**
 * После синхронного renderMealPage() (meal → search) часть браузеров всё же шлёт click
 * по тем же координатам; цель оказывается уже новым DOM (строка поиска или строка приёма).
 * Один такой клик в коротком окне гасим в capture-фазе.
 */
function installMealHeaderSearchGhostClickGuard() {
    const t0 = Date.now();
    const maxMs = 420;

    const detach = () => {
        clearTimeout(detachTimer);
        document.removeEventListener('click', handler, true);
    };

    const detachTimer = setTimeout(detach, maxMs + 80);

    const handler = e => {
        detach();

        if (Date.now() - t0 > maxMs) return;

        const el = e.target;
        if (!el || !el.closest) return;

        const allowed = el.closest(
            [
                '.meal-search-back-btn',
                '.meal-search-tab',
                '.meal-search-meal-trigger',
                '.meal-search-picker-item',
                '.meal-search-picker-backdrop',
                '.meal-search-tab-sort-backdrop',
                '.meal-search-tab-sort-item',
                'input',
                'textarea',
                'label'
            ].join(', ')
        );
        if (allowed) return;

        const ghostTarget =
            el.closest('.meal-search-screen .food-item.meal-search-item') ||
            el.closest('#meals-container .meal-food-text');

        if (ghostTarget) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    };

    document.addEventListener('click', handler, true);
}

//  создание карточки приема
function createMealCard(meal) {
    const swipeWrap = createElement('div', 'meal-swipe meal-swipe--inline-header');
    swipeWrap.dataset.mealId = meal.id;
    swipeWrap.dataset.mealName = meal.name;

    const isBaseMeal = ['meal1', 'meal2', 'meal3'].includes(meal.id);
    const swipeRight = isBaseMeal ? 120 : 180;
    swipeWrap.dataset.swipeRight = String(swipeRight);
    if (!isBaseMeal) {
        swipeWrap.classList.add('meal-swipe--actions-wide');
    }

    const actionsSlot = createElement('div', 'meal-card-header-actions-slot');
    const noteBtn = createElement('button', 'action-btn action-edit meal-header-action-btn meal-action-note');
    noteBtn.type = 'button';
    noteBtn.setAttribute('aria-label', 'Комментарий к приему');
    noteBtn.innerHTML = getMealSectionNoteIconMarkup();
    attachMealPressedClassEffect(noteBtn, 'meal-action-note-pressed');
    const stubBtn = createElement('button', 'action-btn action-edit meal-action-stub');
    stubBtn.type = 'button';
    stubBtn.innerHTML = `
         <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 512 512"><title>Copy-outline SVG Icon</title><rect width="336" height="336" x="128" y="128" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="32" rx="57" ry="57"></rect><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="32" d="m383.5 128l.5-24a56.16 56.16 0 0 0-56-56H112a64.19 64.19 0 0 0-64 64v216a56.16 56.16 0 0 0 56 56h24"></path></svg>
         `;
    attachMealPressedClassEffect(stubBtn, 'meal-action-stub-pressed');
    actionsSlot.append(noteBtn, stubBtn);

    const card = createElement('div', 'meal-card');
    const swipeContent = createElement('div', 'swipe-content');
    const headerContent = createElement('div', 'meal-card-header-content');
    const header = createElement('div', 'meal-card-header');

    const macros = createElement('div', 'meal-card-macros');
    macros.id = `${meal.id}-macros`;
    macros.style.display = 'none';

    const macrosContent = createElement('div', 'meal-macros-content');
    macrosContent.id = `${meal.id}-macros-content`;
    const photoIndicator = createElement('div', 'meal-photo-indicator');
    photoIndicator.id = `${meal.id}-photo-indicator`;
    photoIndicator.style.display = 'none';
    photoIndicator.innerHTML = `
        <span class="meal-photo-indicator-icon" aria-hidden="true">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Outline-photo-camera SVG Icon</title><path fill="currentColor" d="m14.12 4l1.83 2H20v12H4V6h4.05l1.83-2zM15 2H9L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17zm-3 7c1.65 0 3 1.35 3 3s-1.35 3-3 3s-3-1.35-3-3s1.35-3 3-3m0-2c-2.76 0-5 2.24-5 5s2.24 5 5 5s5-2.24 5-5s-2.24-5-5-5"/></svg>
        </span>
        <span class="meal-photo-indicator-count">0</span>
    `;
    macrosContent.innerHTML = `
        <div><span>б-</span> 0,</div>
        <div><span>ж-</span> 0,</div>
        <div><span>у-</span> 0</div>
    `;

    const arrow = createElement('div', 'meal-arrow');
    arrow.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24"><title>Ios-arrow-ltr-24-filled SVG Icon</title><path fill="currentColor" d="M12.727 3.687a1 1 0 1 0-1.454-1.374l-8.5 9a1 1 0 0 0 0 1.374l8.5 9.001a1 1 0 1 0 1.454-1.373L4.875 12z"></path></svg>
                `;

    arrow.id = `${meal.id}-arrow`;

    macros.append(macrosContent, photoIndicator, arrow);

    const headerMain = createElement('div', 'meal-card-header-main');
    const headerTop = createElement('div', 'meal-card-header-top');
    const title = createElement('div', 'meal-title', meal.name);
    const headerNote = createElement('div', 'meal-header-note', getMealSectionNote(state.mealsData || {}, meal.id));
    headerNote.id = `${meal.id}-header-note`;
    const headerKcal = createElement('div', 'meal-header-kcal');
    headerKcal.id = `${meal.id}-header-kcal`;
    headerKcal.innerHTML = '';

    const addIconBtn = createElement('div', 'meal-add-icon');
    addIconBtn.setAttribute('aria-label', 'Добавить продукт');
    const addIconInner = createElement('div', 'meal-add-icon-inner');
    addIconInner.innerHTML = getMealAddIconMarkup();
    addIconBtn.append(addIconInner);
    attachMealPressedClassEffect(addIconBtn, 'meal-control-pressed');

    function toggleMealFromHeader(ev) {
        if (header.dataset.suppressClick === '1') {
            header.dataset.suppressClick = '0';
            return;
        }
        if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
        }
        const now = Date.now();
        if (
            lastMealHeaderToggleMealId === meal.id &&
            now - lastMealHeaderToggleAt < 450
        ) {
            return;
        }
        lastMealHeaderToggleAt = now;
        lastMealHeaderToggleMealId = meal.id;
        toggleMeal(ev || null);
    }

    header.addEventListener('click', toggleMealFromHeader);

    addIconBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        openMealSearchForMeal(meal.id);
    });

    headerTop.append(title, headerNote);
    headerMain.append(headerTop, headerKcal);
    header.append(headerMain, addIconBtn);

    const list = createElement('div', 'meal-food-list');
    list.id = `${meal.id}-list`;

    function getCurrentOpenKey() {
        return getMealOpenKey(state.selectedDate, meal.id);
    }

        function applyOpenState() {
            const isOpen = !!mealOpenState[getCurrentOpenKey()];
            const macrosWrap = document.getElementById(`${meal.id}-macros`);
            const canOpen = macrosWrap && macrosWrap.style.display !== 'none';
            const finalOpen = isOpen && canOpen;

            list.style.display = finalOpen ? 'block' : 'none';

            if (macrosWrap && macrosWrap.style.display !== 'none') {
                macrosWrap.classList.toggle('meal-card-macros--expanded', finalOpen);
            }

            arrow.classList.remove('arrow-rotate-open', 'arrow-rotate-close');
            arrow.style.transform = finalOpen ? 'rotate(90deg)' : 'rotate(270deg)';
        }

    function toggleMeal(e) {
        if (e) e.stopPropagation();

        const macrosWrap = document.getElementById(`${meal.id}-macros`);
        if (!macrosWrap || macrosWrap.style.display === 'none') return;

        const openKey = getCurrentOpenKey();
        const nextOpen = !mealOpenState[openKey];

        mealOpenState[openKey] = nextOpen;
        localStorage.setItem('mealOpenState', JSON.stringify(mealOpenState));

        list.style.display = nextOpen ? 'block' : 'none';
        macrosWrap.classList.toggle('meal-card-macros--expanded', nextOpen);
        animateMealArrow(arrow, nextOpen);
    }

    applyOpenState();

    swipeWrap.addEventListener('meal-header-pure-tap', () => {
        if (swipeWrap.dataset.suppressPureTap === '1') {
            swipeWrap.dataset.suppressPureTap = '0';
            return;
        }
        toggleMealFromHeader();
    });

    macros.addEventListener('click', toggleMeal);

    noteBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openMealSectionNoteModal(meal);
    };

    stubBtn.onclick = (e) => {
        e.stopPropagation();
        openCopyMealSheet(meal.id);
    };

    if (!isBaseMeal) {
        const deleteBtn = createElement('button', 'action-btn action-delete meal-action-delete');
        deleteBtn.type = 'button';
        deleteBtn.innerHTML = `
             <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
                 <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"/>
                 <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"/>
             </svg>
         `;
        attachMealPressedClassEffect(deleteBtn, 'meal-action-delete-pressed');
        deleteBtn.onclick = async (e) => {
            e.stopPropagation();
            const currentMealName = swipeWrap.dataset.mealName || meal.name;

            openConfirmModal(`Удалить ${currentMealName}?`, async () => {
                await deleteMealSectionAndPersist(meal.id);

                delete mealOpenState[getMealOpenKey(state.selectedDate, meal.id)];
                localStorage.setItem('mealOpenState', JSON.stringify(mealOpenState));
            });
        };
        actionsSlot.append(deleteBtn);
    }

    headerContent.append(header, actionsSlot);
    swipeContent.append(headerContent);
    card.append(swipeContent, macros, list);
    swipeWrap.append(card);
    attachMealSectionReorderLongPress({
        handleEl: headerMain,
        headerEl: header,
        itemEl: swipeWrap
    });

    return swipeWrap;
}



function rebuildMealsSection() {
    const mealsContainer = document.getElementById('meals-container');
    if (!mealsContainer) return;
    syncMealSectionStructure(state.mealsData || {});
}

function initOpenStateForCurrentDay(mealsData) {
    const todayStr = formatLocalDate(new Date());
    const isToday = state.selectedDate === todayStr;

    getMealKeysFromData(mealsData || {}).forEach(mealId => {
        const openKey = getMealOpenKey(state.selectedDate, mealId);

        if (mealOpenState[openKey] !== undefined) return;

        const hasItems = Array.isArray(mealsData[mealId]) && mealsData[mealId].length > 0;
        mealOpenState[openKey] = isToday ? hasItems : false;
    });

    localStorage.setItem('mealOpenState', JSON.stringify(mealOpenState));
}

function getMealOpenKey(dateStr, mealId) {
    return `${dateStr}__${mealId}`;
}

function bindMealCalendarButton() {
    const btn = document.getElementById('meal-calendar-btn');
    if (!btn) return;
    if (btn.dataset.calendarBound === '1') return;

    btn.dataset.calendarBound = '1';
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openMealCalendarSheet();
    });
}

let mealCalendarSuppressTapUntil = 0;

function suppressMealCalendarDayTap() {
    mealCalendarSuppressTapUntil = Date.now() + 340;
}

function shouldSuppressMealCalendarDayTap() {
    return Date.now() < mealCalendarSuppressTapUntil;
}

function getFilledMealIdsFromData(mealsData = {}) {
    return getMealKeysFromData(mealsData).filter(mealId => {
        return Array.isArray(mealsData[mealId]) && mealsData[mealId].length > 0;
    });
}

function formatCopyMealDayLabel(dateStr) {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    const todayStr = formatLocalDate(today);
    const yesterdayStr = formatLocalDate(yesterday);

    if (dateStr === todayStr) return 'Сегодня';
    if (dateStr === yesterdayStr) return 'Вчера';

    const d = new Date(`${dateStr}T00:00:00`);
    const days = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
    const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

    return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}`;
}

async function getDaysWithMealsForCopy() {
    const cycleRef = getCycleDocRef();
    const mealsCol = collection(cycleRef, 'meals');
    const snap = await getMealDocsCacheAware(mealsCol);

    const result = [];

    snap.forEach(docSnap => {
        const data = docSnap.data();
        const filledMealIds = getFilledMealIdsFromData(data);

        if (!filledMealIds.length) return;

        result.push({
            date: docSnap.id,
            mealsData: data,
            filledMealIds
        });
    });

    result.sort((a, b) => b.date.localeCompare(a.date));

    return result;
}

function cloneMealItemsForCopy(items = []) {
    return items.map(item => ({
        ...item,
        id: crypto.randomUUID()
    }));
}

async function copyMealFromAnotherDay(targetMealId, sourceDate, sourceMealId) {
    if (!targetMealId || !sourceDate || !sourceMealId) return;

    if (sourceDate === state.selectedDate && sourceMealId === targetMealId) {
        showToast('Нельзя копировать прием в самого себя');
        return;
    }

    const cycleRef = getCycleDocRef();

    const cachedSource = readMealDaySnapshotCache(sourceDate);
    let sourceData = cachedSource.hit ? cachedSource.data : null;

    if (!sourceData) {
        const sourceRef = doc(cycleRef, 'meals', sourceDate);
        const sourceSnap = await getMealDocCacheFirst(sourceRef);

        if (!sourceSnap.exists()) {
            showToast('Источник не найден');
            return;
        }

        sourceData = normalizeMealsDataForMealUi(sourceSnap.data() || {});
    }

    updateMealLocalIndexesForDate(sourceDate, sourceData, { emit: false });

    const sourceItems = Array.isArray(sourceData[sourceMealId]) ? sourceData[sourceMealId] : [];

    if (!sourceItems.length) {
        showToast('В выбранном приеме нет еды');
        return;
    }

    const targetData = normalizeMealsDataForMealUi(state.mealsData || {});
    const targetItems = Array.isArray(targetData[targetMealId]) ? targetData[targetMealId] : [];
    const copiedItems = cloneMealItemsForCopy(sourceItems);
    await saveSelectedMealItems(targetMealId, [...targetItems, ...copiedItems]);

    showToast('Еда скопирована');
}

function openCopyMealSheet(targetMealId) {
    const ITEM_HEIGHT = 52;
    const VISIBLE_ROWS = 5;
    const SIDE_PADDING_ROWS = 2;

    const overlay = document.createElement('div');
    overlay.className = 'copy-meal-sheet-overlay';

    const sheet = document.createElement('div');
    sheet.className = 'copy-meal-sheet';

    const header = document.createElement('div');
    header.className = 'copy-meal-sheet-header';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'copy-meal-sheet-close';
    closeBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24">
                                  <path fill="currentColor" d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59L7.11 5.7A1 1 0 1 0 5.7 7.11L10.59 12L5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4z"></path>
                                </svg>
    `;

    const title = document.createElement('div');
    title.className = 'copy-meal-sheet-title';
    title.textContent = 'Копировать из другого дня';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'copy-meal-sheet-confirm';
    confirmBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 512 512">
                  <title>Checkmark-sharp SVG Icon</title>
                  <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="44" d="M416 128L192 384l-96-96"></path>
                </svg>
    `;

    header.append(closeBtn, title, confirmBtn);

    const wheelsWrap = document.createElement('div');
    wheelsWrap.className = 'copy-meal-sheet-wheels';

    const selectionFrame = document.createElement('div');
    selectionFrame.className = 'copy-meal-sheet-selection-frame';

    const mealCol = document.createElement('div');
    mealCol.className = 'copy-meal-sheet-col copy-meal-sheet-col-left';

    const dayCol = document.createElement('div');
    dayCol.className = 'copy-meal-sheet-col copy-meal-sheet-col-right';

    const mealWheel = document.createElement('div');
    mealWheel.className = 'copy-meal-sheet-wheel';

    const dayWheel = document.createElement('div');
    dayWheel.className = 'copy-meal-sheet-wheel';

    mealWheel.style.height = `${ITEM_HEIGHT * VISIBLE_ROWS}px`;
    dayWheel.style.height = `${ITEM_HEIGHT * VISIBLE_ROWS}px`;

    mealCol.append(mealWheel);
    dayCol.append(dayWheel);
    wheelsWrap.append(selectionFrame, mealCol, dayCol);

    sheet.append(header, wheelsWrap);
    overlay.append(sheet);
    document.body.append(overlay);

    let allDays = [];
    let selectedDayIndex = 0;
    let selectedMealIndex = 0;
    let isClosing = false;

    function closeSheet() {
        if (isClosing) return;
        isClosing = true;

        overlay.classList.remove('open');
        sheet.classList.remove('open');

        setTimeout(() => {
            overlay.remove();
        }, 240);
    }

    function getMealsForSelectedDay() {
        const day = allDays[selectedDayIndex];
        if (!day) return [];
        return day.filledMealIds || [];
    }

    function createSpacer() {
        const spacer = document.createElement('div');
        spacer.className = 'copy-meal-sheet-spacer';
        spacer.style.height = `${ITEM_HEIGHT * SIDE_PADDING_ROWS}px`;
        return spacer;
    }

    function scrollWheelToIndex(wheel, index, smooth = true) {
        wheel.scrollTo({
            top: index * ITEM_HEIGHT,
            behavior: smooth ? 'smooth' : 'auto'
        });
    }

    function bindWheelSelection(wheel, getItems, onIndexChange) {
        let scrollTimer = null;

        wheel.addEventListener('scroll', () => {
            clearTimeout(scrollTimer);

            scrollTimer = setTimeout(() => {
                const items = getItems();
                if (!items.length) return;

                let index = Math.round(wheel.scrollTop / ITEM_HEIGHT);
                index = Math.max(0, Math.min(index, items.length - 1));

                scrollWheelToIndex(wheel, index);
                onIndexChange(index);
            }, 60);
        });
    }

    function renderDayWheel() {
        dayWheel.innerHTML = '';
        dayWheel.append(createSpacer());

        allDays.forEach((day, index) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'copy-meal-sheet-item copy-meal-sheet-day-item';
            item.dataset.index = String(index);
            item.style.height = `${ITEM_HEIGHT}px`;
            item.textContent = formatCopyMealDayLabel(day.date);

            item.onclick = () => {
                selectedDayIndex = index;
                selectedMealIndex = 0;
                scrollWheelToIndex(dayWheel, selectedDayIndex);
                renderMealWheel();
                updateActiveStyles();
            };

            dayWheel.append(item);
        });

        dayWheel.append(createSpacer());

        requestAnimationFrame(() => {
            scrollWheelToIndex(dayWheel, selectedDayIndex, false);
            updateActiveStyles();
        });
    }

    function renderMealWheel() {
        const meals = getMealsForSelectedDay();

        mealWheel.innerHTML = '';
        mealWheel.append(createSpacer());

        meals.forEach((mealId, index) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'copy-meal-sheet-item copy-meal-sheet-meal-item';
            item.dataset.index = String(index);
            item.style.height = `${ITEM_HEIGHT}px`;
            item.textContent = getMealLabelById(mealId, allDays[selectedDayIndex]?.mealsData || {});

            item.onclick = () => {
                selectedMealIndex = index;
                scrollWheelToIndex(mealWheel, selectedMealIndex);
                updateActiveStyles();
            };

            mealWheel.append(item);
        });

        mealWheel.append(createSpacer());

        if (selectedMealIndex > meals.length - 1) {
            selectedMealIndex = 0;
        }

        requestAnimationFrame(() => {
            scrollWheelToIndex(mealWheel, selectedMealIndex, false);
            updateActiveStyles();
        });
    }

    function updateActiveStyles() {
        dayWheel.querySelectorAll('.copy-meal-sheet-item').forEach(item => {
            item.classList.toggle('active', Number(item.dataset.index) === selectedDayIndex);
        });

        mealWheel.querySelectorAll('.copy-meal-sheet-item').forEach(item => {
            item.classList.toggle('active', Number(item.dataset.index) === selectedMealIndex);
        });
    }

    bindWheelSelection(
        dayWheel,
        () => allDays,
        (index) => {
            if (selectedDayIndex === index) return;
            selectedDayIndex = index;
            selectedMealIndex = 0;
            renderMealWheel();
            updateActiveStyles();
        }
    );

    bindWheelSelection(
        mealWheel,
        () => getMealsForSelectedDay(),
        (index) => {
            selectedMealIndex = index;
            updateActiveStyles();
        }
    );

    closeBtn.onclick = closeSheet;

    confirmBtn.onclick = async () => {
        const day = allDays[selectedDayIndex];
        const meals = getMealsForSelectedDay();
        const sourceMealId = meals[selectedMealIndex];

        if (!day || !sourceMealId) {
            showToast('Нет данных для копирования');
            return;
        }

        await copyMealFromAnotherDay(targetMealId, day.date, sourceMealId);
        closeSheet();
    };

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            closeSheet();
        }
    });

    getDaysWithMealsForCopy().then(days => {
        allDays = days;

        if (!allDays.length) {
            showToast('Нет дней с сохраненной едой');
            closeSheet();
            return;
        }

        const currentDateIndex = allDays.findIndex(day => day.date === state.selectedDate);

        if (currentDateIndex > 0) {
            selectedDayIndex = currentDateIndex - 1;
        } else {
            selectedDayIndex = 0;
        }

        selectedMealIndex = 0;

        renderDayWheel();
        renderMealWheel();

        requestAnimationFrame(() => {
            overlay.classList.add('open');
            sheet.classList.add('open');
        });
    });
}


function ensureMealShell() {
    const root = document.getElementById('root');
    if (!root) return null;

    let shell = document.getElementById('meal-shell');
    const runtimeIsDetached = Boolean(
        (mealShellEl && (mealShellEl !== shell || !mealShellEl.isConnected))
        || (mealMainEl && (!shell || !mealMainEl.isConnected || !shell.contains(mealMainEl)))
        || (mealOverlayEl && (!shell || !mealOverlayEl.isConnected || !shell.contains(mealOverlayEl)))
        || (!shell && mealOverlayStack.length)
    );

    if (runtimeIsDetached) {
        discardMealOverlayStack();
        mealMainMounted = false;
        mealMainEl = null;
        mealOverlayEl = null;
        mealShellEl = null;
    }

    if (!shell) {
        root.innerHTML = '';

        shell = createElement('div', 'meal-shell');
        shell.id = 'meal-shell';

        const mainLayer = createElement('div', 'meal-main-layer');
        mainLayer.id = 'meal-main-layer';

        const overlayLayer = createElement('div', 'meal-overlay-layer');
        overlayLayer.id = 'meal-overlay-layer';
        overlayLayer.style.display = 'none';

        shell.append(mainLayer, overlayLayer);
        root.append(shell);
    }

    mealShellEl = shell;
    mealMainEl = shell.querySelector('#meal-main-layer');
    mealOverlayEl = shell.querySelector('#meal-overlay-layer');
    reconcileMealOverlayStack();

    return shell;
}

function openMealOverlay(content) {
    ensureMealShell();
    if (!mealOverlayEl) return;

    // Legacy behavior: replace everything.
    discardMealOverlayStack();
    mealOverlayEl.classList.remove('meal-overlay-layer--search');
    mealOverlayEl.classList.remove('meal-overlay-layer--contained-scroll');
    mealOverlayEl.innerHTML = '';
    mealOverlayEl.style.display = 'block';
    mealOverlayEl.append(content);
    mealOverlayStack = [content];
    syncMealOverlayScrollMode();
    syncMealOverlayBottomNav();
    syncMealAppChrome();
}

function closeMealOverlay() {
    if (!mealOverlayEl) return;
    discardMealOverlayStack();
    mealOverlayEl.classList.remove('meal-overlay-layer--search');
    mealOverlayEl.classList.remove('meal-overlay-layer--contained-scroll');
    mealOverlayEl.innerHTML = '';
    mealOverlayEl.style.display = 'none';
    mealOverlayStack = [];
    clearStaleMealScrollLocks();
    scheduleMealRootScrollAvailabilitySync();
    syncMealOverlayBottomNav();
    syncMealAppChrome();
}

function attachMealOverlayBottomNavSync(target, syncFn) {
    if (!target) return;
    target._mealBottomNavSync = typeof syncFn === 'function' ? syncFn : null;
}

function appendMealOverlayCleanup(target, cleanupFn) {
    if (!target || typeof cleanupFn !== 'function') return;
    const previousCleanup = typeof target._mealOverlayCleanup === 'function'
        ? target._mealOverlayCleanup
        : null;

    target._mealOverlayCleanup = () => {
        if (previousCleanup) {
            try {
                previousCleanup();
            } catch (_) {}
        }

        try {
            cleanupFn();
        } catch (_) {}
    };
}

function cleanupMealOverlayNode(node) {
    if (typeof node?._mealOverlayCleanup !== 'function') return;

    try {
        node._mealOverlayCleanup();
    } catch (_) {}

    node._mealOverlayCleanup = null;
}

function discardMealOverlayStack() {
    const nodes = [...new Set(mealOverlayStack.filter(Boolean))];
    mealOverlayStack = [];
    nodes.forEach(cleanupMealOverlayNode);
}

function reconcileMealOverlayStack() {
    if (!mealOverlayEl?.isConnected) {
        discardMealOverlayStack();
        return [];
    }

    const attached = [];
    mealOverlayStack.forEach((node) => {
        if (node?.isConnected && node.parentElement === mealOverlayEl) {
            attached.push(node);
        } else {
            cleanupMealOverlayNode(node);
        }
    });
    mealOverlayStack = attached;

    if (!attached.length) {
        mealOverlayEl.classList.remove('meal-overlay-layer--search');
        mealOverlayEl.classList.remove('meal-overlay-layer--contained-scroll');
        mealOverlayEl.innerHTML = '';
        mealOverlayEl.style.display = 'none';
        return attached;
    }

    const top = attached[attached.length - 1];
    attached.forEach((node) => {
        node.style.display = node === top ? '' : 'none';
    });
    mealOverlayEl.style.display = 'block';
    return attached;
}

function syncMealOverlayBottomNav() {
    const top = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;

    if (!top) {
        clearMealBottomNavOverlayMode();
        return;
    }

    if (typeof top._mealBottomNavSync === 'function') {
        top._mealBottomNavSync();
        return;
    }

    syncMealSearchBottomNavFromOverlay(top);
}

function shouldUseContainedMealOverlayScroll(node) {
    if (!node?.classList) return false;
    return node.classList.contains('meal-monthly-summary-screen')
        || node.classList.contains('meal-burned-summary-stub-screen')
        || node.classList.contains('meal-goal-overlay-wrap');
}

function syncMealOverlayScrollMode() {
    if (!mealOverlayEl) return;
    const top = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;
    mealOverlayEl.classList.toggle(
        'meal-overlay-layer--contained-scroll',
        shouldUseContainedMealOverlayScroll(top)
    );
}

function getMealTransitionMs(varName) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    const n = parseFloat(raw);
    if (!n || n <= 0) return 0;
    return raw.endsWith('ms') ? n : n * 1000;
}

function pushMealOverlay(content, { isSearch = false } = {}) {
    ensureMealShell();
    if (!mealOverlayEl || !content) return;

    requestAppViewportHeightSync();
    mealOverlayEl.style.display = 'block';

    const prev = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;
    if (prev && prev.style) prev.style.display = 'none';

    const hasSearchInStack = isSearch || mealOverlayStack.some((n) => n?.classList?.contains('meal-search-screen'));
    mealOverlayEl.classList.toggle('meal-overlay-layer--search', Boolean(hasSearchInStack));

    if (!isSearch) {
        try { content.classList.add('meal-overlay-subpage'); } catch (_) {}
    }

    const dur = getMealTransitionMs(isSearch ? '--meal-search-appear' : '--meal-detail-appear');
    if (dur > 0) {
        content.style.opacity = '0';
        content.style.transition = `opacity ${dur}ms ease`;
        requestAnimationFrame(() => { content.style.opacity = '1'; });
    }

    mealOverlayEl.append(content);
    mealOverlayStack.push(content);
    requestAppViewportHeightSync();
    syncMealOverlayScrollMode();
    syncMealOverlayBottomNav();
    syncMealAppChrome();
}

function popMealOverlay() {
    reconcileMealOverlayStack();
    if (!mealOverlayEl || !mealOverlayStack.length) return;
    const top = mealOverlayStack.pop();

    const prev = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;

    const isSearch = top?.classList?.contains('meal-search-screen');
    const dur = getMealTransitionMs(isSearch ? '--meal-search-disappear' : '--meal-detail-disappear');

    const cleanup = () => {
        cleanupMealOverlayNode(top);
        try { top?.remove?.(); } catch (_) {}
        if (prev && prev.style) prev.style.display = '';
        if (!prev) {
            mealOverlayEl.classList.remove('meal-overlay-layer--search');
            mealOverlayEl.classList.remove('meal-overlay-layer--contained-scroll');
            mealOverlayEl.innerHTML = '';
            mealOverlayEl.style.display = 'none';
        } else {
            const hasSearch = mealOverlayStack.some((n) => n?.classList?.contains('meal-search-screen'));
            mealOverlayEl.classList.toggle('meal-overlay-layer--search', Boolean(hasSearch));
            syncMealOverlayScrollMode();
        }
        syncMealOverlayBottomNav();
        syncMealAppChrome();
    };

    if (dur > 0) {
        top.style.transition = `opacity ${dur}ms ease`;
        top.style.pointerEvents = 'none';
        top.style.opacity = '0';
        setTimeout(cleanup, dur);
    } else {
        cleanup();
    }
}

function hasUnderlyingMealSearch() {
    reconcileMealOverlayStack();
    // Для UX возврата: достаточно факта, что есть слой под текущим.
    // (класс может измениться, но стек всё равно означает "не пересоздавать поиск").
    return mealOverlayStack.length >= 2;
}
function setMealBaseTopBarVisible(visible) {
    const topBar = document.querySelector('.top-bar');
    if (!topBar) return;
    topBar.style.display = visible ? '' : 'none';
}

function restoreMealBaseTopBarWithoutBorderFlash() {
    setMealBaseTopBarVisible(true);
    document.querySelector('.top-bar')?.classList.remove('top-bar-stuck-border');

    // Recalculate immediately while the barcode overlay is still covering the page,
    // so the underlying meal screen is already stable when it becomes visible.
    setupMealMacrosBorderObserver();
    setupTopBarMealBorderObserver();
}

/** Закрыть оверлей и показать базовый top-bar. */
function closeMealOverlayAndShowMealMain() {
    reconcileMealOverlayStack();
    state.mealView = 'main';
    state.mealBarcodeScannerOpen = false;
    clearMealBottomNavOverlayMode();

    const visible = mealOverlayStack.length
        ? mealOverlayStack[mealOverlayStack.length - 1]
        : null;

    const isSearch = visible?.classList?.contains('meal-search-screen');
    const dur = visible
        ? getMealTransitionMs(isSearch ? '--meal-search-disappear' : '--meal-detail-disappear')
        : 0;

    const showCurrentMealMain = () => {
        closeMealOverlay();
        clearMealBottomNavOverlayMode();
        setMealBaseTopBarVisible(true);
        const expectedDate = state.selectedDate;
        void renderMealPage().finally(() => {
            if (state.currentPage !== 'meal' || state.mealView !== 'main') return;
            refreshMountedMealMainFromLocalData(state.mealsData || {}, expectedDate);
        });
    };

    if (dur > 0 && visible) {
        visible.style.transition = `opacity ${dur}ms ease`;
        visible.style.pointerEvents = 'none';
        visible.style.opacity = '0';
        setTimeout(() => {
            showCurrentMealMain();
        }, dur);
    } else {
        showCurrentMealMain();
    }
}

export function recoverMealPageAfterForeground() {
    if (state.currentPage !== 'meal') return;
    if (mealForegroundRecoveryFrame) cancelAnimationFrame(mealForegroundRecoveryFrame);

    mealForegroundRecoveryFrame = requestAnimationFrame(() => {
        mealForegroundRecoveryFrame = 0;
        if (state.currentPage !== 'meal') return;

        const shell = document.getElementById('meal-shell');
        if (!shell) {
            destroyMealShellState();
            void renderMealPage();
            return;
        }

        ensureMealShell();
        const attached = reconcileMealOverlayStack();
        const isMainView = !state.mealView || state.mealView === 'main';

        if (isMainView) {
            if (attached.length || mealOverlayEl?.style.display !== 'none') {
                closeMealOverlay();
            }
            setMealBaseTopBarVisible(true);
            scheduleMealRootScrollAvailabilitySync();
            syncMealAppChrome();
            return;
        }

        const active = attached[attached.length - 1];
        if (!active) {
            void renderMealPage();
            return;
        }

        active.style.display = '';
        active.style.opacity = '1';
        active.style.pointerEvents = '';
        mealOverlayEl.style.display = 'block';
        requestAppViewportHeightSync();
        syncMealOverlayScrollMode();
        syncMealOverlayBottomNav();
        syncMealAppChrome();
    });
}

function setupCreateFoodStickyTitleBorder({ titleEl, watchEl }) {
    let scrollRoot = watchEl?.closest?.('.create-food-form-scroll-host')
        || titleEl.closest('.meal-overlay-subpage')
        || titleEl.closest('.meal-overlay-layer')
        || titleEl.closest('.meal-goal-overlay-wrap')?.parentElement
        || document.getElementById('root');
    if (!scrollRoot || !titleEl || !watchEl) return;
    const stickyHeader = titleEl.closest('.create-food-sticky-header');

    if (titleEl._cleanupStickyBorder) {
        titleEl._cleanupStickyBorder();
    }

    let ticking = false;
    const EPS = 0.5;

    const update = () => {
        ticking = false;

        const titleRect = titleEl.getBoundingClientRect();
        const watchRect = watchEl.getBoundingClientRect();

        // Сколько px верх следующего блока уже «под» нижней границей sticky-заголовка.
        const overlapPx = titleRect.bottom - watchRect.top;
        const isStuck = overlapPx > EPS;
        const progress = isStuck ? 1 : 0;

        titleEl.style.setProperty('--sticky-border-progress', String(progress));
        stickyHeader?.classList.toggle('create-food-sticky-header--stuck', isStuck);
    };

    const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(update);
    };

    const onResize = () => update();

    update();

    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    titleEl._cleanupStickyBorder = () => {
        scrollRoot.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onResize);
        titleEl.style.removeProperty('--sticky-border-progress');
        stickyHeader?.classList.remove('create-food-sticky-header--stuck');
    };
}

function getMealOverlayBackIconMarkup() {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="m3.55 12l7.35 7.35q.375.375.363.875t-.388.875t-.875.375t-.875-.375l-7.7-7.675q-.3-.3-.45-.675T.825 12t.15-.75t.45-.675l7.7-7.7q.375-.375.888-.363t.887.388t.375.875t-.375.875z"></path>
        </svg>
    `;
}

function syncMealOverlayTopbarActionButton(button, {
    text = '',
    html = '',
    label = '',
    icon = false,
    disabled = false,
    hidden = false,
    onClick = null
} = {}) {
    if (!button) return;

    button.type = 'button';
    button.classList.toggle('meal-search-topbar-action--icon', Boolean(icon));
    button.classList.toggle('meal-search-topbar-action--text', !icon);
    button.style.display = hidden ? 'none' : '';
    button.disabled = Boolean(hidden || disabled);
    button.classList.toggle('disabled', Boolean(disabled));

    if (html) {
        button.innerHTML = html;
    } else {
        button.textContent = String(text || '');
    }

    const ariaLabel = String(label || text || '').trim();
    if (!hidden && ariaLabel) {
        button.setAttribute('aria-label', ariaLabel);
    } else {
        button.removeAttribute('aria-label');
    }

    button.onclick = typeof onClick === 'function' ? onClick : null;
    attachMealPressedClassEffect(button, 'meal-control-pressed');
}

function createMealOverlayTopbarActionButton(config = {}) {
    const button = createElement('button', 'meal-search-topbar-action meal-search-topbar-action--text');
    syncMealOverlayTopbarActionButton(button, config);
    return button;
}

function bindMealTopbarImmediateSubmit(button, getSubmit) {
    if (!(button instanceof HTMLElement) || typeof getSubmit !== 'function') return;

    let handledAt = 0;
    const run = (event) => {
        if (button.disabled || button.style.display === 'none') return;
        event.preventDefault();
        handledAt = Date.now();
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
            active.blur();
        }
        const submit = getSubmit();
        if (typeof submit === 'function') submit();
    };

    button.addEventListener('pointerdown', run);
    button.addEventListener('click', (event) => {
        if (Date.now() - handledAt > 500) return;
        event.preventDefault();
        event.stopPropagation();
    }, true);
}

function createMealOverlayInlineTopbar({
    onBack = null,
    centerContent = null,
    actions = []
} = {}) {
    const topBar = createElement('div', 'meal-search-topbar meal-search-topbar--inline-actions meal-overlay-inline-topbar');

    const leading = createElement('div', 'meal-search-topbar__leading');
    const backBtn = createElement('button', 'meal-search-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', 'Назад');
    backBtn.innerHTML = getMealOverlayBackIconMarkup();
    backBtn.onclick = typeof onBack === 'function' ? onBack : null;
    attachMealPressedClassEffect(backBtn, 'meal-control-pressed');
    leading.append(backBtn);

    const center = createElement('div', 'meal-search-topbar__center');
    if (centerContent instanceof Node) {
        center.append(centerContent);
    } else if (centerContent != null && String(centerContent).trim()) {
        center.append(createElement('div', 'meal-overlay-inline-center-title', String(centerContent)));
    }

    const actionsWrap = createElement('div', 'meal-search-actions meal-search-topbar__actions');
    attachMealPressedClassEffect(actionsWrap, 'meal-control-pressed');
    const actionButtons = actions.map((action) => {
        const button = action instanceof Node ? action : createMealOverlayTopbarActionButton(action);
        actionsWrap.append(button);
        return button;
    });

    topBar.append(leading, center, actionsWrap);

    return {
        topBar,
        backBtn,
        center,
        actionsWrap,
        actionButtons
    };
}

function attachMealOverlayTopbarMode(target) {
    attachMealOverlayBottomNavSync(target, () => {
        clearMealBottomNavOverlayMode();
        setMealBottomNavSuppressed(true);
    });
}

function setupMealMonthlySummaryStickyBorder(stickyEl, watchEl) {
    const scrollRoot = stickyEl?.closest('.meal-monthly-summary-screen')
        || stickyEl?.closest('.meal-overlay-layer')
        || stickyEl?.closest('.meal-overlay-subpage')
        || document.getElementById('root');
    if (!scrollRoot || !stickyEl || !watchEl) return;

    if (typeof stickyEl._cleanupMonthlySummaryStickyBorder === 'function') {
        stickyEl._cleanupMonthlySummaryStickyBorder();
    }

    let ticking = false;
    const EPS = 0.5;

    const update = () => {
        ticking = false;
        const stickyRect = stickyEl.getBoundingClientRect();
        const watchRect = watchEl.getBoundingClientRect();
        const overlapPx = stickyRect.bottom - watchRect.top;
        stickyEl.classList.toggle('meal-monthly-summary-sticky--stuck', overlapPx > EPS);
    };

    const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(update);
    };

    const onResize = () => update();

    update();

    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    stickyEl._cleanupMonthlySummaryStickyBorder = () => {
        scrollRoot.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onResize);
        stickyEl.classList.remove('meal-monthly-summary-sticky--stuck');
    };
}


function renderMealMainScreen() {
    if (!mealMainEl) return;

    const currentCycle = state.cycles?.find(c => c.id === state.selectedCycleId);

    mealMainEl.innerHTML = '';

    const contentContainer = createElement('div', 'meal-page');
    mealMainEl.append(contentContainer);

    if (!currentCycle) {
        contentContainer.append(
            createElement('h3'),
            createElement('div', 'muted', 'Цикл не найден')
        );
        return;
    }

    hydrateSelectedDateMealsFromLocalSnapshot(state.selectedDate);

    const title = createElement('h3');
    title.append(
        document.createTextNode('Питание: '),
        createElement('span', null, currentCycle.name || '')
    );
    contentContainer.append(title);

    const weekDates = getWeekDates(state.selectedDate);
    const todayStr = formatLocalDate(new Date());

    const cachedWeekPresence = readWeekMealsPresenceCache(weekDates);
    const weekPresence = cachedWeekPresence || normalizeWeekPresenceForDates(weekDates);

    if (state.selectedDate && mealsDataLoadedDate === state.selectedDate && state.mealsData) {
        weekPresence[state.selectedDate] = hasAnyFoodInDoc(state.mealsData);
    }

    const weekHeader = createElement('div', 'week-strip-header');

    const calendarBtn = document.createElement('button');
    calendarBtn.type = 'button';
    calendarBtn.className = 'calendar-btn';
    calendarBtn.id = 'meal-calendar-btn';
    calendarBtn.innerHTML = `
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Calendar SVG Icon</title><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 4V2m0 2v2m0-2h-4.5M3 10v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9zm0 0V6a2 2 0 0 1 2-2h2m0-2v4m14 4V6a2 2 0 0 0-2-2h-.5"></path></svg>
                `;
    attachMealPressedClassEffect(calendarBtn, 'meal-control-pressed');

    const weekTitle = createElement('div', 'week-strip-title', getSelectedDayTitle(state.selectedDate));
    weekTitle.id = 'week-strip-title';
    weekHeader.append(calendarBtn, weekTitle);

    const goTodayBtn = createElement('button', 'week-strip-today-btn', 'Сегодня');
    goTodayBtn.type = 'button';
    goTodayBtn.id = 'week-strip-today-btn';
    goTodayBtn.style.display = state.selectedDate === todayStr ? 'none' : 'inline-flex';
    goTodayBtn.onclick = () => switchMealDate(todayStr);
    attachMealPressedClassEffect(goTodayBtn, 'meal-control-pressed');
    weekHeader.append(goTodayBtn);

    contentContainer.append(weekHeader);

    const weekRow = createElement('div', 'week-row');

    weekDates.forEach(date => {
        const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

        const d = new Date(`${date}T00:00:00`);
        const dayIndex = (d.getDay() + 6) % 7;
        const dateStr = formatLocalDate(d);
        const hasFood = !!weekPresence[dateStr];

        const item = createElement('button', 'week-day-item');
        item.type = 'button';
        item.dataset.date = dateStr;

        const circle = createElement('div', 'week-day-circle');
        const check = createElement('div', 'week-day-check');
        check.innerHTML = WEEK_DAY_CHECK_MARKUP;

        circle.append(check);

        const label = createElement('div', 'week-day-name', dayNames[dayIndex]);

        item.append(circle, label);

        if (dateStr === state.selectedDate) item.classList.add('active');
        if (dateStr === todayStr) item.classList.add('today');
        if (hasFood) item.classList.add('has-food');

        item.onclick = () => switchMealDate(dateStr);
        weekRow.append(item);
    });

    contentContainer.append(weekRow);
    applyWeekRowPresence(weekPresence, contentContainer);

    const macrosRow = createElement('div', 'meal-macros-row');
    macrosRow.id = 'meal-macros-row';
    contentContainer.append(macrosRow);

    renderMealMacrosImmediately();

    const mealKeys = getMealKeysForRender();
    lastRenderedMealStructure = mealKeys.join('|');

    const meals = mealKeys.map((id, index) => ({
        id,
        name: `Прием ${index + 1}`
    }));



    const mealsContainer = createElement('div', 'meals-container');
    mealsContainer.id = 'meals-container';
    const mealsContainerWrap = createElement('div', 'meals-container-wrap');
    mealsContainerWrap.append(mealsContainer);
    contentContainer.append(mealsContainerWrap);

    meals.forEach(meal => {
        mealsContainer.append(createMealCard(meal));
    });

    const hasImmediateMealsData = hasSelectedDateMealsReady();
    if (hasImmediateMealsData) {
        syncMealSectionStructure(state.mealsData || {});
        void renderMeals(state.mealsData || {});
    }

    setupMealMacrosBorderObserver();
    setupTopBarMealBorderObserver();

    syncMealAddSectionButton(getMealKeysFromData(state.mealsData || {}));

    setTimeout(() => {
        initMealSwipe();
        scheduleMealRootScrollAvailabilitySync();
    }, 0);

    setMealMainLoadingState(!hasImmediateMealsData);
    getFoodsMap();
    subscribeMeals();

    const expectedWeekCacheKey = getWeekPresenceCacheKey(weekDates);
    getWeekMealsPresence(weekDates).then((presence) => {
        const currentWeekDates = getWeekDates(state.selectedDate);
        if (expectedWeekCacheKey !== getWeekPresenceCacheKey(currentWeekDates)) return;
        applyWeekRowPresence(presence);
    });

    bindMealCalendarButton();
    scheduleMealRootScrollAvailabilitySync();
}

function openMealMainOnDateFromSummary(dateStr) {
    state.mealView = null;
    clearMealBottomNavOverlayMode();
    closeMealOverlay();
    setMealBaseTopBarVisible(true);

    if (!dateStr || state.selectedDate === dateStr) {
        void renderMealPage();
        return;
    }

    switchMealDate(dateStr);
}

function renderMealMonthlySummaryPage() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    let visibleMonth = getMealSummaryVisibleMonth();
    let monthPickerYear = visibleMonth.getFullYear();
    let renderToken = 0;
    let cleanupSticky = null;
    let monthIndexRefreshTimer = 0;
    let renderedMonthContentSignature = '';
    let footerRangeFilter = MEAL_SUMMARY_RANGE_FILTERS.MONTH;
    let footerCustomRange = { start: '', end: '' };
    let rangePickerOverlay = null;
    let activeSummaryFooter = null;
    let activeVisibleMonthSummary = null;

    const todayStr = formatLocalDate(new Date());
    if (!state.mealSummarySelectedDate) {
        state.mealSummarySelectedDate = todayStr;
    }
    const screen = createElement('div', 'meal-monthly-summary-screen');
    const sticky = createElement('div', 'meal-monthly-summary-sticky');
    const selector = createElement('div', 'meal-monthly-summary-selector');

    const prevBtn = createElement('button', 'meal-monthly-summary-nav-btn meal-monthly-summary-nav-btn--prev');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Предыдущий месяц');
    prevBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="m14.06 19.06l-7-7a1.5 1.5 0 0 1 0-2.12l7-7a.75.75 0 1 1 1.06 1.06L8.19 10.94a.75.75 0 0 0 0 1.06L15.12 19a.75.75 0 0 1-1.06 1.06"/>
        </svg>
    `;

    const monthBtn = createElement('button', 'meal-monthly-summary-month-btn');
    monthBtn.type = 'button';
    monthBtn.setAttribute('aria-label', 'Выбрать месяц');

    const nextBtn = createElement('button', 'meal-monthly-summary-nav-btn meal-monthly-summary-nav-btn--next');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Следующий месяц');
    nextBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="m9.94 19.06l7-7a1.5 1.5 0 0 0 0-2.12l-7-7a.75.75 0 1 0-1.06 1.06l6.93 6.94a.75.75 0 0 1 0 1.06L8.88 19a.75.75 0 1 0 1.06 1.06"/>
        </svg>
    `;

    selector.append(prevBtn, monthBtn, nextBtn);

    const handleBackToMeal = () => {
        closeMealOverlayAndShowMealMain();
    };

    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBackToMeal,
        centerContent: selector
    });
    topBar.classList.add('meal-search-topbar--product-search-page', 'meal-monthly-summary-topbar');

    const head = createElement('div', 'meal-monthly-summary-head');
    head.innerHTML = `
        <div class="meal-monthly-summary-head-spacer"></div>
        <div class="meal-monthly-summary-head-cell">Съедено</div>
        <div class="meal-monthly-summary-head-cell">Потрачено</div>
    `;

    const body = createElement('div', 'meal-monthly-summary-body');

    const monthPickerBackdrop = createElement('button', 'meal-monthly-summary-picker-backdrop');
    monthPickerBackdrop.type = 'button';
    monthPickerBackdrop.style.display = 'none';

    const monthPicker = createElement('div', 'meal-monthly-summary-picker');
    monthPicker.style.display = 'none';

    const monthPickerHead = createElement('div', 'meal-monthly-summary-picker-head');
    const yearPrevBtn = createElement('button', 'meal-monthly-summary-picker-year-btn');
    yearPrevBtn.type = 'button';
    yearPrevBtn.setAttribute('aria-label', 'Предыдущий год');
    yearPrevBtn.textContent = '−';

    const yearLabel = createElement('div', 'meal-monthly-summary-picker-year');

    const yearNextBtn = createElement('button', 'meal-monthly-summary-picker-year-btn');
    yearNextBtn.type = 'button';
    yearNextBtn.setAttribute('aria-label', 'Следующий год');
    yearNextBtn.textContent = '+';

    monthPickerHead.append(yearPrevBtn, yearLabel, yearNextBtn);

    const monthPickerGrid = createElement('div', 'meal-monthly-summary-picker-grid');
    monthPicker.append(monthPickerHead, monthPickerGrid);

    sticky.append(topBar, head);
    screen.append(sticky, body, monthPickerBackdrop, monthPicker);
    setupMealMonthlySummaryStickyBorder(sticky, body);

    const openBurnedStub = (dateStr) => {
        state.mealSummarySelectedDate = dateStr;
        state.mealBurnedSummaryDate = dateStr;
        state.mealView = 'burnedSummary';
        renderMealPage();
    };

    function syncMonthButtonLabel() {
        monthBtn.innerHTML = `
            <span>${formatMealSummaryMonthLabel(visibleMonth)}</span>
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M12 15.375q-.2 0-.375-.075t-.325-.225l-4.6-4.6a.93.93 0 0 1-.288-.687q0-.4.288-.688a.94.94 0 0 1 .688-.287q.4 0 .687.287L12 13.025L15.925 9.1a.94.94 0 0 1 .688-.287q.4 0 .687.287t.288.688a.93.93 0 0 1-.288.687l-4.6 4.6q-.15.15-.325.225t-.375.075"/>
            </svg>
        `;
    }

    function formatMealSummaryDifferenceLabel(value) {
        if (!Number.isFinite(value)) return '';
        const rounded = Math.round(value);
        const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
        const absValue = String(Math.abs(rounded));
        return `(${sign}${formatNumberWithSpaces(Math.abs(rounded))} Всего)`;
    }

    function closeMonthPicker() {
        monthPicker.classList.remove('open');
        monthPickerBackdrop.classList.remove('open');
        monthPicker.style.display = 'none';
        monthPickerBackdrop.style.display = 'none';
    }

    function formatMealSummaryDifferenceMarkup(value) {
        if (!Number.isFinite(value)) return '';
        const rounded = Math.round(value);
        const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
        return `
            <span class="meal-monthly-summary-difference">
                <span class="meal-monthly-summary-difference-bracket">(</span>
                <span class="meal-monthly-summary-difference-value">${sign}${Math.abs(rounded)}</span>
                <span class="meal-monthly-summary-difference-label">Всего</span>
                <span class="meal-monthly-summary-difference-bracket">)</span>
            </span>
        `;
    }

    function formatMealSummarySideArrowMarkup(value) {
        if (!Number.isFinite(value)) return '';
        const rounded = Math.round(value);
        const directionClass = rounded < 0
            ? 'meal-monthly-summary-side-arrow--down'
            : rounded > 0
                ? 'meal-monthly-summary-side-arrow--up'
                : 'meal-monthly-summary-side-arrow--flat';
        return `
            <span class="meal-monthly-summary-side-arrow ${directionClass}" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="14" height="14">
                    <path d="M12 4v16m0 0 6-6m-6 6-6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
            </span>
        `;
    }

    function renderMonthPicker() {
        yearLabel.textContent = String(monthPickerYear);
        monthPickerGrid.innerHTML = '';

        MEAL_SUMMARY_MONTH_SHORT_NAMES.forEach((label, monthIndex) => {
            const btn = createElement(
                'button',
                `meal-monthly-summary-picker-month${monthPickerYear === visibleMonth.getFullYear() && monthIndex === visibleMonth.getMonth() ? ' active' : ''}`,
                label
            );
            btn.type = 'button';
            btn.onclick = () => {
                visibleMonth = new Date(monthPickerYear, monthIndex, 1);
                setMealSummaryVisibleMonth(visibleMonth);
                screen.scrollTop = 0;
                syncMonthButtonLabel();
                closeMonthPicker();
                void loadAndRenderMonth();
            };
            monthPickerGrid.append(btn);
        });
    }

    function openMonthPicker() {
        monthPickerYear = visibleMonth.getFullYear();
        renderMonthPicker();
        monthPickerBackdrop.style.display = 'block';
        monthPicker.style.display = 'block';
        requestAnimationFrame(() => {
            monthPickerBackdrop.classList.add('open');
            monthPicker.classList.add('open');
        });
    }

    function buildEatenCardMarkup(entry) {
        if (!entry?.hasFood) {
            return `
                <span class="meal-monthly-summary-card-icon" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M7 2a1 1 0 0 1 1 1v6.28a2.72 2.72 0 0 1-2 2.62V21a1 1 0 1 1-2 0v-9.1a2.72 2.72 0 0 1-2-2.62V3a1 1 0 1 1 2 0v6.5a.5.5 0 0 0 1 0V3a1 1 0 1 1 2 0v6.5a.5.5 0 0 0 1 0V3a1 1 0 0 1 1-1m9 0a1 1 0 0 1 1 1v18a1 1 0 1 1-2 0v-6h-2a2 2 0 0 1-2-2V8a6 6 0 0 1 5-6"/></svg>
                </span>
                <span class="meal-monthly-summary-card-empty">+</span>
            `;
        }

        return `
            <span class="meal-monthly-summary-card-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M7 2a1 1 0 0 1 1 1v6.28a2.72 2.72 0 0 1-2 2.62V21a1 1 0 1 1-2 0v-9.1a2.72 2.72 0 0 1-2-2.62V3a1 1 0 1 1 2 0v6.5a.5.5 0 0 0 1 0V3a1 1 0 1 1 2 0v6.5a.5.5 0 0 0 1 0V3a1 1 0 0 1 1-1m9 0a1 1 0 0 1 1 1v18a1 1 0 1 1-2 0v-6h-2a2 2 0 0 1-2-2V8a6 6 0 0 1 5-6"/></svg>
            </span>
            <span class="meal-monthly-summary-card-main">
                <strong>${formatNumberWithSpaces(entry.eatenCalories || 0)}</strong>
                ${Number.isFinite(entry.eatenPercent) ? `<span>(${entry.eatenPercent}%)</span>` : '<span></span>'}
            </span>
        `;
    }

    function buildBurnedCardMarkup(entry) {
        const burned = Number(entry?.burnedCalories || 0);
        if (!burned) {
            return `
                <span class="meal-monthly-summary-card-icon" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Workout-sport SVG Icon</title><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M16 4.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 0 1 3 0Z"/><path stroke-linecap="round" stroke-linejoin="round" d="m5 12l1.476-2.326c.26-.41.391-.616.562-.783c.17-.167.374-.29.782-.534l.922-.553c.862-.518 1.293-.777 1.77-.802s.93.187 1.839.61l1.695.792c.373.174.56.26.723.383q.174.13.318.295c.135.156.24.34.45.708c.37.647.555.97.816 1.199c.184.16.394.285.62.368c.32.118.68.118 1.398.118H19M11.5 7.5L8 14m0 0l1.447 2.026a2 2 0 0 1-.31 2.667L6.5 21M8 14h3.5m5.5 4l-2.4-3.2A2 2 0 0 0 13 14h-1.5m0 0L15 9"/></g></svg>
                </span>
                <span class="meal-monthly-summary-card-empty">+</span>
            `;
        }

        const burnedRounded = Math.round(burned);
        const eatenRounded = Math.round(Number(entry?.eatenCalories || 0));
        const difference = eatenRounded - burnedRounded;

        return `
            <span class="meal-monthly-summary-card-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Workout-sport SVG Icon</title><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M16 4.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 0 1 3 0Z"/><path stroke-linecap="round" stroke-linejoin="round" d="m5 12l1.476-2.326c.26-.41.391-.616.562-.783c.17-.167.374-.29.782-.534l.922-.553c.862-.518 1.293-.777 1.77-.802s.93.187 1.839.61l1.695.792c.373.174.56.26.723.383q.174.13.318.295c.135.156.24.34.45.708c.37.647.555.97.816 1.199c.184.16.394.285.62.368c.32.118.68.118 1.398.118H19M11.5 7.5L8 14m0 0l1.447 2.026a2 2 0 0 1-.31 2.667L6.5 21M8 14h3.5m5.5 4l-2.4-3.2A2 2 0 0 0 13 14h-1.5m0 0L15 9"/></g></svg>
            </span>
            <span class="meal-monthly-summary-card-main">
                <strong>${formatNumberWithSpaces(burnedRounded)}</strong>
                <span>${formatMealSummaryDifferenceMarkup(difference)}</span>
            </span>
            ${formatMealSummarySideArrowMarkup(difference)}
        `;
    }

    function buildMonthRow(dateStr, dailySummary) {
        const entry = dailySummary[dateStr] || {
            date: dateStr,
            hasFood: false,
            eatenCalories: 0,
            burnedCalories: null,
            goalCalories: 0,
            eatenPercent: null
        };

        const date = parseLocalDate(dateStr);
        const isSelected = dateStr === state.mealSummarySelectedDate;
        const isToday = dateStr === todayStr;

        const row = createElement(
            'div',
            `meal-monthly-summary-row${isSelected ? ' meal-monthly-summary-row--selected' : ''}${isToday ? ' meal-monthly-summary-row--today' : ''}`
        );

        const dateBtn = createElement(
            'button',
            `meal-monthly-summary-date${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}`
        );
        dateBtn.type = 'button';
        dateBtn.innerHTML = `
            <span class="meal-monthly-summary-date-num">${date.getDate()}</span>
            <span class="meal-monthly-summary-date-weekday">${MEAL_SUMMARY_WEEKDAY_SHORT_NAMES[date.getDay()]}</span>
        `;
        dateBtn.onclick = () => openMealMainOnDateFromSummary(dateStr);

        const eatenBtn = createElement(
            'button',
            `meal-monthly-summary-card meal-monthly-summary-card--eaten${isSelected ? ' is-selected' : ''}`
        );
        eatenBtn.type = 'button';
        eatenBtn.innerHTML = buildEatenCardMarkup(entry);
        eatenBtn.onclick = () => openMealMainOnDateFromSummary(dateStr);

        const burnedBtn = createElement(
            'button',
            `meal-monthly-summary-card meal-monthly-summary-card--burned${isSelected ? ' is-selected' : ''}`
        );
        burnedBtn.type = 'button';
        burnedBtn.innerHTML = buildBurnedCardMarkup(entry);
        burnedBtn.onclick = () => openBurnedStub(dateStr);

        row.append(dateBtn, eatenBtn, burnedBtn);
        return row;
    }

    const footerFilterOptions = [
        {
            value: MEAL_SUMMARY_RANGE_FILTERS.MONTH,
            label: 'За месяц',
            icon: '<path fill="currentColor" d="M6.75 2a.75.75 0 0 1 .75.75V4h9V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 21 6.75v11.5A2.75 2.75 0 0 1 18.25 21H5.75A2.75 2.75 0 0 1 3 18.25V6.75A2.75 2.75 0 0 1 5.75 4H6V2.75A.75.75 0 0 1 6.75 2M4.5 9v9.25c0 .69.56 1.25 1.25 1.25h12.5c.69 0 1.25-.56 1.25-1.25V9z"/>'
        },
        {
            value: MEAL_SUMMARY_RANGE_FILTERS.SEVEN_DAYS,
            label: 'За 7 дней',
            icon: '<path fill="currentColor" d="M12 2a10 10 0 1 0 10 10A10.01 10.01 0 0 0 12 2m.75 10.31l3.1 1.79a.75.75 0 1 1-.75 1.3l-3.48-2.01a.75.75 0 0 1-.37-.65V7a.75.75 0 0 1 1.5 0z"/>'
        },
        {
            value: MEAL_SUMMARY_RANGE_FILTERS.FOURTEEN_DAYS,
            label: 'За 14 дней',
            icon: '<path fill="currentColor" d="M7 2a.75.75 0 0 1 .75.75V4h8.5V2.75a.75.75 0 0 1 1.5 0V4h.5A2.75 2.75 0 0 1 21 6.75v11.5A2.75 2.75 0 0 1 18.25 21H5.75A2.75 2.75 0 0 1 3 18.25V6.75A2.75 2.75 0 0 1 5.75 4h.5V2.75A.75.75 0 0 1 7 2m12.5 7H4.5v9.25c0 .69.56 1.25 1.25 1.25h12.5c.69 0 1.25-.56 1.25-1.25zM8.25 11.5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-2.5h-.25a.75.75 0 0 1 0-1.5zm3.5.25h1.5a1.75 1.75 0 0 1 1.75 1.75c0 .53-.24 1.03-.64 1.36l-.79.64h.93a.75.75 0 0 1 0 1.5h-3a.75.75 0 0 1-.47-1.33l2.38-1.95a.28.28 0 0 0 .09-.22.25.25 0 0 0-.25-.25h-1.5a.75.75 0 0 1 0-1.5"/>'
        },
        {
            value: MEAL_SUMMARY_RANGE_FILTERS.CUSTOM,
            label: 'Свой период',
            icon: '<path fill="currentColor" d="M6.75 2a.75.75 0 0 1 .75.75V4h9V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 21 6.75v4.5a.75.75 0 0 1-1.5 0V9h-15v9.25c0 .69.56 1.25 1.25 1.25h5.5a.75.75 0 0 1 0 1.5h-5.5A2.75 2.75 0 0 1 3 18.25V6.75A2.75 2.75 0 0 1 5.75 4H6V2.75A.75.75 0 0 1 6.75 2m11 10.5a.75.75 0 0 1 .75.75V16h2.75a.75.75 0 0 1 0 1.5H18.5v2.75a.75.75 0 0 1-1.5 0V17.5h-2.75a.75.75 0 0 1 0-1.5H17v-2.75a.75.75 0 0 1 .75-.75"/>'
        }
    ];

    function getFooterFilterOption(filter = footerRangeFilter) {
        return footerFilterOptions.find(option => option.value === filter) || footerFilterOptions[0];
    }

    function formatMealSummaryDays(count) {
        const value = Math.max(0, Math.round(Number(count || 0)));
        const mod100 = value % 100;
        const mod10 = value % 10;
        const noun = mod100 >= 11 && mod100 <= 14
            ? 'дней'
            : mod10 === 1
                ? 'день'
                : mod10 >= 2 && mod10 <= 4
                    ? 'дня'
                    : 'дней';
        return `${value} ${noun}`;
    }

    function buildMealSummaryBalanceMarkup(monthStats) {
        const hasBalance = monthStats.totalDifference != null
            && Number.isFinite(Number(monthStats.totalDifference));
        if (!hasBalance) {
            return `
                <div class="meal-monthly-summary-balance meal-monthly-summary-balance--empty">
                    <span class="meal-monthly-summary-balance-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="20" height="20">
                            <path fill="currentColor" d="M11.25 7.75a.75.75 0 0 1 1.5 0v5.5a.75.75 0 0 1-1.5 0zM12 17a1 1 0 1 1 0-2a1 1 0 0 1 0 2m0-15a10 10 0 1 0 0 20a10 10 0 0 0 0-20"/>
                        </svg>
                    </span>
                    <span class="meal-monthly-summary-balance-copy">
                        <strong>Недостаточно данных</strong>
                        <span>Нужны рацион и расход хотя бы за один день</span>
                    </span>
                </div>
            `;
        }

        const difference = Number(monthStats.totalDifference);
        const roundedDifference = Math.round(difference);
        const isDeficit = roundedDifference < 0;
        const isSurplus = roundedDifference > 0;
        const typeClass = isDeficit
            ? 'meal-monthly-summary-balance--deficit'
            : isSurplus
                ? 'meal-monthly-summary-balance--surplus'
                : 'meal-monthly-summary-balance--neutral';
        const title = isDeficit ? 'Дефицит' : isSurplus ? 'Профицит' : 'Баланс';
        const explanation = isDeficit
            ? 'Расход выше рациона'
            : isSurplus
                ? 'Рацион выше расхода'
                : 'Рацион и расход равны';
        const sign = roundedDifference > 0 ? '+' : roundedDifference < 0 ? '−' : '±';
        const averageDifference = Math.round(Number(monthStats.averageDifference || 0));
        const averageSign = averageDifference > 0 ? '+' : averageDifference < 0 ? '−' : '±';
        const arrowPath = isSurplus
            ? 'M12 19V5m0 0L6.5 10.5M12 5l5.5 5.5'
            : isDeficit
                ? 'M12 5v14m0 0l5.5-5.5M12 19l-5.5-5.5'
                : 'M5 12h14';

        return `
            <div class="meal-monthly-summary-balance ${typeClass}">
                <div class="meal-monthly-summary-balance-main">
                    <span class="meal-monthly-summary-balance-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="21" height="21">
                            <path d="${arrowPath}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </span>
                    <span class="meal-monthly-summary-balance-copy">
                        <strong>${title}</strong>
                        <span>${explanation}</span>
                    </span>
                    <span class="meal-monthly-summary-balance-total">
                        <b>${sign}${formatNumberWithSpaces(Math.abs(roundedDifference))}</b>
                        <small>ккал</small>
                    </span>
                </div>
                <div class="meal-monthly-summary-balance-meta">
                    <span>В среднем ${averageSign}${formatNumberWithSpaces(Math.abs(averageDifference))} ккал в день</span>
                    <span>Период: ${formatMealSummaryDays(monthStats.periodDaysCount)}</span>
                </div>
            </div>
        `;
    }

    function renderFooterStats(footer, monthStats) {
        const stats = footer.querySelector('.meal-monthly-summary-footer-stats');
        if (!stats) return;
        stats.innerHTML = `
            <div class="meal-monthly-summary-footer-head">
                <span></span>
                <span>Съедено</span>
                <span>Потрачено</span>
            </div>
            <div class="meal-monthly-summary-footer-row">
                <strong>В среднем</strong>
                <div class="meal-monthly-summary-footer-value">
                    <b>${monthStats.periodDaysCount ? formatNumberWithSpaces(monthStats.averageEaten || 0) : '—'}</b>
                    ${monthStats.periodDaysCount
                        ? Number.isFinite(monthStats.averagePercent)
                            ? `<span>за ${formatMealSummaryDays(monthStats.periodDaysCount)} · ${monthStats.averagePercent}% от цели</span>`
                            : `<span>за ${formatMealSummaryDays(monthStats.periodDaysCount)}</span>`
                        : '<span>нет данных</span>'}
                </div>
                <div class="meal-monthly-summary-footer-value meal-monthly-summary-footer-value--burned">
                    <b>${Number.isFinite(monthStats.averageBurned) ? formatNumberWithSpaces(monthStats.averageBurned) : '—'}</b>
                    <span>${monthStats.periodDaysCount ? `за ${formatMealSummaryDays(monthStats.periodDaysCount)}` : 'нет данных'}</span>
                </div>
            </div>
            <div class="meal-monthly-summary-footer-row">
                <strong>За период</strong>
                <div class="meal-monthly-summary-footer-value meal-monthly-summary-footer-value--burned">
                    <b>${monthStats.periodDaysCount ? formatNumberWithSpaces(monthStats.totalEaten || 0) : '—'}</b>
                    <span>${monthStats.periodDaysCount ? formatMealSummaryDays(monthStats.periodDaysCount) : 'нет данных'}</span>
                </div>
                <div class="meal-monthly-summary-footer-value">
                    <b>${Number.isFinite(monthStats.totalBurned) ? formatNumberWithSpaces(monthStats.totalBurned) : '—'}</b>
                    <span>${monthStats.periodDaysCount ? formatMealSummaryDays(monthStats.periodDaysCount) : 'нет данных'}</span>
                </div>
            </div>
            ${buildMealSummaryBalanceMarkup(monthStats)}
        `;
    }

    function renderFooterRangePrompt(footer) {
        const stats = footer.querySelector('.meal-monthly-summary-footer-stats');
        if (!stats) return;
        stats.innerHTML = `
            <div class="meal-monthly-summary-footer-range-prompt">
                Выберите начало и конец периода
            </div>
        `;
    }

    function getCurrentFooterRange() {
        const anchorDate = getMealSummaryRangeAnchor(
            visibleMonth,
            state.mealSummarySelectedDate,
            todayStr
        );
        const range = getMealSummaryFooterRange({
            filter: footerRangeFilter,
            visibleMonth,
            anchorDate,
            customStart: footerCustomRange.start,
            customEnd: footerCustomRange.end
        });
        if (
            range
            && footerRangeFilter === MEAL_SUMMARY_RANGE_FILTERS.MONTH
            && range.start <= todayStr
            && todayStr < range.end
        ) {
            return { ...range, end: todayStr };
        }
        return range;
    }

    async function refreshFooterStats(footer, visibleMonthSummary) {
        const range = getCurrentFooterRange();
        const requestToken = Number(footer.dataset.rangeRequestToken || 0) + 1;
        footer.dataset.rangeRequestToken = String(requestToken);
        if (!range) {
            footer.classList.remove('is-loading');
            renderFooterRangePrompt(footer);
            return;
        }

        footer.classList.add('is-loading');
        const visibleMonthKey = getMealSummaryMonthKey(visibleMonth);
        try {
            const monthSummaries = await Promise.all(
                getMealSummaryRangeMonthKeys(range.start, range.end).map(async (monthKey) => {
                    if (monthKey === visibleMonthKey) return visibleMonthSummary;
                    const monthDate = parseMealSummaryMonthKey(monthKey);
                    return monthDate ? getMonthMealsDailySummary(monthDate) : {};
                })
            );
            if (
                !footer.isConnected
                || Number(footer.dataset.rangeRequestToken || 0) !== requestToken
            ) {
                return;
            }

            const combinedSummary = Object.assign({}, ...monthSummaries);
            const stats = calculateMealMonthStats(
                getMealSummaryRangeDates(range.start, range.end),
                combinedSummary
            );
            renderFooterStats(footer, stats);
        } catch (error) {
            console.warn('meal summary footer range load failed', error?.code || error);
            if (
                footer.isConnected
                && Number(footer.dataset.rangeRequestToken || 0) === requestToken
            ) {
                const stats = footer.querySelector('.meal-monthly-summary-footer-stats');
                if (stats) {
                    stats.innerHTML = '<div class="meal-monthly-summary-footer-range-prompt meal-monthly-summary-footer-range-prompt--error">Не удалось загрузить выбранный период</div>';
                }
            }
        } finally {
            if (
                footer.isConnected
                && Number(footer.dataset.rangeRequestToken || 0) === requestToken
            ) {
                footer.classList.remove('is-loading');
            }
        }
    }

    function closeRangePicker() {
        if (!rangePickerOverlay) return;
        const overlay = rangePickerOverlay;
        rangePickerOverlay = null;
        overlay.classList.remove('open');
        window.setTimeout(() => overlay.remove(), 180);
    }

    function openFooterRangePicker(onComplete) {
        closeMonthPicker();
        closeRangePicker();

        let calendarMonth = getMonthStart(parseLocalDate(
            footerCustomRange.end
            || footerCustomRange.start
            || getMealSummaryRangeAnchor(visibleMonth, state.mealSummarySelectedDate, todayStr)
        ));
        let draftStart = '';
        let draftEnd = '';

        const overlay = createElement('div', 'meal-summary-range-picker-overlay');
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Выбор периода');
        const panel = createElement('div', 'meal-summary-range-picker');
        const panelHead = createElement('div', 'meal-summary-range-picker-head');
        const titleWrap = createElement('div', 'meal-summary-range-picker-heading');
        const title = createElement('strong', '', 'Выберите период');
        const instruction = createElement('span', '', 'Сначала выберите дату начала');
        titleWrap.append(title, instruction);
        const closeBtn = createElement('button', 'meal-summary-range-picker-close');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'Закрыть');
        closeBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path fill="currentColor" d="M6.7 5.64a.75.75 0 0 0-1.06 1.06L10.94 12l-5.3 5.3a.75.75 0 1 0 1.06 1.06l5.3-5.3l5.3 5.3a.75.75 0 1 0 1.06-1.06l-5.3-5.3l5.3-5.3a.75.75 0 1 0-1.06-1.06l-5.3 5.3z"/>
            </svg>
        `;
        panelHead.append(titleWrap, closeBtn);

        const monthNav = createElement('div', 'meal-summary-range-picker-month-nav');
        const previousMonthBtn = createElement('button', 'meal-summary-range-picker-nav-btn');
        previousMonthBtn.type = 'button';
        previousMonthBtn.setAttribute('aria-label', 'Предыдущий месяц');
        previousMonthBtn.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="currentColor" d="M14.7 5.7a1 1 0 0 1 0 1.4L9.8 12l4.9 4.9a1 1 0 1 1-1.4 1.4l-5.6-5.6a1 1 0 0 1 0-1.4l5.6-5.6a1 1 0 0 1 1.4 0"/></svg>';
        const monthLabel = createElement('strong', 'meal-summary-range-picker-month-label');
        const nextMonthBtn = createElement('button', 'meal-summary-range-picker-nav-btn');
        nextMonthBtn.type = 'button';
        nextMonthBtn.setAttribute('aria-label', 'Следующий месяц');
        nextMonthBtn.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="currentColor" d="M9.3 18.3a1 1 0 0 1 0-1.4l4.9-4.9l-4.9-4.9a1 1 0 1 1 1.4-1.4l5.6 5.6a1 1 0 0 1 0 1.4l-5.6 5.6a1 1 0 0 1-1.4 0"/></svg>';
        monthNav.append(previousMonthBtn, monthLabel, nextMonthBtn);

        const weekdays = createElement('div', 'meal-summary-range-picker-weekdays');
        ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].forEach(day => {
            weekdays.append(createElement('span', '', day));
        });
        const calendarGrid = createElement('div', 'meal-summary-range-picker-grid');
        panel.append(panelHead, monthNav, weekdays, calendarGrid);
        overlay.append(panel);
        screen.append(overlay);
        rangePickerOverlay = overlay;

        const renderCalendar = () => {
            monthLabel.textContent = formatMealSummaryMonthLabel(calendarMonth);
            calendarGrid.innerHTML = '';
            const firstDayOffset = (new Date(
                calendarMonth.getFullYear(),
                calendarMonth.getMonth(),
                1
            ).getDay() + 6) % 7;
            for (let index = 0; index < firstDayOffset; index += 1) {
                calendarGrid.append(createElement('span', 'meal-summary-range-picker-day-spacer'));
            }

            getMealSummaryMonthDays(calendarMonth).forEach(dateStr => {
                const date = parseLocalDate(dateStr);
                const dayBtn = createElement('button', 'meal-summary-range-picker-day', String(date.getDate()));
                dayBtn.type = 'button';
                dayBtn.setAttribute('aria-label', dateStr);
                if (dateStr === todayStr) dayBtn.classList.add('is-today');
                if (dateStr === draftStart) dayBtn.classList.add('is-start');
                if (dateStr === draftEnd) dayBtn.classList.add('is-end');
                if (draftStart && draftEnd && dateStr > draftStart && dateStr < draftEnd) {
                    dayBtn.classList.add('is-in-range');
                }
                dayBtn.onclick = () => {
                    if (!draftStart || draftEnd) {
                        draftStart = dateStr;
                        draftEnd = '';
                        instruction.textContent = 'Теперь выберите дату окончания';
                        renderCalendar();
                        return;
                    }

                    const normalizedRange = getMealSummaryFooterRange({
                        filter: MEAL_SUMMARY_RANGE_FILTERS.CUSTOM,
                        visibleMonth,
                        customStart: draftStart,
                        customEnd: dateStr
                    });
                    draftStart = normalizedRange.start;
                    draftEnd = normalizedRange.end;
                    footerCustomRange = { start: draftStart, end: draftEnd };
                    instruction.textContent = formatMealSummaryRangeLabel(draftStart, draftEnd);
                    renderCalendar();
                    window.setTimeout(() => {
                        closeRangePicker();
                        onComplete();
                    }, 140);
                };
                calendarGrid.append(dayBtn);
            });
        };

        closeBtn.onclick = closeRangePicker;
        overlay.onclick = (event) => {
            if (event.target === overlay) closeRangePicker();
        };
        previousMonthBtn.onclick = () => {
            calendarMonth = addMonths(calendarMonth, -1);
            renderCalendar();
        };
        nextMonthBtn.onclick = () => {
            calendarMonth = addMonths(calendarMonth, 1);
            renderCalendar();
        };
        renderCalendar();
        requestAnimationFrame(() => overlay.classList.add('open'));
    }

    function buildMonthFooter(dailySummary) {
        const monthStats = getMonthMealsDailySummaryStats(visibleMonth, dailySummary, todayStr);
        const footer = createElement('div', 'meal-monthly-summary-footer');
        activeSummaryFooter = footer;
        activeVisibleMonthSummary = dailySummary;
        footer.innerHTML = `
            <div class="meal-monthly-summary-footer-toolbar">
                <button class="meal-monthly-summary-footer-title" type="button" aria-haspopup="listbox" aria-expanded="false">
                    <span class="meal-monthly-summary-footer-title-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="17" height="17">${getFooterFilterOption().icon}</svg>
                    </span>
                    <span class="meal-monthly-summary-footer-title-label">${getFooterFilterOption().label}</span>
                    <svg class="meal-monthly-summary-footer-title-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                        <path fill="currentColor" d="m7.4 8.6l4.6 4.6l4.6-4.6L18 10l-6 6l-6-6z"/>
                    </svg>
                </button>
                <button class="meal-monthly-summary-footer-range-btn" type="button">
                    <span class="meal-monthly-summary-footer-range-label">${formatMealSummaryRangeLabel(footerCustomRange.start, footerCustomRange.end)}</span>
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                        <path fill="currentColor" d="M6.75 2a.75.75 0 0 1 .75.75V4h9V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 21 6.75v11.5A2.75 2.75 0 0 1 18.25 21H5.75A2.75 2.75 0 0 1 3 18.25V6.75A2.75 2.75 0 0 1 5.75 4H6V2.75A.75.75 0 0 1 6.75 2M4.5 9v9.25c0 .69.56 1.25 1.25 1.25h12.5c.69 0 1.25-.56 1.25-1.25V9z"/>
                    </svg>
                </button>
            </div>
            <button class="meal-monthly-summary-footer-filter-backdrop" type="button" aria-label="Закрыть фильтр"></button>
            <div class="meal-monthly-summary-footer-filter-menu" role="listbox">
                ${footerFilterOptions.map(option => `
                    <button class="meal-monthly-summary-footer-filter-option${option.value === footerRangeFilter ? ' is-selected' : ''}" type="button" role="option" aria-selected="${option.value === footerRangeFilter}" data-filter="${option.value}">
                        <span class="meal-monthly-summary-footer-filter-option-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="18" height="18">${option.icon}</svg>
                        </span>
                        <span>${option.label}</span>
                        <svg class="meal-monthly-summary-footer-filter-option-check" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                            <path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m5 12l4 4L19 6"/>
                        </svg>
                    </button>
                `).join('')}
            </div>
            <div class="meal-monthly-summary-footer-stats"></div>
        `;

        const filterBtn = footer.querySelector('.meal-monthly-summary-footer-title');
        const filterMenu = footer.querySelector('.meal-monthly-summary-footer-filter-menu');
        const filterBackdrop = footer.querySelector('.meal-monthly-summary-footer-filter-backdrop');
        const rangeBtn = footer.querySelector('.meal-monthly-summary-footer-range-btn');

        const closeFilterMenu = () => {
            footer.classList.remove('is-filter-open');
            filterBtn.setAttribute('aria-expanded', 'false');
        };
        const syncFooterControls = () => {
            const selectedOption = getFooterFilterOption();
            footer.querySelector('.meal-monthly-summary-footer-title-icon svg').innerHTML = selectedOption.icon;
            footer.querySelector('.meal-monthly-summary-footer-title-label').textContent = selectedOption.label;
            rangeBtn.classList.toggle('is-visible', footerRangeFilter === MEAL_SUMMARY_RANGE_FILTERS.CUSTOM);
            footer.querySelector('.meal-monthly-summary-footer-range-label').textContent = formatMealSummaryRangeLabel(
                footerCustomRange.start,
                footerCustomRange.end
            );
            filterMenu.querySelectorAll('.meal-monthly-summary-footer-filter-option').forEach(optionBtn => {
                const isSelected = optionBtn.dataset.filter === footerRangeFilter;
                optionBtn.classList.toggle('is-selected', isSelected);
                optionBtn.setAttribute('aria-selected', String(isSelected));
            });
        };

        filterBtn.onclick = () => {
            const shouldOpen = !footer.classList.contains('is-filter-open');
            closeMonthPicker();
            footer.classList.toggle('is-filter-open', shouldOpen);
            filterBtn.setAttribute('aria-expanded', String(shouldOpen));
        };
        filterBackdrop.onclick = closeFilterMenu;
        filterMenu.querySelectorAll('.meal-monthly-summary-footer-filter-option').forEach(optionBtn => {
            optionBtn.onclick = () => {
                footerRangeFilter = optionBtn.dataset.filter;
                closeFilterMenu();
                syncFooterControls();
                void refreshFooterStats(footer, dailySummary);
            };
        });
        rangeBtn.onclick = () => {
            openFooterRangePicker(() => {
                syncFooterControls();
                void refreshFooterStats(footer, dailySummary);
            });
        };

        syncFooterControls();
        renderFooterStats(footer, monthStats);
        if (footerRangeFilter !== MEAL_SUMMARY_RANGE_FILTERS.MONTH) {
            void refreshFooterStats(footer, dailySummary);
        }
        return footer;
    }

    function renderLoadingState() {
        body.innerHTML = `
            <div class="meal-monthly-summary-loading">
                <div class="meal-monthly-summary-loading-card"></div>
                <div class="meal-monthly-summary-loading-card"></div>
                <div class="meal-monthly-summary-loading-card"></div>
                <div class="meal-monthly-summary-loading-card"></div>
            </div>
        `;
    }

    /** После возврата ставит выбранный день по центру; у краёв месяца scroll естественно ограничивается. */
    function scrollSummaryViewportToSelectedCentered() {
        const selectedDate = parseLocalDate(state.mealSummarySelectedDate || todayStr);
        const isSelectedMonth = selectedDate.getFullYear() === visibleMonth.getFullYear()
            && selectedDate.getMonth() === visibleMonth.getMonth();
        if (!isSelectedMonth) return;
        const row = body.querySelector('.meal-monthly-summary-row--selected');
        if (!row || !screen.isConnected) return;
        void screen.offsetHeight;
        const scrRect = screen.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const delta = rowRect.top + rowRect.height / 2 - (scrRect.top + scrRect.height / 2);
        screen.scrollTop += delta;
    }

    function renderMonthContent(dailySummary) {
        body.innerHTML = '';

        const list = createElement('div', 'meal-monthly-summary-list');
        getMealSummaryMonthDays(visibleMonth).forEach(dateStr => {
            list.append(buildMonthRow(dateStr, dailySummary));
        });

        body.append(list, buildMonthFooter(dailySummary));
        scrollSummaryViewportToSelectedCentered();
    }

    function getMonthContentSignature(monthDate, dailySummary = {}) {
        return JSON.stringify({
            month: getMealSummaryMonthKey(monthDate),
            days: getMealSummaryMonthDays(monthDate).map((dateStr) => {
                const entry = dailySummary[dateStr] || null;
                return entry
                    ? [
                        dateStr,
                        entry.hasFood === true,
                        Math.round(Number(entry.eatenCalories || 0)),
                        Math.round(Number(entry.burnedCalories || 0)),
                        Number.isFinite(entry.eatenPercent) ? Math.round(entry.eatenPercent) : null
                    ]
                    : [dateStr, false, 0, 0, null];
            })
        });
    }

    function getInstantMonthDailySummary(monthDate) {
        const cycleId = state.selectedCycleId;
        if (!cycleId) return null;
        const cachedHealthMap = getPersistedAppleHealthMonthMap(monthDate);

        if (monthMealsDailySummaryCycleId === cycleId) {
            const cached = monthMealsDailySummaryCache[getMonthMealsDailySummaryCacheKey(monthDate)];
            if (cached) return mergeAppleHealthIntoMonthSummary(monthDate, cached, cachedHealthMap);
        }

        return getMealMonthDailySummaryFromLocalIndex(monthDate, null, cachedHealthMap, { cycleId });
    }

    function renderInstantMonthIfAvailable(monthDate) {
        const instantSummary = getInstantMonthDailySummary(monthDate);
        if (!instantSummary) return false;

        const nextSignature = getMonthContentSignature(monthDate, instantSummary);
        if (nextSignature === renderedMonthContentSignature) return true;

        renderedMonthContentSignature = nextSignature;
        renderMonthContent(instantSummary);
        return true;
    }

    async function loadAndRenderMonth(options = {}) {
        const currentToken = ++renderToken;
        const showLoading = options.showLoading !== false;
        syncMonthButtonLabel();
        const hasInstantContent = showLoading ? renderInstantMonthIfAvailable(visibleMonth) : false;

        if (showLoading && !hasInstantContent) {
            renderLoadingState();
        }

        try {
            const dailySummary = await getMonthMealsDailySummary(visibleMonth);
            if (currentToken !== renderToken || !screen.isConnected) return;
            const nextSignature = getMonthContentSignature(visibleMonth, dailySummary);
            if (nextSignature === renderedMonthContentSignature) return;
            renderedMonthContentSignature = nextSignature;
            renderMonthContent(dailySummary);
        } catch (error) {
            console.error('meal monthly summary load failed', error);
            if (currentToken !== renderToken || !screen.isConnected) return;
            if (hasInstantContent) return;
            body.innerHTML = '<div class="meal-monthly-summary-error">Не удалось загрузить сводку</div>';
        }
    }

    function shiftMonth(delta) {
        visibleMonth = addMonths(visibleMonth, delta);
        setMealSummaryVisibleMonth(visibleMonth);
        screen.scrollTop = 0;
        closeRangePicker();
        closeMonthPicker();
        syncMonthButtonLabel();
        void loadAndRenderMonth();
    }

    prevBtn.onclick = () => shiftMonth(-1);
    nextBtn.onclick = () => shiftMonth(1);
    monthBtn.onclick = () => {
        if (monthPicker.classList.contains('open')) {
            closeMonthPicker();
            return;
        }
        openMonthPicker();
    };
    monthPickerBackdrop.onclick = closeMonthPicker;
    yearPrevBtn.onclick = () => {
        monthPickerYear -= 1;
        renderMonthPicker();
    };
    yearNextBtn.onclick = () => {
        monthPickerYear += 1;
        renderMonthPicker();
    };

    function handleMealMonthIndexUpdated(event) {
        const detail = event?.detail || {};
        if (String(detail.cycleId || '') !== String(state.selectedCycleId || '')) return;
        const detailMonthKey = String(detail.monthKey || '');
        const visibleMonthKey = getMealSummaryMonthKey(visibleMonth);
        const activeRange = getCurrentFooterRange();
        const rangeMonthKeys = activeRange
            ? getMealSummaryRangeMonthKeys(activeRange.start, activeRange.end)
            : [];
        if (detailMonthKey !== visibleMonthKey && !rangeMonthKeys.includes(detailMonthKey)) return;
        if (monthIndexRefreshTimer) {
            window.clearTimeout(monthIndexRefreshTimer);
        }
        monthIndexRefreshTimer = window.setTimeout(() => {
            monthIndexRefreshTimer = 0;
            if (detailMonthKey === visibleMonthKey) {
                void loadAndRenderMonth({ showLoading: false });
                return;
            }
            if (activeSummaryFooter?.isConnected && activeVisibleMonthSummary) {
                void refreshFooterStats(activeSummaryFooter, activeVisibleMonthSummary);
            }
        }, 80);
    }

    attachMealOverlayTopbarMode(screen);
    document.addEventListener(MEAL_MONTH_INDEX_UPDATED_EVENT, handleMealMonthIndexUpdated);

    screen._mealOverlayCleanup = () => {
        document.removeEventListener(MEAL_MONTH_INDEX_UPDATED_EVENT, handleMealMonthIndexUpdated);
        if (monthIndexRefreshTimer) {
            window.clearTimeout(monthIndexRefreshTimer);
            monthIndexRefreshTimer = 0;
        }
        closeRangePicker();
        closeMonthPicker();
        cleanupSticky?.();
    };

    openMealOverlay(screen);
    cleanupSticky = () => {
        if (typeof sticky._cleanupMonthlySummaryStickyBorder === 'function') {
            sticky._cleanupMonthlySummaryStickyBorder();
            sticky._cleanupMonthlySummaryStickyBorder = null;
        }
    };
    syncMonthButtonLabel();
    void loadAndRenderMonth();
}

function formatAppleHealthUpdatedAt(value) {
    if (!value) return '—';
    try {
        const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
        if (Number.isNaN(date.getTime())) return '—';
        return new Intl.DateTimeFormat('ru-RU', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    } catch (_) {
        return '—';
    }
}

async function getMealEatenCaloriesForDate(dateStr) {
    const foodsMap = await getFoodsMap();
    const localMealsDoc =
        state.selectedDate === dateStr &&
        mealsDataLoadedDate === state.selectedDate &&
        state.mealsData
            ? state.mealsData
            : null;

    if (localMealsDoc) {
        return Math.round(Number(calcMealsTotalsFast(localMealsDoc, foodsMap).total.cal || 0));
    }

    const cycleRef = getCycleDocRef();
    if (!cycleRef) return 0;
    const snap = await getMealDocCacheFirst(doc(cycleRef, 'meals', dateStr));
    if (!snap.exists()) return 0;
    return Math.round(Number(calcMealsTotalsFast(snap.data(), foodsMap).total.cal || 0));
}

function getCachedMealEatenCaloriesForDate(dateStr) {
    const normalizedDate = String(dateStr || '').trim();
    if (!normalizedDate) return 0;

    const monthDate = getMonthStart(parseLocalDate(normalizedDate));
    const summaryCacheKey = getMonthMealsDailySummaryCacheKey(monthDate);
    const cachedSummaryEntry = monthMealsDailySummaryCache?.[summaryCacheKey]?.[normalizedDate];
    if (cachedSummaryEntry && Number.isFinite(Number(cachedSummaryEntry.eatenCalories))) {
        return Math.round(Number(cachedSummaryEntry.eatenCalories));
    }

    const monthKey = getMealSummaryMonthKey(monthDate);
    const monthIndex = readMealMonthIndexCache(monthKey, state.selectedCycleId);
    const indexEntry = monthIndex?.days?.[normalizedDate];
    if (indexEntry && Number.isFinite(Number(indexEntry.eatenCalories))) {
        return Math.round(Number(indexEntry.eatenCalories));
    }

    if (
        state.selectedDate === normalizedDate
        && mealsDataLoadedDate === normalizedDate
        && state.mealsData
        && foodsMapCache
    ) {
        return Math.round(Number(calcMealsTotalsFast(state.mealsData, foodsMapCache).total.cal || 0));
    }

    const cachedDay = readMealDaySnapshotCache(normalizedDate, state.selectedCycleId);
    if (cachedDay.hit && foodsMapCache) {
        return Math.round(Number(calcMealsTotalsFast(cachedDay.data || {}, foodsMapCache).total.cal || 0));
    }

    return 0;
}

function renderMealBurnedSummaryStubPage() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    let dateStr = state.mealBurnedSummaryDate || state.mealSummarySelectedDate || formatLocalDate(new Date());
    const todayStr = formatLocalDate(new Date());
    state.mealBurnedSummaryDate = dateStr;
    state.mealSummarySelectedDate = dateStr;
    const screen = createElement('div', 'meal-burned-summary-stub-screen meal-apple-health-screen');
    const sticky = createElement('div', 'meal-monthly-summary-sticky meal-burned-summary-sticky');
    const subtitle = createElement(
        'div',
        'meal-overlay-inline-center-title meal-burned-summary-stub-date',
        formatMealSummaryStubDateLabel(dateStr)
    );
    const actionRow = createElement('div', 'meal-apple-health-action-row');
    const syncBtn = createElement('button', 'btn btn-primary meal-apple-health-sync-btn', 'Получить данные Apple Health');
    syncBtn.type = 'button';
    const manualEntryIconMarkup = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <title>Edit-settings-24-filled SVG Icon</title>
            <path fill="currentColor" d="M15.891 3.048a3.578 3.578 0 1 1 5.061 5.06l-.892.893L15 3.94zM13.94 5.001L3.94 15a3.1 3.1 0 0 0-.825 1.476L2.02 21.078a.75.75 0 0 0 .904.903l4.601-1.096a3.1 3.1 0 0 0 1.477-.825l1.151-1.151a6.5 6.5 0 0 1 7.754-7.755L19 10.06zm-.662 8.975a2 2 0 0 1-1.441 2.497l-.584.144a5.7 5.7 0 0 0 .006 1.807l.54.13a2 2 0 0 1 1.45 2.51l-.187.632c.44.386.94.699 1.485.922l.493-.52a2 2 0 0 1 2.899.001l.499.525a5.3 5.3 0 0 0 1.482-.913l-.198-.686a2 2 0 0 1 1.442-2.496l.583-.144a5.7 5.7 0 0 0-.006-1.808l-.54-.13a2 2 0 0 1-1.449-2.51l.186-.63a5.3 5.3 0 0 0-1.484-.923l-.493.519a2 2 0 0 1-2.9 0l-.498-.525c-.544.22-1.044.53-1.483.912zm3.222 5.025c-.8 0-1.45-.672-1.45-1.5c0-.829.65-1.5 1.45-1.5s1.45.671 1.45 1.5c0 .828-.65 1.5-1.45 1.5"></path>
        </svg>
    `;
    const manualEntryBtn = createMealOverlayTopbarActionButton({
        html: manualEntryIconMarkup,
        label: 'Добавить данные вручную',
        icon: true
    });
    manualEntryBtn.classList.add('meal-apple-health-manual-top-btn');
    const notice = createElement('div', 'meal-apple-health-notice');
    const iosHint = createElement(
        'div',
        'meal-apple-health-hint',
        'Запуск команды доступен на iPhone или iPad через приложение Команды.'
    );
    const weekRow = createElement('div', 'week-row meal-apple-health-week-row');
    const content = createElement('div', 'meal-apple-health-content');
    const watchCard = createElement('div', 'meal-burned-summary-stub-card meal-apple-health-watch-card');
    const swipeViewport = createElement('div', 'meal-apple-health-swipe-viewport');
    const swipeTrack = createElement('div', 'meal-apple-health-swipe-track');
    const previousDayPage = createElement('div', 'meal-apple-health-swipe-page meal-apple-health-swipe-page--previous');
    const currentDayPage = createElement('div', 'meal-apple-health-swipe-page meal-apple-health-swipe-page--current');
    const nextDayPage = createElement('div', 'meal-apple-health-swipe-page meal-apple-health-swipe-page--next');
    const currentDayBody = createElement('div', 'meal-apple-health-swipe-page-body');

    const handleBack = () => {
        state.mealBurnedSummaryDate = dateStr;
        state.mealSummarySelectedDate = dateStr;
        setMealSummaryVisibleMonth(getMonthStart(parseLocalDate(dateStr)));
        state.mealView = 'monthSummary';
        renderMealPage();
    };

    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        centerContent: subtitle,
        actions: [manualEntryBtn]
    });
    topBar.classList.add('meal-search-topbar--product-search-page', 'meal-burned-summary-topbar');
    sticky.append(topBar);

    actionRow.append(syncBtn);
    currentDayBody.append(notice, iosHint, content);
    currentDayPage.append(currentDayBody);
    swipeTrack.append(previousDayPage, currentDayPage, nextDayPage);
    swipeTrack.style.transform = 'translate3d(-100%, 0, 0)';
    swipeViewport.append(swipeTrack);
    screen.append(sticky, weekRow, actionRow, swipeViewport);

    const getActivePendingSync = (targetDate = dateStr) => {
        const pendingSync = state.appleHealthSyncReturn;
        return pendingSync
            && pendingSync.target === 'mealBurned'
            && (!pendingSync.date || pendingSync.date === targetDate)
            && !pendingSync._mealBurnedLoaded
            && !pendingSync._superseded
                ? pendingSync
                : null;
    };
    let dailyHealthLoadPromise = null;
    let dailyHealthLoadDate = '';
    let lastHealthCardSignature = '';
    let latestHealthDaily = getCachedMealHealthDailyForDate(dateStr)
        || readPersistedAppleHealthDaily(dateStr)
        || null;
    let latestEatenKcal = getCachedMealEatenCaloriesForDate(dateStr);
    let manualEditMode = false;
    let manualSaveInFlight = false;
    let manualDraft = null;
    let manualSupersededImport = null;
    let healthWeekLoadToken = 0;
    let contentTransitionTimer = 0;
    let swipeAnimationTimer = 0;
    let swipeHeightFrame = 0;
    let swipeWeekSettleFrame = 0;
    const prefetchedDayDetails = new Map();
    const healthRefreshGuard = createAppleHealthRefreshGuard();
    const healthSwipeResizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => scheduleHealthSwipeViewportHeightSync())
        : null;

    function syncHealthSwipeViewportHeight() {
        swipeHeightFrame = 0;
        if (!swipeViewport.isConnected) return;
        const nextHeight = Math.ceil(currentDayBody.scrollHeight || currentDayBody.offsetHeight || 0);
        if (nextHeight <= 0) return;
        const currentHeight = Number.parseFloat(swipeViewport.style.height || '0');
        if (!Number.isFinite(currentHeight) || Math.abs(currentHeight - nextHeight) > 0.5) {
            swipeViewport.style.height = `${nextHeight}px`;
        }
    }

    function scheduleHealthSwipeViewportHeightSync() {
        if (swipeHeightFrame) cancelAnimationFrame(swipeHeightFrame);
        swipeHeightFrame = requestAnimationFrame(syncHealthSwipeViewportHeight);
    }

    healthSwipeResizeObserver?.observe(currentDayBody);

    if (!isAppleShortcutsLaunchSupported()) {
        iosHint.style.display = '';
    } else {
        iosHint.style.display = 'none';
    }

    function formatNumber(value, maximumFractionDigits = 0) {
        if (!Number.isFinite(Number(value))) return '—';
        return new Intl.NumberFormat('ru-RU', {
            minimumFractionDigits: 0,
            maximumFractionDigits
        }).format(Number(value));
    }

    function setNotice(kind, text) {
        if (!text) {
            notice.style.display = 'none';
            notice.textContent = '';
            notice.className = 'meal-apple-health-notice';
            return;
        }
        notice.style.display = '';
        notice.textContent = text;
        notice.className = `meal-apple-health-notice ${kind ? `meal-apple-health-notice--${kind}` : ''}`.trim();
    }

    function shiftHealthSummaryDate(sourceDate, dayDelta) {
        const nextDate = parseLocalDate(sourceDate);
        nextDate.setDate(nextDate.getDate() + dayDelta);
        return formatLocalDate(nextDate);
    }

    function hasAppleHealthDayData(healthDaily) {
        return Boolean(healthDaily && typeof healthDaily === 'object');
    }

    function requestHealthDay(targetDate, { force = false } = {}) {
        const cachedRequest = prefetchedDayDetails.get(`health:${targetDate}`);
        if (!force && cachedRequest) return cachedRequest;

        const request = getAppleHealthDailyForDate(targetDate).catch((error) => {
            console.warn('apple health day prefetch failed', targetDate, error?.code || error);
            return getCachedMealHealthDailyForDate(targetDate)
                || readPersistedAppleHealthDaily(targetDate)
                || null;
        });
        prefetchedDayDetails.set(`health:${targetDate}`, request);
        return request;
    }

    function requestEatenDay(targetDate, { force = false } = {}) {
        const cacheKey = `eaten:${targetDate}`;
        const cachedRequest = prefetchedDayDetails.get(cacheKey);
        if (!force && cachedRequest) return cachedRequest;

        const request = getMealEatenCaloriesForDate(targetDate)
            .then((value) => Math.round(Number(value || 0)))
            .catch((error) => {
                console.warn('meal day calories prefetch failed', targetDate, error?.code || error);
                return getCachedMealEatenCaloriesForDate(targetDate);
            });
        prefetchedDayDetails.set(cacheKey, request);
        return request;
    }

    function applyHealthWeekPresence(weekDates, healthByDate = {}) {
        const currentWeekKey = getWeekDates(dateStr).join('|');
        if (weekDates.join('|') !== currentWeekKey) return;

        weekRow.querySelectorAll('.week-day-item').forEach((item) => {
            const itemDate = item.dataset.date;
            if (!itemDate || !(itemDate in healthByDate)) return;
            const hasData = hasAppleHealthDayData(healthByDate[itemDate]);
            item.classList.toggle('has-food', hasData);
            item.classList.toggle('has-data', hasData);
        });
    }

    function refreshHealthWeekPresence(weekDates) {
        const requestToken = ++healthWeekLoadToken;
        void Promise.all(weekDates.map(async (itemDate) => [
            itemDate,
            await requestHealthDay(itemDate)
        ])).then((entries) => {
            if (requestToken !== healthWeekLoadToken || !screen.isConnected) return;
            applyHealthWeekPresence(weekDates, Object.fromEntries(entries));
        });
    }

    function renderHealthWeekRow() {
        const weekDates = getWeekDates(dateStr);
        const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
        const immediatePresence = {};
        weekRow.replaceChildren();

        weekDates.forEach((itemDate, index) => {
            const cachedHealth = getCachedMealHealthDailyForDate(itemDate)
                || readPersistedAppleHealthDaily(itemDate)
                || null;
            immediatePresence[itemDate] = cachedHealth;

            const item = createElement('button', 'week-day-item');
            item.type = 'button';
            item.dataset.date = itemDate;
            item.setAttribute('aria-label', formatMealSummaryStubDateLabel(itemDate));

            const circle = createElement('div', 'week-day-circle');
            const check = createElement('div', 'week-day-check');
            check.innerHTML = WEEK_DAY_CHECK_MARKUP;
            circle.append(check);
            item.append(circle, createElement('div', 'week-day-name', dayNames[index]));

            if (itemDate === dateStr) item.classList.add('active');
            if (itemDate === todayStr) item.classList.add('today');
            if (hasAppleHealthDayData(cachedHealth)) item.classList.add('has-food', 'has-data');
            item.onclick = () => {
                const direction = itemDate > dateStr ? 1 : -1;
                switchHealthSummaryDate(itemDate, direction);
            };
            weekRow.append(item);
        });

        applyHealthWeekPresence(weekDates, immediatePresence);
        refreshHealthWeekPresence(weekDates);
    }

    function animateHealthContentEntry(direction) {
        if (contentTransitionTimer) window.clearTimeout(contentTransitionTimer);
        content.classList.remove(
            'meal-apple-health-content--enter-next',
            'meal-apple-health-content--enter-prev',
            'meal-apple-health-content--enter-active'
        );
        content.classList.add(direction >= 0
            ? 'meal-apple-health-content--enter-next'
            : 'meal-apple-health-content--enter-prev');
        void content.offsetWidth;
        requestAnimationFrame(() => content.classList.add('meal-apple-health-content--enter-active'));
        contentTransitionTimer = window.setTimeout(() => {
            content.classList.remove(
                'meal-apple-health-content--enter-next',
                'meal-apple-health-content--enter-prev',
                'meal-apple-health-content--enter-active'
            );
            contentTransitionTimer = 0;
        }, 190);
    }

    function renderHealthSwipeLoading(targetContent) {
        targetContent.innerHTML = `
            <div class="meal-apple-health-loading">
                <div class="meal-apple-health-loading-card"></div>
                <div class="meal-apple-health-loading-card meal-apple-health-loading-card--small"></div>
            </div>
        `;
    }

    function renderHealthSwipeEmpty(targetContent) {
        const card = createElement('div', 'meal-burned-summary-stub-card meal-apple-health-watch-card');
        card.innerHTML = `
            <div class="meal-burned-summary-stub-icon meal-apple-health-watch-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M7 2.75A2.75 2.75 0 0 1 9.75 0h4.5A2.75 2.75 0 0 1 17 2.75v1.32A3.75 3.75 0 0 1 20.75 7.8v8.4A3.75 3.75 0 0 1 17 19.93v1.32A2.75 2.75 0 0 1 14.25 24h-4.5A2.75 2.75 0 0 1 7 21.25v-1.32a3.75 3.75 0 0 1-3.75-3.73V7.8A3.75 3.75 0 0 1 7 4.07zM8.5 4h7V2.75c0-.69-.56-1.25-1.25-1.25h-4.5c-.69 0-1.25.56-1.25 1.25zm7 16h-7v1.25c0 .69.56 1.25 1.25 1.25h4.5c.69 0 1.25-.56 1.25-1.25zm-8.5-1.57c.08 0 .16 0 .24-.01h9.52c.08.01.16.01.24.01a2.25 2.25 0 0 0 2.25-2.23V7.8A2.25 2.25 0 0 0 17 5.57c-.08 0-.16 0-.24.01H7.24c-.08-.01-.16-.01-.24-.01A2.25 2.25 0 0 0 4.75 7.8v8.4A2.25 2.25 0 0 0 7 18.43"/>
                </svg>
            </div>
            <div class="meal-burned-summary-stub-title-text">Нет данных Apple Health</div>
            <div class="meal-burned-summary-stub-text">Данные за этот день пока не добавлены.</div>
        `;
        targetContent.replaceChildren(card);
    }

    function renderHealthSwipeNeighbor(page, targetDate, { resolved = false } = {}) {
        const body = createElement('div', 'meal-apple-health-swipe-page-body meal-apple-health-swipe-page-body--preview');
        const previewContent = createElement('div', 'meal-apple-health-content meal-apple-health-content--preview');
        const cachedHealth = getCachedMealHealthDailyForDate(targetDate)
            || readPersistedAppleHealthDaily(targetDate)
            || null;
        const cachedEaten = getCachedMealEatenCaloriesForDate(targetDate);

        body.append(previewContent);
        page.dataset.date = targetDate;
        page.replaceChildren(body);

        if (cachedHealth) {
            renderHealthCard(cachedHealth, cachedEaten, {
                targetContent: previewContent,
                targetDate,
                preview: true
            });
        } else if (resolved) {
            renderHealthSwipeEmpty(previewContent);
        } else {
            renderHealthSwipeLoading(previewContent);
        }
    }

    function refreshHealthSwipeNeighbors({ resolved = false } = {}) {
        renderHealthSwipeNeighbor(
            previousDayPage,
            shiftHealthSummaryDate(dateStr, -1),
            { resolved }
        );
        renderHealthSwipeNeighbor(
            nextDayPage,
            shiftHealthSummaryDate(dateStr, 1),
            { resolved }
        );
    }

    function prefetchAdjacentHealthSummaryDays() {
        const anchorDate = dateStr;
        const adjacentDates = [-1, 1].map((dayDelta) => shiftHealthSummaryDate(anchorDate, dayDelta));
        refreshHealthSwipeNeighbors();
        void Promise.all(adjacentDates.flatMap((adjacentDate) => [
            requestHealthDay(adjacentDate),
            requestEatenDay(adjacentDate)
        ])).then(() => {
            if (dateStr !== anchorDate || !screen.isConnected) return;
            refreshHealthSwipeNeighbors({ resolved: true });
        });
    }

    function switchHealthSummaryDate(nextDate, direction = 0, options = {}) {
        if (!nextDate || nextDate === dateStr) return;
        if (manualEditMode || manualSaveInFlight) {
            showToast('Сначала сохраните изменения');
            return;
        }

        healthRefreshGuard.begin();
        dateStr = nextDate;
        state.mealBurnedSummaryDate = dateStr;
        state.mealSummarySelectedDate = dateStr;
        subtitle.textContent = formatMealSummaryStubDateLabel(dateStr);
        dailyHealthLoadPromise = null;
        dailyHealthLoadDate = '';
        lastHealthCardSignature = '';
        latestHealthDaily = getCachedMealHealthDailyForDate(dateStr)
            || readPersistedAppleHealthDaily(dateStr)
            || null;
        latestEatenKcal = getCachedMealEatenCaloriesForDate(dateStr);
        manualDraft = null;
        setNotice(null, '');
        syncBtn.disabled = isOfflineModeActive();
        syncManualEntryActionButton();
        renderHealthWeekRow();

        if (latestHealthDaily) {
            renderHealthCard(latestHealthDaily, latestEatenKcal);
        } else {
            renderLoading();
        }
        scheduleHealthSwipeViewportHeightSync();
        if (options.animateEntry !== false) animateHealthContentEntry(direction);
        void loadDailyHealth();
        prefetchAdjacentHealthSummaryDays();
    }

    function renderLoading(targetContent = content) {
        if (targetContent === content) lastHealthCardSignature = '';
        renderHealthSwipeLoading(targetContent);
    }

    function renderMessageCard(titleText, bodyText, modifier = '', targetContent = content) {
        if (targetContent === content) lastHealthCardSignature = '';
        const messageCard = targetContent === content
            ? watchCard
            : createElement('div', 'meal-burned-summary-stub-card meal-apple-health-watch-card');
        messageCard.className = `meal-burned-summary-stub-card meal-apple-health-watch-card ${modifier}`.trim();
        messageCard.innerHTML = `
            <div class="meal-burned-summary-stub-icon meal-apple-health-watch-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M7 2.75A2.75 2.75 0 0 1 9.75 0h4.5A2.75 2.75 0 0 1 17 2.75v1.32A3.75 3.75 0 0 1 20.75 7.8v8.4A3.75 3.75 0 0 1 17 19.93v1.32A2.75 2.75 0 0 1 14.25 24h-4.5A2.75 2.75 0 0 1 7 21.25v-1.32a3.75 3.75 0 0 1-3.75-3.73V7.8A3.75 3.75 0 0 1 7 4.07zM8.5 4h7V2.75c0-.69-.56-1.25-1.25-1.25h-4.5c-.69 0-1.25.56-1.25 1.25zm7 16h-7v1.25c0 .69.56 1.25 1.25 1.25h4.5c.69 0 1.25-.56 1.25-1.25zm-8.5-1.57c.08 0 .16 0 .24-.01h9.52c.08.01.16.01.24.01a2.25 2.25 0 0 0 2.25-2.23V7.8A2.25 2.25 0 0 0 17 5.57c-.08 0-.16 0-.24.01H7.24c-.08-.01-.16-.01-.24-.01A2.25 2.25 0 0 0 4.75 7.8v8.4A2.25 2.25 0 0 0 7 18.43"/>
                </svg>
            </div>
            <div class="meal-burned-summary-stub-title-text">${titleText}</div>
            <div class="meal-burned-summary-stub-text">${bodyText}</div>
        `;
        targetContent.replaceChildren(messageCard);
    }

    function getManualMetricText(value) {
        const numeric = Number(value);
        return Number.isFinite(numeric) && numeric > 0 ? String(numeric).replace('.', ',') : '';
    }

    function buildManualHealthDraft(healthDaily = {}) {
        return {
            restingKcal: getManualMetricText(healthDaily.restingKcal),
            activeKcal: getManualMetricText(healthDaily.activeKcal),
            steps: getManualMetricText(healthDaily.steps)
        };
    }

    function parseManualHealthMetric(rawValue, { integer = false, maximum = 50_000 } = {}) {
        const normalized = String(rawValue ?? '').trim().replace(',', '.');
        if (!normalized) return { valid: true, value: 0 };
        if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return { valid: false, value: 0 };
        const numeric = Number(normalized);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > maximum) {
            return { valid: false, value: 0 };
        }
        return {
            valid: true,
            value: integer ? Math.round(numeric) : Math.round(numeric * 10) / 10
        };
    }

    function readManualHealthForm() {
        const restingInput = content.querySelector('[data-health-manual-field="restingKcal"]');
        const activeInput = content.querySelector('[data-health-manual-field="activeKcal"]');
        const stepsInput = content.querySelector('[data-health-manual-field="steps"]');
        const resting = parseManualHealthMetric(restingInput?.value);
        const active = parseManualHealthMetric(activeInput?.value);
        const steps = parseManualHealthMetric(stepsInput?.value, { integer: true, maximum: 500_000 });

        restingInput?.classList.toggle('is-invalid', !resting.valid);
        activeInput?.classList.toggle('is-invalid', !active.valid);
        stepsInput?.classList.toggle('is-invalid', !steps.valid);

        return {
            valid: resting.valid && active.valid && steps.valid,
            values: {
                restingKcal: resting.value,
                activeKcal: active.value,
                steps: steps.value
            }
        };
    }

    function syncManualEntryActionButton() {
        syncMealOverlayTopbarActionButton(manualEntryBtn, {
            text: manualEditMode ? 'Сохранить' : 'Добавить вручную',
            html: manualEditMode ? '' : manualEntryIconMarkup,
            label: manualEditMode ? 'Сохранить данные активности' : 'Добавить данные вручную',
            icon: !manualEditMode,
            disabled: manualSaveInFlight || state.currentMode !== 'own',
            hidden: state.currentMode !== 'own',
            onClick: () => {
                void handleManualEntryAction();
            }
        });
    }

    function updateManualHealthDerivedValues() {
        if (!manualEditMode) return;
        const form = readManualHealthForm();
        const totalBurned = form.values.restingKcal + form.values.activeKcal;
        const roundedTotal = Math.round(totalBurned);
        const roundedEaten = Math.round(Number(latestEatenKcal || 0));
        const balance = roundedEaten - roundedTotal;
        const totalEl = content.querySelector('[data-health-manual-total]');
        const resultEl = content.querySelector('[data-health-manual-energy-result]');
        const energyCard = content.querySelector('.meal-apple-health-energy-card');

        if (totalEl) totalEl.textContent = form.valid ? formatNumber(roundedTotal) : '—';
        if (resultEl) {
            resultEl.textContent = form.valid
                ? `${balance > 0 ? '+' : ''}${formatNumber(balance)}`
                : '—';
        }
        if (energyCard) {
            energyCard.classList.toggle('is-surplus', form.valid && balance > 0);
            energyCard.classList.toggle('is-deficit', form.valid && balance < 0);
            energyCard.classList.toggle('is-neutral', !form.valid || balance === 0);
        }
        manualEntryBtn.disabled = manualSaveInFlight || !form.valid;
        manualEntryBtn.classList.toggle('disabled', manualEntryBtn.disabled);
    }

    async function handleManualEntryAction() {
        if (state.currentMode !== 'own' || manualSaveInFlight) return;

        if (!manualEditMode) {
            healthRefreshGuard.cancelCurrent();
            manualSupersededImport = supersedeAppleHealthSyncForManualEntry(dateStr);
            manualEditMode = true;
            syncBtn.disabled = true;
            manualDraft = buildManualHealthDraft(latestHealthDaily || {});
            syncManualEntryActionButton();
            lastHealthCardSignature = '';
            renderHealthCard(latestHealthDaily || {}, latestEatenKcal, {
                editing: true,
                focusFirstField: true
            });
            setNotice('muted', 'Введите базовый расход, активные калории и количество шагов.');
            return;
        }

        const form = readManualHealthForm();
        if (!form.valid) {
            setNotice('error', 'Проверьте значения. Используйте числа без знака минус.');
            return;
        }

        const saveDate = dateStr;
        const healthRef = getCurrentUserHealthDailyDocRef(saveDate);
        if (!healthRef) {
            showToast('Не удалось определить пользователя');
            return;
        }

        manualSaveInFlight = true;
        healthRefreshGuard.cancelCurrent();
        manualSupersededImport = supersedeAppleHealthSyncForManualEntry(saveDate)
            || manualSupersededImport;
        syncManualEntryActionButton();
        try {
            const saved = await saveManualHealthDaily(
                healthRef,
                saveDate,
                form.values,
                latestHealthDaily || {},
                {
                    editedAt: Date.now(),
                    supersededImport: manualSupersededImport
                }
            );
            latestHealthDaily = rememberAppleHealthDaily(saveDate, {
                ...(latestHealthDaily || {}),
                ...saved,
                updatedAt: new Date(getSessionAdjustedNow()).toISOString()
            });
            prefetchedDayDetails.set(`health:${saveDate}`, Promise.resolve(latestHealthDaily));
            updateCachedMonthMealsDailySummaryHealthForDate(saveDate, latestHealthDaily);
            const savedDayButton = weekRow.querySelector(`.week-day-item[data-date="${saveDate}"]`);
            savedDayButton?.classList.add('has-food', 'has-data');
            manualEditMode = false;
            manualSupersededImport = null;
            syncBtn.disabled = isOfflineModeActive();
            manualDraft = null;
            lastHealthCardSignature = '';
            renderHealthCard(latestHealthDaily, latestEatenKcal);
            setNotice(
                isOfflineModeActive() ? 'muted' : 'success',
                isOfflineModeActive()
                    ? 'Данные сохранены на устройстве и будут отправлены при подключении к интернету.'
                    : 'Данные активности сохранены.'
            );
            showToast('Данные активности сохранены');
        } catch (error) {
            console.error('manual health save failed', error);
            setNotice('error', 'Не удалось сохранить данные активности. Попробуйте ещё раз.');
        } finally {
            manualSaveInFlight = false;
            syncManualEntryActionButton();
            if (manualEditMode) updateManualHealthDerivedValues();
        }
    }

    function renderHealthCard(healthDaily, eatenKcal, options = {}) {
        const targetContent = options.targetContent instanceof Element
            ? options.targetContent
            : content;
        const isPrimaryCard = targetContent === content;
        const targetDate = options.targetDate || dateStr;
        const editing = isPrimaryCard && options.editing === true;
        const nextSignature = `${editing ? 'edit' : 'view'}:${buildAppleHealthCardSignature(targetDate, healthDaily, eatenKcal)}`;
        if (isPrimaryCard && nextSignature && nextSignature === lastHealthCardSignature) return;
        if (isPrimaryCard) {
            lastHealthCardSignature = nextSignature;
            latestHealthDaily = healthDaily || latestHealthDaily;
            latestEatenKcal = Math.round(Number(eatenKcal || 0));
        }
        if (editing && !manualDraft) manualDraft = buildManualHealthDraft(healthDaily || {});

        const manualResting = parseManualHealthMetric(manualDraft?.restingKcal);
        const manualActive = parseManualHealthMetric(manualDraft?.activeKcal);
        const manualSteps = parseManualHealthMetric(manualDraft?.steps, { integer: true, maximum: 500_000 });
        const activeKcal = editing ? manualActive.value : Number(healthDaily?.activeKcal || 0);
        const restingKcal = editing ? manualResting.value : Number(healthDaily?.restingKcal || 0);
        const steps = editing ? manualSteps.value : Number(healthDaily?.steps || 0);
        const totalBurned = editing
            ? activeKcal + restingKcal
            : Number(healthDaily?.totalBurned || 0);
        const roundedTotalBurned = Math.round(totalBurned);
        const roundedActiveKcal = Math.round(activeKcal);
        const roundedRestingKcal = Math.round(restingKcal);
        const roundedSteps = Math.round(steps);
        const roundedEatenKcal = Math.round(Number(eatenKcal || 0));
        const balance = roundedEatenKcal - roundedTotalBurned;
        const energyResultClass = balance > 0 ? 'is-surplus' : balance < 0 ? 'is-deficit' : 'is-neutral';
        const energyResultValue = `${balance > 0 ? '+' : ''}${formatNumber(balance)}`;
        const activityTargets = getMealGoalActivityTargets();
        const activeTarget = Math.round(Number(activityTargets.activeKcal || 0));
        const stepsTarget = Math.round(Number(activityTargets.steps || 0));
        const activeProgress = activeTarget > 0
            ? clampMealPercent((roundedActiveKcal / activeTarget) * 100)
            : 0;
        const stepsProgress = stepsTarget > 0
            ? clampMealPercent((roundedSteps / stepsTarget) * 100)
            : 0;
        const activeIconClass = activeTarget > 0
            ? ' meal-apple-health-summary-mini-icon--goal'
            : '';
        const stepsIconClass = stepsTarget > 0
            ? ' meal-apple-health-summary-mini-icon--goal'
            : '';
        const activeIconStyle = activeTarget > 0
            ? ` style="--meal-health-goal-progress: ${activeProgress * 3.6}deg"`
            : '';
        const stepsIconStyle = stepsTarget > 0
            ? ` style="--meal-health-goal-progress: ${stepsProgress * 3.6}deg"`
            : '';
        const restingValueMarkup = editing
            ? `<span class="meal-apple-health-manual-input-wrap"><input class="meal-apple-health-manual-input" data-health-manual-field="restingKcal" inputmode="decimal" autocomplete="off" value="${escapeUserHtml(manualDraft?.restingKcal || '')}" aria-label="Базовый расход"><span class="meal-apple-health-kcal-unit">ккал</span></span>`
            : `${formatNumber(roundedRestingKcal)} <span class="meal-apple-health-kcal-unit">ккал</span>`;
        const activeValueMarkup = editing
            ? `<span class="meal-apple-health-manual-input-wrap"><input class="meal-apple-health-manual-input" data-health-manual-field="activeKcal" inputmode="decimal" autocomplete="off" value="${escapeUserHtml(manualDraft?.activeKcal || '')}" aria-label="Активные калории"><span class="meal-apple-health-kcal-unit">ккал</span></span>`
            : activeTarget > 0
                ? `${formatNumber(roundedActiveKcal)}<span class="meal-apple-health-target-divider">/</span><span class="meal-apple-health-target-value">${formatNumber(activeTarget)}</span> <span class="meal-apple-health-kcal-unit">ккал</span>`
                : `${formatNumber(roundedActiveKcal)} <span class="meal-apple-health-kcal-unit">ккал</span>`;
        const stepsValueMarkup = editing
            ? `<span class="meal-apple-health-manual-input-wrap meal-apple-health-manual-input-wrap--steps"><input class="meal-apple-health-manual-input" data-health-manual-field="steps" inputmode="numeric" autocomplete="off" value="${escapeUserHtml(manualDraft?.steps || '')}" aria-label="Количество шагов"></span>`
            : stepsTarget > 0
                ? `${formatNumber(roundedSteps)}<span class="meal-apple-health-target-divider">/</span><span class="meal-apple-health-target-value">${formatNumber(stepsTarget)}</span>`
                : formatNumber(roundedSteps);

        const wrap = createElement('div', 'meal-apple-health-panel');
        wrap.innerHTML = `
            <div class="meal-apple-health-summary-card${editing ? ' is-manual-editing' : ''}">
                <div class="meal-apple-health-summary-total">
                    <div class="meal-apple-health-summary-icon meal-apple-health-summary-icon--runner" aria-hidden="true">
                        <svg viewBox="0 0 24 24">
                            <path d="M13.5 4.6a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2Z"></path>
                            <path d="M10.7 7.4 8.4 10l-3.1.7a1 1 0 0 0 .4 1.9l3.5-.8c.2 0 .4-.2.6-.4l1.1-1.2 1.7 2.2-1.4 2.6-3.1 1.1a1 1 0 1 0 .7 1.9l3.5-1.2c.2-.1.4-.3.5-.5l1.1-2.1 1.5 1.7 1.2 3.1a1 1 0 1 0 1.9-.7l-1.3-3.4a1 1 0 0 0-.2-.3l-2.4-2.8.8-2.7.9.9c.2.2.4.3.7.3h2.6a1 1 0 0 0 0-2h-2.2l-2.2-2.2a2.6 2.6 0 0 0-3.6-.1Z"></path>
                        </svg>
                    </div>
                    <div class="meal-apple-health-summary-label">Всего за день</div>
                    <div class="meal-apple-health-summary-value"><span data-health-manual-total>${formatNumber(roundedTotalBurned)}</span> <span class="meal-apple-health-kcal-unit">ккал</span></div>
                </div>
                <div class="meal-apple-health-summary-breakdown">
                    <div class="meal-apple-health-summary-mini">
                        <div class="meal-apple-health-summary-mini-text">
                            <span>Базовый расход</span>
                            <strong>${restingValueMarkup}</strong>
                        </div>
                        <div class="meal-apple-health-summary-mini-icon meal-apple-health-summary-mini-icon--resting" aria-hidden="true">
                            <svg viewBox="0 0 24 24">
                                <path d="M12 21.5c4.1 0 7.4-3.2 7.4-7.2 0-4.9-5.3-10.3-6.8-11.7a.9.9 0 0 0-1.2 0C9.9 4 4.6 9.4 4.6 14.3c0 4 3.3 7.2 7.4 7.2Z"></path>
                                <path class="meal-apple-health-summary-mini-icon-cut" d="M12 10v6M9 13h6"></path>
                            </svg>
                        </div>
                    </div>
                    <div class="meal-apple-health-summary-mini">
                        <div class="meal-apple-health-summary-mini-text">
                            <span>Активные</span>
                            <strong>${activeValueMarkup}</strong>
                        </div>
                        <div class="meal-apple-health-summary-mini-icon meal-apple-health-summary-mini-icon--active${activeIconClass}"${activeIconStyle} aria-hidden="true">
                            <svg viewBox="0 0 24 24">
                                <path d="M13.8 2.4c.7 2.9-.4 4.7-1.8 6.2-1.3 1.4-2.8 2.7-2.8 5 0 1.4.7 2.7 1.8 3.4-.2-2.2.8-3.5 2-4.8.9 1.3 2.4 2.5 2.4 4.7 1.3-.9 2.1-2.5 2.1-4.4 0-2.4-1.3-4.2-2.5-5.9-.8-1.1-1.5-2.2-1.2-4.2Z"></path>
                                <path d="M7.2 10.4c-1.1 1.3-1.7 2.8-1.7 4.5a6.5 6.5 0 0 0 13 0c0-1.3-.3-2.5-.9-3.6"></path>
                            </svg>
                        </div>
                    </div>
                    <div class="meal-apple-health-summary-mini">
                        <div class="meal-apple-health-summary-mini-text">
                            <span>Шаги</span>
                            <strong>${stepsValueMarkup}</strong>
                        </div>
                        <div class="meal-apple-health-summary-mini-icon meal-apple-health-summary-mini-icon--steps${stepsIconClass}"${stepsIconStyle} aria-hidden="true">
                            <svg viewBox="0 0 24 24">
                                <path d="M8.1 4.1c1.5 0 2.5 1.3 2.5 3.1 0 2.2-1.1 4.6-3 4.6-1.6 0-2.6-1.4-2.6-3.4 0-2.5 1.2-4.3 3.1-4.3ZM15.9 2.7c1.9 0 3.1 1.8 3.1 4.3 0 2-1 3.4-2.6 3.4-1.9 0-3-2.4-3-4.6 0-1.8 1-3.1 2.5-3.1ZM7.2 13.2c1.9 0 3.4 1.4 3.4 3.1 0 1.6-1.2 2.9-3 2.9-1.9 0-3.3-1.3-3.3-3 0-1.8 1.2-3 2.9-3ZM16.8 11.8c1.7 0 2.9 1.2 2.9 3 0 1.7-1.4 3-3.3 3-1.8 0-3-1.3-3-2.9 0-1.7 1.5-3.1 3.4-3.1Z"></path>
                            </svg>
                        </div>
                    </div>
                </div>
            </div>
            <div class="meal-apple-health-energy-card ${energyResultClass}">
                <div class="meal-apple-health-energy-food">
                    <div class="meal-apple-health-energy-icon meal-apple-health-energy-icon--food" aria-hidden="true">
                        <svg viewBox="0 0 24 24">
                            <path d="M7 2a1 1 0 0 1 1 1v6.28a2.72 2.72 0 0 1-2 2.62V21a1 1 0 1 1-2 0v-9.1a2.72 2.72 0 0 1-2-2.62V3a1 1 0 1 1 2 0v6.5a.5.5 0 0 0 1 0V3a1 1 0 1 1 2 0v6.5a.5.5 0 0 0 1 0V3a1 1 0 0 1 1-1m9 0a1 1 0 0 1 1 1v18a1 1 0 1 1-2 0v-6h-2a2 2 0 0 1-2-2V8a6 6 0 0 1 5-6"></path>
                        </svg>
                    </div>
                    <div class="meal-apple-health-energy-text">
                        <span>Рацион</span>
                        <strong>${formatNumber(roundedEatenKcal)} <span class="meal-apple-health-kcal-unit">ккал</span></strong>
                    </div>
                </div>
                <div class="meal-apple-health-energy-result">
                    <div class="meal-apple-health-energy-text">
                        <span>Итог по энергии</span>
                        <strong><span data-health-manual-energy-result>${energyResultValue}</span> <span class="meal-apple-health-kcal-unit">ккал</span></strong>
                    </div>
                    <div class="meal-apple-health-energy-icon meal-apple-health-energy-icon--result" aria-hidden="true">
                        <svg viewBox="0 0 24 24">
                            <path d="M12 3.25a8.75 8.75 0 1 0 0 17.5 8.75 8.75 0 0 0 0-17.5Zm0 3.5v10.5M6.75 12h10.5"></path>
                        </svg>
                    </div>
                </div>
            </div>
            <div class="meal-apple-health-footer">
                Последнее обновление: <strong>${formatAppleHealthUpdatedAt(healthDaily?.updatedAt)}</strong>
            </div>
        `;
        targetContent.replaceChildren(wrap);
        if (isPrimaryCard) scheduleHealthSwipeViewportHeightSync();

        if (editing) {
            const inputs = [...targetContent.querySelectorAll('[data-health-manual-field]')];
            inputs.forEach((input) => {
                input.addEventListener('input', () => {
                    manualDraft = {
                        restingKcal: targetContent.querySelector('[data-health-manual-field="restingKcal"]')?.value || '',
                        activeKcal: targetContent.querySelector('[data-health-manual-field="activeKcal"]')?.value || '',
                        steps: targetContent.querySelector('[data-health-manual-field="steps"]')?.value || ''
                    };
                    updateManualHealthDerivedValues();
                });
            });
            updateManualHealthDerivedValues();
            if (options.focusFirstField) {
                const firstInput = targetContent.querySelector('[data-health-manual-field="restingKcal"]');
                firstInput?.focus({ preventScroll: false });
                if (firstInput instanceof HTMLInputElement) {
                    const cursorPosition = firstInput.value.length;
                    firstInput.setSelectionRange(cursorPosition, cursorPosition);
                }
            }
        }
    }

    function updateNotice(healthDaily, { fresh = false, resolved = false } = {}) {
        if (state.currentMode !== 'own') {
            setNotice('muted', 'Apple Health доступен только в вашем личном режиме.');
            return;
        }

        const activePendingSync = getActivePendingSync();
        if (!activePendingSync) {
            setNotice(null, '');
            return;
        }

        if (activePendingSync.status === 'cancel') {
            setNotice('muted', 'Запуск команды был отменён.');
            return;
        }

        if (activePendingSync.status === 'error') {
            setNotice('error', 'Команда завершилась с ошибкой. Проверьте Shortcut и токен Apple Health.');
            return;
        }

        if (fresh && healthDaily) {
            setNotice('success', 'Данные Apple Health обновлены и загружены в приложение.');
            if (!state.appleHealthSyncToastShown) {
                showToast('Данные Apple Health обновлены');
                state.appleHealthSyncToastShown = true;
            }
            return;
        }

        if (!resolved) {
            setNotice('muted', 'Команда завершена. Ждём новые данные Apple Health…');
            return;
        }

        setNotice(
            'muted',
            healthDaily
                ? 'Новые данные за этот день не появились. Показана предыдущая сохранённая сводка.'
                : 'Команда завершена, но данные за этот день не появились. Повторите синхронизацию.'
        );
    }

    async function performDailyHealthLoad(options = {}) {
        const requestedDate = dateStr;
        const requestToken = healthRefreshGuard.begin();
        if (!requestToken) return;

        if (state.currentMode !== 'own') {
            syncBtn.disabled = true;
            renderMessageCard(
                'Apple Health доступен в личном режиме',
                'Если вы открыли питание как тренер, синхронизация с Apple Health недоступна. Переключитесь в свой аккаунт.'
            );
            updateNotice(null);
            return;
        }

        const cachedHealthDaily = getCachedMealHealthDailyForDate(requestedDate)
            || readPersistedAppleHealthDaily(requestedDate);
        const cachedEatenKcal = getCachedMealEatenCaloriesForDate(requestedDate);
        if (requestedDate !== dateStr) return;
        latestHealthDaily = cachedHealthDaily || latestHealthDaily;
        latestEatenKcal = cachedEatenKcal;

        if (manualEditMode) {
            updateManualHealthDerivedValues();
        } else if (cachedHealthDaily) {
            renderHealthCard(cachedHealthDaily, cachedEatenKcal);
        } else {
            renderLoading();
        }

        if (isOfflineModeActive()) {
            syncBtn.disabled = true;
            if (cachedHealthDaily) {
                setNotice('muted', 'Показаны последние сохраненные данные. Для обновления подключитесь к интернету.');
            } else {
                setNotice('muted', APPLE_HEALTH_ONLINE_ONLY_MESSAGE);
                if (!manualEditMode) {
                    renderMessageCard(
                        'Нет сохраненных данных Apple Health',
                        'Подключитесь к интернету и получите данные один раз. После этого они будут доступны офлайн.'
                    );
                }
            }
            return;
        }

        syncBtn.disabled = manualEditMode;
        const activePendingSync = getActivePendingSync(requestedDate);
        if (activePendingSync) {
            setNotice('muted', 'Команда завершена. Ждём новые данные Apple Health…');
        } else if (cachedHealthDaily) {
            setNotice('muted', 'Проверяем обновления Apple Health…');
        }

        try {
            const healthLoadPromise = activePendingSync?.status === 'done'
                ? waitForFreshAppleHealthDaily(requestedDate, activePendingSync, {
                    isCancelled: () => !healthRefreshGuard.isCurrent(requestToken)
                        || requestedDate !== dateStr
                        || !screen.isConnected
                })
                : requestHealthDay(requestedDate, { force: options.force === true }).then((healthDaily) => ({
                    healthDaily,
                    fresh: false,
                    cancelled: false
                }));
            const [healthResult, eatenKcal] = await Promise.all([
                healthLoadPromise,
                requestEatenDay(requestedDate, { force: options.force === true })
            ]);
            if (
                !healthRefreshGuard.isCurrent(requestToken)
                || requestedDate !== dateStr
                || !screen.isConnected
            ) return;

            const { healthDaily, fresh } = healthResult;
            const stableHealthDaily = healthDaily
                ? rememberAppleHealthDaily(requestedDate, healthDaily)
                : cachedHealthDaily || getCachedMealHealthDailyForDate(requestedDate);
            latestHealthDaily = stableHealthDaily || latestHealthDaily;
            latestEatenKcal = Math.round(Number(eatenKcal || 0));
            updateCachedMonthMealsDailySummaryHealthForDate(requestedDate, stableHealthDaily);
            if (stableHealthDaily) {
                const loadedDayButton = weekRow.querySelector(`.week-day-item[data-date="${requestedDate}"]`);
                loadedDayButton?.classList.add('has-food', 'has-data');
            }

            if (manualEditMode) {
                updateManualHealthDerivedValues();
                return;
            }

            if (activePendingSync) {
                activePendingSync._mealBurnedLoaded = true;
            }
            updateNotice(stableHealthDaily, {
                fresh,
                resolved: Boolean(activePendingSync)
            });

            if (!stableHealthDaily) {
                renderMessageCard(
                    'Нет данных Apple Health',
                    'Нажмите «Получить данные Apple Health» или дождитесь автоматической синхронизации из приложения Команды.'
                );
                return;
            }

            renderHealthCard(stableHealthDaily, eatenKcal);
        } catch (error) {
            if (
                !healthRefreshGuard.isCurrent(requestToken)
                || requestedDate !== dateStr
                || !screen.isConnected
            ) return;
            console.error(error);
            if (cachedHealthDaily) {
                setNotice('muted', 'Показаны сохраненные данные. Не удалось проверить обновления.');
                return;
            }
            setNotice('error', 'Не удалось загрузить данные Apple Health.');
            renderMessageCard(
                'Не удалось загрузить данные',
                'Попробуйте открыть страницу ещё раз или повторно запустить синхронизацию.'
            );
        }
    }

    function loadDailyHealth(options = {}) {
        const requestedDate = dateStr;
        const force = options.force === true;
        if (dailyHealthLoadPromise && dailyHealthLoadDate === requestedDate) {
            return dailyHealthLoadPromise;
        }
        const run = performDailyHealthLoad({ force });
        const trackedRun = run.finally(() => {
            if (dailyHealthLoadPromise === trackedRun) {
                dailyHealthLoadPromise = null;
                dailyHealthLoadDate = '';
            }
        });
        dailyHealthLoadPromise = trackedRun;
        dailyHealthLoadDate = requestedDate;
        return trackedRun;
    }

    syncBtn.onclick = () => {
        if (isOfflineModeActive()) {
            setNotice('muted', APPLE_HEALTH_ONLINE_ONLY_MESSAGE);
            showToast(APPLE_HEALTH_ONLINE_ONLY_MESSAGE);
            return;
        }

        const result = launchAppleHealthShortcut({
            date: dateStr,
            target: 'mealBurned',
            baselineSignature: buildAppleHealthDataSignature(
                getCachedMealHealthDailyForDate(dateStr)
                    || readPersistedAppleHealthDaily(dateStr)
            )
        });

        if (!result?.ok) {
            if (result?.reason === 'unsupported_platform') {
                showToast('Запуск команды доступен через iPhone или iPad');
                return;
            }
            if (result?.reason === 'missing_uid') {
                showToast('Не удалось определить пользователя');
                return;
            }
            showToast('Не удалось запустить команду');
            return;
        }

        if (isStandalonePwaDisplayMode()) {
            setNotice('muted', 'После выполнения команды вернитесь в приложение Training Diary. Данные перечитаются автоматически.');
        }
    };

    syncManualEntryActionButton();

    setupMealMonthlySummaryStickyBorder(sticky, weekRow);
    const cleanupSticky = () => {
        if (typeof sticky._cleanupMonthlySummaryStickyBorder === 'function') {
            sticky._cleanupMonthlySummaryStickyBorder();
            sticky._cleanupMonthlySummaryStickyBorder = null;
        }
    };

    const handleVisibilityResume = () => {
        if (document.visibilityState === 'visible') {
            void loadDailyHealth({ force: true });
        }
    };

    const handleWindowFocus = () => {
        void loadDailyHealth({ force: true });
    };

    let swipePointerId = null;
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeStartedAt = 0;
    let swipeLastX = 0;
    let swipeLastY = 0;
    let swipeLastMoveAt = 0;
    let swipeVelocityX = 0;
    let swipePanAxis = null;
    let swipeIsDragging = false;
    let swipeIsAnimating = false;

    const clearHealthSwipeTarget = () => {
        previousDayPage.classList.remove('is-swipe-target');
        nextDayPage.classList.remove('is-swipe-target');
        weekRow.querySelectorAll('.week-day-item.is-swipe-target').forEach((item) => {
            item.classList.remove('is-swipe-target');
        });
    };

    const resetHealthSwipePageTransforms = () => {
        previousDayPage.style.transform = '';
        currentDayPage.style.transform = '';
        nextDayPage.style.transform = '';
        previousDayPage.style.opacity = '';
        currentDayPage.style.opacity = '';
        nextDayPage.style.opacity = '';
    };

    const setHealthSwipeVisualProgress = (deltaX) => {
        const width = swipeViewport.offsetWidth || 1;
        const progress = Math.min(1, Math.abs(deltaX) / width);
        const targetPage = deltaX < 0 ? nextDayPage : previousDayPage;
        const targetDate = shiftHealthSummaryDate(dateStr, deltaX < 0 ? 1 : -1);
        const targetDayButton = weekRow.querySelector(`.week-day-item[data-date="${targetDate}"]`);

        clearHealthSwipeTarget();
        targetPage.classList.add('is-swipe-target');
        targetDayButton?.classList.add('is-swipe-target');
        currentDayPage.style.transform = `scale(${1 - progress * 0.012})`;
        currentDayPage.style.opacity = String(1 - progress * 0.1);
        targetPage.style.transform = `scale(${0.982 + progress * 0.018})`;
        targetPage.style.opacity = String(0.76 + progress * 0.24);
    };

    const setHealthSwipeTrackOffset = (deltaX) => {
        swipeTrack.style.transform = `translate3d(calc(-100% + ${deltaX}px), 0, 0)`;
        setHealthSwipeVisualProgress(deltaX);
    };

    const resetHealthDateSwipe = () => {
        swipePointerId = null;
        swipeStartX = 0;
        swipeStartY = 0;
        swipeStartedAt = 0;
        swipeLastX = 0;
        swipeLastY = 0;
        swipeLastMoveAt = 0;
        swipeVelocityX = 0;
        swipePanAxis = null;
        swipeIsDragging = false;
    };

    const finishHealthSwipeAnimation = () => {
        if (swipeAnimationTimer) window.clearTimeout(swipeAnimationTimer);
        swipeAnimationTimer = 0;
        swipeViewport.classList.remove('is-dragging', 'is-animating');
        swipeTrack.style.transition = 'none';
        swipeTrack.style.transform = 'translate3d(-100%, 0, 0)';
        clearHealthSwipeTarget();
        resetHealthSwipePageTransforms();
        weekRow.classList.add('is-swipe-settling');
        void weekRow.offsetWidth;
        if (swipeWeekSettleFrame) cancelAnimationFrame(swipeWeekSettleFrame);
        swipeWeekSettleFrame = requestAnimationFrame(() => {
            swipeWeekSettleFrame = requestAnimationFrame(() => {
                swipeWeekSettleFrame = 0;
                weekRow.classList.remove('is-swipe-settling');
            });
        });
        scheduleHealthSwipeViewportHeightSync();
        swipeIsAnimating = false;
        resetHealthDateSwipe();
    };

    const animateHealthSwipeToCurrent = () => {
        swipeIsAnimating = true;
        swipeViewport.classList.remove('is-dragging');
        swipeViewport.classList.add('is-animating');
        swipeTrack.style.transition = 'transform 320ms cubic-bezier(0.2, 1.18, 0.32, 1)';
        swipeTrack.style.transform = 'translate3d(-100%, 0, 0)';
        currentDayPage.style.transform = '';
        currentDayPage.style.opacity = '';
        clearHealthSwipeTarget();
        resetHealthSwipePageTransforms();
        swipeAnimationTimer = window.setTimeout(finishHealthSwipeAnimation, 340);
    };

    const animateHealthSwipeToDate = (dayDelta) => {
        const targetDate = shiftHealthSummaryDate(dateStr, dayDelta);
        const destination = dayDelta > 0 ? '-200%' : '0%';
        swipeIsAnimating = true;
        swipeViewport.classList.remove('is-dragging');
        swipeViewport.classList.add('is-animating');
        swipeTrack.style.transition = 'transform 285ms cubic-bezier(0.18, 0.9, 0.24, 1.08)';
        swipeTrack.style.transform = `translate3d(${destination}, 0, 0)`;
        currentDayPage.style.transform = 'scale(0.988)';
        currentDayPage.style.opacity = '0.9';
        const targetPage = dayDelta > 0 ? nextDayPage : previousDayPage;
        targetPage.style.transform = 'scale(1)';
        targetPage.style.opacity = '1';
        navigator.vibrate?.(8);

        swipeAnimationTimer = window.setTimeout(() => {
            switchHealthSummaryDate(targetDate, dayDelta, { animateEntry: false });
            finishHealthSwipeAnimation();
        }, 300);
    };

    const handleHealthDateSwipeStart = (event) => {
        if (manualEditMode || manualSaveInFlight || swipeIsAnimating) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (event.target.closest('button, a, input, textarea, select, [contenteditable="true"], .meal-monthly-summary-sticky, .meal-apple-health-week-row')) return;
        swipePointerId = event.pointerId;
        swipeStartX = event.clientX;
        swipeStartY = event.clientY;
        swipeLastX = event.clientX;
        swipeLastY = event.clientY;
        swipeStartedAt = performance.now();
        swipeLastMoveAt = swipeStartedAt;
        swipeVelocityX = 0;
        swipePanAxis = null;
        swipeIsDragging = true;
        swipeTrack.style.transition = 'none';
        refreshHealthSwipeNeighbors();
        try {
            swipeViewport.setPointerCapture(event.pointerId);
        } catch (_) {}
    };

    const handleHealthDateSwipeMove = (event) => {
        if (event.pointerId !== swipePointerId || !swipeIsDragging || swipeIsAnimating) return;
        const now = performance.now();
        const deltaX = event.clientX - swipeStartX;
        const deltaY = event.clientY - swipeStartY;

        if (!swipePanAxis) {
            swipePanAxis = resolveSwipePanAxis(deltaX, deltaY);
            if (!swipePanAxis) return;
            if (swipePanAxis === 'y') {
                finishHealthSwipeAnimation();
                return;
            }
        }

        if (swipePanAxis !== 'x') return;
        if (event.cancelable) event.preventDefault();
        const moveElapsed = Math.max(1, now - swipeLastMoveAt);
        const instantVelocity = (event.clientX - swipeLastX) / moveElapsed;
        swipeVelocityX = swipeVelocityX * 0.62 + instantVelocity * 0.38;
        swipeLastX = event.clientX;
        swipeLastY = event.clientY;
        swipeLastMoveAt = now;
        swipeViewport.classList.add('is-dragging');
        setHealthSwipeTrackOffset(deltaX);
    };

    const handleHealthDateSwipeEnd = (event) => {
        if (event.pointerId !== swipePointerId || swipeIsAnimating) return;
        const endX = Number.isFinite(event.clientX) ? event.clientX : swipeLastX;
        const endY = Number.isFinite(event.clientY) ? event.clientY : swipeLastY;
        const deltaX = endX - swipeStartX;
        const deltaY = endY - swipeStartY;
        const elapsed = Math.max(1, performance.now() - swipeStartedAt);
        const averageVelocity = deltaX / elapsed;
        const resolvedVelocity = Math.abs(swipeVelocityX) > Math.abs(averageVelocity)
            ? swipeVelocityX
            : averageVelocity;
        const width = swipeViewport.offsetWidth || window.innerWidth || 1;
        const distanceThreshold = Math.min(82, Math.max(46, width * 0.18));
        const isHorizontal = swipePanAxis === 'x' && Math.abs(deltaX) > Math.abs(deltaY) * 1.05;
        const hasDistance = Math.abs(deltaX) >= distanceThreshold;
        const hasVelocity = Math.abs(resolvedVelocity) >= 0.42 && Math.abs(deltaX) >= 18;

        swipeIsDragging = false;
        try {
            swipeViewport.releasePointerCapture(event.pointerId);
        } catch (_) {}

        if (!isHorizontal || (!hasDistance && !hasVelocity)) {
            animateHealthSwipeToCurrent();
            return;
        }

        animateHealthSwipeToDate(deltaX < 0 ? 1 : -1);
    };

    const handleHealthDateSwipeCancel = () => {
        if (!swipeIsAnimating && swipeIsDragging) animateHealthSwipeToCurrent();
    };

    swipeViewport.addEventListener('pointerdown', handleHealthDateSwipeStart);
    swipeViewport.addEventListener('pointermove', handleHealthDateSwipeMove, { passive: false });
    swipeViewport.addEventListener('pointerup', handleHealthDateSwipeEnd);
    swipeViewport.addEventListener('pointercancel', handleHealthDateSwipeCancel);

    document.addEventListener('visibilitychange', handleVisibilityResume);
    window.addEventListener('focus', handleWindowFocus);

    attachMealOverlayTopbarMode(screen);

    screen._mealOverlayCleanup = () => {
        healthRefreshGuard.dispose();
        document.removeEventListener('visibilitychange', handleVisibilityResume);
        window.removeEventListener('focus', handleWindowFocus);
        swipeViewport.removeEventListener('pointerdown', handleHealthDateSwipeStart);
        swipeViewport.removeEventListener('pointermove', handleHealthDateSwipeMove);
        swipeViewport.removeEventListener('pointerup', handleHealthDateSwipeEnd);
        swipeViewport.removeEventListener('pointercancel', handleHealthDateSwipeCancel);
        if (contentTransitionTimer) window.clearTimeout(contentTransitionTimer);
        if (swipeAnimationTimer) window.clearTimeout(swipeAnimationTimer);
        if (swipeHeightFrame) cancelAnimationFrame(swipeHeightFrame);
        if (swipeWeekSettleFrame) cancelAnimationFrame(swipeWeekSettleFrame);
        healthSwipeResizeObserver?.disconnect();
        cleanupSticky?.();
    };

    openMealOverlay(screen);
    scheduleHealthSwipeViewportHeightSync();
    renderHealthWeekRow();
    void loadDailyHealth();
    prefetchAdjacentHealthSummaryDays();
}

function createEmptyRecipeDraft() {
    return {
        title: '',
        description: '',
        servings: '',
        ingredients: [],
        photos: [],
        coverPhotoIndex: 0
    };
}

function getRecipeDraft() {
    if (!state.recipeDraft || typeof state.recipeDraft !== 'object') {
        state.recipeDraft = createEmptyRecipeDraft();
    }

    if (!Array.isArray(state.recipeDraft.ingredients)) {
        state.recipeDraft.ingredients = [];
    }

    if (!Array.isArray(state.recipeDraft.photos)) {
        state.recipeDraft.photos = [];
    }

    return state.recipeDraft;
}

function calcRecipeIngredientsTotals(ingredients = []) {
    return ingredients.reduce((acc, item) => {
        acc.protein += Number(item.protein || 0);
        acc.fat += Number(item.fat || 0);
        acc.carbs += Number(item.carbs || 0);
        acc.calories += Number(item.calories || 0);
        return acc;
    }, {
        protein: 0,
        fat: 0,
        carbs: 0,
        calories: 0
    });
}









// =================================================================
// 🍽️ ГЛАВНАЯ СТРАНИЦА
// =================================================================
export async function renderMealPage() {
    if (!ensureCycleSelected(render)) return;

    clearStaleMealScrollLocks();
    getFoodsMap();
    scheduleMealCycleLocalCacheWarm();

    state.currentPage = 'meal';

    if (!state.selectedDate) {
        state.selectedDate = formatLocalDate(new Date());
    }

    ensureMealSyncReviewListener();
    preparePendingMealSyncReview();
    void refreshMealSyncReviewTargets();

    ensureMealShell();

    const oldTopBar = document.querySelector('.top-bar');
    if (oldTopBar) oldTopBar.remove();

    renderTopBar();

    const needRenderMain =
        !mealMainMounted ||
        !mealMainEl ||
        !mealShellEl ||
        !document.getElementById('meal-shell') ||
        !mealMainEl.hasChildNodes();

    if (needRenderMain) {
        renderMealMainScreen();
        mealMainMounted = true;
    } else {
        bindMealCalendarButton();
    }

    if (!state.mealView || state.mealView === 'main') {
        // Гарантируем актуальную привязку бордер-обсерверов к текущему top-bar после любого возврата.
        setupMealMacrosBorderObserver();
        setupTopBarMealBorderObserver();
        closeMealOverlay();
        setMealBaseTopBarVisible(true);
        scheduleMealRootScrollAvailabilitySync();
        syncMealAppChrome();
        return;
    }

    // Для любых оверлей-страниц meal (поиск, цели и т.д.) отключаем бордер-обсерверы главной.
    teardownMealBorderObservers();
    setMealBaseTopBarVisible(false);

    if (state.mealView === 'search') return renderMealSearch();
    if (state.mealView === 'quickAdd') return renderQuickAddStub();
    if (state.mealView === 'create') return renderCreateFood();
    if (state.mealView === 'recipe') return renderCreateRecipe();
    if (state.mealView === 'recipeFoodSearch') return renderRecipeFoodSearch();
    if (state.mealView === 'recipeFoodPreview') return renderRecipeFoodPreview();
    if (state.mealView === 'foodDetails') return renderFoodDetails();
    if (state.mealView === 'monthSummary') return renderMealMonthlySummaryPage();
    if (state.mealView === 'burnedSummary') return renderMealBurnedSummaryStubPage();
    if (state.mealView === 'recipeDetails') {
        renderRecipeDetails();
        return;
    }
    if (state.mealView === 'editRecipe') {
        renderEditRecipe();
        return;
    }
    if (state.mealView === 'editFood') return renderEditFood();
    if (state.mealView === 'goal') return renderMealGoalPage();
}
// =================================================================
//  СТРАНИЦА ЦЕЛЬ
// =================================================================
function createEmptySingleGoal() {
    return {
        calories: '',
        protein: 0,
        fat: 0,
        carbs: 0
    };
}

function createDefaultIntervalPeriod() {
    return {
        id: crypto.randomUUID(),
        days: '',
        goal: createEmptySingleGoal()
    };
}

function createDefaultIntervalState() {
    return {
        periods: [
            createDefaultIntervalPeriod(),
            createDefaultIntervalPeriod()
        ]
    };
}

function getIntervalTargetKey(index) {
    return `interval-${index}`;
}

function parseIntervalTargetKey(targetKey) {
    if (!String(targetKey).startsWith('interval-')) return null;

    const index = Number(String(targetKey).replace('interval-', ''));
    return Number.isInteger(index) && index >= 0 ? index : null;
}

function canAddIntervalPeriod() {
    const goal = getMealGoalState();
    return (goal.interval?.periods?.length || 0) < 6;
}

function addIntervalPeriodDraft() {
    const goal = getMealGoalState();

    if (!goal.interval || !Array.isArray(goal.interval.periods)) {
        goal.interval = createDefaultIntervalState();
    }

    if (goal.interval.periods.length >= 6) return;

    goal.interval.periods.push(createDefaultIntervalPeriod());
}

function removeIntervalPeriodDraft(index) {
    const goal = getMealGoalState();

    if (!goal.interval?.periods) return;

    // первые 2 периода удалять нельзя
    if (index < 2) return;

    goal.interval.periods.splice(index, 1);

    const currentTargetIndex = parseIntervalTargetKey(goal.sheetTarget);

    if (currentTargetIndex === index) {
        goal.sheetTarget = null;
    } else if (currentTargetIndex !== null && currentTargetIndex > index) {
        goal.sheetTarget = getIntervalTargetKey(currentTargetIndex - 1);
    }
}

// ============   Вспомогательные расчёты
function getMealGoalState() {
    if (!state.mealGoal) {
        state.mealGoal = {};
    }

    const goal = state.mealGoal;

    // daily
    if (!goal.daily || typeof goal.daily !== 'object') {
        goal.daily = { calories: '', protein: 0, fat: 0, carbs: 0 };
    }

    // weekday
    if (!goal.weekday || typeof goal.weekday !== 'object') {
        goal.weekday = {
            days: [],
            calories: '',
            protein: 0,
            fat: 0,
            carbs: 0
        };
    }
    if (!Array.isArray(goal.weekday.days)) {
        goal.weekday.days = [];
    }

    if (!goal.pendingKcalUpdate || typeof goal.pendingKcalUpdate !== 'object') {
        goal.pendingKcalUpdate = {
            targetKey: null,
            value: 0
        };
    }

    // interval
    if (!goal.interval || typeof goal.interval !== 'object') {
        goal.interval = createDefaultIntervalState();
    }

    if (!Array.isArray(goal.interval.periods) || goal.interval.periods.length < 2) {
        goal.interval = createDefaultIntervalState();
    }

    // interval
    if (!goal.interval || typeof goal.interval !== 'object') {
        goal.interval = createDefaultIntervalState();
    }

    if (!Array.isArray(goal.interval.periods)) {
        goal.interval.periods = [];
    }

    // ограничиваем максимум 6, но БЕЗ map-пересоздания
    if (goal.interval.periods.length > 6) {
        goal.interval.periods.length = 6;
    }

    // нормализуем каждый период В ТОМ ЖЕ ОБЪЕКТЕ
    goal.interval.periods.forEach(period => {
        if (!period || typeof period !== 'object') return;

        if (!period.id) {
            period.id = crypto.randomUUID();
        }

        period.days = period?.days || '';

        if (!period.goal || typeof period.goal !== 'object') {
            period.goal = createEmptySingleGoal();
        }

        period.goal.calories = period.goal?.calories || '';
        period.goal.protein = Number(period.goal?.protein || 0);
        period.goal.fat = Number(period.goal?.fat || 0);
        period.goal.carbs = Number(period.goal?.carbs || 0);
    });

    while (goal.interval.periods.length < 2) {
        goal.interval.periods.push(createDefaultIntervalPeriod());
    }



    // sheet target
    if (typeof goal.sheetTarget === 'undefined') {
        goal.sheetTarget = null; // 'daily' | 'weekday' | 'interval-first' | 'interval-second'
    }
    if (typeof goal.activeBlock === 'undefined') {
        goal.activeBlock = null; // 'daily' | 'weekday' | 'interval'
    }
    if (!MEAL_GOAL_MAIN_TABS.includes(goal.mainTab)) {
        goal.mainTab = 'nutrition';
    }
    if (typeof goal.uiTab === 'undefined') {
        goal.uiTab = goal.activeBlock || 'daily';
    }
    if (!MEAL_GOAL_NUTRITION_TABS.includes(goal.uiTab)) {
        goal.uiTab = 'daily';
    }

    const activityTargets = getMealGoalActivityTargets();
    const activityHydrationKey = state.selectedCycleId || '';
    if (!goal.activity || typeof goal.activity !== 'object' || goal.activityHydrationKey !== activityHydrationKey) {
        goal.activity = {
            activeKcal: activityTargets.activeKcal ? String(activityTargets.activeKcal) : '',
            steps: activityTargets.steps ? String(activityTargets.steps) : ''
        };
        goal.activityHydrationKey = activityHydrationKey;
    }

    return goal;
}
// ============ helpers для валидации и сохранения цели

function calcMealGoalKcalFromMacros(goal) {
    return Math.round(
        (Number(goal.protein || 0) * 4) +
        (Number(goal.carbs || 0) * 4) +
        (Number(goal.fat || 0) * 9)
    );
}

function isSingleGoalValid(goal) {
    const targetCalories = Number(goal?.calories || 0);
    if (!targetCalories) return false;

    const calculatedCalories = calcMealGoalKcalFromMacros(goal);
    return calculatedCalories === targetCalories;
}

function isIntervalPeriodEmpty(period) {
    if (!period) return true;

    const days = Number(period.days || 0);
    const calories = Number(period.goal?.calories || 0);
    const protein = Number(period.goal?.protein || 0);
    const fat = Number(period.goal?.fat || 0);
    const carbs = Number(period.goal?.carbs || 0);

    return !days && !calories && !protein && !fat && !carbs;
}

function isIntervalPeriodComplete(period) {
    if (!period) return false;

    const days = Number(period.days || 0);
    if (!days) return false;

    return isSingleGoalValid(period.goal || {});
}

function isLastIntervalPeriodComplete(periods = []) {
    if (!Array.isArray(periods) || !periods.length) return false;

    const last = periods[periods.length - 1];
    return isIntervalPeriodComplete(last);
}

function canEditIntervalPeriod(goalState, index) {
    if (index === 0) return true;

    const prevPeriod = goalState.interval?.periods?.[index - 1];
    return isIntervalPeriodComplete(prevPeriod);
}

function getFirstInvalidIntervalPeriodIndex(periods = []) {
    return periods.findIndex(period => !isIntervalPeriodComplete(period));
}

function hasExtraEmptyIntervalPeriod(periods = []) {
    return periods.some((period, index) => index >= 1 && isIntervalPeriodEmpty(period));
}
function formatGoalSummary(goal) {
    return `${goal.calories} ккал • Б ${goal.protein} / Ж ${goal.fat} / У ${goal.carbs}`;
}

function clearSingleGoal(goal) {
    goal.calories = '';
    goal.protein = 0;
    goal.fat = 0;
    goal.carbs = 0;
}

function resetIntervalDraft(interval) {
    interval.periods = [
        createDefaultIntervalPeriod(),
        createDefaultIntervalPeriod()
    ];
}

function getMealGoalTabTargetKey(blockKey, goalState = getMealGoalState()) {
    if (blockKey === 'daily' && goalState.sheetTarget === 'daily') {
        return 'daily';
    }

    if (blockKey === 'weekday' && goalState.sheetTarget === 'weekday') {
        return 'weekday';
    }

    if (blockKey === 'interval') {
        const currentIntervalIndex = parseIntervalTargetKey(goalState.sheetTarget);
        if (currentIntervalIndex !== null) {
            return getIntervalTargetKey(currentIntervalIndex);
        }

        const periods = Array.isArray(goalState.interval?.periods)
            ? goalState.interval.periods
            : [];
        const filledIndex = periods.findIndex(period => !isIntervalPeriodEmpty(period));
        return getIntervalTargetKey(filledIndex === -1 ? 0 : filledIndex);
    }

    return blockKey === 'weekday' ? 'weekday' : 'daily';
}

function getMealGoalVisibleTabKey(goalState = getMealGoalState()) {
    if (goalState.uiTab === 'daily' || goalState.uiTab === 'weekday' || goalState.uiTab === 'interval') {
        return goalState.uiTab;
    }

    if (goalState.sheetTarget === 'daily' || goalState.sheetTarget === 'weekday') {
        return goalState.sheetTarget;
    }

    if (parseIntervalTargetKey(goalState.sheetTarget) !== null) {
        return 'interval';
    }

    if (goalState.activeBlock === 'daily' || goalState.activeBlock === 'weekday' || goalState.activeBlock === 'interval') {
        return goalState.activeBlock;
    }

    return 'daily';
}

function syncMealGoalTabUi(tabKey) {
    const page = document.querySelector('.meal-goal-page');
    if (!page) return;

    page.querySelectorAll('.meal-goal-tab').forEach(button => {
        button.classList.toggle('active', button.dataset.goalTab === tabKey);
        button.classList.toggle('is-active', button.dataset.goalTab === tabKey);
    });

    page.querySelectorAll('.meal-goal-tab-panel').forEach(panel => {
        panel.classList.toggle('is-active', panel.dataset.goalTab === tabKey);
    });
}

function setMealGoalVisibleTab(tabKey) {
    const goal = getMealGoalState();
    goal.uiTab = tabKey;
    goal.sheetTarget = getMealGoalTabTargetKey(tabKey, goal);

    syncMealGoalTabUi(tabKey);
    updateMealGoalSaveButtonState();
}

function activateMealGoalBlock(blockKey) {
    const goal = getMealGoalState();

    if (goal.activeBlock && goal.activeBlock !== blockKey) {
        if (blockKey !== 'daily') {
            clearSingleGoal(goal.daily);
        }

        if (blockKey !== 'weekday') {
            goal.weekday.days = [];
            clearSingleGoal(goal.weekday);
        }

        if (blockKey !== 'interval') {
            resetIntervalDraft(goal.interval);
        }

        goal.sheetTarget = null;
    }

    goal.activeBlock = blockKey;
    goal.uiTab = blockKey;
    goal.sheetTarget = getMealGoalTabTargetKey(blockKey, goal);
}

function updateMacrosPickerState(row, active, label, clearBtn = null) {
    if (!row) return;

    row.classList.toggle('active', !!active);
    row.classList.toggle('disabled', !active);

    const valueBtn = row.querySelector('.meal-goal-macros-value-btn');

    if (valueBtn) {
        valueBtn.disabled = !active;

        if (typeof label === 'string') {
            valueBtn.textContent = label;
        }
    }


}

function updateMealGoalClearButtonState(clearBtn, active) {
    if (!clearBtn) return;

    clearBtn.classList.toggle('disabled', !active);
    clearBtn.disabled = !active;
}

function getEditableGoalByTarget(targetKey) {
    const goal = getMealGoalState();

    if (targetKey === 'daily') return goal.daily;
    if (targetKey === 'weekday') return goal.weekday;

    const intervalIndex = parseIntervalTargetKey(targetKey);
    if (intervalIndex !== null) {
        return goal.interval?.periods?.[intervalIndex]?.goal || null;
    }

    return null;
}

function setPendingKcalUpdate(targetKey, value) {
    const goal = getMealGoalState();
    goal.pendingKcalUpdate = {
        targetKey,
        value: Number(value || 0)
    };
}

function clearPendingKcalUpdate(targetKey = null) {
    const goal = getMealGoalState();

    if (!targetKey || goal.pendingKcalUpdate?.targetKey === targetKey) {
        goal.pendingKcalUpdate = {
            targetKey: null,
            value: 0
        };
    }
}

function getPendingKcalUpdate(targetKey) {
    const goal = getMealGoalState();
    if (goal.pendingKcalUpdate?.targetKey !== targetKey) return 0;
    return Number(goal.pendingKcalUpdate?.value || 0);
}

function applyPendingKcalUpdate(targetKey) {
    const goal = getMealGoalState();
    const nextValue = getPendingKcalUpdate(targetKey);

    if (!nextValue) return;

    const intervalIndex = parseIntervalTargetKey(targetKey);

    // ===== interval =====
    if (intervalIndex !== null) {
        const period = goal.interval?.periods?.[intervalIndex];
        if (!period || !period.goal) return;

        goal.activeBlock = 'interval';
        goal.sheetTarget = targetKey;

        period.goal.calories = String(nextValue);

        clearPendingKcalUpdate(targetKey);
        renderMealGoalPage();
        return;
    }

    // ===== daily =====
    if (targetKey === 'daily') {
        goal.activeBlock = 'daily';
        goal.sheetTarget = 'daily';
        goal.daily.calories = String(nextValue);

        clearPendingKcalUpdate(targetKey);
        renderMealGoalPage();
        return;
    }

    // ===== weekday =====
    if (targetKey === 'weekday') {
        goal.activeBlock = 'weekday';
        goal.sheetTarget = 'weekday';
        goal.weekday.calories = String(nextValue);

        clearPendingKcalUpdate(targetKey);
        renderMealGoalPage();
        return;
    }
}


function isMealGoalValid() {
    return getMealGoalSaveValidity();
}

function isWeekdayGoalReadyForSave(goalState) {
    const selectedDays = normalizeDays(goalState.weekday?.days || []);
    if (!selectedDays.length) return false;

    return isSingleGoalValid(goalState.weekday);
}

function isIntervalGoalReadyForSave(goalState) {
    const periods = goalState.interval?.periods || [];
    if (!periods.length) return false;

    let hasAtLeastOneComplete = false;

    for (let i = 0; i < periods.length; i++) {
        const period = periods[i];

        // пустые хвостовые периоды после заполненных не считаем валидными
        if (isIntervalPeriodEmpty(period)) {
            // если после пустого есть заполненный — структура сломана
            const hasFilledAfter = periods.slice(i + 1).some(p => !isIntervalPeriodEmpty(p));
            if (hasFilledAfter) return false;
            break;
        }

        // каждый непустой период обязан быть полным и валидным
        if (!isIntervalPeriodComplete(period)) {
            return false;
        }

        hasAtLeastOneComplete = true;
    }

    return hasAtLeastOneComplete;
}

function getMealGoalSaveValidity() {
    const goalState = getMealGoalState();

    if (goalState.mainTab === 'activity') {
        const activeKcal = Number(goalState.activity?.activeKcal || 0);
        const steps = Number(goalState.activity?.steps || 0);
        const currentTargets = getMealGoalActivityTargets();

        return activeKcal > 0
            || steps > 0
            || Number(currentTargets.activeKcal || 0) > 0
            || Number(currentTargets.steps || 0) > 0;
    }

    if (goalState.sheetTarget === 'daily') {
        return isSingleGoalValid(goalState.daily);
    }

    if (goalState.sheetTarget === 'weekday') {
        return isWeekdayGoalReadyForSave(goalState);
    }

    const intervalIndex = parseIntervalTargetKey(goalState.sheetTarget);
    if (intervalIndex !== null || goalState.activeBlock === 'interval') {
        return isIntervalGoalReadyForSave(goalState);
    }

    return false;
}

function updateMealGoalSaveButtonState() {
    const saveBtn = document.querySelector('.meal-goal-top-btn-save');
    const valid = getMealGoalSaveValidity();

    if (saveBtn) {
        saveBtn.disabled = !valid;
        saveBtn.classList.toggle('disabled', !valid);
    }

    if (state.currentPage === 'meal' && state.mealView === 'goal') {
        setMealBottomNavOverlayMode({
            visible: true,
            onBack: () => closeMealOverlayAndShowMealMain(),
            actionText: 'Сохранить цель',
            onAction: async () => {
                try {
                    const ok = await saveMealGoalToCycle();
                    if (!ok) return;

                    showToast('Пресет сохранён');
                    renderMealGoalPage();
                    renderMealMainScreen();
                } catch (e) {
                    console.error(e);
                    showToast('Не удалось сохранить');
                }
            },
            actionDisabled: !valid
        });
    }
}


async function saveMealGoalToCycle() {
    const goalState = getMealGoalState();
    const cycleRef = getCycleDocRef();
    const currentCycle = getSelectedCycle();
    const currentConfig = currentCycle?.mealGoalConfig || {};

    if (goalState.mainTab === 'activity') {
        const activeKcal = Math.max(0, Math.round(Number(goalState.activity?.activeKcal || 0) || 0));
        const steps = Math.max(0, Math.round(Number(goalState.activity?.steps || 0) || 0));

        if (!activeKcal && !steps) {
            const nextConfig = { ...currentConfig };
            delete nextConfig.activityTargets;

            await saveMealGoalConfigPatch(cycleRef, {
                ...currentConfig,
                activityTargets: deleteField()
            });

            patchMealGoalConfigInLocalState(nextConfig);
            return true;
        }

        const nextConfig = normalizeMealGoalConfigForState({
            ...currentConfig,
            activityTargets: {
                activeKcal,
                steps,
                updatedAt: Date.now()
            }
        });

        await saveMealGoalConfigPatch(cycleRef, nextConfig);
        patchMealGoalConfigInLocalState(nextConfig);
        return true;
    }

    // daily
    if (goalState.sheetTarget === 'daily') {
        if (!isSingleGoalValid(goalState.daily)) {
            showToast('Сначала приведи Б/Ж/У точно к калориям');
            return false;
        }

        const nextConfig = {
            ...currentConfig,
            baseGoal: {
                calories: Number(goalState.daily.calories || 0),
                protein: Number(goalState.daily.protein || 0),
                fat: Number(goalState.daily.fat || 0),
                carbs: Number(goalState.daily.carbs || 0),
                updatedAt: Date.now()
            }
        };

        await saveMealGoalConfigPatch(cycleRef, nextConfig);

        patchMealGoalConfigInLocalState(nextConfig);

        clearSingleGoal(goalState.daily);
        goalState.sheetTarget = null;
        return true;
    }

    // weekday
    if (goalState.sheetTarget === 'weekday') {
        const selectedDays = normalizeDays(goalState.weekday.days);

        if (!selectedDays.length) {
            showToast('Выбери хотя бы один день');
            return false;
        }

        if (!isSingleGoalValid(goalState.weekday)) {
            showToast('Сначала приведи Б/Ж/У точно к калориям');
            return false;
        }

        const existing = Array.isArray(currentConfig.weekdayPresets)
            ? currentConfig.weekdayPresets
            : [];

        const exactMatch = existing.find(preset => areSameDays(preset.days, selectedDays));

        const partialConflict = existing.find(preset => {
            if (exactMatch && preset.id === exactMatch.id) return false;
            return hasDaysOverlap(preset.days, selectedDays);
        });

        if (partialConflict) {
            showToast('На один из выбранных дней уже задан пресет');
            return false;
        }

        const newPreset = {
            id: exactMatch?.id || `wd_${selectedDays.join('_')}_${Date.now()}`,
            days: selectedDays,
            goal: {
                calories: Number(goalState.weekday.calories || 0),
                protein: Number(goalState.weekday.protein || 0),
                fat: Number(goalState.weekday.fat || 0),
                carbs: Number(goalState.weekday.carbs || 0)
            },
            updatedAt: Date.now()
        };

        const nextWeekdayPresets = exactMatch
            ? existing.map(preset => preset.id === exactMatch.id ? newPreset : preset)
            : [...existing, newPreset];

        const nextConfig = normalizeMealGoalConfigForState({
            ...currentConfig,
            weekdayPresets: nextWeekdayPresets
        });

        await saveMealGoalConfigPatch(cycleRef, {
            ...currentConfig,
            weekdayPresets: nextWeekdayPresets,
            intervalPreset: deleteField()
        });

        patchMealGoalConfigInLocalState(nextConfig);

        goalState.weekday.days = [];
        clearSingleGoal(goalState.weekday);
        goalState.sheetTarget = null;
        return true;
    }


    // interval
    const intervalTargetIndex = parseIntervalTargetKey(goalState.sheetTarget);

    if (intervalTargetIndex !== null) {
        const periods = Array.isArray(goalState.interval?.periods)
            ? goalState.interval.periods
            : [];

        if (periods.length < 2) {
            showToast('Нужно минимум 2 периода');
            return false;
        }

        const emptyPeriodIndex = periods.findIndex((period, index) => {
            return index >= 1 && isIntervalPeriodEmpty(period);
        });

        if (emptyPeriodIndex !== -1) {
            showToast(`Период ${emptyPeriodIndex + 1} пустой. Заполните его или удалите пустой период`);
            return false;
        }

        const incompletePeriodIndex = periods.findIndex(period => !isIntervalPeriodComplete(period));

        if (incompletePeriodIndex !== -1) {
            showToast(`Период ${incompletePeriodIndex + 1} заполнен не до конца. Сначала приведи Б/Ж/У точно к калориям`);
            return false;
        }

        const normalizedPeriods = periods.map((period, index) => ({
            id: period.id || `period_${index + 1}_${Date.now()}`,
            days: Number(period.days || 0),
            goal: {
                calories: Number(period.goal?.calories || 0),
                protein: Number(period.goal?.protein || 0),
                fat: Number(period.goal?.fat || 0),
                carbs: Number(period.goal?.carbs || 0)
            }
        }));

        const nextConfig = normalizeMealGoalConfigForState({
            ...currentConfig,
            intervalPreset: {
                startDate: state.selectedDate || formatLocalDate(new Date()),
                periods: normalizedPeriods,
                updatedAt: Date.now()
            },
            weekdayPresets: []
        });

        await saveMealGoalConfigPatch(cycleRef, {
            ...currentConfig,
            intervalPreset: nextConfig.intervalPreset,
            weekdayPresets: []
        });

        patchMealGoalConfigInLocalState(nextConfig);

        resetIntervalDraft(goalState.interval);
        goalState.sheetTarget = null;

        return true;
    }

    showToast('Нечего сохранять');
    return false;
}

async function clearMealGoalFromCycle() {
    const cycleRef = getCycleDocRef();

    await clearMealGoalConfig(cycleRef);

    state.mealGoal = null;
}



function calcPercentFromMacros(goal) {
    const calories = Number(goal.calories || 0);
    if (!calories) {
        return { protein: 0, fat: 0, carbs: 0, total: 0 };
    }

    const proteinPct = ((Number(goal.protein || 0) * 4) / calories) * 100;
    const fatPct = ((Number(goal.fat || 0) * 9) / calories) * 100;
    const carbsPct = ((Number(goal.carbs || 0) * 4) / calories) * 100;

    return {
        protein: proteinPct,
        fat: fatPct,
        carbs: carbsPct,
        total: proteinPct + fatPct + carbsPct
    };
}


function getMacroLabel(macroKey) {
    if (macroKey === 'protein') return 'Белки';
    if (macroKey === 'fat') return 'Жиры';
    return 'Углеводы';
}

// ======== функция форматирования числа с пробелами

function formatNumberWithSpaces(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

// ======== top bar для страницы цели

function renderMealGoalTopBar() {
    const target = mealOverlayEl || document.getElementById('root');
    const title = createElement('h3', 'meal-goal-page-title', 'Цели');

    target.querySelector('.meal-goal-sticky-header')?.remove();
    target.querySelector('.meal-goal-page-title')?.remove();
    target.querySelector('.meal-goal-top-bar')?.remove();

    const stickyHeader = document.createElement('div');
    stickyHeader.className = 'meal-goal-sticky-header';

    const topBar = document.createElement('div');
    topBar.className = 'meal-goal-top-bar';
    stickyHeader.append(topBar, title);
    target.prepend(stickyHeader);
    updateMealGoalSaveButtonState();

    requestAnimationFrame(() => {
        const watchEl = target.querySelector('.meal-goal-page');
        if (watchEl) {
            setupCreateFoodStickyTitleBorder({
                titleEl: title,
                watchEl
            });
        }
    });
}


function buildGoalChipTitle(goal) {
    return `${goal.calories} ккал • Б ${goal.protein} / Ж ${goal.fat} / У ${goal.carbs}`;
}



function renderMealGoalWeekdaysBlock() {
    const goal = getMealGoalState();
    const wrap = createElement('div', 'meal-goal-weekdays-wrap');

    const days = [
        { num: 1, label: 'Пн' },
        { num: 2, label: 'Вт' },
        { num: 3, label: 'Ср' },
        { num: 4, label: 'Чт' },
        { num: 5, label: 'Пт' },
        { num: 6, label: 'Сб' },
        { num: 7, label: 'Вс' }
    ];

    const selectedDays = Array.isArray(goal.weekdayDays) ? goal.weekdayDays : [];

    days.forEach(day => {
        const btn = createElement(
            'button',
            `meal-goal-weekday-btn ${selectedDays.includes(day.num) ? 'active' : ''}`,
            day.label
        );
        btn.type = 'button';

        btn.onclick = () => {
            const currentDays = Array.isArray(goal.weekdayDays) ? goal.weekdayDays : [];
            const exists = currentDays.includes(day.num);

            if (exists) {
                goal.weekdayDays = currentDays.filter(item => item !== day.num);
            } else {
                goal.weekdayDays = [...currentDays, day.num].sort((a, b) => a - b);
            }

            goal.mode = goal.weekdayDays.length ? 'weekday' : 'base';
            renderMealGoalPage();
        };

        wrap.append(btn);
    });

    return wrap;
}

function renderMealGoalIntervalBlock() {
    const goal = getMealGoalState();
    const wrap = createElement('div', 'meal-goal-interval-wrap');

    const firstInput = createElement('input', 'meal-goal-interval-input');
    firstInput.type = 'text';
    firstInput.inputMode = 'numeric';
    firstInput.placeholder = '1';
    firstInput.value = goal.intervalFirstSpan || '';

    const secondInput = createElement('input', 'meal-goal-interval-input');
    secondInput.type = 'text';
    secondInput.inputMode = 'numeric';
    secondInput.placeholder = '1';
    secondInput.value = goal.intervalSecondSpan || '';

    firstInput.oninput = (e) => {
        goal.intervalFirstSpan = e.target.value.replace(/[^\d]/g, '');
        if (goal.intervalFirstSpan) {
            goal.mode = 'interval-first';
        }
    };

    secondInput.oninput = (e) => {
        goal.intervalSecondSpan = e.target.value.replace(/[^\d]/g, '');
        if (goal.intervalFirstSpan && goal.intervalSecondSpan) {
            goal.mode = 'interval-second';
        }
    };

    const label = createElement('div', 'meal-goal-interval-label', 'через');

    wrap.append(firstInput, label, secondInput);
    return wrap;
}


function buildGoalSummaryNode(goal) {
    const g = normalizeGoal(goal || {});
    const root = createElement('span', 'meal-goal-summary-inline');

    const kcal = createElement('span', 'meal-goal-summary-kcal', `${g.calories} Ккал`);
    const dot = createElement('span', 'meal-goal-summary-dot', '•');

    const pLabel = createElement('span', 'meal-goal-summary-macro-label meal-goal-summary-macro-label-protein', 'белки-');
    const pValue = createElement('span', 'meal-goal-summary-macro-value meal-goal-summary-macro-value-protein', `${g.protein},`);

    const sep1 = createElement('span', 'meal-goal-summary-separator', '/');

    const fLabel = createElement('span', 'meal-goal-summary-macro-label meal-goal-summary-macro-label-fat', 'жиры-');
    const fValue = createElement('span', 'meal-goal-summary-macro-value meal-goal-summary-macro-value-fat', `${g.fat},`);

    const sep2 = createElement('span', 'meal-goal-summary-separator', '/');

    const cLabel = createElement('span', 'meal-goal-summary-macro-label meal-goal-summary-macro-label-carbs', 'углеводы-');
    const cValue = createElement('span', 'meal-goal-summary-macro-value meal-goal-summary-macro-value-carbs', `${g.carbs}`);

    root.append(kcal, dot, pLabel, pValue, sep1, fLabel, fValue, sep2, cLabel, cValue);
    return root;
}

function buildWeekdayTitleNode(days = []) {
    const root = createElement('span', 'meal-goal-preset-title-days-wrap');
    const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

    normalizeDays(days).forEach((day, index) => {
        if (index > 0) {
            root.append(createElement('span', 'meal-goal-preset-title-separator', ','));
        }

        root.append(createElement('span', 'meal-goal-preset-title-day', dayNames[day - 1] || ''));
    });

    return root;
}

function buildIntervalTitleNode(periods = []) {
    const root = createElement('span', 'meal-goal-preset-title-interval-wrap');
    root.append(createElement('span', 'meal-goal-preset-title-label', 'Чередование'));

    periods.forEach((item, index) => {
        root.append(createElement('span', 'meal-goal-preset-title-separator', index === 0 ? ' ' : '/'));
        root.append(createElement('span', 'meal-goal-preset-title-days', String(item.days)));
    });

    return root;
}

function buildIntervalSubtitleNode(periods = []) {
    const root = createElement('span', 'meal-goal-preset-interval-subtitle-wrap');

    periods.forEach((item, index) => {
        if (index > 0) {
            root.append(createElement('span', 'meal-goal-preset-chip-part-separator', '·'));
        }

        const periodWrap = createElement('span', 'meal-goal-preset-interval-part');
        const idx = createElement('span', 'meal-goal-preset-interval-index', `${index + 1}:`);
        const summary = buildGoalSummaryNode(item.goal);

        periodWrap.append(idx, summary);
        root.append(periodWrap);
    });

    return root;
}

function renderSavedMealGoalPresets() {
    const config = getMealGoalConfigFromSelectedCycle();
    const wrap = createElement('div', 'meal-goal-presets');

    if (!config) {
        wrap.append(createElement('div', 'meal-goal-presets-empty', 'Пресеты не заданы'));
        return wrap;
    }

    if (config.baseGoal?.calories) {
        const chip = createPresetChip(
            createElement('span', 'meal-goal-preset-title-text', 'Каждый день'),
            buildGoalSummaryNode(config.baseGoal),
            async () => {
                const cycleRef = getCycleDocRef();
                const current = getSelectedCycle()?.mealGoalConfig || {};

                const nextConfig = { ...current };
                delete nextConfig.baseGoal;

                await saveMealGoalConfigPatch(cycleRef, {
                    ...current,
                    baseGoal: deleteField()
                });

                patchMealGoalConfigInLocalState(nextConfig);

                renderMealGoalPage();
                renderMealMainScreen();
            }
        );
        wrap.append(chip);
    }

    (config.weekdayPresets || []).forEach(preset => {
        const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
        const title = (preset.days || []).map(day => dayNames[day - 1]).join(', ');

        const chip = createPresetChip(
            buildWeekdayTitleNode(preset.days || []),
            buildGoalSummaryNode(preset.goal),
            async () => {
                const cycleRef = getCycleDocRef();
                const current = getSelectedCycle()?.mealGoalConfig || {};

                const filtered = (current.weekdayPresets || []).filter(item => item.id !== preset.id);

                const nextConfig = {
                    ...current,
                    weekdayPresets: filtered
                };

                await saveMealGoalConfigPatch(cycleRef, {
                    ...current,
                    weekdayPresets: filtered
                });

                patchMealGoalConfigInLocalState(nextConfig);

                renderMealGoalPage();
                renderMealMainScreen();
            }
        );

        wrap.append(chip);
    });

    if (config.intervalPreset) {
        const p = config.intervalPreset;

        const periods = Array.isArray(p.periods)
            ? p.periods
            : (
                p.firstSpanDays && p.secondSpanDays
                    ? [
                        { days: p.firstSpanDays, goal: p.firstGoal },
                        { days: p.secondSpanDays, goal: p.secondGoal }
                    ]
                    : []
            );

        const safePeriods = periods
            .map(item => ({
                days: Number(item?.days || 0),
                goal: normalizeGoal(item?.goal || {})
            }))
            .filter(item => item.days > 0 && Number(item.goal.calories || 0) > 0);

        if (safePeriods.length) {
            const chip = createPresetChip(
                buildIntervalTitleNode(safePeriods),
                buildIntervalSubtitleNode(safePeriods),
                async () => {
                    const cycleRef = getCycleDocRef();
                    const current = getSelectedCycle()?.mealGoalConfig || {};

                    const nextConfig = { ...current };
                    delete nextConfig.intervalPreset;

                    await saveMealGoalConfigPatch(cycleRef, {
                        ...current,
                        intervalPreset: deleteField()
                    });

                    patchMealGoalConfigInLocalState(nextConfig);

                    renderMealGoalPage();
                    renderMealMainScreen();
                }
            );

            wrap.append(chip);
        }
    }

    return wrap;
}

function createPresetChip(titleContent, subtitleContent, onDelete) {
    const chip = createElement('div', 'meal-goal-preset-chip');

    const content = createElement('div', 'meal-goal-preset-chip-content');

    const titleEl = createElement('div', 'meal-goal-preset-chip-title');
    if (titleContent instanceof Node) {
        titleEl.append(titleContent);
    } else {
        titleEl.textContent = String(titleContent || '');
    }

    const subEl = createElement('div', 'meal-goal-preset-chip-subtitle');
    if (subtitleContent instanceof Node) {
        subEl.append(subtitleContent);
    } else {
        subEl.textContent = String(subtitleContent || '');
    }

    const delBtn = createElement('button', 'meal-goal-preset-chip-delete');
    delBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24">
                             <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                             <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                         </svg>
        `;
    delBtn.type = 'button';
    delBtn.onclick = (e) => {
            e.stopPropagation();

            openConfirmModal('Удалить пресет?', () => {
                if (typeof onDelete === 'function') {
                    onDelete();
                }
            });
        };

    content.append(titleEl, subEl);
    chip.append(content, delBtn);

    return chip;
}

function renderDailyGoalBlock(goalState) {
    const block = createElement('div', 'meal-goal-section avryday');

    const isActive = Number(goalState.daily.calories || 0) > 0;

    const clearBtn = createMealGoalClearButton({
        active: isActive,
        onClear: () => {
            clearSingleGoal(goalState.daily);
            clearPendingKcalUpdate('daily');
            goalState.sheetTarget = null;
            kcalInput.value = '';

            updateMacrosPickerState(
                macrosRow,
                false,
                buildGoalSummaryShort(goalState.daily)
            );

            updateMealGoalClearButtonState(clearBtn, false);

            if (dailyHint) {
                dailyHint.style.display = 'none';
            }
        }
    });

    const title = createElement('div', 'meal-goal-section-title', 'Цель на каждый день');

    const kcalInput = createElement('input', 'meal-goal-kcal-input');
    const dailyHint = createPendingKcalHintBlock('daily');
    kcalInput.type = 'text';
    kcalInput.inputMode = 'numeric';
    kcalInput.placeholder = 'ккал';
    kcalInput.value = goalState.daily.calories || '';

    const kcalWrap = createElement('div', 'meal-goal-kcal-wrap');
    kcalWrap.append(kcalInput);

    const macrosRow = createMealGoalMacrosPickerRow({
        label: buildGoalSummaryShort(goalState.daily),
        active: isActive,
        onOpen: () => {
            activateMealGoalBlock('daily');
            goalState.sheetTarget = 'daily';

            if (!Number(goalState.daily.calories || 0)) {
                showToast('Сначала введи калории');
                return;
            }

            openMealGoalSheet('daily');
        }
    });

    const content = createMealGoalSectionContent(macrosRow, kcalWrap);

    kcalInput.oninput = (e) => {
        activateMealGoalBlock('daily');

        const clean = e.target.value.replace(/[^\d]/g, '');
        goalState.daily.calories = clean;

        if (e.target.value !== clean) {
            e.target.value = clean;
        }

        updateMacrosPickerState(
            macrosRow,
            Number(clean) > 0,
            buildGoalSummaryShort(goalState.daily)
        );

        updateMealGoalClearButtonState(clearBtn, Number(clean) > 0);
    };

    title.append(clearBtn);
    block.append(title, content, dailyHint);
    return block;
}

function renderWeekdayGoalBlock(goalState) {
    const block = createElement('div', 'meal-goal-section');
    const title = createElement('div', 'meal-goal-section-title', 'Задать цель на определённый день');

    const daysWrap = createElement('div', 'meal-goal-days-wrap');
    const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

    const hasDays = goalState.weekday.days.length > 0;
    const hasFullWeekdayGoal = hasDays && Number(goalState.weekday.calories || 0) > 0;

    const clearBtn = createMealGoalClearButton({
        active: hasDays,
        onClear: () => {
            goalState.weekday.days = [];
            clearSingleGoal(goalState.weekday);
            clearPendingKcalUpdate('weekday');
            goalState.sheetTarget = null;
            kcalInput.value = '';
            kcalInput.disabled = true;

            daysWrap.querySelectorAll('.meal-goal-day-btn').forEach(btn => {
                btn.classList.remove('active');
            });

            updateMacrosPickerState(
                macrosRow,
                false,
                buildGoalSummaryShort(goalState.weekday),

            );
            updateMealGoalClearButtonState(clearBtn, false);

            if (weekdayHint) {
                weekdayHint.style.display = 'none';
            }
        }
    });

    const kcalInput = createElement('input', 'meal-goal-kcal-input');
    kcalInput.type = 'text';
    kcalInput.inputMode = 'numeric';
    kcalInput.placeholder = 'ккал';
    kcalInput.value = goalState.weekday.calories || '';
    kcalInput.disabled = !goalState.weekday.days.length;

    const kcalWrap = createElement('div', 'meal-goal-kcal-wrap');
    const weekdayHint = createPendingKcalHintBlock('weekday');
    kcalWrap.append(kcalInput);

    const macrosRow = createMealGoalMacrosPickerRow({
        label: buildGoalSummaryShort(goalState.weekday),
        active: hasFullWeekdayGoal,
        onOpen: () => {
            activateMealGoalBlock('weekday');
            goalState.sheetTarget = 'weekday';

            if (!goalState.weekday.days.length || !Number(goalState.weekday.calories || 0)) {
                showToast('Сначала введи калории');
                return;
            }

            openMealGoalSheet('weekday');
        }
    });

    const content = createMealGoalSectionContent(macrosRow, kcalWrap);

    dayNames.forEach((label, index) => {
        const dayNum = index + 1;
        const active = goalState.weekday.days.includes(dayNum);

        const btn = createElement(
            'button',
            `meal-goal-day-btn ${active ? 'active' : ''}`,
            label
        );
        btn.type = 'button';

        btn.onclick = () => {
            activateMealGoalBlock('weekday');

            if (goalState.weekday.days.includes(dayNum)) {
                goalState.weekday.days = goalState.weekday.days.filter(item => item !== dayNum);
                btn.classList.remove('active');
            } else {
                goalState.weekday.days = [...goalState.weekday.days, dayNum].sort((a, b) => a - b);
                btn.classList.add('active');
            }

            const hasDays = goalState.weekday.days.length > 0;
            kcalInput.disabled = !hasDays;

            if (!hasDays) {
                goalState.weekday.calories = '';
                kcalInput.value = '';
            }

            const hasSelectedDays = goalState.weekday.days.length > 0;
            const hasFullGoal = hasSelectedDays && Number(goalState.weekday.calories || 0) > 0;

            updateMacrosPickerState(
                macrosRow,
                hasFullGoal,
                buildGoalSummaryShort(goalState.weekday)
            );

            updateMealGoalClearButtonState(clearBtn, hasSelectedDays);
        };

        daysWrap.append(btn);
    });

    kcalInput.oninput = (e) => {
        activateMealGoalBlock('weekday');

        const clean = e.target.value.replace(/[^\d]/g, '');
        goalState.weekday.calories = clean;

        if (e.target.value !== clean) {
            e.target.value = clean;
        }

        const hasSelectedDays = goalState.weekday.days.length > 0;
        const hasFullGoal = hasSelectedDays && Number(clean) > 0;

        updateMacrosPickerState(
            macrosRow,
            hasFullGoal,
            buildGoalSummaryShort(goalState.weekday)
        );

        updateMealGoalClearButtonState(clearBtn, hasSelectedDays);
    };
    title.append(clearBtn);
    block.append( title, daysWrap, content, weekdayHint);
    return block;
}

function renderIntervalGoalBlock(goalState) {
    const block = createElement('div', 'meal-goal-section');
    const title = createElement('div', 'meal-goal-section-title', 'Чередование');

    const grid = createElement('div', 'meal-goal-interval-grid');

    const periods = Array.isArray(goalState.interval?.periods)
        ? goalState.interval.periods
        : [];

    periods.forEach((period, index) => {
        const getCurrentPeriod = () => goalState.interval.periods[index];
        const periodLocked = !canEditIntervalPeriod(goalState, index);

        const card = renderIntervalSideCard({
            title: `${index + 1}-й период`,
            targetKey: getIntervalTargetKey(index),
            daysValue: period.days,
            kcalValue: period.goal.calories,
            getSummary: () => buildGoalSummaryShort(getCurrentPeriod().goal),

            daysDisabled: periodLocked,
            lockedMessage: 'Сначала полностью заполни предыдущий период',

            onDaysInput: (value) => {
                activateMealGoalBlock('interval');
                getCurrentPeriod().days = value;

                if (!value) {
                    clearSingleGoal(getCurrentPeriod().goal);
                }

                updateMealGoalPageState();
            },

            onKcalInput: (value) => {
                activateMealGoalBlock('interval');
                getCurrentPeriod().goal.calories = value;
                updateMealGoalPageState();
            },

            canOpenMacros: !periodLocked
                && !!getCurrentPeriod().days
                && Number(getCurrentPeriod().goal.calories || 0) > 0,

            onOpenMacros: () => {
                if (periodLocked) {
                    showToast('Сначала полностью заполни предыдущий период');
                    return;
                }

                activateMealGoalBlock('interval');

                const currentPeriod = getCurrentPeriod();
                const days = currentPeriod?.days;
                const calories = Number(currentPeriod?.goal?.calories || 0);

                if (!days) {
                    showToast('Сначала введи дни');
                    return;
                }

                if (!calories) {
                    showToast('Сначала введи калории');
                    return;
                }

                goalState.sheetTarget = getIntervalTargetKey(index);
                openMealGoalSheet(getIntervalTargetKey(index));
            },

            onClearMacros: () => {
                const period = getCurrentPeriod();
                if (!period) return;

                period.days = '';
                clearSingleGoal(period.goal);
                clearPendingKcalUpdate(getIntervalTargetKey(index));

                if (goalState.sheetTarget === getIntervalTargetKey(index)) {
                    goalState.sheetTarget = null;
                }

                renderMealGoalPage();
            },

            deletable: index >= 2,
            onDelete: () => {
                removeIntervalPeriodDraft(index);
                renderMealGoalPage();
            }
        });

        grid.append(card);
    });

    block.append(title, grid);

    if (periods.length < 6) {
        const isLastComplete = isLastIntervalPeriodComplete(periods);

        const addBtn = createElement(
                'button',
                `btn btn-primary meal-goal-add-period-btn ${isLastComplete ? '' : 'disabled'}`
            );

        addBtn.innerHTML = `
                        добавить период
                    `;
        addBtn.type = 'button';
            addBtn.disabled = !isLastComplete;

            addBtn.onclick = () => {
                if (!isLastIntervalPeriodComplete(goalState.interval?.periods || [])) {
                    showToast('Сначала полностью заполни последний период');
                    return;
                }

                activateMealGoalBlock('interval');

            addIntervalPeriodDraft();
            renderMealGoalPage();
        };

        block.append(addBtn);
    }

    return block;
}

function createMealActivityGoalCard({ kind, title, description, value, placeholder, unit, icon, onInput }) {
    const card = createElement('div', `meal-goal-activity-card meal-goal-activity-card--${kind}`);
    const iconEl = createElement('div', 'meal-goal-activity-card-icon');
    iconEl.innerHTML = icon;

    const text = createElement('div', 'meal-goal-activity-card-text');
    text.append(
        createElement('div', 'meal-goal-activity-card-title', title),
        createElement('div', 'meal-goal-activity-card-description', description)
    );

    const head = createElement('div', 'meal-goal-activity-card-head');
    head.append(iconEl, text);

    const inputWrap = createElement('div', 'meal-goal-activity-input-wrap');
    const input = createElement('input', 'meal-goal-activity-input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.placeholder = placeholder;
    input.value = value || '';

    const unitEl = createElement('span', 'meal-goal-activity-input-unit', unit);
    inputWrap.append(input, unitEl);

    input.addEventListener('input', (e) => {
        const clean = e.target.value.replace(/[^\d]/g, '');
        if (e.target.value !== clean) {
            e.target.value = clean;
        }
        onInput?.(clean);
        updateMealGoalSaveButtonState();
    });

    card.append(head, inputWrap);
    return card;
}

function renderMealActivityGoalBlock(goalState) {
    const block = createElement('div', 'meal-goal-section meal-goal-activity-section');
    const title = createElement('div', 'meal-goal-section-title', 'Цели по активности');
    const hint = createElement(
        'div',
        'meal-goal-activity-hint',
        'Эти цели будут отображаться в подробной сводке рядом с данными Apple Health.'
    );

    const grid = createElement('div', 'meal-goal-activity-grid');
    const activeCard = createMealActivityGoalCard({
        kind: 'active',
        title: 'Активные ккал',
        description: 'Цель по движению за день.',
        value: goalState.activity?.activeKcal || '',
        placeholder: '700',
        unit: 'ккал',
        icon: `
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M13.8 2.4c.7 2.9-.4 4.7-1.8 6.2-1.3 1.4-2.8 2.7-2.8 5 0 1.4.7 2.7 1.8 3.4-.2-2.2.8-3.5 2-4.8.9 1.3 2.4 2.5 2.4 4.7 1.3-.9 2.1-2.5 2.1-4.4 0-2.4-1.3-4.2-2.5-5.9-.8-1.1-1.5-2.2-1.2-4.2Z"></path>
                <path d="M7.2 10.4c-1.1 1.3-1.7 2.8-1.7 4.5a6.5 6.5 0 0 0 13 0c0-1.3-.3-2.5-.9-3.6"></path>
            </svg>
        `,
        onInput: (value) => {
            goalState.mainTab = 'activity';
            goalState.activity.activeKcal = value;
        }
    });

    const stepsCard = createMealActivityGoalCard({
        kind: 'steps',
        title: 'Шаги',
        description: 'Ориентир по активности за день.',
        value: goalState.activity?.steps || '',
        placeholder: '10000',
        unit: 'шагов',
        icon: `
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8.1 4.1c1.5 0 2.5 1.3 2.5 3.1 0 2.2-1.1 4.6-3 4.6-1.6 0-2.6-1.4-2.6-3.4 0-2.5 1.2-4.3 3.1-4.3ZM15.9 2.7c1.9 0 3.1 1.8 3.1 4.3 0 2-1 3.4-2.6 3.4-1.9 0-3-2.4-3-4.6 0-1.8 1-3.1 2.5-3.1ZM7.2 13.2c1.9 0 3.4 1.4 3.4 3.1 0 1.6-1.2 2.9-3 2.9-1.9 0-3.3-1.3-3.3-3 0-1.8 1.2-3 2.9-3ZM16.8 11.8c1.7 0 2.9 1.2 2.9 3 0 1.7-1.4 3-3.3 3-1.8 0-3-1.3-3-2.9 0-1.7 1.5-3.1 3.4-3.1Z"></path>
            </svg>
        `,
        onInput: (value) => {
            goalState.mainTab = 'activity';
            goalState.activity.steps = value;
        }
    });

    grid.append(activeCard, stepsCard);
    block.append(title, hint, grid);
    return block;
}


function buildGoalSummaryShort(goal) {
    const hasAny = Number(goal.calories || 0) || Number(goal.protein || 0) || Number(goal.fat || 0) || Number(goal.carbs || 0);
    if (!hasAny) return 'Б/Ж/У';

    return `Б ${goal.protein || 0} · Ж ${goal.fat || 0} · У ${goal.carbs || 0}`;
}

function createMealGoalMacrosPickerRow({ label, active, onOpen }) {
    const row = createElement(
        'div',
        `meal-goal-macros-row ${active ? 'active' : 'disabled'}`
    );

    const valueBtn = createElement('button', 'meal-goal-macros-value-btn', label);
    valueBtn.type = 'button';
    valueBtn.disabled = !active;
    valueBtn.onclick = onOpen;

    row.append(valueBtn);
    return row;
}

function createMealGoalClearButton({ active, onClear }) {
    const clearBtn = createElement(
        'button',
        `meal-goal-macros-clear-btn ${active ? '' : 'disabled'}`
        );
        clearBtn.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 56 56"><title>Arrow-2-circlepath SVG Icon</title><path fill="currentColor" d="M53.949 26.303h-3.087c-1.24-11.47-11.11-20.597-22.873-20.597c-6.851 0-13.07 3.11-17.307 8c-.857.97-.722 2.163.157 2.794c.902.631 1.96.429 2.705-.405a19.12 19.12 0 0 1 14.445-6.558a19.074 19.074 0 0 1 18.997 16.766h-3.358c-1.6 0-2.028 1.082-1.15 2.321l5.026 7.189c.721 1.037 1.803 1.06 2.547 0l5.047-7.166c.902-1.262.474-2.344-1.149-2.344m-51.898 4.8h3.087c1.24 11.47 11.11 20.575 22.85 20.575c6.896 0 13.116-3.133 17.353-8c.811-.97.698-2.186-.158-2.817c-.901-.631-1.96-.406-2.704.428c-3.47 4.034-8.654 6.558-14.49 6.558A19.05 19.05 0 0 1 9.014 31.103h3.358c1.6 0 2.028-1.104 1.15-2.32l-5.049-7.19c-.72-1.036-1.78-1.059-2.524 0L.901 28.76C0 30 .428 31.104 2.051 31.104"/></svg>
            `;


    clearBtn.type = 'button';
    clearBtn.disabled = !active;
    clearBtn.onclick = onClear;

    return clearBtn;
}

function createMealGoalSectionContent(...children) {
    const content = createElement('div', 'meal-goal-section-content');
    content.append(...children);
    return content;
}

function createPendingKcalHintBlock(targetKey) {
    const pendingValue = getPendingKcalUpdate(targetKey);

    const wrap = createElement('div', 'meal-goal-updated-kcal-hint');
    if (!pendingValue) {
        wrap.style.display = 'none';
        return wrap;
    }

    wrap.style.display = 'flex';

    const editableGoal = getEditableGoalByTarget(targetKey);
    const currentCalories = Number(editableGoal?.calories || 0);
    const nextCalories = Number(pendingValue || 0);

    const text = createElement('div', 'meal-goal-updated-kcal-text');
    const label = createElement('div', 'meal-goal-updated-kcal-label', 'Калорийность превышена ');
    const value = createElement('div', 'meal-goal-updated-kcal-value', `на ${nextCalories} ккал`);

    const editBtn = createElement('button', 'meal-goal-updated-kcal-btn', 'Изменить');
    editBtn.type = 'button';
    editBtn.onclick = () => {
        applyPendingKcalUpdate(targetKey);
    };

    text.append(label, editBtn);
    wrap.append(text, value);

    return wrap;
}


function renderIntervalSideCard({
    title,
    targetKey,
    daysValue,
    kcalValue,
    getSummary,
    onDaysInput,
    onKcalInput,
    canOpenMacros,
    onOpenMacros,
    onClearMacros,
    onDelete = null,
    deletable = false,
    daysDisabled = false,
    lockedMessage = 'Сначала полностью заполни предыдущий период'
}) {
    const card = createElement('div', 'meal-goal-interval-card');

    const hasAnyValue =
        Number(daysValue || 0) > 0 ||
        Number(kcalValue || 0) > 0 ||
        getSummary() !== 'Б/Ж/У';

    const titleEl = createElement('div', 'meal-goal-interval-title', title);

    let deleteBtn = null;
    if (deletable && typeof onDelete === 'function') {
        deleteBtn = createElement('button', 'meal-goal-interval-delete-btn');
        deleteBtn.type = 'button';
        deleteBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24">
                <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
            </svg>
        `;
        deleteBtn.type = 'button';
            deleteBtn.onclick = (e) => {
                e.stopPropagation();
                openConfirmModal('Удалить период?', () => {
                    onDelete();
                });
            };
    }

    if (deleteBtn) {
        titleEl.append(deleteBtn);
    }

    const clearBtn = createMealGoalClearButton({
        active: hasAnyValue && !daysDisabled,
        onClear: () => {
            onClearMacros();
            clearPendingKcalUpdate(targetKey);

            daysInput.value = '';
            kcalInput.value = '';
            kcalInput.disabled = true;

            updateMacrosPickerState(
                macrosRow,
                false,
                getSummary()
            );

            updateMealGoalClearButtonState(clearBtn, false);

            if (kcalHint) {
                kcalHint.style.display = 'none';
            }
        }
    });

    const daysClear = createElement('div', 'block-days-clear');
    const daysInput = createElement(
        'input',
        `meal-goal-kcal-input ${daysDisabled ? 'disabled' : ''}`
    );
    daysInput.type = 'text';
    daysInput.inputMode = 'numeric';
    daysInput.placeholder = 'дни';
    daysInput.value = daysValue || '';
    daysInput.disabled = !!daysDisabled;

    if (daysDisabled) {
        daysInput.onclick = () => showToast(lockedMessage);
    }

    const kcalInput = createElement(
        'input',
        `meal-goal-kcal-input ${daysDisabled ? 'disabled' : ''}`
    );
    kcalInput.type = 'text';
    kcalInput.inputMode = 'numeric';
    kcalInput.placeholder = 'ккал';
    kcalInput.value = kcalValue || '';
    kcalInput.disabled = !!daysDisabled || !Number(daysValue || 0);

    if (daysDisabled) {
        kcalInput.onclick = () => showToast(lockedMessage);
    }

    const kcalHint = createPendingKcalHintBlock(targetKey);

    const kcalWrap = createElement('div', 'meal-goal-kcal-wrap');
    kcalWrap.append(kcalInput);

    const macrosRow = createMealGoalMacrosPickerRow({
        label: getSummary(),
        active: canOpenMacros,
        onOpen: onOpenMacros
    });

    daysInput.oninput = (e) => {
        if (daysDisabled) {
            showToast(lockedMessage);
            return;
        }

        activateMealGoalBlock('interval');

        const clean = e.target.value.replace(/[^\d]/g, '');
        if (e.target.value !== clean) {
            e.target.value = clean;
        }

        onDaysInput(clean);
        clearPendingKcalUpdate(targetKey);

        const hasDays = Number(clean) > 0;
        kcalInput.disabled = !hasDays;

        if (!hasDays) {
            kcalInput.value = '';
            onKcalInput('');
            updateMacrosPickerState(macrosRow, false, getSummary());
            updateMealGoalClearButtonState(clearBtn, false);

            if (kcalHint) {
                kcalHint.style.display = 'none';
            }

            return;
        }

        const hasFullGoal = hasDays && Number(kcalInput.value || 0) > 0;

        updateMacrosPickerState(macrosRow, hasFullGoal, getSummary());
        updateMealGoalClearButtonState(clearBtn, hasDays && !daysDisabled);
        updateMealGoalSaveButtonState();
    };

    kcalInput.oninput = (e) => {
        if (daysDisabled) {
            showToast(lockedMessage);
            return;
        }

        activateMealGoalBlock('interval');

        const clean = e.target.value.replace(/[^\d]/g, '');
        if (e.target.value !== clean) {
            e.target.value = clean;
        }

        onKcalInput(clean);
        clearPendingKcalUpdate(targetKey);

        const hasDays = Number(daysInput.value || 0) > 0;
        const hasFullGoal = hasDays && Number(clean) > 0;

        updateMacrosPickerState(macrosRow, hasFullGoal, getSummary());
        updateMealGoalClearButtonState(clearBtn, hasDays && !daysDisabled);
        updateMealGoalSaveButtonState();
    };

    daysClear.append(daysInput, clearBtn);
    card.append(titleEl, daysClear, kcalWrap, macrosRow, kcalHint);

    return card;
}
// ============   Страница
function renderMealGoalPage() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const overlayPage = createElement('div', 'meal-goal-overlay-wrap');
    attachMealOverlayBottomNavSync(overlayPage, updateMealGoalSaveButtonState);
    openMealOverlay(overlayPage);
    renderMealGoalTopBar();

    const goal = getMealGoalState();

    const page = createElement('div', 'meal-goal-page');

    const presets = renderSavedMealGoalPresets();





    const dailyBlock = renderDailyGoalBlock(goal);
    const weekdayBlock = renderWeekdayGoalBlock(goal);
    const intervalBlock = renderIntervalGoalBlock(goal);

    const goalSectionsWrap = createElement('div', 'meal-goal-sections-wrap');
    goalSectionsWrap.append(dailyBlock, weekdayBlock, intervalBlock);

    page.append(presets, goalSectionsWrap);
    overlayPage.append(page);
}
let mealGoalSaveInFlight = false;

const handleMealGoalSaveAction = async () => {
    if (mealGoalSaveInFlight || !getMealGoalSaveValidity()) return;

    mealGoalSaveInFlight = true;
    updateMealGoalSaveButtonState();

    try {
        const ok = await saveMealGoalToCycle();
        if (!ok) return;

        showToast('Цель сохранена');
        renderMealGoalPage();
        renderMealMainScreen();
    } catch (e) {
        console.error(e);
        showToast('Не удалось сохранить');
    } finally {
        mealGoalSaveInFlight = false;
        updateMealGoalSaveButtonState();
    }
};

updateMealGoalSaveButtonState = function () {
    const saveBtn = document.querySelector('.meal-goal-top-btn-save');
    const goalState = getMealGoalState();
    const valid = getMealGoalSaveValidity();
    const actionText = goalState.mainTab === 'activity' ? 'Сохранить активность' : 'Сохранить цель';

    if (saveBtn) {
        syncMealOverlayTopbarActionButton(saveBtn, {
            text: actionText,
            label: actionText,
            disabled: mealGoalSaveInFlight || !valid,
            onClick: () => {
                void handleMealGoalSaveAction();
            }
        });
    }
};

renderMealGoalTopBar = function () {
    const target = mealOverlayEl || document.getElementById('root');
    if (!target) return;

    const title = createElement('h3', 'meal-goal-page-title', 'Задать цель');
    const saveBtn = createMealOverlayTopbarActionButton({
        text: 'Сохранить цель',
        label: 'Сохранить цель',
        disabled: true,
        onClick: () => {
            void handleMealGoalSaveAction();
        }
    });
    saveBtn.classList.add('meal-goal-top-btn-save');

    target.querySelector('.meal-goal-sticky-header')?.remove();
    target.querySelector('.meal-goal-page-title')?.remove();
    target.querySelector('.meal-goal-inline-topbar')?.remove();

    const stickyHeader = createElement('div', 'meal-goal-sticky-header');
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: () => closeMealOverlayAndShowMealMain(),
        actions: [saveBtn]
    });
    topBar.classList.add('meal-search-topbar--product-search-page', 'meal-goal-inline-topbar');

    stickyHeader.append(topBar, title);
    target.prepend(stickyHeader);
    updateMealGoalSaveButtonState();

    requestAnimationFrame(() => {
        const watchEl = target.querySelector('.meal-goal-page');
        if (watchEl) {
            setupCreateFoodStickyTitleBorder({
                titleEl: title,
                watchEl
            });
        }
    });
};

renderMealGoalPage = function () {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const overlayPage = createElement('div', 'meal-goal-overlay-wrap');
    attachMealOverlayTopbarMode(overlayPage);
    openMealOverlay(overlayPage);
    renderMealGoalTopBar();

    const goal = getMealGoalState();
    const activeTab = getMealGoalVisibleTabKey(goal);
    goal.uiTab = activeTab;
    goal.sheetTarget = getMealGoalTabTargetKey(activeTab, goal);

    const page = createElement('div', 'meal-goal-page');
    const presets = renderSavedMealGoalPresets();
    const dailyBlock = renderDailyGoalBlock(goal);
    const weekdayBlock = renderWeekdayGoalBlock(goal);
    const intervalBlock = renderIntervalGoalBlock(goal);

    const goalTabsOrder = ['daily', 'weekday', 'interval'];
    const tabsWrap = createElement('div', 'meal-goal-tabs-wrap');
    const tabsRow = createElement('div', 'meal-goal-tabs');

    const tabDaily = createElement('button', 'meal-goal-tab', 'На каждый день');
    const tabWeekday = createElement('button', 'meal-goal-tab', 'По дням');
    const tabInterval = createElement('button', 'meal-goal-tab', 'Чередование');
    tabDaily.type = 'button';
    tabWeekday.type = 'button';
    tabInterval.type = 'button';
    tabDaily.dataset.goalTab = 'daily';
    tabWeekday.dataset.goalTab = 'weekday';
    tabInterval.dataset.goalTab = 'interval';

    const tabButtonsMap = {
        daily: tabDaily,
        weekday: tabWeekday,
        interval: tabInterval
    };

    const tabsIndicator = createElement('div', 'meal-goal-tabs-indicator');
    tabsIndicator.innerHTML = `
        <svg class="meal-goal-tabs-indicator-svg" viewBox="0 0 16 7" width="16" height="7" aria-hidden="true">
            <path d="M0 7 L8 0 L16 7 Z" fill="#f2f2f7"/>
        </svg>
    `;

    const tabsSpacerLeft = createElement('div', 'meal-goal-tabs-spacer');
    const tabsSpacerRight = createElement('div', 'meal-goal-tabs-spacer');
    tabsRow.append(tabsSpacerLeft, tabDaily, tabWeekday, tabInterval, tabsSpacerRight);
    tabsWrap.append(tabsRow, tabsIndicator);

    const carousel = createElement('div', 'meal-goal-tab-carousel');
    const panelDaily = createElement('div', 'meal-goal-tab-panel');
    const panelWeekday = createElement('div', 'meal-goal-tab-panel');
    const panelInterval = createElement('div', 'meal-goal-tab-panel');
    panelDaily.dataset.goalTab = 'daily';
    panelWeekday.dataset.goalTab = 'weekday';
    panelInterval.dataset.goalTab = 'interval';
    panelDaily.append(dailyBlock);
    panelWeekday.append(weekdayBlock);
    panelInterval.append(intervalBlock);
    carousel.append(panelDaily, panelWeekday, panelInterval);

    function blurMealGoalInputs() {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && page.contains(activeEl)) {
            activeEl.blur();
        }
    }

    function applyGoalTabActiveClasses(tabKey = goal.uiTab || activeTab) {
        Object.values(tabButtonsMap).forEach(button => button.classList.remove('active'));
        tabButtonsMap[tabKey]?.classList.add('active');
    }

    function syncGoalTabsIndicatorToActive(tabKey = goal.uiTab || activeTab) {
        const btn = tabButtonsMap[tabKey];
        if (!btn) return;

        const wrapRect = tabsWrap.getBoundingClientRect();
        const btnRect = btn.getBoundingClientRect();
        const left = Math.round(btnRect.left - wrapRect.left);
        const width = Math.round(btnRect.width);

        tabsIndicator.style.transition =
            'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        tabsIndicator.style.transform = `translate3d(${left}px, 0, 0)`;
        tabsIndicator.style.width = `${width}px`;
    }

    function getGoalCarouselTabT() {
        const pageWidth = carousel.clientWidth || 0;
        if (pageWidth <= 0) {
            return Math.max(0, goalTabsOrder.indexOf(goal.uiTab || activeTab));
        }

        const raw = carousel.scrollLeft / pageWidth;
        return Math.max(0, Math.min(goalTabsOrder.length - 1, raw));
    }

    function syncGoalTabsIndicatorToCarouselScroll({ animated = false } = {}) {
        const leftIdx = Math.min(goalTabsOrder.length - 1, Math.max(0, Math.floor(getGoalCarouselTabT())));
        const rightIdx = Math.min(goalTabsOrder.length - 1, leftIdx + 1);
        const frac = getGoalCarouselTabT() - leftIdx;

        const btnLeft = tabButtonsMap[goalTabsOrder[leftIdx]];
        const btnRight = tabButtonsMap[goalTabsOrder[rightIdx]];
        if (!btnLeft || !btnRight) return;

        const wrapRect = tabsWrap.getBoundingClientRect();
        const rectLeft = btnLeft.getBoundingClientRect();
        const rectRight = btnRight.getBoundingClientRect();

        const left = (rectLeft.left - wrapRect.left) + ((rectRight.left - rectLeft.left) * frac);
        const width = Math.max(12, rectLeft.width + ((rectRight.width - rectLeft.width) * frac));

        tabsIndicator.style.transition = animated
            ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'none';
        tabsIndicator.style.transform = `translate3d(${left}px, 0, 0)`;
        tabsIndicator.style.width = `${width}px`;
    }

    function commitGoalVisibleTab(tabKey) {
        goal.uiTab = tabKey;
        goal.sheetTarget = getMealGoalTabTargetKey(tabKey, goal);
        applyGoalTabActiveClasses(tabKey);
        updateMealGoalSaveButtonState();
    }

    function applyGoalTabPreviewFromCarouselScroll() {
        if (!goalTabsOrder.length || !carousel.clientWidth) return;

        const idx = Math.min(goalTabsOrder.length - 1, Math.max(0, Math.round(getGoalCarouselTabT())));
        const tabKey = goalTabsOrder[idx];
        if (!tabKey) return;

        applyGoalTabActiveClasses(tabKey);
        syncGoalTabsIndicatorToCarouselScroll({ animated: false });
    }

    let goalCarouselRaf = 0;
    function scheduleGoalCarouselFrame() {
        if (goalCarouselRaf) return;
        goalCarouselRaf = requestAnimationFrame(() => {
            goalCarouselRaf = 0;
            applyGoalTabPreviewFromCarouselScroll();
        });
    }

    let goalCarouselScrollEndTimer = 0;
    function onGoalCarouselScrollSettled() {
        if (!goalTabsOrder.length || !carousel.clientWidth) {
            commitGoalVisibleTab(goal.uiTab || activeTab);
            syncGoalTabsIndicatorToActive(goal.uiTab || activeTab);
            return;
        }

        const idx = Math.min(goalTabsOrder.length - 1, Math.max(0, Math.round(getGoalCarouselTabT())));
        const tabKey = goalTabsOrder[idx];
        if (!tabKey) return;

        if (goal.uiTab !== tabKey) {
            blurMealGoalInputs();
        }

        commitGoalVisibleTab(tabKey);
        syncGoalTabsIndicatorToCarouselScroll({ animated: false });
    }

    function scheduleGoalCarouselScrollEndFallback() {
        if (goalCarouselScrollEndTimer) {
            clearTimeout(goalCarouselScrollEndTimer);
        }

        goalCarouselScrollEndTimer = setTimeout(() => {
            goalCarouselScrollEndTimer = 0;
            onGoalCarouselScrollSettled();
        }, 140);
    }

    function syncGoalCarouselToState() {
        const idx = Math.max(0, goalTabsOrder.indexOf(goal.uiTab || activeTab));
        requestAnimationFrame(() => {
            const pageWidth = carousel.clientWidth || 0;
            if (pageWidth <= 0) return;

            const target = idx * pageWidth;
            if (Math.abs(carousel.scrollLeft - target) <= 2) return;

            const prevSnap = carousel.style.scrollSnapType;
            carousel.style.scrollSnapType = 'none';
            carousel.scrollLeft = target;
            void carousel.offsetWidth;
            carousel.style.scrollSnapType = prevSnap || '';
        });
    }

    function goToGoalTab(tabKey) {
        if (!goalTabsOrder.includes(tabKey)) return;

        const idx = goalTabsOrder.indexOf(tabKey);
        const pageWidth = carousel.clientWidth || 0;
        if (pageWidth > 0 && goal.uiTab === tabKey && Math.abs(carousel.scrollLeft - idx * pageWidth) < 6) {
            return;
        }

        if (goal.uiTab !== tabKey) {
            blurMealGoalInputs();
        }

        commitGoalVisibleTab(tabKey);
        syncGoalTabsIndicatorToActive(tabKey);

        if (pageWidth > 0) {
            const target = idx * pageWidth;
            const prevSnap = carousel.style.scrollSnapType;
            carousel.style.scrollSnapType = 'none';
            carousel.scrollLeft = target;
            void carousel.offsetWidth;
            carousel.style.scrollSnapType = prevSnap || '';
        }
    }

    tabDaily.onclick = () => goToGoalTab('daily');
    tabWeekday.onclick = () => goToGoalTab('weekday');
    tabInterval.onclick = () => goToGoalTab('interval');

    let goalTabGestureStartX = 0;
    let goalTabGestureStartY = 0;
    let goalTabPanAxis = null;
    tabsWrap.addEventListener('touchstart', (e) => {
        if (!e.touches?.length) return;
        goalTabGestureStartX = e.touches[0].clientX;
        goalTabGestureStartY = e.touches[0].clientY;
        goalTabPanAxis = null;
    }, { passive: true });
    tabsWrap.addEventListener('touchmove', (e) => {
        if (!e.touches?.length) return;
        const dx = e.touches[0].clientX - goalTabGestureStartX;
        const dy = e.touches[0].clientY - goalTabGestureStartY;
        if (!goalTabPanAxis) {
            goalTabPanAxis = resolveSwipePanAxis(dx, dy);
            if (goalTabPanAxis == null) return;
        }
        if (goalTabPanAxis === 'x' && e.cancelable) {
            e.preventDefault();
        }
    }, { passive: false });
    tabsWrap.addEventListener('touchend', () => {
        goalTabPanAxis = null;
    });
    tabsWrap.addEventListener('touchcancel', () => {
        goalTabPanAxis = null;
    });

    carousel.addEventListener('scroll', () => {
        scheduleGoalCarouselFrame();
        scheduleGoalCarouselScrollEndFallback();
    }, { passive: true });

    if ('onscrollend' in window) {
        carousel.addEventListener('scrollend', () => {
            if (goalCarouselScrollEndTimer) {
                clearTimeout(goalCarouselScrollEndTimer);
                goalCarouselScrollEndTimer = 0;
            }
            onGoalCarouselScrollSettled();
        }, { passive: true });
    }

    window.addEventListener('resize', () => {
        syncGoalCarouselToState();
        requestAnimationFrame(() => {
            syncGoalTabsIndicatorToActive(goal.uiTab || activeTab);
        });
    }, { passive: true });

    const goalSectionsWrap = createElement('div', 'meal-goal-sections-wrap');
    goalSectionsWrap.append(carousel);

    page.append(presets, tabsWrap, goalSectionsWrap);
    overlayPage.append(page);

    commitGoalVisibleTab(activeTab);
    requestAnimationFrame(() => {
        syncGoalCarouselToState();
        syncGoalTabsIndicatorToActive(activeTab);
    });
};

function createMealGoalVariantTile(tabKey, activeTab, onSelect) {
    const meta = MEAL_GOAL_NUTRITION_TAB_META[tabKey] || {};
    const tile = createElement(
        'button',
        `meal-goal-variant-tile modal-button-press-ready ${tabKey === activeTab ? 'is-active' : ''}`
    );
    tile.type = 'button';
    tile.dataset.goalVariant = tabKey;

    const title = createElement('span', 'meal-goal-variant-tile-title', meta.title || tabKey);
    const description = createElement('span', 'meal-goal-variant-tile-description', meta.description || '');
    const arrow = createElement('span', 'meal-goal-variant-tile-arrow');
    arrow.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M12.172 12L9.343 9.173l1.415-1.414L15 12l-4.242 4.242l-1.415-1.414z"></path>
        </svg>
    `;

    tile.append(title, description, arrow);
    tile.onclick = () => onSelect?.(tabKey);
    return tile;
}

function renderMealGoalNutritionPanel(goal, activeTab) {
    const panel = createElement('div', 'meal-goal-nutrition-panel');
    const activeBlockWrap = createElement('div', 'meal-goal-active-block');

    const activeBlock = activeTab === 'weekday'
        ? renderWeekdayGoalBlock(goal)
        : activeTab === 'interval'
            ? renderIntervalGoalBlock(goal)
            : renderDailyGoalBlock(goal);
    activeBlockWrap.append(activeBlock);

    const optionTitle = createElement('div', 'meal-goal-variant-title', 'Другой вариант цели');
    const optionGrid = createElement('div', 'meal-goal-variant-grid');

    MEAL_GOAL_NUTRITION_TABS
        .filter(tabKey => tabKey !== activeTab)
        .forEach(tabKey => {
            optionGrid.append(createMealGoalVariantTile(tabKey, activeTab, (nextTab) => {
                goal.mainTab = 'nutrition';
                goal.uiTab = nextTab;
                goal.sheetTarget = getMealGoalTabTargetKey(nextTab, goal);
                renderMealGoalPage();
            }));
        });

    panel.append(optionTitle, optionGrid, activeBlockWrap);
    return panel;
}

function syncMealGoalMainTabsIndicator(tabsWrap, tabsIndicator, tabButtonsMap, activeMainTab) {
    const button = tabButtonsMap[activeMainTab];
    if (!button || !tabsWrap || !tabsIndicator) return;

    const wrapRect = tabsWrap.getBoundingClientRect();
    const btnRect = button.getBoundingClientRect();
    const left = Math.round(btnRect.left - wrapRect.left);
    const width = Math.round(btnRect.width);

    tabsIndicator.style.transition =
        'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)';
    tabsIndicator.style.transform = `translate3d(${left}px, 0, 0)`;
    tabsIndicator.style.width = `${width}px`;
}

renderMealGoalPage = function () {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const overlayPage = createElement('div', 'meal-goal-overlay-wrap');
    attachMealOverlayTopbarMode(overlayPage);
    openMealOverlay(overlayPage);
    renderMealGoalTopBar();

    const goal = getMealGoalState();
    const activeMainTab = MEAL_GOAL_MAIN_TABS.includes(goal.mainTab) ? goal.mainTab : 'nutrition';
    goal.mainTab = activeMainTab;

    const activeNutritionTab = getMealGoalVisibleTabKey(goal);
    goal.uiTab = activeNutritionTab;
    if (goal.mainTab === 'nutrition') {
        goal.sheetTarget = getMealGoalTabTargetKey(activeNutritionTab, goal);
    }

    const page = createElement('div', 'meal-goal-page');
    const tabsWrap = createElement('div', 'meal-goal-tabs-wrap meal-goal-tabs-wrap--main');
    const tabsRow = createElement('div', 'meal-goal-tabs meal-goal-tabs--main');
    const tabsIndicator = createElement('div', 'meal-goal-tabs-indicator');
    tabsIndicator.innerHTML = `
        <svg class="meal-goal-tabs-indicator-svg" viewBox="0 0 16 7" width="16" height="7" aria-hidden="true">
            <path d="M0 7 L8 0 L16 7 Z" fill="#f2f2f7"></path>
        </svg>
    `;

    const nutritionTab = createElement('button', 'meal-goal-tab', 'Рацион');
    const activityTab = createElement('button', 'meal-goal-tab', 'Активность');
    nutritionTab.type = 'button';
    activityTab.type = 'button';
    nutritionTab.dataset.goalMainTab = 'nutrition';
    activityTab.dataset.goalMainTab = 'activity';

    const tabButtonsMap = {
        nutrition: nutritionTab,
        activity: activityTab
    };

    Object.entries(tabButtonsMap).forEach(([tabKey, button]) => {
        button.classList.toggle('active', tabKey === activeMainTab);
        button.onclick = () => {
            if (goal.mainTab === tabKey) return;

            const activeEl = document.activeElement;
            if (activeEl instanceof HTMLElement && page.contains(activeEl)) {
                activeEl.blur();
            }

            goal.mainTab = tabKey;
            if (tabKey === 'nutrition') {
                goal.sheetTarget = getMealGoalTabTargetKey(goal.uiTab || 'daily', goal);
            }
            renderMealGoalPage();
        };
    });

    const tabsSpacerLeft = createElement('div', 'meal-goal-tabs-spacer');
    const tabsSpacerRight = createElement('div', 'meal-goal-tabs-spacer');
    tabsRow.append(tabsSpacerLeft, nutritionTab, activityTab, tabsSpacerRight);
    tabsWrap.append(tabsRow, tabsIndicator);

    const body = createElement('div', 'meal-goal-main-panel');
    const presets = goal.mainTab === 'nutrition' ? renderSavedMealGoalPresets() : null;
    if (goal.mainTab === 'activity') {
        body.append(renderMealActivityGoalBlock(goal));
    } else {
        body.append(renderMealGoalNutritionPanel(goal, activeNutritionTab));
    }

    if (presets) {
        page.append(presets);
    }
    page.append(tabsWrap, body);
    overlayPage.append(page);

    updateMealGoalSaveButtonState();
    requestAnimationFrame(() => {
        syncMealGoalMainTabsIndicator(tabsWrap, tabsIndicator, tabButtonsMap, goal.mainTab);
    });
};
// ==============  обновляет только состояние UI страницы цели

function updateMealGoalPageState() {
    const goalState = getMealGoalState();
    const page = document.querySelector('.meal-goal-page');
    if (!page) return;

    let activeGoal = null;

    if (goalState.sheetTarget === 'daily') {
        activeGoal = goalState.daily;
    } else if (goalState.sheetTarget === 'weekday') {
        activeGoal = goalState.weekday;
    } else {
        const intervalIndex = parseIntervalTargetKey(goalState.sheetTarget);
        if (intervalIndex !== null) {
            activeGoal = goalState.interval?.periods?.[intervalIndex]?.goal || null;
        }
    }

    const hasCalories = Number(activeGoal?.calories || 0) > 0;
    const calculatedCalories = activeGoal ? calcMealGoalKcalFromMacros(activeGoal) : 0;
    const targetCalories = Number(activeGoal?.calories || 0);
    const mismatch = hasCalories && calculatedCalories !== targetCalories;

    const macroRows = page.querySelectorAll('.meal-goal-row-macro');
    macroRows.forEach(row => {
        row.classList.toggle('disabled', !hasCalories);
    });

    const kcalRow = page.querySelector('.meal-goal-row-kcal');
    if (kcalRow) {
        kcalRow.classList.toggle('mismatch', mismatch);

        const hintWrap = kcalRow.querySelector('.meal-goal-updated-kcal-hint');

        if (hintWrap && activeGoal) {
            const pendingValue = getPendingKcalUpdate(goalState.sheetTarget);
            const shouldShowHint =
                mismatch &&
                pendingValue > 0 &&
                pendingValue !== targetCalories;

            if (shouldShowHint) {
                hintWrap.style.display = 'flex';
                hintWrap.innerHTML = `
                    <div class="meal-goal-updated-kcal-text">
                        <div class="meal-goal-updated-kcal-label">Обновлённая калорийность</div>
                        <div class="meal-goal-updated-kcal-value">${formatNumberWithSpaces(pendingValue)}</div>
                    </div>
                    <button type="button" class="meal-goal-updated-kcal-btn">Изменить</button>
                `;

                const editBtn = hintWrap.querySelector('.meal-goal-updated-kcal-btn');
                if (editBtn) {
                    editBtn.onclick = () => {
                        applyPendingKcalUpdate(goalState.sheetTarget);
                    };
                }
            } else {
                hintWrap.style.display = 'none';
                hintWrap.innerHTML = '';
            }
        }
    }

    updateMealGoalSaveButtonState();
}
// ============== Строка поля калорий
function createGoalInputRow({ label, value, placeholder, suffix, onInput }) {
    const row = createElement('div', 'meal-goal-row');
    const left = createElement('div', 'meal-goal-row-label', label);

    const right = createElement('div', 'meal-goal-row-control meal-goal-row-control-kcal');
    const inputWrap = createElement('div', 'meal-goal-input-wrap');

    const input = createElement('input', 'meal-goal-input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.placeholder = placeholder || '';
    input.value = value || '';

    input.addEventListener('input', (e) => {
        onInput?.(e.target.value, input);
    });

    const suffixEl = createElement('div', 'meal-goal-input-suffix', suffix || '');
    inputWrap.append(input, suffixEl);

    const hintWrap = createElement('div', 'meal-goal-updated-kcal-hint');
    hintWrap.style.display = 'none';

    right.append(inputWrap);
    row.append(left, right, hintWrap);

    return row;
}



// ===================
function createGoalMacroSummaryRow({ macroKey, grams, percent, disabled }) {
    const row = createElement(
        'button',
        `meal-goal-row meal-goal-row-macro ${disabled ? 'disabled' : ''}`
    );
    row.type = 'button';

    const left = createElement('div', 'meal-goal-row-label', getMacroLabel(macroKey));
    const right = createElement('div', 'meal-goal-macro-values');

    const percentEl = createElement('div', 'meal-goal-macro-main', `${formatMacro(percent)}%`);
    const gramsEl = createElement('div', 'meal-goal-macro-sub', `${formatMacro(grams)} г`);

    right.append(percentEl, gramsEl);
    row.append(left, right);

    row.onclick = () => {
        const goal = getMealGoalState();
        if (!Number(goal.calories || 0)) return;
        openMealGoalSheet();
    };

    return row;
}

function getEditableMealGoalTarget() {
    const goal = getMealGoalState();

    if (goal.mode === 'interval-first') {
        return goal.intervalFirstGoal;
    }

    if (goal.mode === 'interval-second') {
        return goal.intervalSecondGoal;
    }

    return goal;
}

// =================== Bottom sheet для выбора Б/Ж/У
function openMealGoalSheet(targetKey) {
    const ITEM_HEIGHT = 52;
    const VISIBLE_ROWS = 5;
    const SIDE_PADDING_ROWS = 2;

    const goalState = getMealGoalState();

    if (targetKey) {
        goalState.sheetTarget = targetKey;
    }

    const targetGoal = getEditableGoalByTarget(goalState.sheetTarget);
    const calories = Number(targetGoal?.calories || 0);

    if (!targetGoal) {
        showToast('Сначала выбери блок цели');
        return;
    }

    if (!calories) {
        showToast('Сначала введи калории');
        return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'copy-meal-sheet-overlay';

    const sheet = document.createElement('div');
    sheet.className = 'copy-meal-sheet meal-goal-sheet meal-goal-multi-sheet';

    const header = document.createElement('div');
    header.className = 'meal-goal-sheet-header meal-goal-sheet-header-simple';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'meal-goal-sheet-icon-btn';
    closeBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24">
            <path fill="currentColor" d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59L7.11 5.7A1 1 0 0 0 5.7 7.1l4.89 4.9l-4.9 4.89a1 1 0 1 0 1.42 1.41l4.89-4.89l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4"/>
        </svg>
    `;

    const headerTitle = createElement('div', 'meal-goal-sheet-center-title', 'Граммы');

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'meal-goal-sheet-icon-btn';
    confirmBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24">
            <path fill="currentColor" d="M9.55 18.55 3.8 12.8l1.4-1.4 4.35 4.35 9.25-9.25 1.4 1.4z"/>
        </svg>
    `;

    header.append(closeBtn, headerTitle, confirmBtn);

    const draft = {
        carbs: Math.round(Number(targetGoal?.carbs || 0)),
        protein: Math.round(Number(targetGoal?.protein || 0)),
        fat: Math.round(Number(targetGoal?.fat || 0))
    };

    const body = createElement('div', 'meal-goal-sheet-body');
    const wheelsWrap = createElement('div', 'meal-goal-wheels-wrap');
    const frame = createElement('div', 'meal-goal-shared-frame');
    const fadeTop = createElement('div', 'meal-goal-wheel-fade top');
    const fadeBottom = createElement('div', 'meal-goal-wheel-fade bottom');

    const carbsCol = createMacroWheelColumn('carbs', draft.carbs);
    const proteinCol = createMacroWheelColumn('protein', draft.protein);
    const fatCol = createMacroWheelColumn('fat', draft.fat);

    wheelsWrap.append(fadeTop, fadeBottom, frame, proteinCol.wrap, fatCol.wrap, carbsCol.wrap);

    const footer = createElement('div', 'meal-goal-sheet-footer');
    const footerTitle = createElement('div', 'meal-goal-footer-title', 'Обновлённая калорийность');
    const footerSub = createElement(
        'div',
        'meal-goal-footer-sub',
        `Исходная цель: ${formatNumberWithSpaces(targetGoal?.calories || 0)}`
    );
    const footerValue = createElement('div', 'meal-goal-footer-value');

    footer.append(footerTitle, footerSub, footerValue);
    body.append(wheelsWrap, footer);
    sheet.append(header, body);
    overlay.append(sheet);
    document.body.appendChild(overlay);

    function createSpacer() {
        const spacer = document.createElement('div');
        spacer.className = 'copy-meal-sheet-spacer';
        spacer.style.height = `${ITEM_HEIGHT * SIDE_PADDING_ROWS}px`;
        return spacer;
    }

    function gramsToKcal() {
        return (draft.carbs * 4) + (draft.protein * 4) + (draft.fat * 9);
    }

    function getItemsForMacro(macroKey) {
        const max = macroKey === 'fat' ? 250 : 999;
        return Array.from({ length: max + 1 }, (_, i) => i);
    }

    function getCurrentValue(macroKey) {
        return Math.round(draft[macroKey] || 0);
    }

    function scrollWheelToIndex(wheel, index, smooth = true) {
        wheel.scrollTo({
            top: index * ITEM_HEIGHT,
            behavior: smooth ? 'smooth' : 'auto'
        });
    }

    function updateFooter() {
        const totalKcal = Math.round(gramsToKcal());
        const target = Number(targetGoal?.calories || 0);

        footerValue.textContent = formatNumberWithSpaces(totalKcal);
        footerValue.classList.remove('over', 'under', 'exact');

        const diff = totalKcal - target;

        if (diff === 0) {
            footerSub.textContent = `Точно по цели: ${formatNumberWithSpaces(target)} ккал`;
            footerValue.classList.add('exact');
        } else if (diff > 0) {
            footerSub.textContent = `Выше цели на ${formatNumberWithSpaces(diff)} ккал`;
            footerValue.classList.add('over');
        } else {
            footerSub.textContent = `Ниже цели на ${formatNumberWithSpaces(Math.abs(diff))} ккал`;
            footerValue.classList.add('under');
        }
    }

    function updateWheelVisual(wheel) {
        const items = wheel.querySelectorAll('.meal-goal-wheel-item');
        const centerIndex = Math.round(wheel.scrollTop / ITEM_HEIGHT);

        for (let i = 0; i < items.length; i++) {
            const distance = Math.abs(i - centerIndex);
            let opacity = 0.12;

            if (distance === 0) opacity = 1;
            else if (distance === 1) opacity = 0.62;
            else if (distance === 2) opacity = 0.36;
            else if (distance === 3) opacity = 0.16;

            if (items[i]._lastOpacity !== opacity) {
                items[i].style.opacity = String(opacity);
                items[i]._lastOpacity = opacity;
            }
        }
    }

    function bindWheel(column, macroKey) {
        let scrollTimer = null;

        column.wheel.addEventListener('scroll', () => {
            requestAnimationFrame(() => {
                updateWheelVisual(column.wheel);
            });

            clearTimeout(scrollTimer);

            scrollTimer = setTimeout(() => {
                const items = getItemsForMacro(macroKey);
                let index = Math.round(column.wheel.scrollTop / ITEM_HEIGHT);
                index = Math.max(0, Math.min(index, items.length - 1));

                scrollWheelToIndex(column.wheel, index);
                draft[macroKey] = Number(items[index] || 0);
                column.sub.value = String(draft[macroKey]);
                updateFooter();
            }, 40);
        });
    }

    function renderWheel(column, macroKey) {
        const items = getItemsForMacro(macroKey);
        const currentValue = getCurrentValue(macroKey);

        column.wheel.innerHTML = '';
        column.wheel.append(createSpacer());

        items.forEach((value, index) => {
            const item = document.createElement('div');
            item.className = 'meal-goal-wheel-item';
            item.style.height = `${ITEM_HEIGHT}px`;
            item.dataset.index = String(index);
            item.textContent = `${value}`;

            item.addEventListener('click', () => {
                scrollWheelToIndex(column.wheel, index);
                draft[macroKey] = Number(value || 0);
                column.sub.value = String(draft[macroKey]);
                updateFooter();
            });

            column.wheel.append(item);
        });

        column.wheel.append(createSpacer());

        const selectedIndex = Math.max(0, items.indexOf(currentValue));

        requestAnimationFrame(() => {
            scrollWheelToIndex(column.wheel, selectedIndex, false);
            updateWheelVisual(column.wheel);
        });
    }


    function getWheelItemsForMacro(macroKey) {
        if (macroKey === 'protein') {
            return Array.from({ length: 401 }, (_, i) => i);
        }

        if (macroKey === 'fat') {
            return Array.from({ length: 251 }, (_, i) => i);
        }

        if (macroKey === 'carbs') {
            return Array.from({ length: 501 }, (_, i) => i);
        }

        return Array.from({ length: 401 }, (_, i) => i);
    }

    function createMacroWheelColumn(macroKey, initialValue) {
        const wrap = createElement('div', `meal-goal-wheel-col meal-goal-wheel-col-${macroKey}`);
        const title = createElement('div', 'meal-goal-wheel-title', getMacroLabel(macroKey));

        const subInput = createElement('input', 'meal-goal-wheel-sub meal-goal-wheel-sub-input');
        subInput.type = 'text';
        subInput.inputMode = 'numeric';
        subInput.value = String(Math.round(initialValue || 0));

        const wheel = createElement('div', 'meal-goal-wheel');
        wheel.style.height = `${ITEM_HEIGHT * VISIBLE_ROWS}px`;

        wrap.append(title, subInput, wheel);

        return {
            wrap,
            title,
            sub: subInput,
            wheel,
            macroKey
        };
    }

    function renderAllWheels() {
        renderWheel(carbsCol, 'carbs');
        renderWheel(proteinCol, 'protein');
        renderWheel(fatCol, 'fat');
    }

    function closeSheet() {
        overlay.classList.remove('open');
        sheet.classList.remove('open');
        setTimeout(() => overlay.remove(), 240);
    }

    bindWheel(carbsCol, 'carbs');
    bindWheel(proteinCol, 'protein');
    bindWheel(fatCol, 'fat');

    function bindWheelInput(column, macroKey) {
        column.sub.addEventListener('input', (e) => {
            const clean = String(e.target.value || '').replace(/[^\d]/g, '');
            if (e.target.value !== clean) {
                e.target.value = clean;
            }

            if (clean === '') return;

            const nextValue = Number(clean);
            draft[macroKey] = nextValue;

            const items = getWheelItemsForMacro(macroKey);
            const targetIndex = items.indexOf(nextValue);

            if (targetIndex !== -1) {
                scrollWheelToIndex(column.wheel, targetIndex);
                updateWheelVisual(column.wheel);
            }

            updateFooter();
        });

        column.sub.addEventListener('blur', () => {
            const currentValue = Number(draft[macroKey] || 0);
            column.sub.value = String(currentValue);
        });
    }

    bindWheelInput(carbsCol, 'carbs');
    bindWheelInput(proteinCol, 'protein');
    bindWheelInput(fatCol, 'fat');

    closeBtn.onclick = closeSheet;

    confirmBtn.onclick = () => {
        targetGoal.carbs = Math.round(draft.carbs);
        targetGoal.protein = Math.round(draft.protein);
        targetGoal.fat = Math.round(draft.fat);

        const updatedCalories = calcMealGoalKcalFromMacros(targetGoal);
        const targetCalories = Number(targetGoal.calories || 0);

        if (updatedCalories > targetCalories && targetCalories > 0) {
            setPendingKcalUpdate(targetKey, updatedCalories);
        } else {
            clearPendingKcalUpdate(targetKey);
        }

        closeSheet();
        renderMealGoalPage();
    };

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeSheet();
    });

    renderAllWheels();
    carbsCol.sub.value = String(Math.round(draft.carbs || 0));
    proteinCol.sub.value = String(Math.round(draft.protein || 0));
    fatCol.sub.value = String(Math.round(draft.fat || 0));
    updateFooter();

    requestAnimationFrame(() => {
        overlay.classList.add('open');
        sheet.classList.add('open');
    });
}

// ================================ КОНЕЦ СТРАНИЦА ЦЕЛЬ

async function addFoodToMealFromDetails(food, grams, options = {}) {
    const target = options.target || captureMealWriteTarget();
    const foodId = String(options.foodId || food?.id || state.currentFoodId || '').trim();
    if (!(await waitForMealWriteAccess())) return false;
    return appendItemToSelectedMeal({
        id: crypto.randomUUID(),
        foodId,
        addedAt: Date.now(),
        grams: Number(grams || food.defaultAmount || food.baseAmount || 100),
        name: food.name || '',
        description: food.description || '',
        baseAmount: Number(food.baseAmount || 100),
        baseUnit: food.baseUnit || 'г',
        protein: Number(food.protein || 0),
        fat: Number(food.fat || 0),
        carbs: Number(food.carbs || 0),
        calories: Number(food.calories || 0)
    }, target.mealId, {
        target,
        delayMs: 260,
        deferActionHistory: true,
        errorMessage: 'Не удалось сохранить продукт в приёме'
    });
}

async function renderEditFood() {
        ensureMealShell();
        setMealBaseTopBarVisible(false);

    const foodsMap = await getFoodsMap();
    const food = foodsMap[state.currentFoodId];

    if (!food) {
        showToast('Продукт не найден');

        const backTarget = state.editFoodBackTarget || 'foodDetails';

        if (backTarget === 'recipeFoodPreview') {
            // Экран редактирования ещё не пушился в стек — возвращаемся через mealView.
            state.mealView = 'recipeFoodSearch';
            state.editFoodBackTarget = null;
            renderMealPage();
            return;
        }

        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
            return;
        }

        state.mealView = 'search';
        state.editFoodBackTarget = null;
        renderMealPage();
        return;
    }

    const container = createElement(
        'div',
        'create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only'
    );

    const handleBack = () => {
        const backTarget = state.editFoodBackTarget || 'foodDetails';

        if (backTarget === 'recipeFoodPreview') {
            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
                return;
            }
            state.mealView = 'recipeFoodPreview';
            renderMealPage();
            return;
        }

        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
            return;
        }

        state.mealView = 'foodDetails';
        renderMealPage();
    };
    let saveBtn = null;
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: 'Изменить продукт',
        label: 'Изменить продукт',
        disabled: true,
        hidden: true,
        onClick: () => saveBtn?.onclick?.()
    });
    bindMealTopbarImmediateSubmit(topBarActionBtn, () => saveBtn?.onclick);
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [topBarActionBtn]
    });

    const pageTitle = createElement('h3', 'create-food-sticky-h3', 'Редактировать продукт');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, pageTitle);

    const formScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );
    const formCard = createElement('div', 'create-food-form-card');
    let editBarcode = normalizeMealBarcode(food.barcode);
    const initialBarcode = editBarcode;

    function createFormRow(labelText, controlEl, required = true, extraClass = '') {
        const row = createElement('div', `create-food-row ${extraClass}`.trim());

        const labelWrap = createElement('div', 'create-food-row-label-wrap');
        labelWrap.append(createCreateFoodLabelBlock(labelText, required));

        const controlWrap = createElement('div', 'create-food-row-control');
        controlWrap.append(controlEl);

        row.append(labelWrap, controlWrap);
        return row;
    }

    const name = createElement('input', 'create-food-input');
    name.placeholder = 'Введите название';
    name.value = food.name || '';

    const description = document.createElement('textarea');
    description.className = 'create-food-input create-food-textarea';
    description.placeholder = 'Краткое описание';
    description.rows = 3;
    description.value = food.description || '';

    let selectedUnit = resolveFoodNutritionBasis(food);
    let selectedPortionMeasureUnit = normalizeFoodPortionUnit(food.portionSizeUnit || food.baseUnit || 'г');
    let customPortionValue = selectedUnit === 'порция'
        ? String(Number(food.baseAmount || 0) || '')
        : '';
    let isPortionModeActive = selectedUnit === 'порция';

    const unitWrap = createElement('div', 'create-food-picker-wrap');
    unitWrap.style.position = 'relative';

    const unitField = createElement('div', 'create-food-input create-food-picker-field');
    unitField.tabIndex = 0;

    const unitValue = createElement('span', 'create-food-picker-value', selectedUnit);

    const unitArrow = createElement('span', 'create-food-picker-arrow');
    unitArrow.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;

    unitField.append(unitValue, unitArrow);

    const unitDropdown = createElement('div', 'create-food-unit-dropdown');
    unitDropdown.style.display = 'none';

    FOOD_NUTRITION_BASIS_OPTIONS.forEach(unit => {
        const option = createElement('button', 'create-food-unit-dropdown-item', unit);
        option.type = 'button';

        option.onclick = (e) => {
            e.stopPropagation();
            selectedUnit = unit;
            unitValue.textContent = unit;
            unitDropdown.style.display = 'none';
            unitWrap.classList.remove('open');
            syncPortionInputState();
            validateForm();
        };

        unitDropdown.append(option);
    });

    unitField.onclick = (e) => {
        e.stopPropagation();
        const isOpen = unitDropdown.style.display === 'block';
        unitDropdown.style.display = isOpen ? 'none' : 'block';
        unitWrap.classList.toggle('open', !isOpen);
    };

    const portionUnitWrap = createElement('div', 'create-food-picker-wrap create-food-portion-unit-wrap');
    portionUnitWrap.style.position = 'relative';

    const portionUnitField = createElement('div', 'create-food-input create-food-picker-field');
    portionUnitField.tabIndex = 0;

    const portionUnitValue = createElement('span', 'create-food-picker-value', selectedPortionMeasureUnit);

    const portionUnitArrow = createElement('span', 'create-food-picker-arrow');
    portionUnitArrow.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;

    portionUnitField.append(portionUnitValue, portionUnitArrow);

    const portionUnitDropdown = createElement('div', 'create-food-unit-dropdown');
    portionUnitDropdown.style.display = 'none';

    FOOD_PORTION_MEASURE_OPTIONS.forEach(unit => {
        const option = createElement('button', 'create-food-unit-dropdown-item', unit);
        option.type = 'button';

        option.onclick = (e) => {
            e.stopPropagation();
            selectedPortionMeasureUnit = unit;
            portionUnitValue.textContent = unit;
            portionUnitDropdown.style.display = 'none';
            portionUnitWrap.classList.remove('open');
            validateForm();
        };

        portionUnitDropdown.append(option);
    });

    portionUnitField.onclick = (e) => {
        e.stopPropagation();
        if (selectedUnit !== 'порция') return;
        const isOpen = portionUnitDropdown.style.display === 'block';
        portionUnitDropdown.style.display = isOpen ? 'none' : 'block';
        portionUnitWrap.classList.toggle('open', !isOpen);
    };

    portionUnitWrap.append(portionUnitField, portionUnitDropdown);

    document.addEventListener('click', () => {
        unitDropdown.style.display = 'none';
        unitWrap.classList.remove('open');
        portionUnitDropdown.style.display = 'none';
        portionUnitWrap.classList.remove('open');
    });

    unitWrap.append(unitField, unitDropdown);

    const portion = createElement('input', 'create-food-input');
    portion.type = 'number';
    portion.inputMode = 'decimal';
    portion.placeholder = '';

    const portionControl = createElement('div', 'create-food-portion-control');
    portionControl.append(portion, portionUnitWrap);
    const portionRow = createFormRow('Размер порции', portionControl, true);

    function syncPortionInputState() {
        const isPortionMode = selectedUnit === 'порция';

        if (!isPortionMode && isPortionModeActive && String(portion.value || '').trim() !== '') {
            customPortionValue = String(portion.value).trim();
        }

        if (isPortionMode) {
            portion.value = customPortionValue || '';
            portion.placeholder = '';
        } else {
            portion.value = String(FOOD_LOCKED_PORTION_AMOUNT);
            portion.placeholder = String(FOOD_LOCKED_PORTION_AMOUNT);
            portionUnitDropdown.style.display = 'none';
            portionUnitWrap.classList.remove('open');
        }

        portion.readOnly = !isPortionMode;
        portion.classList.toggle('is-locked', !isPortionMode);
        portion.classList.toggle('create-food-input--with-portion-unit', isPortionMode);
        portionRow.classList.toggle('create-food-row--with-portion-unit', isPortionMode);
        portionUnitWrap.style.display = isPortionMode ? '' : 'none';
        isPortionModeActive = isPortionMode;
    }


    const protein = createElement('input', 'create-food-input');
    protein.type = 'number';
    protein.inputMode = 'decimal';
    protein.placeholder = '0';
    protein.value = Number(food.protein || 0);

    const fat = createElement('input', 'create-food-input');
    fat.type = 'number';
    fat.inputMode = 'decimal';
    fat.placeholder = '0';
    fat.value = Number(food.fat || 0);

    const carbs = createElement('input', 'create-food-input');
    carbs.type = 'number';
    carbs.inputMode = 'decimal';
    carbs.placeholder = '0';
    carbs.value = Number(food.carbs || 0);

    const calories = createElement('input', 'create-food-input');
    calories.type = 'number';
    calories.inputMode = 'decimal';
    calories.placeholder = '0';
    calories.value = Number(food.calories || 0);

    syncPortionInputState();

    function normalizeEditableNumber(value) {
        const raw = String(value ?? '').trim();
        if (raw === '') return '';
        const numericValue = Number(raw);
        return Number.isFinite(numericValue) ? String(numericValue) : raw;
    }

    function getEditFoodFormSnapshot() {
        return JSON.stringify({
            barcode: editBarcode,
            name: String(name.value || '').trim(),
            description: String(description.value || '').trim(),
            nutritionBasis: String(selectedUnit || '').trim(),
            portionValue: selectedUnit === 'порция'
                ? normalizeEditableNumber(portion.value)
                : String(FOOD_LOCKED_PORTION_AMOUNT),
            portionMeasureUnit: selectedUnit === 'порция'
                ? String(selectedPortionMeasureUnit || '').trim()
                : '',
            protein: normalizeEditableNumber(protein.value),
            fat: normalizeEditableNumber(fat.value),
            carbs: normalizeEditableNumber(carbs.value),
            calories: normalizeEditableNumber(calories.value)
        });
    }

    const initialEditFoodSnapshot = getEditFoodFormSnapshot();

    const barcodeControl = createMealBarcodeFormControl(
        () => editBarcode,
        () => openMealBarcodeScreen({
            purpose: 'create',
            backTarget: 'editFood',
            onResolved: (barcode) => {
                editBarcode = normalizeMealBarcode(barcode);
                barcodeControl.render();
                validateForm();
            }
        })
    );

    const rows = [
        createFormRow('Название', name, true),
        createFormRow('Описание', description, false, 'is-textarea'),
        createFormRow('Ед. изм.', unitWrap, true),
        portionRow,
        createFormRow('Белки', protein, true),
        createFormRow('Жиры', fat, true),
        createFormRow('Углеводы', carbs, true),
        createFormRow('Калории', calories, true)
    ];

    formCard.append(barcodeControl.element);
    rows.forEach(row => formCard.append(row));
    formCard.append(createCreateFoodRequiredNote());

    saveBtn = createElement('button', 'save-btn create-food-submit-btn', 'Сохранить');
    saveBtn.disabled = true;

    function syncCreateFoodTopbarAction() {
        const hasChanges = getEditFoodFormSnapshot() !== initialEditFoodSnapshot;
        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: 'Изменить продукт',
            label: 'Изменить продукт',
            hidden: !hasChanges,
            disabled: saveBtn.disabled,
            onClick: () => saveBtn?.onclick?.()
        });
    }

    function isFilled(value) {
        return String(value ?? '').trim() !== '';
    }

    function validateForm() {
        const isPortionMode = selectedUnit === 'порция';
        const allFilled =
            isFilled(name.value) &&
            isFilled(selectedUnit) &&
            isFilled(portion.value) &&
            (!isPortionMode || isFilled(selectedPortionMeasureUnit)) &&
            isFilled(protein.value) &&
            isFilled(fat.value) &&
            isFilled(carbs.value) &&
            isFilled(calories.value);

        saveBtn.disabled = !allFilled;
        saveBtn.classList.toggle('active', allFilled);
        syncCreateFoodTopbarAction();
    }

    [
        name,
        description,
        portion,
        portionUnitField,
        protein,
        fat,
        carbs,
        calories
    ].forEach(el => {
        el.addEventListener('input', validateForm);
        el.addEventListener('change', validateForm);
    });

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        const foodRef = await getFoodDocumentRef(state.currentFoodId);
        if (!foodRef) return;

        const nutritionPayload = buildFoodNutritionPayload(
            selectedUnit,
            portion.value,
            selectedPortionMeasureUnit
        );

        const updatedFood = {
            ...(editBarcode ? { barcode: editBarcode } : {}),
            name: name.value.trim(),
            nameLower: normalizeSearchText(name.value),
            searchTokens: buildMealSearchTokens([
                name.value,
                description.value,
                food.brand,
                editBarcode
            ].filter(Boolean).join(' ')),
            searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
            description: description.value.trim(),
            ...nutritionPayload,
            protein: Number(protein.value),
            fat: Number(fat.value),
            carbs: Number(carbs.value),
            calories: Number(calories.value)
        };

        await updateMealLibraryFood(foodRef, updatedFood);
        const barcodeChanged = Boolean(editBarcode && editBarcode !== initialBarcode);
        const previousGlobalCatalogId = getFoodGlobalCatalogId(food);

        if (barcodeChanged) {
            try {
                const nextGlobalCatalogId = await publishBarcodeFoodToGlobalCatalog(state.currentFoodId, {
                    ...food,
                    ...updatedFood
                });
                updatedFood.sharedGlobalCatalogId = nextGlobalCatalogId;
                updatedFood.sharedGlobalSharedAt = Date.now();
                updatedFood.sharedGlobalCreatedByUid = getCurrentAuthUid();
                if (previousGlobalCatalogId && previousGlobalCatalogId !== nextGlobalCatalogId) {
                    const globalCollection = getGlobalFoodCatalogCollection();
                    if (globalCollection) {
                        void deleteGlobalMealFoodRecord(globalCollection, previousGlobalCatalogId)
                            .catch((error) => {
                                console.warn('old barcode catalog record cleanup failed', error?.code || error);
                            });
                    }
                }
            } catch (error) {
                console.warn('edited food barcode publish failed', error?.code || error);
                showToast(
                    error?.code === 'meal/barcode-duplicate'
                        ? 'Продукт изменён, но такой штрихкод уже есть в общей базе'
                    : 'Продукт изменён локально. Не удалось добавить его в общую базу.'
                );
            }
        } else {
            await syncSharedFoodToGlobalCatalogIfNeeded(state.currentFoodId, updatedFood);
        }

        if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()) {
            foodsMapCache[state.currentFoodId] = {
                ...foodsMapCache[state.currentFoodId],
                ...updatedFood
            };
        }

        const backTarget = state.editFoodBackTarget || 'foodDetails';

        if (backTarget === 'recipeFoodPreview') {
            if (hasUnderlyingMealSearch()) {
                state.editFoodBackTarget = null;
                popMealOverlay();
                return;
            }
            state.mealView = 'recipeFoodPreview';
            state.editFoodBackTarget = null;
            renderMealPage();
            return;
        }

        if (hasUnderlyingMealSearch()) {
            state.editFoodBackTarget = null;
            popMealOverlay();
            return;
        }

        state.mealView = 'foodDetails';
        state.editFoodBackTarget = null;
        renderMealPage();
    };

    formScrollHost.append(formCard);

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, formScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: pageTitle,
            watchEl: formCard
        });
    });

    validateForm();
}

function getScaledFoodValues(food, amount) {
    const baseAmount = Number(food.baseAmount || 100) || 100;
    const currentAmount = Number(amount || food.defaultAmount || baseAmount) || baseAmount;

    const factor = currentAmount / baseAmount;

    const calories = (Number(food.calories || 0) * factor);
    const protein = (Number(food.protein || 0) * factor);
    const fat = (Number(food.fat || 0) * factor);
    const carbs = (Number(food.carbs || 0) * factor);

    const caloriesRounded = Math.round(calories);
    const proteinRounded = Number(formatMacro(protein, 1));
    const fatRounded = Number(formatMacro(fat, 1));
    const carbsRounded = Number(formatMacro(carbs, 1));

    const totalMacroCalories =
        protein * 4 +
        fat * 9 +
        carbs * 4;

    const carbsPercent = totalMacroCalories > 0 ? Math.round((carbs * 4 / totalMacroCalories) * 100) : 0;
    const fatPercent = totalMacroCalories > 0 ? Math.round((fat * 9 / totalMacroCalories) * 100) : 0;
    const proteinPercent = totalMacroCalories > 0 ? Math.round((protein * 4 / totalMacroCalories) * 100) : 0;

    return {
        amount: currentAmount,
        calories: caloriesRounded,
        protein: proteinRounded,
        fat: fatRounded,
        carbs: carbsRounded,
        carbsPercent,
        fatPercent,
        proteinPercent
    };
}

async function renderFoodDetails() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const source = state.foodDetailsSource || 'foods';
    const isFoodsSource = source === 'foods';
    const isMealSource = source === 'meal';
    const isRecipeFoodsSource = source === 'recipeFoods';
    const isFatSecretSource = source === 'fatsecret';
    const isGlobalCatalogSource = source === 'globalCatalog';
    const shouldShowSearchMealLabel = isFoodsSource || isFatSecretSource || isGlobalCatalogSource;

    let food = null;
    let currentAmount = 0;
    let showEditButton = false;
    let selectedMealId = null;
    let globalCatalogCreatedByUid = null;
    let isGlobalLinkedFood = false;
    let isGlobalImportedFood = false;
    let canEditLibraryFood = false;
    let canDeleteLibraryFood = false;
    let canShowShareControls = false;
    let mealSourceNutritionResolved = true;

    if (source === 'foods') {
        const fid = String(state.currentFoodId || '').trim();
        const cached = getCurrentMealLibraryCachedFood(fid);
        const prefill = state.foodDetailsPrefill;
        const matchingPrefill = prefill
            && String(prefill.id || '') === fid
            && String(prefill._libraryContextKey || '') === getMealLibraryContextKey()
            ? prefill
            : null;
        if (cached) {
            food = { id: fid, ...cached, ...(matchingPrefill || {}) };
        } else {
            if (matchingPrefill) {
                food = { ...matchingPrefill };
            } else {
                const libCol = getMealLibraryFoodsCollection();
                if (libCol && fid) {
                    try {
                        const foodRef = doc(libCol, fid);
                        const s = await projectMealDocumentSnapshot(foodRef, await getDoc(foodRef));
                        if (s.exists()) {
                            food = { id: s.id, ...s.data() };
                        }
                    } catch (_) {}
                }
                if (!food) {
                    const foodsMap = await getFoodsMap();
                    food = foodsMap[fid];
                }
            }
        }

        if (!food) {
            const container = createElement('div', 'create-food');
            const handleBack = () => {
                if (isRecipeFoodsSource) {
                    state.mealView = 'recipeFoodSearch';
                    renderMealPage();
                    return;
                }

                if (isFoodsSource) {
                    if (state.mealSearchReturnTab) {
                        state.mealSearchTab = state.mealSearchReturnTab;
                    }
                    state._mealSearchRestoreNoIndicatorAnim = true;
                    state._mealSearchRestoreSkipCarouselSyncOnce = true;
                    if (hasUnderlyingMealSearch()) {
                        popMealOverlay();
                    } else {
                        state.mealView = 'search';
                        renderMealPage();
                    }
                    return;
                }

                if (isMealSource) {
                    closeMealOverlayAndShowMealMain();
                    return;
                }
            };
            const { topBar } = createMealOverlayInlineTopbar({
                onBack: handleBack
            });
            container.append(
                topBar,
                createElement('h3', null, 'Продукт не найден')
            );
            attachMealOverlayTopbarMode(container);
            pushMealOverlay(container);
            return;
        }

        currentAmount = Number(food.defaultAmount || food.baseAmount || 100);
        isGlobalLinkedFood = isFoodLinkedToGlobalCatalog(food);
        isGlobalImportedFood = isFoodImportedFromGlobalCatalog(food);
        {
            const currentUid = getCurrentAuthUid();
            const sharedOwnerUid = String(food.sharedGlobalCreatedByUid || food.globalCatalogCreatedByUid || '').trim();
            const isOwnLinkedFood = !sharedOwnerUid || (currentUid && sharedOwnerUid === currentUid);
            canEditLibraryFood = !isGlobalImportedFood && (!isGlobalLinkedFood || isOwnLinkedFood);
        }
        canDeleteLibraryFood = true;
        canShowShareControls = canEditLibraryFood && !isGlobalImportedFood;
        showEditButton = canEditLibraryFood || canDeleteLibraryFood;
    } else if (isFatSecretSource) {
        const fatId = String(state.fatsecretDetails?.foodId || '').trim();
        if (!fatId) {
            showToast('Детали продукта не найдены');
            state.mealView = 'search';
            renderMealSearch();
            return;
        }

        // Кэшируем детали в state, чтобы "назад" не сбрасывалось.
        if (!state.fatsecretDetailsCache || typeof state.fatsecretDetailsCache !== 'object') {
            state.fatsecretDetailsCache = {};
        }

        let fatFood = state.fatsecretDetailsCache[fatId]?.food || null;
        if (!fatFood) {
            if (isOfflineModeActive()) {
                showToast('Офлайн-режим: детали FatSecret недоступны без интернета');
                state.mealView = 'search';
                renderMealSearch();
                return;
            }
            try {
                const resp = await fetch(resolveServerApiUrl('/api/fatsecret/food'), {
                    method: 'POST',
                    headers: await getAuthenticatedApiHeaders({ 'content-type': 'application/json' }),
                    body: JSON.stringify({ foodId: fatId })
                });
                const data = await resp.json().catch(() => null);
                if (!resp.ok) {
                    if (resp.status === 429 && data?.error === 'quota_exhausted') {
                        showToast('Лимит базы на сегодня исчерпан');
                    } else {
                        showToast('Не удалось загрузить продукт из базы');
                    }
                    state.mealView = 'search';
                    renderMealSearch();
                    return;
                }
                fatFood = data?.food || null;
                state.fatsecretDetailsCache[fatId] = { food: fatFood };
            } catch (e) {
                console.error(e);
                showToast('Нет соединения');
                state.mealView = 'search';
                renderMealSearch();
                return;
            }
        }

        const servingsRaw = fatFood?.servings?.serving;
        const servings = Array.isArray(servingsRaw) ? servingsRaw : (servingsRaw ? [servingsRaw] : []);
        if (!servings.length) {
            showToast('Нет данных о порциях');
            state.mealView = 'search';
            renderMealSearch();
            return;
        }

        const pick =
            servings.find((s) => String(s.metric_serving_unit || '').toLowerCase() === 'g' && Number(s.metric_serving_amount || 0) === 100) ||
            servings.find((s) => String(s.metric_serving_unit || '').toLowerCase() === 'g') ||
            servings[0];

        const baseAmount = Number(pick.metric_serving_amount || 100) || 100;
        const baseUnitRaw = String(pick.metric_serving_unit || 'g');
        const baseUnit = baseUnitRaw.toLowerCase() === 'g' ? 'г' : baseUnitRaw;

        food = {
            name: String(fatFood?.food_name || state.fatsecretDetails?.fromSearch?.name || 'Продукт').trim(),
            description: String(fatFood?.food_description || state.fatsecretDetails?.fromSearch?.brand || '').trim(),
            baseAmount,
            baseUnit,
            protein: Number(pick.protein || 0),
            fat: Number(pick.fat || 0),
            carbs: Number(pick.carbohydrate || 0),
            calories: Number(pick.calories || 0)
        };

        currentAmount = Number(state.fatsecretDetails?.draftAmount || baseAmount || 100);
        showEditButton = false;
    } else if (isGlobalCatalogSource) {
        const gCol = getGlobalFoodCatalogCollection();
        const gid = String(state.currentFoodId || '').trim();
        if (!gCol || !gid) {
            showToast('Запись каталога не найдена');
            state.mealView = 'search';
            renderMealSearch();
            return;
        }

        if (isOfflineModeActive()) {
            showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
            state.mealView = 'search';
            renderMealSearch();
            return;
        }

        const catSnap = await getDoc(doc(gCol, gid));
        if (!catSnap.exists()) {
            showToast('Запись каталога не найдена');
            state.mealView = 'search';
            renderMealSearch();
            return;
        }

        const row = catSnap.data() || {};
        globalCatalogCreatedByUid = String(row.createdByUid || '') || null;

        // The author works with the editable local copy instead of the
        // read-only catalog projection opened from barcode search results.
        if (globalCatalogCreatedByUid && globalCatalogCreatedByUid === getCurrentAuthUid()) {
            const localFoodId = await findLocalFoodIdByGlobalCatalogId(gid);
            if (localFoodId) {
                state.foodDetailsSource = 'foods';
                state.currentFoodId = localFoodId;
                return renderFoodDetails();
            }
        }

        food = {
            name: String(row.name || 'Продукт').trim(),
            description: String(row.description || '').trim(),
            barcode: normalizeMealBarcode(row.barcode),
            baseAmount: Number(row.baseAmount || 100),
            baseUnit: String(row.baseUnit || 'г'),
            protein: Number(row.protein || 0),
            fat: Number(row.fat || 0),
            carbs: Number(row.carbs || 0),
            calories: Number(row.calories || 0)
        };

        currentAmount = Number(row.defaultAmount ?? row.baseAmount ?? food.baseAmount ?? 100);
        isGlobalLinkedFood = true;
        showEditButton = false;
    } else {
        const mealId = state.currentMealDetailsId;
        const itemIndex = state.currentMealItemIndex;
        const items = state.mealsData?.[mealId] || [];
        const capturedMealItem = (
            state.currentMealFoodSnapshot?.mealId === mealId
            && state.currentMealFoodSnapshot?.item
        )
            ? state.currentMealFoodSnapshot.item
            : null;
        const currentMealItemId = String(state.currentMealItemId || capturedMealItem?.id || '').trim();
        const liveItemIndex = currentMealItemId
            ? items.findIndex((item) => String(item?.id || '').trim() === currentMealItemId)
            : itemIndex;
        const mealItem = capturedMealItem || items[liveItemIndex];
        const foodsMap = await getFoodsMap();

        if (!mealItem) {
            showToast('Продукт в приеме не найден');
            closeMealOverlayAndShowMealMain();
            return;
        }

        const libraryFood = getMealItemLibraryFoodFallback(mealItem, foodsMap) || {};
        const completeMealSnapshot = getCompleteMealItemFoodSnapshot(mealItem);
        const completeLibrarySnapshot = getCompleteMealItemFoodSnapshot(libraryFood);
        mealSourceNutritionResolved = Boolean(completeMealSnapshot || completeLibrarySnapshot);
        food = {
            name: mealItem.name || libraryFood.name || 'Продукт',
            description: mealItem.description ?? libraryFood.description ?? '',
            barcode: normalizeMealBarcode(mealItem.barcode ?? libraryFood.barcode),
            baseAmount: Number(mealItem.baseAmount ?? libraryFood.baseAmount ?? 100),
            baseUnit: mealItem.baseUnit || libraryFood.baseUnit || 'г',
            protein: Number(mealItem.protein ?? libraryFood.protein ?? 0),
            fat: Number(mealItem.fat ?? libraryFood.fat ?? 0),
            carbs: Number(mealItem.carbs ?? libraryFood.carbs ?? 0),
            calories: Number(mealItem.calories ?? libraryFood.calories ?? 0)
        };

        const storedAmount = Number(mealItem.grams);
        currentAmount = Number.isFinite(storedAmount) && storedAmount > 0
            ? storedAmount
            : Number(food.baseAmount || 100);
        showEditButton = false;
        selectedMealId = mealId;
    }

    const container = createElement(
        'div',
        'create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only'
    );
    const handleBack = () => {
        const source = state.foodDetailsSource;

        if (source === 'foods' || source === 'fatsecret' || source === 'globalCatalog') {
            if (state.mealSearchReturnTab) {
                state.mealSearchTab = state.mealSearchReturnTab;
            }
            state._mealSearchRestoreNoIndicatorAnim = true;
            state._mealSearchRestoreSkipCarouselSyncOnce = true;
            if (hasUnderlyingMealSearch()) {
                const foodId = state.currentFoodId;
                popMealOverlay();
                patchSearchCardSubtitle(foodId);
            } else {
                state.mealView = 'search';
                renderMealSearch();
            }
            return;
        }

        closeMealOverlayAndShowMealMain();
    };
    let saveBtn = null;
    const topBarActionText = isMealSource ? 'Сохранить' : 'Добавить';
    const initialMealSourceAmount = Number(currentAmount || 0);
    const initialMealSourceMealId = isMealSource ? String(selectedMealId || '') : '';
    const topBarCenterContent = shouldShowSearchMealLabel
        ? createElement('div', 'food-details-meal-label meal-search-meal-text', `- ${getMealSearchCurrentLabel()} -`)
        : null;
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: topBarActionText,
        label: topBarActionText,
        hidden: isMealSource,
        onClick: () => saveBtn?.onclick?.()
    });
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        centerContent: topBarCenterContent,
        actions: [topBarActionBtn]
    });
    topBar.classList.add('food-details-topbar');

    const title = createElement('h3', 'create-food-sticky-h3', food.name || 'Продукт');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, title);
    const contentScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );

    const titleDesc = food.description?.trim()
        ? createElement('div', 'food-title-description', food.description)
        : null;

    const topBlockCreateFood = createElement('div','topBlock-create-food');
    let inlineSaveBtn = null;

    if (isFoodsSource || isRecipeFoodsSource) {
        inlineSaveBtn = createElement('button', 'food-inline-save-btn');
        inlineSaveBtn.type = 'button';
        inlineSaveBtn.textContent = 'Сохранить';
    }


    const amountInput = createElement('input', 'input');
    amountInput.type = 'number';
    amountInput.placeholder = 'Порция';
    amountInput.value = currentAmount;

    const unitInput = createElement('input', 'input');
    unitInput.value = food.baseUnit || 'г';
    unitInput.disabled = true;

    const getCurrentFoodDetailsAmount = () => Number(amountInput.value || 0);
    const hasMealFoodDetailsChanges = () => {
        if (!isMealSource) return false;

        return (
            getCurrentFoodDetailsAmount() !== initialMealSourceAmount ||
            String(selectedMealId || '') !== initialMealSourceMealId
        );
    };
    const syncMealSourceTopbarAction = () => {
        if (!isMealSource) return;

        const currentDetailsAmount = getCurrentFoodDetailsAmount();
        const hasChanges = hasMealFoodDetailsChanges();
        const isAmountValid = Number.isFinite(currentDetailsAmount) && currentDetailsAmount > 0;

        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: topBarActionText,
            label: topBarActionText,
            hidden: !hasChanges,
            disabled: Boolean(saveBtn?.disabled) || !isAmountValid,
            onClick: () => saveBtn?.onclick?.()
        });
    };

    if (isMealSource) {
        saveBtn = createElement('button', 'save-btn active');
        saveBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 512 512">
                <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="44" d="M416 128L192 384l-96-96"></path>
            </svg>
        `;
    } else if (isFoodsSource || isRecipeFoodsSource || isFatSecretSource || isGlobalCatalogSource) {
        saveBtn = createElement('button', 'food-add-btn meal-search-add-btn');
        saveBtn.type = 'button';
        setMealSearchAddButtonIdle(saveBtn);
    }

    const deleteBtn = createElement('button', 'delete-food-from-meal-btn');
       deleteBtn.innerHTML = `
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Trash-24 SVG Icon</title><path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path><path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path></svg>
            `;

            deleteBtn.onclick = () => {
                openConfirmModal('Удалить продукт из приема?', async () => {
                    const removed = await removeFoodFromMeal(
                        state.currentMealDetailsId,
                        state.currentMealItemIndex
                    );
                    if (!removed) return;
                    showToast('Продукт удалён');

                    closeMealOverlayAndShowMealMain();
                });
            };

    const currentValuesWrap = createElement('div', 'food-current-card');


    function getFoodDetailsPayload() {
        return {
            name: String(food?.name || '').trim(),
            description: String(food?.description || '').trim(),
            baseAmount: Number(food?.baseAmount || 0),
            baseUnit: String(food?.baseUnit || 'г').trim(),
            protein: Number(food?.protein || 0),
            fat: Number(food?.fat || 0),
            carbs: Number(food?.carbs || 0),
            calories: Number(food?.calories || 0)
        };
    }

    function renderCurrentValuesBlock() {
        const currentValues = getScaledFoodValues(
            food,
            Number(amountInput.value) || Number(food.defaultAmount || food.baseAmount || 100)
        );

        const circumference = 301.59;
        const carbsLen = (currentValues.carbsPercent / 100) * circumference;
        const fatLen = (currentValues.fatPercent / 100) * circumference;
        const proteinLen = (currentValues.proteinPercent / 100) * circumference;

        currentValuesWrap.innerHTML = `
            <div class="food-current-ring-block">
                <div class="food-current-ring">
                    <svg viewBox="0 0 120 120" class="food-ring-svg">
                        <circle class="food-ring-bg" cx="60" cy="60" r="48"></circle>

                        <circle
                            class="food-ring-segment food-ring-carbs"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${carbsLen} ${circumference}"
                            stroke-dashoffset="0"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-fat"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${fatLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen}"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-protein"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${proteinLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen + fatLen}"
                        ></circle>
                    </svg>

                    <div class="food-ring-center">
                        <div class="food-ring-kcal">${currentValues.calories}</div>
                        <div class="food-ring-label">ккал</div>
                    </div>
                </div>
            </div>

            <div class="food-current-macros">
                <div class="food-current-macro food-current-macro-carbs">
                    <div class="food-current-percent">${currentValues.carbsPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.carbs).replace('.', ',')} г</div>
                    <div class="food-current-name">Углев.</div>
                </div>

                <div class="food-current-macro food-current-macro-fat">
                    <div class="food-current-percent">${currentValues.fatPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.fat).replace('.', ',')} г</div>
                    <div class="food-current-name">Жиры</div>
                </div>

                <div class="food-current-macro food-current-macro-protein">
                    <div class="food-current-percent">${currentValues.proteinPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.protein).replace('.', ',')} г</div>
                    <div class="food-current-name">Белки</div>
                </div>
            </div>
        `;
    }

    renderCurrentValuesBlock();

    amountInput.addEventListener('input', () => {
        renderCurrentValuesBlock();
        syncMealSourceTopbarAction();
    });

   saveBtn.onclick = async () => {
       if (saveBtn.disabled) return;

       const newAmount = Number(amountInput.value || 0);
       const mealWriteTarget = captureMealWriteTarget();
       const selectedFoodId = String(state.currentFoodId || '').trim();

       if (!newAmount || newAmount <= 0) {
           showToast('Введите корректное количество');
           return;
       }

       saveBtn.disabled = true;
       syncMealSourceTopbarAction();

        try {
            if (isFoodsSource) {
                const updatedFood = {
                    ...(getCurrentMealLibraryCachedFood(selectedFoodId) || food || {}),
                    id: selectedFoodId,
                    defaultAmount: isGlobalImportedFood
                        ? Number(food?.defaultAmount || food?.baseAmount || 100)
                        : Number(newAmount)
                };

                if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()) {
                    foodsMapCache[selectedFoodId] = {
                        ...(foodsMapCache[selectedFoodId] || {}),
                        ...updatedFood
                    };
                }

                if (!updatedFood) {
                    showToast('Продукт не найден');
                    return;
                }

               const saved = await addFoodSnapshotToCurrentMeal(updatedFood, newAmount, {
                   target: mealWriteTarget,
                   foodId: selectedFoodId
               });
               if (!saved) return;

               if (!isGlobalImportedFood) {
                   void updateFoodDefaultAmount(selectedFoodId, newAmount).catch((error) => {
                       console.error('Не удалось сохранить размер порции:', error);
                   });
               }

               showMealProductAddedToast(saved);

               if (state.mealSearchReturnTab) {
                   state.mealSearchTab = state.mealSearchReturnTab;
               }
               state._mealSearchRestoreNoIndicatorAnim = true;
               state._mealSearchRestoreSkipCarouselSyncOnce = true;
               if (hasUnderlyingMealSearch()) {
                   popMealOverlay();
                   patchSearchCardSubtitle(selectedFoodId);
                   requestActiveMealSearchRefresh();
               } else {
                   state.mealView = 'search';
                   renderMealSearch();
               }
               return;
           }

           if (isRecipeFoodsSource) {
               await updateFoodDefaultAmount(state.currentFoodId, newAmount);

               const foodsMap = await getFoodsMap();
               const updatedFood = foodsMap[state.currentFoodId];

               if (!updatedFood) {
                   showToast('Продукт не найден');
                   return;
               }

               addFoodToRecipeDraft(updatedFood, newAmount);

               showToast('Ингредиент добавлен в рецепт');

               state.mealView = 'recipeFoodSearch';
               renderMealPage();
               return;
           }

           if (isFatSecretSource) {
               // Сохраняем в "мои продукты" только при явном добавлении
               const payload = {
                   name: String(food?.name || 'Продукт').trim(),
                   description: String(food?.description || '').trim(),
                   baseAmount: Number(food?.baseAmount || 100),
                   baseUnit: String(food?.baseUnit || 'г'),
                   protein: Number(food?.protein || 0),
                   fat: Number(food?.fat || 0),
                   carbs: Number(food?.carbs || 0),
                   calories: Number(food?.calories || 0),
                   defaultAmount: Number(newAmount),
                   source: 'fatsecret',
                   externalId: String(state.fatsecretDetails?.foodId || '')
               };
               const foodId = await addFood(payload);
               if (!foodId) return;
               state.currentFoodId = foodId;
               const saved = await addFoodSnapshotToCurrentMeal({ id: foodId, ...payload }, newAmount, {
                   target: mealWriteTarget,
                   foodId
               });
               if (!saved) return;
               showMealProductAddedToast(saved);
               if (state.mealSearchReturnTab) {
                   state.mealSearchTab = state.mealSearchReturnTab;
               }
               state._mealSearchRestoreNoIndicatorAnim = true;
               state._mealSearchRestoreSkipCarouselSyncOnce = true;
               if (hasUnderlyingMealSearch()) {
                   popMealOverlay();
                   patchSearchCardSubtitle(state.currentFoodId);
                   requestActiveMealSearchRefresh();
               } else {
                   state.mealView = 'search';
                   renderMealSearch();
               }
               return;
           }

           if (isGlobalCatalogSource) {
               const catalogFoodId = String(state.currentFoodId || '').trim();
               const payload = buildGlobalCatalogImportPayload(
                   { ...food, createdByUid: globalCatalogCreatedByUid },
                   catalogFoodId,
                   newAmount
               );
               const foodId = await ensureGlobalCatalogFoodSaved(
                   { ...food, createdByUid: globalCatalogCreatedByUid },
                   catalogFoodId,
                   newAmount
               );
               if (!foodId) return;
               state.currentFoodId = foodId;
               const saved = await addFoodSnapshotToCurrentMeal({ id: foodId, ...payload }, newAmount, {
                   target: mealWriteTarget,
                   foodId
               });
               if (!saved) return;
               showMealProductAddedToast(saved);
               if (state.mealSearchReturnTab) {
                   state.mealSearchTab = state.mealSearchReturnTab;
               }
               state._mealSearchRestoreNoIndicatorAnim = true;
               state._mealSearchRestoreSkipCarouselSyncOnce = true;
               if (hasUnderlyingMealSearch()) {
                   popMealOverlay();
                   patchSearchCardSubtitle(state.currentFoodId);
                   requestActiveMealSearchRefresh();
               } else {
                   state.mealView = 'search';
                   renderMealSearch();
               }
               return;
           }

           if (isMealSource) {
               const oldMealId = state.currentMealDetailsId;
               let returnedToMealMain = false;

               const mealItemSaved = await updateOrMoveFoodInMeal(
                   oldMealId,
                   state.currentMealItemIndex,
                   newAmount,
                   selectedMealId,
                   {
                       itemId: state.currentMealItemId,
                       itemSnapshot: state.currentMealFoodSnapshot?.item || null,
                       resolvedFood: mealSourceNutritionResolved ? food : {},
                       onLocalApplied: () => {
                           returnedToMealMain = true;
                           closeMealOverlayAndShowMealMain();
                       }
                   }
               );
               if (!mealItemSaved) return;

               if (selectedMealId && selectedMealId !== oldMealId) {
                   showToast(
                       mealItemSaved.awaitingSync
                           ? 'Продукт перенесён. Ожидает синхронизации.'
                           : 'Продукт перенесён'
                   );
               } else {
                   showToast(
                       mealItemSaved.awaitingSync
                           ? 'Продукт обновлён. Ожидает синхронизации.'
                           : 'Продукт в приеме обновлен'
                   );
               }

               state.currentMealItemId = null;
               state.currentMealFoodSnapshot = null;
               if (!returnedToMealMain) closeMealOverlayAndShowMealMain();
               return;
           }
       } catch (error) {
           console.error(error);
           showToast('Ошибка при сохранении');
       } finally {
           saveBtn.disabled = false;
           syncMealSourceTopbarAction();
       }
   };

       if (inlineSaveBtn) {
           inlineSaveBtn.onclick = async () => {
               const newAmount = Number(amountInput.value || 0);

               if (!newAmount || newAmount <= 0) {
                   showToast('Введите корректное количество');
                   return;
               }

               try {
                   inlineSaveBtn.disabled = true;

                   await updateFoodDefaultAmount(state.currentFoodId, newAmount);

                   food.defaultAmount = newAmount;

                   showToast('Порция сохранена');
                   renderCurrentValuesBlock();
               } catch (error) {
                   console.error(error);
                   showToast('Ошибка при сохранении');
               } finally {
                   inlineSaveBtn.disabled = false;
               }
           };
       }


    const passportBlock = createElement('div', 'food-passport-block');
    passportBlock.innerHTML = `
        <div class="food-passport-title">Пищевая ценность</div>
        <div class="food-passport-divider"></div>

        <div class="food-passport-portion-row">
            <span>Порция</span>
            <span>${Number(food.baseAmount || 100)} ${escapeMealHtml(food.baseUnit || 'г')}</span>
        </div>

        <div class="food-passport-bar"></div>

        <div class="food-passport-portion-label">в порции</div>

        <div class="food-passport-bar"></div>

        <div class="food-passport-row food-passport-row-energy">
            <div class="food-passport-name food-passport-name-energy">Энергетическая<br>ценность</div>
            <div class="food-passport-value">${Math.round(Number(food.calories || 0))} кал</div>
        </div>

        <div class="food-passport-row">
            <div class="food-passport-name">Жир</div>
            <div class="food-passport-value">${formatMacro(Number(food.fat || 0), 1)}г</div>
        </div>

        <div class="food-passport-row">
            <div class="food-passport-name">Углеводы</div>
            <div class="food-passport-value">${formatMacro(Number(food.carbs || 0), 1)}г</div>
        </div>

        <div class="food-passport-row food-passport-row-last">
            <div class="food-passport-name">Белок</div>
            <div class="food-passport-value">${formatMacro(Number(food.protein || 0), 1)}г</div>
        </div>

        <div class="food-passport-bar food-passport-bar-bottom"></div>
    `;
    const barcodeDetailsBlock = normalizeMealBarcode(food.barcode)
        ? createMealBarcodeDetailsButton(food.barcode)
        : null;

    const amountRow = createElement('div', 'food-input-row');
    const unitRow = createElement('div', 'food-input-row');
    const mealRow = createElement('div', 'food-input-row');
    const mealValueBtn = createElement('button', 'food-meal-select-btn');
    mealValueBtn.type = 'button';
    mealValueBtn.textContent = selectedMealId
        ? getMealLabelById(selectedMealId, state.mealsData || {})
        : 'Прием';

    const mealDropdown = createElement('div', 'food-meal-dropdown');
    mealDropdown.style.display = 'none';

    if (selectedMealId) {
        const mealKeys = getMealKeysFromData(state.mealsData || {});

        mealKeys.forEach((mealId) => {
            const option = createElement(
                'button',
                'food-meal-dropdown-item',
                getMealLabelById(mealId, state.mealsData || {})
            );

            option.type = 'button';

            option.onclick = (e) => {
                e.stopPropagation();
                selectedMealId = mealId;
                mealValueBtn.textContent = getMealLabelById(mealId, state.mealsData || {});
                mealDropdown.style.display = 'none';
                syncMealSourceTopbarAction();
            };

            mealDropdown.append(option);
        });

        mealValueBtn.onclick = (e) => {
            e.stopPropagation();
            mealDropdown.style.display = mealDropdown.style.display === 'none' ? 'block' : 'none';
        };

        mealValueBtn.onclick = (e) => {
            e.stopPropagation();
            mealDropdown.style.display = mealDropdown.style.display === 'none' ? 'block' : 'none';
        };

        mealDropdown.onclick = (e) => {
            e.stopPropagation();
        };

        container.onclick = () => {
            mealDropdown.style.display = 'none';
        };
    }

    // SVG 1 (±)
    const plusMinusIcon = document.createElement('div');
    plusMinusIcon.className = 'food-input-icon';
    plusMinusIcon.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 256 256">
      <title>Plus-minus SVG Icon</title>
      <path fill="currentColor" d="m205.66 61.66l-144 144a8 8 0 0 1-11.32-11.32l144-144a8 8 0 0 1 11.32 11.32M64 112a8 8 0 0 0 16 0V80h32a8 8 0 0 0 0-16H80V32a8 8 0 0 0-16 0v32H32a8 8 0 0 0 0 16h32Zm160 64h-80a8 8 0 0 0 0 16h80a8 8 0 0 0 0-16"/>
    </svg>
    `;

    // SVG 2 (список)
    const listIcon = document.createElement('div');
    listIcon.className = 'food-input-icon';
    listIcon.innerHTML = `
    <svg viewBox="0 0 24 24" width="20" height="20">
        <path d="M8 6h12M8 12h12M8 18h12"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              fill="none"/>
        <circle cx="4" cy="6" r="1.5" fill="currentColor"/>
        <circle cx="4" cy="12" r="1.5" fill="currentColor"/>
        <circle cx="4" cy="18" r="1.5" fill="currentColor"/>
    </svg>
    `;

// SVG 3 (список)
    const mealIcon = document.createElement('div');
    mealIcon.className = 'food-input-icon';
    mealIcon.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Calendar SVG Icon</title><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 4V2m0 2v2m0-2h-4.5M3 10v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9zm0 0V6a2 2 0 0 1 2-2h2m0-2v4m14 4V6a2 2 0 0 0-2-2h-.5"/></svg>
    `;

    amountRow.append(plusMinusIcon, amountInput);
    unitRow.append(listIcon, unitInput);
    mealRow.append(mealIcon, mealValueBtn, mealDropdown);
    mealRow.style.position = 'relative';

    if (source === 'meal') {
        topBlockCreateFood.append(amountRow, unitRow, mealRow);
    } else {
        topBlockCreateFood.append(amountRow, unitRow);
        if (inlineSaveBtn) topBlockCreateFood.append(inlineSaveBtn);
    }

    syncMealSourceTopbarAction();

    contentScrollHost.append(
        ...(titleDesc ? [titleDesc] : []),
        topBlockCreateFood,
        currentValuesWrap,
        passportBlock
    );

    if (isMealSource) {
        const deleteMealFoodBtn = createElement('button', 'edit-meal-search-main-action meal-food-delete-action');
        deleteMealFoodBtn.type = 'button';
        deleteMealFoodBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                    <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                </svg>
            </span>
            <span class="btn-text">Удалить из приема</span>
        `;
        deleteMealFoodBtn.onclick = () => deleteBtn.onclick?.();

        const actionsBlock = createElement('div', 'food-details-actions-block food-details-actions-block--meal-food-delete');
        if (barcodeDetailsBlock) {
            const barcodeActionWrap = createElement('div', 'food-details-barcode-action-wrap');
            barcodeActionWrap.append(barcodeDetailsBlock);
            actionsBlock.append(barcodeActionWrap);
        }
        actionsBlock.append(deleteMealFoodBtn);
        actionsBlock.querySelectorAll('button').forEach((button) => {
            attachMealPressedClassEffect(button, 'meal-control-pressed');
        });
        contentScrollHost.append(actionsBlock);
    }

    if (showEditButton) {
        const isLibraryFoodSource = isFoodsSource; // только "мои продукты" (library) — можно делиться

        function openDeleteFoodOptionsModal(foodName, handlers) {
            const modal = createElement('div', 'modal-overlay');
            const modalContent = createElement('div', 'modal-content modal-compact');
            const title = String(foodName || 'продукт');
            const prompt = createElement('p', null, `Удалить продукт «${title}»?`);
            const controls = createElement('div', 'modal-controls');
            controls.style.display = 'flex';
            controls.style.flexDirection = 'column';
            controls.style.gap = '10px';
            controls.append(
                createElement('button', 'btn btn-danger delete-local-btn', 'Удалить у себя'),
                createElement('button', 'btn btn-danger delete-global-btn', 'Удалить только из общей базы'),
                createElement('button', 'btn btn-danger delete-both-btn', 'Удалить у себя и в общей базе'),
                createElement('button', 'btn btn-secondary cancel-btn', 'Отмена')
            );
            modalContent.append(prompt, controls);

            modal.append(modalContent);
            document.body.append(modal);
            setTimeout(() => modal.classList.add('active'), 50);

            const close = () => {
                modal.classList.remove('active');
                setTimeout(() => modal.remove(), 300);
            };

            const cancelBtn = modal.querySelector('.cancel-btn');
            const localBtn = modal.querySelector('.delete-local-btn');
            const globalBtn = modal.querySelector('.delete-global-btn');
            const bothBtn = modal.querySelector('.delete-both-btn');

            cancelBtn?.addEventListener('click', close);
            modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

            localBtn?.addEventListener('click', async () => {
                if (handlers?.local) await handlers.local();
                close();
            });
            globalBtn?.addEventListener('click', async () => {
                if (handlers?.global) await handlers.global();
                close();
            });
            bothBtn?.addEventListener('click', async () => {
                if (handlers?.both) await handlers.both();
                close();
            });

            return { modal, globalBtn, bothBtn };
        }

        const deleteProductBtn = createElement('button', 'edit-meal-search-main-action food-details-action-btn food-details-action-delete');
        deleteProductBtn.type = 'button';
        deleteProductBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                    <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                </svg>
            </span>
            <span class="btn-text">Удалить продукт</span>
        `;

        deleteProductBtn.onclick = () => {
            const currentId = String(state.currentFoodId || '').trim();
            const currentName = String(food?.name || 'Без названия');

            const getCurrentSharedId = async () => {
                const immediateId = getFoodGlobalCatalogId(food || {});
                if (immediateId) return immediateId;

                const cachedId = getFoodGlobalCatalogId(
                    getCurrentMealLibraryCachedFood(currentId) || {}
                );
                if (cachedId) return cachedId;

                const libCol = getMealLibraryFoodsCollection();
                if (!libCol || !currentId) return '';

                const currentFoodRef = doc(libCol, currentId);
                const libSnap = await projectMealDocumentSnapshot(
                    currentFoodRef,
                    await getDoc(currentFoodRef)
                );
                return libSnap.exists() ? getFoodGlobalCatalogId(libSnap.data() || {}) : '';
            };

            const returnToFoodSearchAfterDelete = () => {
                if (state.mealSearchReturnTab) {
                    state.mealSearchTab = state.mealSearchReturnTab;
                    state._mealSearchRestoreNoIndicatorAnim = true;
                    state._mealSearchRestoreSkipCarouselSyncOnce = true;
                }
                if (hasUnderlyingMealSearch()) {
                    popMealOverlay();
                    patchFoodSearchCardSharedBadge(currentId);
                } else {
                    state.mealView = 'search';
                    renderMealSearch();
                }
            };

            const { globalBtn, bothBtn } = openDeleteFoodOptionsModal(currentName, {
                local: async () => {
                    await deleteFood(currentId);
                    showToast('Продукт удалён');
                    if (hasUnderlyingMealSearch()) {
                        popMealOverlay();
                        removeFoodCardFromSearchDOM(currentId);
                    } else {
                        state.mealView = 'search';
                        renderMealSearch();
                    }
                },
                global: async () => {
                    if (isOfflineModeActive()) {
                        showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
                        return;
                    }
                    const gCol = getGlobalFoodCatalogCollection();
                    const sharedId = await getCurrentSharedId();
                    if (!gCol || !sharedId || !canEditLibraryFood) {
                        showToast('Удалить из общей базы может только автор продукта');
                        return;
                    }

                    try {
                        await deleteGlobalMealFoodRecord(gCol, sharedId);
                        await unlinkLocalFoodFromGlobalCatalog(currentId);
                        showToast('Удалено из общей базы');
                        returnToFoodSearchAfterDelete();
                    } catch (e) {
                        console.error(e);
                        showToast('Не удалось удалить из общей базы');
                    }
                },
                both: async () => {
                    if (isOfflineModeActive()) {
                        showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
                        return;
                    }
                    const gCol = getGlobalFoodCatalogCollection();
                    if (!gCol || !canEditLibraryFood) {
                        showToast('Не удалось удалить из общей базы');
                        return;
                    }

                    const sharedId = await getCurrentSharedId();

                    if (!sharedId) {
                        showToast('Продукт ещё не добавлен в общую базу');
                        await deleteFood(currentId);
                        showToast('Продукт удалён');
                        if (state.mealSearchReturnTab) {
                            state.mealSearchTab = state.mealSearchReturnTab;
                            state._mealSearchRestoreNoIndicatorAnim = true;
                            state._mealSearchRestoreSkipCarouselSyncOnce = true;
                        }
                        if (hasUnderlyingMealSearch()) {
                            popMealOverlay();
                            removeFoodCardFromSearchDOM(currentId);
                        } else {
                            state.mealView = 'search';
                            renderMealSearch();
                        }
                        return;
                    }

                    try {
                        await deleteGlobalMealFoodRecord(gCol, sharedId);
                    } catch (e) {
                        console.error(e);
                        showToast('Нет прав удалить из общей базы (доступно только создателю)');
                        return;
                    }

                    await deleteFood(currentId);
                    showToast('Продукт удалён');
                    if (state.mealSearchReturnTab) {
                        state.mealSearchTab = state.mealSearchReturnTab;
                        state._mealSearchRestoreNoIndicatorAnim = true;
                        state._mealSearchRestoreSkipCarouselSyncOnce = true;
                    }
                    if (hasUnderlyingMealSearch()) {
                        popMealOverlay();
                        removeFoodCardFromSearchDOM(currentId);
                    } else {
                        state.mealView = 'search';
                        renderMealSearch();
                    }
                }
            });

            if (!globalBtn || !bothBtn) return;
            (async () => {
                try {
                    const sharedId = await getCurrentSharedId();
                    if (!sharedId || !canEditLibraryFood) {
                        globalBtn.disabled = true;
                        globalBtn.classList.add('disabled');
                        bothBtn.disabled = true;
                        bothBtn.classList.add('disabled');
                    }
                } catch (_) {}
            })();
        };

        const editBtn = createElement('button', 'edit-meal-search-main-action food-details-action-btn food-details-action-edit');
        editBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M3.548 20.938h16.9a.5.5 0 0 0 0-1h-16.9a.5.5 0 0 0 0 1M9.71 17.18a2.587 2.587 0 0 0 1.12-.65l9.54-9.54a1.75 1.75 0 0 0 0-2.47l-.94-.93a1.788 1.788 0 0 0-2.47 0l-9.54 9.53a2.473 2.473 0 0 0-.64 1.12L6.04 17a.737.737 0 0 0 .19.72a.767.767 0 0 0 .53.22Zm.41-1.36a1.468 1.468 0 0 1-.67.39l-.97.26l-1-1l.26-.97a1.521 1.521 0 0 1 .39-.67l.38-.37l1.99 1.99Zm1.09-1.08l-1.99-1.99l6.73-6.73l1.99 1.99Zm8.45-8.45L18.65 7.3l-1.99-1.99l1.01-1.02a.748.748 0 0 1 1.06 0l.93.94a.754.754 0 0 1 0 1.06"></path>
                </svg>
            </span>
            <span class="btn-text">Изменить продукт</span>
        `;

        editBtn.onclick = () => {
            state.mealView = 'editFood';
            renderEditFood();
        };

        const actionsBlock = createElement('div', 'food-details-actions-block food-details-actions-block--product');
        const mainActionsRow = createElement('div', 'food-details-main-actions-row');
        if (barcodeDetailsBlock) {
            actionsBlock.append(barcodeDetailsBlock);
        }
        if (canEditLibraryFood) {
            mainActionsRow.append(editBtn);
        }
        if (canDeleteLibraryFood) {
            mainActionsRow.append(deleteProductBtn);
        }
        mainActionsRow.classList.toggle('food-details-main-actions-row--single', mainActionsRow.children.length === 1);
        actionsBlock.append(mainActionsRow);
        contentScrollHost.append(actionsBlock);

        const sharedStatus = createElement('div', 'meal-share-status meal-share-status--global');
        if (isGlobalImportedFood) {
            sharedStatus.textContent = 'Продукт добавлен из общей базы. Редактирование доступно только автору.';
            actionsBlock.insertBefore(sharedStatus, mainActionsRow);
        } else if (isGlobalLinkedFood) {
            sharedStatus.textContent = 'Продукт добавлен в общую базу';
            actionsBlock.insertBefore(sharedStatus, mainActionsRow);
        }

        if (isLibraryFoodSource && canShowShareControls && !isGlobalLinkedFood) {
            const shareRow = createElement('div', 'meal-share-row');

            const shareBtn = createElement('button', 'edit-meal-search-main-action');
            shareBtn.type = 'button';
            shareBtn.innerHTML = `
                <span class="btn-icon">
                    <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                        <path fill="currentColor" d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7a2.5 2.5 0 0 0 0-1.39l7-4.11A2.99 2.99 0 1 0 15 5a3 3 0 0 0 .06.59l-7 4.11a3 3 0 1 0 0 4.6l7.12 4.16c-.04.19-.06.39-.06.59a3 3 0 1 0 3-3Z"/>
                    </svg>
                </span>
                <span class="btn-text">Поделиться продуктом</span>
            `;

            const infoBtn = createElement('button', 'meal-share-info-btn');
            infoBtn.type = 'button';
            infoBtn.textContent = 'i';

            const status = createElement('div', 'meal-share-status');

            const openInfo = () => {
                const modal = createElement('div', 'modal-overlay');
                const modalContent = createElement('div', 'modal-content modal-compact');
                modalContent.innerHTML = `
                    <p>
                        Нажмите «Поделиться продуктом», чтобы добавить его в общую базу пользователей.
                        Пока продукт хранится в вашей библиотеке, все ваши изменения будут обновлять и запись в общей базе.
                        Если удалить продукт у себя — он останется в общей базе, но редактировать его через ваш аккаунт уже нельзя.
                    </p>
                    <div class="modal-controls">
                        <button class="btn btn-primary confirm-btn">Понятно</button>
                    </div>
                `;
                modal.append(modalContent);
                document.body.append(modal);
                setTimeout(() => modal.classList.add('active'), 50);
                const close = () => {
                    modal.classList.remove('active');
                    setTimeout(() => modal.remove(), 300);
                };
                modal.querySelector('.confirm-btn')?.addEventListener('click', close);
                modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
            };

            infoBtn.onclick = (e) => {
                e.stopPropagation();
                openInfo();
            };

            const refreshShareUi = async () => {
                try {
                    const libCol = getMealLibraryFoodsCollection();
                    if (!libCol) return;
                    const currentFoodRef = doc(libCol, state.currentFoodId);
                    const libSnap = await projectMealDocumentSnapshot(
                        currentFoodRef,
                        await getDoc(currentFoodRef)
                    );
                    const d = libSnap.exists() ? (libSnap.data() || {}) : {};
                    const sharedId = getFoodGlobalCatalogId(d);
                    if (sharedId) {
                        status.textContent = 'Продукт добавлен в общую базу';
                        shareRow.remove();
                    } else {
                        shareBtn.disabled = false;
                        shareBtn.classList.remove('disabled');
                        status.textContent = '';
                    }
                } catch (_) {}
            };

            shareBtn.onclick = async (e) => {
                e.stopPropagation();
                try {
                    if (isOfflineModeActive()) {
                        showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
                        return;
                    }
                    shareBtn.disabled = true;
                    const libCol = getMealLibraryFoodsCollection();
                    const gCol = getGlobalFoodCatalogCollection();
                    const uid = getCurrentAuthUid();
                    const fid = String(state.currentFoodId || '').trim();
                    if (!libCol || !gCol || !uid || !fid) {
                        showToast('Не удалось поделиться продуктом');
                        return;
                    }

                    const libRef = doc(libCol, fid);
                    const libSnap = await projectMealDocumentSnapshot(libRef, await getDoc(libRef));
                    if (!libSnap.exists()) {
                        showToast('Продукт не найден в библиотеке');
                        return;
                    }

                    const row = libSnap.data() || {};
                    if (getFoodGlobalCatalogId(row)) {
                        await refreshShareUi();
                        return;
                    }

                    const barcode = normalizeMealBarcode(row.barcode);
                    if (barcode) {
                        const duplicate = await findGlobalFoodByBarcode(barcode);
                        if (duplicate) {
                            showToast('Такой штрихкод уже есть в общей базе');
                            return;
                        }
                    }

                    const payload = buildGlobalFoodPayloadFromFood(row, fid);
                    const sharedCatalogId = barcode ? getGlobalBarcodeCatalogId(barcode) : fid;

                    // Без штрихкода сохраняем старый id продукта, со штрихкодом — стабильный barcode-id.
                    await setGlobalMealFoodRecord(gCol, sharedCatalogId, payload, { merge: true });
                    await updateMealLibraryFood(libRef, {
                        sharedGlobalCatalogId: sharedCatalogId,
                        sharedGlobalSharedAt: Date.now(),
                        sharedGlobalCreatedByUid: uid
                    });
                    if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey() && foodsMapCache[fid]) {
                        foodsMapCache[fid].sharedGlobalCatalogId = sharedCatalogId;
                        foodsMapCache[fid].sharedGlobalSharedAt = Date.now();
                        foodsMapCache[fid].sharedGlobalCreatedByUid = uid;
                    }
                    invalidateFoodPreviewCaches();
                    patchFoodSearchCardSharedBadge(fid);

                    showToast('Добавлено в общую базу');
                    await refreshShareUi();
                } catch (err) {
                    console.error(err);
                    showToast('Не удалось поделиться продуктом');
                    await refreshShareUi();
                } finally {
                    shareBtn.disabled = false;
                }
            };

            // первичная проверка
            void refreshShareUi();

            shareRow.append(shareBtn, infoBtn);
            actionsBlock.insertBefore(status, mainActionsRow);
            actionsBlock.insertBefore(shareRow, mainActionsRow);
        }

        actionsBlock.querySelectorAll('button').forEach((button) => {
            attachMealPressedClassEffect(button, 'meal-control-pressed');
        });
    } else if (barcodeDetailsBlock && !isMealSource) {
        contentScrollHost.append(barcodeDetailsBlock);
    }

    if (isGlobalCatalogSource) {
        contentScrollHost.append(
            createElement('div', 'meal-share-status meal-share-status--global', 'Продукт находится в общей базе')
        );
    }

    if (isGlobalCatalogSource) {
        const gCol = getGlobalFoodCatalogCollection();
        const gid = String(state.currentFoodId || '').trim();
        const uid = getCurrentAuthUid();
        const createdBy = globalCatalogCreatedByUid;
        if (gCol && gid && uid && createdBy && uid === createdBy) {
            const delGlobalBtn = createElement('button', 'edit-meal-search-main-action');
            delGlobalBtn.type = 'button';
            delGlobalBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                    <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                </svg>
            </span>
            <span class="btn-text">Удалить из общей базы</span>
        `;
            delGlobalBtn.onclick = () => {
                openConfirmModal('Удалить эту запись из общей базы для всех пользователей?', async () => {
                    try {
                        if (isOfflineModeActive()) {
                            showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
                            return;
                        }
                        await deleteGlobalMealFoodRecord(gCol, gid);
                        const localFoodId = await findLocalFoodIdByGlobalCatalogId(gid);
                        if (localFoodId) {
                            await unlinkLocalFoodFromGlobalCatalog(localFoodId);
                        }
                        showToast('Удалено из общей базы');
                        if (hasUnderlyingMealSearch()) popMealOverlay();
                        else {
                            state.mealView = 'search';
                            renderMealSearch();
                        }
                    } catch (e) {
                        console.error(e);
                        showToast('Не удалось удалить');
                    }
                });
            };
            const globalActionsBlock = createElement('div', 'food-details-actions-block');
            globalActionsBlock.append(delGlobalBtn);
            contentScrollHost.append(globalActionsBlock);
        }
    }

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, contentScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: title,
            watchEl: titleDesc || topBlockCreateFood
        });
    });
}


async function renderRecipeDetails() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    if (!state.currentRecipeId) return;

    const isMealSourceEarly = state.recipeDetailsSource === 'meal';
    const mealSnap = state.recipeMealSnapshot;
    let recipe = null;
    let recipeRef = null;

    if (isMealSourceEarly && mealSnap) {
        recipe = {
            id: state.currentRecipeId,
            title: mealSnap.name || '',
            description: mealSnap.description || '',
            servings: String(mealSnap.baseServings || mealSnap.servings || 1),
            ingredients: Array.isArray(mealSnap.ingredients) ? mealSnap.ingredients : []
        };
    } else {
        recipeRef = await getRecipeDocumentRef(state.currentRecipeId);
        if (!recipeRef) return;

        const recipeSnap = await projectMealDocumentSnapshot(recipeRef, await getDoc(recipeRef));

        if (!recipeSnap.exists()) {
            const container = createElement('div', 'create-food');
            const handleBack = () => {
                state.recipeServingsDraft = null;
                state.recipeDetailsSource = null;
                state.recipeMealSnapshot = null;

                if (state.mealSearchReturnTab) {
                    state.mealSearchTab = state.mealSearchReturnTab;
                }
                state._mealSearchRestoreNoIndicatorAnim = true;
                state._mealSearchRestoreSkipCarouselSyncOnce = true;
                if (hasUnderlyingMealSearch()) {
                    popMealOverlay();
                } else {
                    state.mealView = 'search';
                    renderMealPage();
                }
            };
            const { topBar } = createMealOverlayInlineTopbar({
                onBack: handleBack
            });
            container.append(
                topBar,
                createElement('h3', null, 'Рецепт не найден')
            );
            attachMealOverlayTopbarMode(container);
            pushMealOverlay(container);
            return;
        }

        recipe = {
            id: recipeSnap.id,
            ...recipeSnap.data()
        };
        if (
            state.recipeDetailsPrefill &&
            String(state.recipeDetailsPrefill.id || '') === String(recipe.id || '')
        ) {
            recipe = {
                ...recipe,
                ...state.recipeDetailsPrefill,
                id: recipe.id
            };
        }
    }

    const recipeSource = state.recipeDetailsSource || 'search';
    const isMealSource = recipeSource === 'meal';
    const mealItemIndex = state.currentMealItemIndex;
    const mealDetailsId = state.currentMealDetailsId;

    let currentAmount = Number(state.recipeServingsDraft || recipe.defaultServings || recipe.servings || 1);
    if (!currentAmount || currentAmount <= 0) {
        currentAmount = Number(recipe.defaultServings || recipe.servings || 1) || 1;
    }

    const container = createElement(
        'div',
        'create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only'
    );
    const handleBack = () => {
        state.recipeServingsDraft = null;
        state.recipeDetailsSource = null;
        state.recipeMealSnapshot = null;

        if (isMealSource) {
            closeMealOverlayAndShowMealMain();
            return;
        }

        if (state.mealSearchReturnTab) {
            state.mealSearchTab = state.mealSearchReturnTab;
        }
        state._mealSearchRestoreNoIndicatorAnim = true;
        state._mealSearchRestoreSkipCarouselSyncOnce = true;
        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
        } else {
            state.mealView = 'search';
            renderMealPage();
        }
    };
    const topBarCenterContent = !isMealSource
        ? createElement('div', 'food-details-meal-label meal-search-meal-text', `- ${getMealSearchCurrentLabel()} -`)
        : null;

    const title = createElement('h3', 'create-food-sticky-h3', recipe.title || 'Рецепт');

    const titleDesc = recipe.description?.trim()
        ? createElement('div', 'food-title-description', recipe.description)
        : null;

    const topBlockCreateFood = createElement('div','topBlock-create-food');

    const inlineSaveBtn = createElement('button', 'food-inline-save-btn');
    inlineSaveBtn.type = 'button';
    inlineSaveBtn.textContent = 'Сохранить';

    const amountInput = createElement('input', 'input');
    amountInput.type = 'number';
    amountInput.step = 'any';
    amountInput.min = '0.1';
    amountInput.placeholder = 'Порции';
    amountInput.value = currentAmount;

    const unitInput = createElement('input', 'input');
    unitInput.value = 'порц';
    unitInput.disabled = true;

    let saveBtn = null;
    const topBarActionText = isMealSource ? 'Сохранить' : 'Добавить';
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: topBarActionText,
        label: topBarActionText,
        onClick: () => saveBtn?.onclick?.()
    });
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        centerContent: topBarCenterContent,
        actions: [topBarActionBtn]
    });
    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, title);
    const contentScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );

    if (!isMealSource) {
        saveBtn = createElement('button', 'food-add-btn meal-search-add-btn');
        saveBtn.type = 'button';
        setMealSearchAddButtonIdle(saveBtn);

        saveBtn.onclick = async () => {
            const newAmount = Number(amountInput.value || 0);

            if (!newAmount || newAmount <= 0) {
                showToast('Введите корректное количество порций');
                return;
            }

            try {
                saveBtn.disabled = true;

                const saved = await addRecipeToCurrentMeal(recipe, newAmount);
                if (!saved) return;

                showToast('Рецепт добавлен в прием');
                state.recipeServingsDraft = null;
                state.recipeDetailsSource = null;
                if (state.mealSearchReturnTab) {
                    state.mealSearchTab = state.mealSearchReturnTab;
                }
                state._mealSearchRestoreNoIndicatorAnim = true;
                state._mealSearchRestoreSkipCarouselSyncOnce = true;
                if (hasUnderlyingMealSearch()) {
                    popMealOverlay();
                    patchRecipeSearchCard(recipe.id);
                    requestActiveMealSearchRefresh();
                } else {
                    state.mealView = 'search';
                    renderMealPage();
                }
            } catch (error) {
                console.error(error);
                showToast('Ошибка при добавлении');
            } finally {
                saveBtn.disabled = false;
            }
        };
    } else {
        saveBtn = createElement('button', 'save-btn active');
        saveBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 512 512">
                <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="44" d="M416 128L192 384l-96-96"></path>
            </svg>
        `;

        saveBtn.onclick = async () => {
            const newAmount = Number(amountInput.value || 0);

            if (!newAmount || newAmount <= 0) {
                showToast('Введите корректное количество порций');
                return;
            }

            try {
                saveBtn.disabled = true;

                const cycleRef = getCycleDocRef();
                if (cycleRef && mealDetailsId) {
                    const data = normalizeMealsDataForMealUi(state.mealsData || {});
                    const fromItems = [...(data[mealDetailsId] || [])];
                    const existingItem = fromItems[mealItemIndex];

                    if (existingItem) {
                        const baseServings = Math.max(0.1, Number(recipe.servings || 1));
                        const factor = newAmount / baseServings;

                        const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
                        const totals = ingredients.reduce((acc, ing) => {
                            acc.protein += Number(ing.protein || 0) * factor;
                            acc.fat += Number(ing.fat || 0) * factor;
                            acc.carbs += Number(ing.carbs || 0) * factor;
                            acc.calories += Number(ing.calories || 0) * factor;
                            return acc;
                        }, { protein: 0, fat: 0, carbs: 0, calories: 0 });

                        const updatedItem = {
                            ...existingItem,
                            servings: newAmount,
                            grams: newAmount,
                            protein: totals.protein / newAmount,
                            fat: totals.fat / newAmount,
                            carbs: totals.carbs / newAmount,
                            calories: totals.calories / newAmount
                        };

                        const toMealId = selectedRecipeMealId;

                        if (!toMealId || toMealId === mealDetailsId) {
                            fromItems[mealItemIndex] = updatedItem;
                            await saveSelectedMealItems(mealDetailsId, fromItems);
                        } else {
                            const toItems = [...(data[toMealId] || [])];
                            fromItems.splice(mealItemIndex, 1);
                            toItems.push(updatedItem);
                            const nextMealsData = normalizeMealsDataForMealUi(state.mealsData || {});
                            nextMealsData[toMealId] = toItems;
                            if (fromItems.length) {
                                nextMealsData[mealDetailsId] = fromItems;
                            } else {
                                delete nextMealsData[mealDetailsId];
                            }
                            applySelectedDateMealsData(nextMealsData);
                            await saveSelectedDateMealsData(cycleRef, state.selectedDate, nextMealsData);
                        }
                    }
                }

                const toMealId = selectedRecipeMealId;
                if (toMealId && toMealId !== mealDetailsId) {
                    showToast('Рецепт перенесён');
                } else {
                    showToast('Рецепт в приеме обновлен');
                }

                state.recipeServingsDraft = null;
                state.recipeDetailsSource = null;
                state.recipeMealSnapshot = null;
                closeMealOverlayAndShowMealMain();
            } catch (error) {
                console.error(error);
                showToast('Ошибка при сохранении');
            } finally {
                saveBtn.disabled = false;
            }
        };
    }

    const currentValuesWrap = createElement('div', 'food-current-card');

    function getRecipeTotals(servings) {
        const baseServings = Math.max(0.1, Number(recipe.servings || 1));
        const currentServings = Math.max(0.1, Number(servings || baseServings));
        const factor = currentServings / baseServings;

        const totals = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).reduce((acc, item) => {
            acc.protein += Number(item.protein || 0) * factor;
            acc.fat += Number(item.fat || 0) * factor;
            acc.carbs += Number(item.carbs || 0) * factor;
            acc.calories += Number(item.calories || 0) * factor;
            return acc;
        }, {
            protein: 0,
            fat: 0,
            carbs: 0,
            calories: 0
        });

        const totalMacroCalories =
            (totals.protein * 4) +
            (totals.fat * 9) +
            (totals.carbs * 4);

        let proteinPercent = 0;
        let fatPercent = 0;
        let carbsPercent = 0;

        if (totalMacroCalories > 0) {
            proteinPercent = Math.round((totals.protein * 4 / totalMacroCalories) * 100);
            fatPercent = Math.round((totals.fat * 9 / totalMacroCalories) * 100);
            carbsPercent = 100 - proteinPercent - fatPercent;
        }

        return {
            servings: currentServings,
            protein: Number(totals.protein.toFixed(1)),
            fat: Number(totals.fat.toFixed(1)),
            carbs: Number(totals.carbs.toFixed(1)),
            calories: Math.round(totals.calories),
            proteinPercent,
            fatPercent,
            carbsPercent
        };
    }

    function renderCurrentValuesBlock() {
        const currentValues = getRecipeTotals(Number(amountInput.value || recipe.servings || 1));

        const circumference = 301.59;
        const carbsLen = (currentValues.carbsPercent / 100) * circumference;
        const fatLen = (currentValues.fatPercent / 100) * circumference;
        const proteinLen = (currentValues.proteinPercent / 100) * circumference;

        currentValuesWrap.innerHTML = `
            <div class="food-current-ring-block">
                <div class="food-current-ring">
                    <svg viewBox="0 0 120 120" class="food-ring-svg">
                        <circle class="food-ring-bg" cx="60" cy="60" r="48"></circle>

                        <circle
                            class="food-ring-segment food-ring-carbs"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${carbsLen} ${circumference}"
                            stroke-dashoffset="0"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-fat"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${fatLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen}"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-protein"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${proteinLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen + fatLen}"
                        ></circle>
                    </svg>

                    <div class="food-ring-center">
                        <div class="food-ring-kcal">${currentValues.calories}</div>
                        <div class="food-ring-label">ккал</div>
                    </div>
                </div>
            </div>

            <div class="food-current-macros">
                <div class="food-current-macro food-current-macro-carbs">
                    <div class="food-current-percent">${currentValues.carbsPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.carbs).replace('.', ',')} г</div>
                    <div class="food-current-name">Углев.</div>
                </div>

                <div class="food-current-macro food-current-macro-fat">
                    <div class="food-current-percent">${currentValues.fatPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.fat).replace('.', ',')} г</div>
                    <div class="food-current-name">Жиры</div>
                </div>

                <div class="food-current-macro food-current-macro-protein">
                    <div class="food-current-percent">${currentValues.proteinPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.protein).replace('.', ',')} г</div>
                    <div class="food-current-name">Белки</div>
                </div>
            </div>
        `;
    }

    amountInput.addEventListener('input', () => {
        state.recipeServingsDraft = Number(amountInput.value || recipe.servings || 1);
        renderCurrentValuesBlock();
        renderPassportBlock();
    });

    if (isMealSource) {
        inlineSaveBtn.style.display = 'none';
    } else {
        inlineSaveBtn.onclick = async () => {
            const newAmount = Number(amountInput.value || 0);

            if (!newAmount || newAmount <= 0) {
                showToast('Введите корректное количество порций');
                return;
            }

            try {
                inlineSaveBtn.disabled = true;

                await updateMealLibraryRecipe(recipeRef, {
                    servings: String(newAmount)
                });

                recipe.servings = String(newAmount);
                state.recipeServingsDraft = newAmount;
                showToast('Порции сохранены');

                renderCurrentValuesBlock();
                renderPassportBlock();
            } catch (error) {
                console.error(error);
                showToast('Ошибка при сохранении');
            } finally {
                inlineSaveBtn.disabled = false;
            }
        };
    }

    const passportBlock = createElement('div', 'food-passport-block food-passport-block--recipe');

    function renderPassportBlock() {
        const baseServings = Math.max(0.1, Number(recipe.servings || 1));
        const currentServings = Math.max(0.1, Number(amountInput.value || baseServings));
        const factor = currentServings / baseServings;

        const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];

        passportBlock.innerHTML = `
            <div class="food-passport-title food-passport-title--recipe">Состав рецепта</div>
            <div class="food-passport-divider food-passport-divider--recipe"></div>

            <div class="food-passport-portion-row food-passport-portion-row--recipe">
                <span>Порций</span>
                <span>${currentServings}</span>
            </div>

            <div class="food-passport-bar food-passport-bar--recipe"></div>

            <div class="food-passport-portion-label food-passport-portion-label--recipe">ингредиенты</div>

            <div class="food-passport-bar food-passport-bar--recipe"></div>
        `;

        ingredients.forEach((item, index) => {
            const actualWeight = Number(item.selectedAmount || parseFloat(item.amount) || item.baseAmount || 0);
            const grams = actualWeight * factor;
            const protein = Number(item.protein || 0) * factor;
            const fat = Number(item.fat || 0) * factor;
            const carbs = Number(item.carbs || 0) * factor;
            const calories = Number(item.calories || 0) * factor;

            const row = createElement('div', `food-passport-row food-passport-row--recipe ${index === ingredients.length - 1 ? 'food-passport-row-last' : ''}`);
            row.innerHTML = `
                <div class="food-passport-name food-passport-name--recipe">${escapeMealHtml(item.name || 'Без названия')}</div>
                <div class="food-passport-value food-passport-value--recipe">
                    ${formatMacro(grams, 1)}${escapeMealHtml(item.baseUnit || 'г')} · Б ${formatMacro(protein, 1)} · Ж ${formatMacro(fat, 1)} · У ${formatMacro(carbs, 1)} · ${Math.round(calories)} кал
                </div>
            `;
            passportBlock.append(row);
        });

        const bottomBar = createElement('div', 'food-passport-bar food-passport-bar-bottom food-passport-bar--recipe');
        passportBlock.append(bottomBar);
    }

    const amountRow = createElement('div', 'food-input-row');
    const unitRow = createElement('div', 'food-input-row');

    const plusMinusIcon = document.createElement('div');
    plusMinusIcon.className = 'food-input-icon';
    plusMinusIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 256 256">
            <title>Plus-minus SVG Icon</title>
            <path fill="currentColor" d="m205.66 61.66l-144 144a8 8 0 0 1-11.32-11.32l144-144a8 8 0 0 1 11.32 11.32M64 112a8 8 0 0 0 16 0V80h32a8 8 0 0 0 0-16H80V32a8 8 0 0 0-16 0v32H32a8 8 0 0 0 0 16h32Zm160 64h-80a8 8 0 0 0 0 16h80a8 8 0 0 0 0-16"/>
        </svg>
    `;

    const listIcon = document.createElement('div');
    listIcon.className = 'food-input-icon';
    listIcon.innerHTML = `
        <svg viewBox="0 0 24 24" width="20" height="20">
            <path d="M8 6h12M8 12h12M8 18h12"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  fill="none"/>
            <circle cx="4" cy="6" r="1.5" fill="currentColor"/>
            <circle cx="4" cy="12" r="1.5" fill="currentColor"/>
            <circle cx="4" cy="18" r="1.5" fill="currentColor"/>
        </svg>
    `;

    amountRow.append(plusMinusIcon, amountInput);
    unitRow.append(listIcon, unitInput);

    let selectedRecipeMealId = mealDetailsId;

    if (isMealSource) {
        const mealRow = createElement('div', 'food-input-row');
        mealRow.style.position = 'relative';

        const mealIcon = document.createElement('div');
        mealIcon.className = 'food-input-icon';
        mealIcon.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Calendar SVG Icon</title><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 4V2m0 2v2m0-2h-4.5M3 10v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9zm0 0V6a2 2 0 0 1 2-2h2m0-2v4m14 4V6a2 2 0 0 0-2-2h-.5"/></svg>
        `;

        const mealValueBtn = createElement('button', 'food-meal-select-btn');
        mealValueBtn.type = 'button';
        mealValueBtn.textContent = getMealLabelById(selectedRecipeMealId, state.mealsData || {});

        const mealDropdown = createElement('div', 'food-meal-dropdown');
        mealDropdown.style.display = 'none';

        const mealKeys = getMealKeysFromData(state.mealsData || {});
        mealKeys.forEach((mid) => {
            const option = createElement(
                'button',
                'food-meal-dropdown-item',
                getMealLabelById(mid, state.mealsData || {})
            );
            option.type = 'button';
            option.onclick = (e) => {
                e.stopPropagation();
                selectedRecipeMealId = mid;
                mealValueBtn.textContent = getMealLabelById(mid, state.mealsData || {});
                mealDropdown.style.display = 'none';
            };
            mealDropdown.append(option);
        });

        mealValueBtn.onclick = (e) => {
            e.stopPropagation();
            mealDropdown.style.display = mealDropdown.style.display === 'none' ? 'block' : 'none';
        };

        mealDropdown.onclick = (e) => { e.stopPropagation(); };
        container.onclick = () => { mealDropdown.style.display = 'none'; };

        mealRow.append(mealIcon, mealValueBtn, mealDropdown);
        topBlockCreateFood.append(amountRow, unitRow, mealRow);
    } else {
        topBlockCreateFood.append(amountRow, unitRow);
        if (inlineSaveBtn) topBlockCreateFood.append(inlineSaveBtn);
    }

    renderCurrentValuesBlock();
    renderPassportBlock();

    contentScrollHost.append(
        ...(titleDesc ? [titleDesc] : []),
        topBlockCreateFood,
        currentValuesWrap,
        passportBlock
    );

    if (isMealSource) {
        const deleteMealRecipeBtn = createElement('button', 'edit-meal-search-main-action meal-recipe-delete-action');
        deleteMealRecipeBtn.type = 'button';
        deleteMealRecipeBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                    <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                </svg>
            </span>
            <span class="btn-text">Удалить из приема</span>
        `;

        deleteMealRecipeBtn.onclick = () => {
            openConfirmModal(`Удалить рецепт «${recipe?.title || 'Без названия'}» из приема?`, async () => {
                const cycleRef = getCycleDocRef();
                if (!cycleRef) return;

                const mealItems = Array.isArray(state.mealsData?.[mealDetailsId])
                    ? [...state.mealsData[mealDetailsId]]
                    : [];

                mealItems.splice(mealItemIndex, 1);

                await saveSelectedMealItems(mealDetailsId, mealItems);

                showToast('Рецепт удалён из приема');
                state.recipeServingsDraft = null;
                state.recipeDetailsSource = null;
                state.recipeMealSnapshot = null;
                closeMealOverlayAndShowMealMain();
            });
        };

        const actionsBlock = createElement('div', 'food-details-actions-block food-details-actions-block--meal-recipe-delete');
        actionsBlock.append(deleteMealRecipeBtn);
        actionsBlock.querySelectorAll('button').forEach((button) => {
            attachMealPressedClassEffect(button, 'meal-control-pressed');
        });
        contentScrollHost.append(actionsBlock);
    } else {
        const editBtn = createElement('button', 'edit-meal-search-main-action recipe-details-action-edit');
        editBtn.type = 'button';
        editBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M3.548 20.938h16.9a.5.5 0 0 0 0-1h-16.9a.5.5 0 0 0 0 1M9.71 17.18a2.587 2.587 0 0 0 1.12-.65l9.54-9.54a1.75 1.75 0 0 0 0-2.47l-.94-.93a1.788 1.788 0 0 0-2.47 0l-9.54 9.53a2.473 2.473 0 0 0-.64 1.12L6.04 17a.737.737 0 0 0 .19.72a.767.767 0 0 0 .53.22Zm.41-1.36a1.468 1.468 0 0 1-.67.39l-.97.26l-1-1l.26-.97a1.521 1.521 0 0 1 .39-.67l.38-.37l1.99 1.99Zm1.09-1.08l-1.99-1.99l6.73-6.73l1.99 1.99Zm8.45-8.45L18.65 7.3l-1.99-1.99l1.01-1.02a.748.748 0 0 1 1.06 0l.93.94a.754.754 0 0 1 0 1.06"></path>
                </svg>
            </span>
            <span class="btn-text">Изменить рецепт</span>
        `;

        editBtn.onclick = () => {
            state.recipeServingsDraft = null;
            state.recipeDetailsSource = null;
            state.mealView = 'editRecipe';
            renderMealPage();
        };

        const deleteRecipeBtn = createElement('button', 'edit-meal-search-main-action recipe-details-action-delete');
        deleteRecipeBtn.type = 'button';
        deleteRecipeBtn.innerHTML = `
            <span class="btn-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                    <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                </svg>
            </span>
            <span class="btn-text">Удалить рецепт</span>
        `;

        deleteRecipeBtn.onclick = () => {
            openConfirmModal(`Удалить рецепт «${recipe?.title || 'Без названия'}»?`, async () => {
                const deletedRecipeId = recipe.id;
                await deleteRecipe(deletedRecipeId);
                showToast('Рецепт удалён');
                state.recipeServingsDraft = null;
                state.recipeDetailsSource = null;
                if (hasUnderlyingMealSearch()) {
                    popMealOverlay();
                    removeRecipeCardFromSearchDOM(deletedRecipeId);
                } else {
                    state.mealView = 'search';
                    renderMealSearch();
                }
            });
        };

        const actionsBlock = createElement('div', 'food-details-actions-block food-details-actions-block--recipe-search');
        actionsBlock.append(deleteRecipeBtn, editBtn);
        actionsBlock.querySelectorAll('button').forEach((button) => {
            attachMealPressedClassEffect(button, 'meal-control-pressed');
        });
        contentScrollHost.append(actionsBlock);
    }

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, contentScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: title,
            watchEl: titleDesc || topBlockCreateFood
        });
    });
}




// ========= ФУНКЦИЯ СТРАНИЦЫ Meal КНОПКА PDF
export function openMealsPdfModal(cycle) {
    openMealsExportModal(cycle); // ✅ теперь открывается выбор периода
}
// ========= МОДАЛКА ЭКСПОРТА
export function openMealsExportModal(cycle) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.style.backdropFilter = 'blur(4px)';

    const modal = document.createElement('div');
    modal.className = 'modal-content';
    modal.style.maxWidth = '520px';
    modal.style.width = '92%';
    modal.style.borderRadius = '20px';
    modal.style.padding = '20px';



    let selectedMode = null;

    const title = createElement('h3', null, 'Экспорт отчёта');
    title.style.marginBottom = '18px';
    title.style.textAlign = 'center';

    const subtitle = createElement('div', 'muted', 'Выберите день или период');
    subtitle.style.textAlign = 'center';
    subtitle.style.marginBottom = '18px';
    subtitle.style.fontSize = '14px';

    // ===== helpers =====
    function formatDisplayDate(dateStr) {
        if (!dateStr) return 'Выбрать';
        const [y, m, d] = dateStr.split('-');
        return `${d}.${m}.${y}`;
    }

    function activateRow(activeRow, inactiveRow) {
        [activeRow, inactiveRow].forEach(row => {
            row.style.border = '1px solid #d9d9d9';
            row.style.background = '#fff';
            row.style.boxShadow = 'none';
        });

        activeRow.style.border = '1px solid #7c5cff';
        activeRow.style.background = '#f7f4ff';

    }

    function makePickerRow(labelText) {
        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.justifyContent = 'space-between';
        row.style.gap = '12px';
        row.style.padding = '14px 16px';
        row.style.border = '1px solid #d9d9d9';
        row.style.borderRadius = '16px';
        row.style.background = '#fff';
        row.style.marginBottom = '14px';
        row.style.transition = '0.18s ease';

        const label = document.createElement('div');
        label.textContent = labelText;
        label.style.fontSize = '15px';
        label.style.fontWeight = '600';
        label.style.color = '#222';

        const right = document.createElement('div');
        right.style.display = 'flex';
        right.style.alignItems = 'center';
        right.style.gap = '8px';

        row.append(label, right);

        return { row, label, right };
    }

function makeFancyDateButton(initialValue = '') {
    const wrap = document.createElement('div');
    wrap.style.position = 'relative';

    const hiddenInput = document.createElement('input');
    hiddenInput.type = 'date';
    hiddenInput.value = initialValue || '';
    hiddenInput.style.position = 'absolute';
    hiddenInput.style.opacity = '0';
    hiddenInput.style.pointerEvents = 'none';
    hiddenInput.style.width = '1px';
    hiddenInput.style.height = '1px';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.gap = '8px';
    btn.style.padding = '10px 12px';
    btn.style.border = '1px solid #d6d6d6';
    btn.style.borderRadius = '12px';
    btn.style.background = '#fff';
    btn.style.cursor = 'pointer';
    btn.style.fontSize = '14px';
    btn.style.fontWeight = '600';
    btn.style.color = initialValue ? '#222' : '#777';
    btn.style.minWidth = '128px';
    btn.style.justifyContent = 'space-between';

    const text = document.createElement('span');
    const icon = document.createElement('span');
    icon.textContent = '📅';

    function formatDisplayDate(dateStr) {
        if (!dateStr) return 'Выбрать';
        const [y, m, d] = dateStr.split('-');
        return `${d}.${m}.${y}`;
    }

    function setValue(v) {
        hiddenInput.value = v || '';
        text.textContent = formatDisplayDate(v);
        btn.style.color = v ? '#222' : '#777';
    }

    setValue(initialValue);

    function openPickerDirectly() {
        try {
            if (typeof hiddenInput.showPicker === 'function') {
                hiddenInput.showPicker();
            } else {
                hiddenInput.focus();
                hiddenInput.click();
            }
        } catch {
            hiddenInput.focus();
            hiddenInput.click();
        }
    }

    btn.onclick = (e) => {
        e.stopPropagation();
        openPickerDirectly();
    };

    // 🔥 ВАЖНО: после выбора даты обновляем красивое поле
    hiddenInput.addEventListener('change', () => {
        setValue(hiddenInput.value);
    });

    btn.append(text, icon);
    wrap.append(btn, hiddenInput);

    return {
        wrap,
        input: hiddenInput,
        button: btn,
        setValue,
        getValue: () => hiddenInput.value,
        openPickerDirectly
    };
}

function makeFancyDateButtonModal(initialValue = '', onChange = null) {
    const wrap = document.createElement('div');
    let currentValue = initialValue || '';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.gap = '8px';
    btn.style.padding = '10px 12px';
    btn.style.border = '1px solid #d6d6d6';
    btn.style.borderRadius = '12px';
    btn.style.background = '#fff';
    btn.style.cursor = 'pointer';
    btn.style.fontSize = '14px';
    btn.style.fontWeight = '600';
    btn.style.color = initialValue ? '#222' : '#777';
    btn.style.minWidth = '128px';
    btn.style.justifyContent = 'space-between';

    const text = document.createElement('span');
    const icon = document.createElement('span');
    icon.textContent = '📅';

    function formatDisplayDateValue(dateStr) {
        if (!dateStr) return 'Выбрать';
        const [y, m, d] = dateStr.split('-');
        return `${d}.${m}.${y}`;
    }

    function setValue(value) {
        currentValue = value || '';
        text.textContent = formatDisplayDateValue(currentValue);
        btn.style.color = currentValue ? '#222' : '#777';
    }

    function openPickerDirectly() {
        const now = new Date();
        const fallbackValue = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        openDateModal(currentValue || fallbackValue, (nextValue) => {
            if (!nextValue) return;
            setValue(nextValue);
            if (typeof onChange === 'function') {
                onChange(nextValue);
            }
        });
    }

    btn.onclick = (e) => {
        e.stopPropagation();
        openPickerDirectly();
    };

    setValue(initialValue);
    btn.append(text, icon);
    wrap.append(btn);

    return {
        wrap,
        button: btn,
        setValue,
        getValue: () => currentValue,
        openPickerDirectly
    };
}

    // ===== row: day =====
    const dayRowObj = makePickerRow('За день');
    const dayPicker = makeFancyDateButtonModal(state.selectedDate || '', () => {
        selectedMode = 'day';
        startPicker.setValue('');
        endPicker.setValue('');
        activateRow(dayRowObj.row, rangeRowObj.row);
    });

    dayRowObj.right.append(dayPicker.wrap);

    // ===== row: range =====
    const rangeRowObj = makePickerRow('Период');
    function handleRangeChange() {
        selectedMode = 'range';
        dayPicker.setValue('');
        activateRow(rangeRowObj.row, dayRowObj.row);
    }

    const startPicker = makeFancyDateButtonModal('', handleRangeChange);
    const endPicker = makeFancyDateButtonModal('', handleRangeChange);

    const dash = document.createElement('span');
    dash.textContent = '—';
    dash.style.color = '#666';
    dash.style.fontWeight = '700';

    rangeRowObj.right.append(startPicker.wrap, dash, endPicker.wrap);

    // ===== interactions =====

        dayRowObj.row.onclick = (e) => {
            if (e.target.closest('button')) return;
            dayPicker.openPickerDirectly();
        };

        rangeRowObj.row.onclick = (e) => {
            if (e.target.closest('button')) return;
            if (!startPicker.getValue()) {
                startPicker.openPickerDirectly();
                return;
            }
            endPicker.openPickerDirectly();
        };

    // ===== buttons =====
    const controls = document.createElement('div');
    controls.style.display = 'flex';
    controls.style.justifyContent = 'flex-end';
    controls.style.gap = '10px';
    controls.style.marginTop = '18px';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = 'Отмена';
    cancelBtn.onclick = () => overlay.remove();

    const okBtn = document.createElement('button');
    okBtn.className = 'btn btn-primary';
    okBtn.textContent = 'ОК';

    okBtn.onclick = async () => {
        const dayValue = dayPicker.getValue();
        const startValue = startPicker.getValue();
        const endValue = endPicker.getValue();

        if (dayValue) {
            await generateMealsPdf(cycle, dayValue);
            overlay.remove();
            return;
        }

        if (startValue && endValue) {
            const html = await generateMealsPdfRange(cycle, startValue, endValue);
            state.reportHtmlCache = html;
            state.currentPage = 'mealsReport';
            render();
            overlay.remove();
            return;
        }

        alert('Выберите период');
    };

    controls.append(cancelBtn, okBtn);

    modal.append(
        title,
        subtitle,
        dayRowObj.row,
        rangeRowObj.row,
        controls
    );

    overlay.append(modal);
    document.body.append(overlay);

    // если уже есть выбранный день — подсветим
    if (dayPicker.getValue()) {
        selectedMode = 'day';
        activateRow(dayRowObj.row, rangeRowObj.row);
    }

    // закрытие по клику вне окна
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
    });

    // одноразово добавим анимацию
    if (!document.getElementById('meals-export-modal-anim-style')) {
        const style = document.createElement('style');
        style.id = 'meals-export-modal-anim-style';
        style.textContent = `
            @keyframes fadeInScale {
                from {
                    opacity: 0;
                    transform: translateY(8px) scale(0.98);
                }
                to {
                    opacity: 1;
                    transform: translateY(0) scale(1);
                }
            }
        `;
        document.head.appendChild(style);
    }
}


// ========= Добавь helper для диапазона дат

function formatPdfDate(dateStr) {
    const [year, month, day] = dateStr.split('-');
    return `${day}.${month}.${year}`;
}








// ========= ФУНКЦИИ ДЛЯ НЕДЕЛИ И ПЕРИОДА


function getDatesBetween(startDate, endDate) {
    const dates = [];

    const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
    const [endYear, endMonth, endDay] = endDate.split('-').map(Number);

    const current = new Date(startYear, startMonth - 1, startDay);
    const end = new Date(endYear, endMonth - 1, endDay);

    while (current <= end) {
        const y = current.getFullYear();
        const m = String(current.getMonth() + 1).padStart(2, '0');
        const d = String(current.getDate()).padStart(2, '0');

        dates.push(`${y}-${m}-${d}`);

        current.setDate(current.getDate() + 1);
    }

    return dates;
}

async function generateMealsPdfRange(cycle, start, end) {
    const foodsMap = await getFoodsMapForReport();
    const dates = getDatesBetween(start, end);

    let bodyHtml = '';

    for (const date of dates) {
        const meals = await getMealsByDate(date);

        bodyHtml += buildOneDayReportBlock(date, meals || {}, foodsMap);
    }

    const fullHtml = buildFatSecretLikeHtml({
        titleCenter: `${formatDateShort(start)} — ${formatDateShort(end)}`,
        bodyHtml
    });

    return fullHtml;
}
// ========= helper-функции

function formatReportDateHeader(dateStr) {
    const date = new Date(dateStr);
    const days = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
    const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

    return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

function formatShortWeight(item, food) {
    const grams = Number(item.grams || 0);
    const unit = food?.baseUnit || 'г';
    return `${grams} ${unit}`;
}

function buildMealRows(items, foodsMap) {
    let rowsHtml = '';
    let mealP = 0;
    let mealF = 0;
    let mealC = 0;
    let mealK = 0;

    items.forEach(item => {
        const food = getMealItemFoodForCalculation(item, foodsMap);

        if (!food) return;

        const grams = Number(item.grams);
        const baseAmount = Number(food.baseAmount);
        if (!Number.isFinite(grams) || grams < 0 || !Number.isFinite(baseAmount) || baseAmount <= 0) {
            return;
        }
        const factor = grams / baseAmount;

        const p = (Number(food.protein) || 0) * factor;
        const f = (Number(food.fat) || 0) * factor;
        const c = (Number(food.carbs) || 0) * factor;
        const k = (Number(food.calories) || 0) * factor;

        mealP += p;
        mealF += f;
        mealC += c;
        mealK += k;

        rowsHtml += `
            <tr class="food-row">
                <td class="food-name-cell">
                    <div class="food-name">${escapeMealHtml(food.name || '—')}</div>
                    <div class="food-weight">${escapeMealHtml(formatShortWeight(item, food))}</div>
                </td>
                <td>${p.toFixed(2)}</td>
                <td>${f.toFixed(2)}</td>
                <td>${c.toFixed(2)}</td>
                <td>${Math.round(k)}</td>
            </tr>
        `;
    });

    return {
        rowsHtml,
        mealP,
        mealF,
        mealC,
        mealK
    };
}

function buildOneDayReportBlock(dateStr, meals, foodsMap) {
    const mealOrder = getMealKeysFromData(meals).map((id, index) => ({
        id,
        name: `Прием ${index + 1}`
    }));

    let totalP = 0;
    let totalF = 0;
    let totalC = 0;
    let totalK = 0;

    let contentHtml = `
        <div class="report-day-block">
            <div class="report-day-title">${formatReportDateHeader(dateStr)}</div>

            <table class="fatsecret-like-table">
                <thead>
                    <tr>
                        <th class="first-col"></th>
                        <th>Белк<br><span>(г)</span></th>
                        <th>Жир<br><span>(г)</span></th>
                        <th>Углев<br><span>(г)</span></th>
                        <th>Кал<br><span>(ккал)</span></th>
                    </tr>
                </thead>
                <tbody>
    `;

    mealOrder.forEach(meal => {
        const items = meals[meal.id] || [];
        const { rowsHtml, mealP, mealF, mealC, mealK } = buildMealRows(items, foodsMap);

        totalP += mealP;
        totalF += mealF;
        totalC += mealC;
        totalK += mealK;

        contentHtml += `
            <tr class="meal-section-row">
                <td class="meal-section-title">${escapeMealHtml(meal.name)}</td>
                <td></td>
                <td></td>
                <td></td>
                <td></td>
            </tr>
        `;

        contentHtml += rowsHtml;

        contentHtml += `
            <tr class="meal-total-row">
                <td class="food-name-cell total-label">Всего</td>
                <td>${mealP.toFixed(2)}</td>
                <td>${mealF.toFixed(2)}</td>
                <td>${mealC.toFixed(2)}</td>
                <td>${Math.round(mealK)}</td>
            </tr>
        `;
    });

    contentHtml += `
                <tr class="grand-total-row">
                    <td class="food-name-cell total-label">Всего</td>
                    <td>${totalP.toFixed(2)}</td>
                    <td>${totalF.toFixed(2)}</td>
                    <td>${totalC.toFixed(2)}</td>
                    <td>${Math.round(totalK)}</td>
                </tr>
                </tbody>
            </table>
        </div>
    `;

    return contentHtml;
}
// ========= форматирования даты
function formatDateShort(dateStr) {
    const [year, month, day] = dateStr.split('-');
    return `${day}.${month}.${year}`;
}

function buildFatSecretLikeHtml({ titleCenter, bodyHtml }) {
    const safeTitleCenter = escapeMealHtml(titleCenter);
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob: https://firebasestorage.googleapis.com https://storage.googleapis.com https://res.cloudinary.com;">
            <title>Food Diary Report</title>
            <style>

                .report-page {
                    width: 100%;
                    margin: 14px auto;
                    background: #efefef;
                    border: 1px solid #cfcfcf;
                    box-shadow: 0 1px 6px rgba(0, 0, 0, 0.08);
                    padding: 10px 0 0px;
                }

                .top-header {
                    display: flex;
                    align-items: center;
                    font-size: 15px;
                    font-weight: 600;
                    color: #222;
                    margin-bottom: 8px;
                    padding-left: 10px;
                }



                .top-header .center {
                text-align: center;
                font-weight: 600;
                }

                .top-header .right {
                text-align: right;
                font-weight: 600;
                }

                .top-header .left {
                text-align: left;
                }

                .report-day-block {
                margin-bottom: 13px;
                }

                .report-day-title {
                background: #303030;
                color: #fff;
                font-size: 12px;
                padding: 10px 12px;
                margin-bottom: 0;
                }

                .fatsecret-like-table {
                width: 100%;
                border-collapse: collapse;
                background: transparent;
                }

                .fatsecret-like-table thead tr {
                background: #c8c8c8;
                }

                .fatsecret-like-table th {
                padding: 8px 8px 8px;
                text-align: center;
                font-size: 13px;
                font-weight: 700;
                color: #222;
                border: none;
                }

                .fatsecret-like-table th span {
                display: inline-block;
                font-size: 12px;
                font-weight: 600;
                color: #444;
                margin-top: 2px;
                }

                .fatsecret-like-table th.first-col {
                width: 240px;
                text-align: left;
                }

                .fatsecret-like-table td {
                border: none;
                padding: 4px 8px;
                font-size: 13px;
                text-align: center;
                vertical-align: top;
                }

                .food-name-cell {
                text-align: left !important;
                width: 240px;
                }

                .meal-section-row td {
                padding-top: 13px;
                padding-bottom: 4px;
                }

                .meal-section-title {
                font-size: 17px;
                font-weight: 700;
                color: #222;
                text-align: left !important;
                }

                .food-row .food-name {
                font-size: 13px;
                font-weight: 500;
                color: #222;
                line-height: 1.2;
                }

                .food-row .food-weight {
                font-size: 12px;
                color: #777;
                margin-top: 2px;
                }

                tr.meal-total-row {
                    background: #e3e3e3;
                }
                .meal-total-row td {
                font-weight: 500;
                color: #666;
                padding-top: 7px;
                padding-bottom: 8px;
                }

                .grand-total-row td {
                background: #303030;
                color: #fff;
                padding-top: 5px;
                padding-bottom: 5px;
                }

                .total-label {
                    font-weight: 700;
                }

                @media print {
                    body {
                        background: #fff;
                    }

                    .report-page {
                        width: auto;
                        margin: 0;
                        border: none;
                        box-shadow: none;
                        padding: 0;
                        background: #fff;
                    }

                    .report-day-block {
                        page-break-inside: avoid;
                    }
                }
            </style>
        </head>
        <body>
            <div class="report-page">
                <div class="top-header">

                    <div class="center">${safeTitleCenter}</div>
                </div>

                ${bodyHtml}
            </div>
        </body>
        </html>
    `;
}

// ========= страницу просмотра
export function renderMealsReportPage(htmlContent) {
    const root = document.getElementById('root');
    root.innerHTML = '';

    const container = document.createElement('div');

    // 🔙 кнопка назад
    const backBtn = document.createElement('button');
    backBtn.className = 'btn';
    backBtn.textContent = '← Назад к еде';
    backBtn.onclick = () => {
        state.currentPage = 'meal';
        render();
    };

    // 🖨️ кнопка печати
    const printBtn = document.createElement('button');
    printBtn.className = 'btn btn-primary';
    printBtn.textContent = '🖨️ Печать / PDF';
    printBtn.onclick = () => {
        const w = window.open('', '_blank');
        w.document.write(htmlContent);
        w.document.close();
        w.print();
    };

    const header = document.createElement('div');
    header.append(backBtn, printBtn);

    const content = document.createElement('div');
    content.innerHTML = htmlContent;

    container.append(header, content);
    root.append(container);

}


async function getFoodsMapForReport() {
    const libKey = getMealLibraryContextKey();

    if (foodsMapCache && foodsMapLibraryKey === libKey) {
        return foodsMapCache;
    }

    const map = {};
    const cycleRef = getCycleDocRef();
    const libCol = getMealLibraryFoodsCollection();

    if (libCol) {
        try {
            const libSnap = await getMealDocsCacheFirst(libCol);
            libSnap.forEach(d => {
                map[d.id] = d.data();
            });
        } catch (e) {
            console.warn('getFoodsMapForReport: library read failed', e?.code);
        }
    }

    if (cycleRef) {
        try {
            const legacySnap = await getMealDocsCacheFirst(collection(cycleRef, 'foods'));
            legacySnap.forEach(d => {
                if (!map[d.id]) map[d.id] = d.data();
            });
        } catch (e) {
            console.warn('getFoodsMapForReport: cycle foods read skipped', e?.code);
        }
    }

    if (libCol || cycleRef) {
        foodsMapCache = map;
        foodsMapLibraryKey = libKey;
    }

    return map;
}

async function getMealsByDate(date) {
    if (date && state.selectedDate === date && mealsDataLoadedDate === date && state.mealsData) {
        return normalizeMealsDataForMealUi(state.mealsData || {});
    }

    const cycleRef = getCycleDocRef();
    if (!cycleRef) return {};

    const mealRef = doc(cycleRef, 'meals', date);

    try {
        const snap = await getMealDocCacheFirst(mealRef);
        return snap.exists() ? normalizeMealsDataForMealUi(snap.data()) : {};
    } catch (error) {
        console.warn('getMealsByDate: cache/live read failed', error?.code);
        return {};
    }
}


// ========= сохраняем HTML и идем на страницу
export async function generateMealsPdf(cycle, date) {
    const meals = await getMealsByDate(date);
    const foodsMap = await getFoodsMapForReport();

    const dayBlock = buildOneDayReportBlock(date, meals, foodsMap);

    const fullHtml = buildFatSecretLikeHtml({
        titleCenter: formatDateShort(date),
        bodyHtml: dayBlock
    });

    state.reportHtmlCache = fullHtml;
    state.currentPage = 'mealsReport';
    render();
}
async function removeFoodFromMeal(mealId, index){

    const cycleRef = getCycleDocRef();
    if (!cycleRef || !state.selectedDate) return false;

    const previousMealsData = normalizeMealsDataForMealUi(state.mealsData || {});
    const nextMealsData = normalizeMealsDataForMealUi(previousMealsData);
    const updated = cloneMealItemsArray(nextMealsData[mealId]);
    const removed = updated[index];
    if (!removed) return false;

    updated.splice(index, 1);
    if (updated.length > 0) {
        nextMealsData[mealId] = updated;
    } else {
        delete nextMealsData[mealId];
    }

    const appliedMealsData = applySelectedDateMealsData(nextMealsData);
    refreshMountedMealMainFromLocalData(appliedMealsData, state.selectedDate);
    try {
        await queueMealsDataSave(cycleRef, state.selectedDate, nextMealsData, {
            delayMs: 0,
            propagateError: true,
            errorMessage: 'Не удалось удалить продукт. Проверьте свободное место и повторите.'
        });
    } catch (error) {
        rollbackSelectedMealSnapshot(state.selectedDate, nextMealsData, previousMealsData);
        console.warn('[meal-delete] deletion was rolled back:', error);
        return false;
    }

    if (removed && isMealPhotoItem(removed)) {
        if (String(removed.photoUrl || '').startsWith('local-media://')) {
            void discardPendingMediaDraftUrls([removed.photoUrl], {
                target: {
                    type: 'meal-photo',
                    docPath: `${cycleRef.path}/meals/${state.selectedDate}`,
                    mealId
                }
            }).catch((error) => {
                console.warn('meal pending photo cleanup failed', error);
            });
        } else {
            void releaseUserMediaReference(removed.photoUrl, {
                guardDocPath: `${cycleRef.path}/meals/${state.selectedDate}`
            }).catch((error) => {
                console.warn('meal photo cleanup failed', error);
            });
        }
    }
    return true;
}

async function updateFoodInMeal(mealId, itemIndex, newAmount) {
    const cycleRef = getCycleDocRef();
    if (!cycleRef || !state.selectedDate) return;
    const dateStr = state.selectedDate;

    const previousMealsData = normalizeMealsDataForMealUi(state.mealsData || {});
    const nextMealsData = normalizeMealsDataForMealUi(previousMealsData);
    const items = cloneMealItemsArray(nextMealsData[mealId]);

    if (!items[itemIndex]) return;

    items[itemIndex] = {
        ...items[itemIndex],
        grams: Number(newAmount || 0)
    };

    nextMealsData[mealId] = items;
    const appliedMealsData = applySelectedDateMealsData(nextMealsData, dateStr);
    refreshMountedMealMainFromLocalData(appliedMealsData, dateStr);
    try {
        await queueMealsDataSave(cycleRef, dateStr, nextMealsData, {
            delayMs: 320,
            propagateError: true,
            errorMessage: 'Не удалось сохранить изменения в приёме'
        });
        return true;
    } catch (_) {
        rollbackSelectedMealSnapshot(dateStr, nextMealsData, previousMealsData);
        return false;
    }
}

async function updateOrMoveFoodInMeal(fromMealId, itemIndex, newAmount, toMealId, options = {}) {
    const cycleRef = getCycleDocRef();
    if (!cycleRef || !state.selectedDate) return;
    const dateStr = state.selectedDate;

    const previousMealsData = normalizeMealsDataForMealUi(state.mealsData || {});
    const nextMealsData = normalizeMealsDataForMealUi(previousMealsData);
    const fromItems = cloneMealItemsArray(nextMealsData[fromMealId]);
    const resolvedItemIndex = findMealItemIndex(fromItems, {
        itemId: options.itemId,
        fallbackIndex: itemIndex,
        snapshot: options.itemSnapshot
    });
    const item = fromItems[resolvedItemIndex];
    if (!item) {
        showToast('Продукт изменился или был удалён. Откройте его заново.');
        return null;
    }

    const updatedItem = buildCanonicalMealFoodItem(
        item,
        options.resolvedFood || {},
        newAmount,
        {
            foodId: item.foodId || state.currentFoodId,
            libraryOwnerUid: getCurrentAuthUid(),
            libraryContextKey: getMealLibraryContextKey()
        }
    );
    if (!updatedItem) {
        showToast('Не удалось проверить вес и БЖУ продукта. Откройте продукт онлайн и повторите.');
        return null;
    }

    if (!toMealId || toMealId === fromMealId) {
        fromItems[resolvedItemIndex] = updatedItem;
        nextMealsData[fromMealId] = fromItems;
        let savePromise;
        try {
            savePromise = queueMealsDataSave(cycleRef, dateStr, nextMealsData, {
                delayMs: 320,
                propagateError: true,
                errorMessage: 'Не удалось сохранить изменения в приёме'
            });
        } catch (_) {
            return null;
        }

        const appliedMealsData = applySelectedDateMealsData(nextMealsData, dateStr);
        refreshMountedMealMainFromLocalData(appliedMealsData, dateStr);
        options.onLocalApplied?.({ mealsData: appliedMealsData, item: updatedItem });
        try {
            const saveResult = await savePromise;
            const storedLocally = saveResult?.persisted === true;
            return {
                accepted: true,
                item: updatedItem,
                mealsData: appliedMealsData,
                storedLocally,
                committed: saveResult?.committed === true,
                awaitingSync: storedLocally && (
                    isOfflineModeActive()
                    || !isSessionWriteSyncAllowed(getCurrentAuthUid())
                )
            };
        } catch (_) {
            rollbackSelectedMealSnapshot(dateStr, nextMealsData, previousMealsData);
            return null;
        }
    }

    if (!/^meal\d+$/.test(String(toMealId || ''))) {
        showToast('Не удалось определить приём для переноса');
        return null;
    }
    const toItems = cloneMealItemsArray(nextMealsData[toMealId]);
    if (toItems.some((candidate) => String(candidate?.id || '') === String(updatedItem.id))) {
        showToast('Этот продукт уже находится в выбранном приёме');
        return null;
    }

    fromItems.splice(resolvedItemIndex, 1);
    toItems.push(updatedItem);

    if (fromItems.length > 0) {
        nextMealsData[fromMealId] = fromItems;
    } else {
        delete nextMealsData[fromMealId];
    }
    nextMealsData[toMealId] = toItems;

    let savePromise;
    try {
        savePromise = queueMealsDataSave(cycleRef, dateStr, nextMealsData, {
            delayMs: 320,
            propagateError: true,
            errorMessage: 'Не удалось сохранить изменения в приёме'
        });
    } catch (_) {
        return null;
    }

    mealOpenState[getMealOpenKey(dateStr, toMealId)] = true;
    localStorage.setItem('mealOpenState', JSON.stringify(mealOpenState));
    const appliedMealsData = applySelectedDateMealsData(nextMealsData, dateStr);
    refreshMountedMealMainFromLocalData(appliedMealsData, dateStr);
    options.onLocalApplied?.({ mealsData: appliedMealsData, item: updatedItem });
    try {
        const saveResult = await savePromise;
        const storedLocally = saveResult?.persisted === true;
        return {
            accepted: true,
            item: updatedItem,
            mealsData: appliedMealsData,
            storedLocally,
            committed: saveResult?.committed === true,
            awaitingSync: storedLocally && (
                isOfflineModeActive()
                || !isSessionWriteSyncAllowed(getCurrentAuthUid())
            )
        };
    } catch (_) {
        rollbackSelectedMealSnapshot(dateStr, nextMealsData, previousMealsData);
        return null;
    }
}

// =================================================================
// 🔍 ПОИСК
// =================================================================
function getMealSearchOptions() {
    const keys = getMealKeysForRender();

    return keys.map((id, index) => ({
        id,
        label: `приём ${index + 1}`
    }));
}

function getMealSearchCurrentLabel() {
    const options = getMealSearchOptions();

    if (!options.length) return 'приём 1';

    const exists = options.some(opt => opt.id === state.currentMealId);
    if (!exists) {
        state.currentMealId = options[0].id;
        return options[0].label;
    }

    return options.find(opt => opt.id === state.currentMealId)?.label || options[0].label;
}

function getMealSearchCurrentDateLabel(dateStr = state.selectedDate) {
    if (!dateStr || typeof dateStr !== 'string') return '';

    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    let date = null;

    if (match) {
        const year = Number(match[1]);
        const monthIndex = Number(match[2]) - 1;
        const day = Number(match[3]);
        date = new Date(year, monthIndex, day);
    } else {
        const parsed = new Date(dateStr);
        if (!Number.isNaN(parsed.getTime())) {
            date = parsed;
        }
    }

    if (!date || Number.isNaN(date.getTime())) return '';

    const weekdays = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
    const months = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
    const weekday = weekdays[date.getDay()] || '';
    const month = months[date.getMonth()] || '';
    const day = date.getDate();

    if (!weekday || !month || !day) return '';
    return `${weekday}, ${month} ${day}`;
}


function getMealLabelById(mealId, mealsData = {}) {
    const mealKeys = getMealKeysFromData(mealsData);
    const index = mealKeys.indexOf(mealId);

    if (index === -1) return mealId || 'Прием';
    return `Прием ${index + 1}`;
}


function initMealSearchAutoHide(scrollEl, stickyEl, onBeforeHide) {
    let lastScrollTop = 0;
    let ticking = false;

    function handle() {
        if (ticking) return;
        ticking = true;

        requestAnimationFrame(() => {
            const st = scrollEl.scrollTop;
            const delta = st - lastScrollTop;

            if (st <= 16) {
                stickyEl.classList.remove('is-hidden');
                lastScrollTop = st;
                ticking = false;
                return;
            }

            if (delta > 8) {
                if (onBeforeHide) onBeforeHide();
                stickyEl.classList.add('is-hidden');
            } else if (delta < -8) {
                stickyEl.classList.remove('is-hidden');
            }

            lastScrollTop = st;
            ticking = false;
        });
    }

    scrollEl.addEventListener('scroll', handle, { passive: true });

    return () => {
        scrollEl.removeEventListener('scroll', handle);
    };
}

// ================ состояние сортировки

function ensureMealSearchSortState() {
    // restore persisted sort choices (per tab)
    try {
        if (!state.mealSearchSortByTab || typeof state.mealSearchSortByTab !== 'object') {
            const raw = localStorage.getItem('mealSearchSortByTab:v1');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    state.mealSearchSortByTab = parsed;
                }
            }
        }
    } catch (_) {}

    const defaults = {
        all: 'recentlyUsed',
        products: 'new',
        recipes: 'new'
    };

    if (!state.mealSearchSortByTab || typeof state.mealSearchSortByTab !== 'object') {
        state.mealSearchSortByTab = { ...defaults };
        return;
    }

    state.mealSearchSortByTab = {
        all: state.mealSearchSortByTab.all || defaults.all,
        products: state.mealSearchSortByTab.products || defaults.products,
        recipes: state.mealSearchSortByTab.recipes || defaults.recipes
    };
}

function getMealSearchCurrentSort() {
    ensureMealSearchSortState();
    const tab = state.mealSearchTab || 'all';
    return state.mealSearchSortByTab[tab];
}

function getMealSearchSortForTab(tabKey = state.mealSearchTab || 'all') {
    ensureMealSearchSortState();
    const tab = tabKey || 'all';
    return state.mealSearchSortByTab[tab];
}

function setMealSearchCurrentSort(sortId, tabKey = state.mealSearchTab || 'all') {
    ensureMealSearchSortState();
    const tab = tabKey || 'all';
    state.mealSearchSortByTab[tab] = sortId;
    try {
        localStorage.setItem('mealSearchSortByTab:v1', JSON.stringify(state.mealSearchSortByTab));
    } catch (_) {}
}

function getMealSearchSortOptionsByTab(tab = state.mealSearchTab || 'all') {
    return getMealSearchSortOptions(tab);
}

function getMealSearchSectionTitle() {
    if (state.mealSearchTab === 'products') return 'мои продукты';
    if (state.mealSearchTab === 'recipes') return 'мои рецепты';
    return 'История';
}

function getMealSearchSortLabel() {
    const currentSort = getMealSearchCurrentSort();
    const options = getMealSearchSortOptionsByTab();
    return options.find(opt => opt.id === currentSort)?.label || 'Сортировка';
}

function sortFoodsForMealSearch(foods = [], opts = null) {
    const tab = (opts && opts.tab) ? opts.tab : (state.mealSearchTab || 'all');
    const sort = (opts && opts.sort) ? opts.sort : getMealSearchSortForTab(tab);
    return sortMealSearchFoods(foods, { tab, sort });
}

function sortRecipesForMealSearch(recipes = [], opts = null) {
    const tab = (opts && opts.tab) ? opts.tab : (state.mealSearchTab || 'all');
    const sort = (opts && opts.sort) ? opts.sort : getMealSearchSortForTab(tab);
    return sortMealSearchRecipes(recipes, { tab, sort });
}

// ================ bottom-sheet сортировки
function openMealSearchSortSheet({ onApply }) {
    ensureMealSearchSortState();

    const overlay = createElement('div', 'meal-sort-sheet-overlay');
    const sheet = createElement('div', 'meal-sort-sheet');

    const header = createElement('div', 'meal-sort-sheet-header');

    const title = createElement('div', 'meal-sort-sheet-title', 'Сортировка и фильтры');

    const confirmBtn = createElement('button', 'meal-sort-sheet-confirm');
    confirmBtn.type = 'button';
    confirmBtn.innerHTML = `
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;

    const section = createElement('div', 'meal-sort-sheet-section');

    const sectionLabel = createElement('div', 'meal-sort-sheet-section-label', 'Сортировать');

    const optionsWrap = createElement('div', 'meal-sort-sheet-options');

    let selectedSort = state.mealSearchSort;

    const options = [
        { value: 'recent', label: 'Недавние' },
        { value: 'popular', label: 'Самые используемые' },
        { value: 'az', label: 'от А до Я' },
        { value: 'za', label: 'от Я до А' }
    ];

    function renderOptions() {
        optionsWrap.innerHTML = '';

        options.forEach(opt => {
            const row = createElement('button', 'meal-sort-sheet-option');
            row.type = 'button';

            const text = createElement('span', 'meal-sort-sheet-option-text', opt.label);
            const check = createElement('span', 'meal-sort-sheet-option-check');
            check.innerHTML = `
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
            `;

            row.classList.toggle('active', selectedSort === opt.value);

            row.append(text, check);

            row.onclick = () => {
                selectedSort = opt.value;
                renderOptions();
            };

            optionsWrap.append(row);
        });
    }

    renderOptions();

    function closeSheet() {
        overlay.classList.remove('open');
        sheet.classList.remove('open');
        setTimeout(() => overlay.remove(), 240);
    }

    confirmBtn.onclick = () => {
        state.mealSearchSort = selectedSort;
        if (onApply) onApply();
        closeSheet();
    };

    overlay.onclick = (e) => {
        if (e.target === overlay) {
            closeSheet();
        }
    };

    header.append(title, confirmBtn);
    section.append(sectionLabel, optionsWrap);
    sheet.append(header, section);
    overlay.append(sheet);
    document.body.append(overlay);

    requestAnimationFrame(() => {
        overlay.classList.add('open');
        sheet.classList.add('open');
    });
}



function renderMealSearch() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    if (!state.mealSearchTab) {
        state.mealSearchTab = 'all';
    }
    ensureMealSearchSortState();

    // restore persisted base source (english/user)
    try {
        const saved = localStorage.getItem('mealSearchBaseMode:v1');
        if (saved === 'english' || saved === 'user') {
            state.mealSearchBaseMode = saved;
        }
    } catch (_) {}

    if (state.mealSearchBaseMode !== 'english' && state.mealSearchBaseMode !== 'user') {
        state.mealSearchBaseMode = 'english';
    }

    // Meal-search uses small preview caches; invalidate on each open to avoid "stuck empty"
    // after logic/schema changes (or partial failures during a session).
    foodsPreviewCache = null;
    foodsPreviewCacheKey = null;
    recipesPreviewCache = null;
    recipesPreviewCacheKey = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;

    // Поиск по вкладкам: каждую вкладку очищаем при уходе с неё.
    if (!state.mealSearchQueryByTab || typeof state.mealSearchQueryByTab !== 'object') {
        state.mealSearchQueryByTab = { all: '', products: '', recipes: '', base: '' };
    } else {
        state.mealSearchQueryByTab.all ??= '';
        state.mealSearchQueryByTab.products ??= '';
        state.mealSearchQueryByTab.recipes ??= '';
        state.mealSearchQueryByTab.base ??= '';
    }

    // Миграция старого формата (если остался в state от предыдущих версий).
    if (typeof state.mealSearchQueryNonBase === 'string' && state.mealSearchQueryNonBase) {
        // Кладем в текущую вкладку (если она не base), иначе в all.
        const key = state.mealSearchTab === 'base' ? 'all' : state.mealSearchTab;
        state.mealSearchQueryByTab[key] = state.mealSearchQueryNonBase;
        state.mealSearchQueryNonBase = '';
    }
    if (typeof state.mealSearchQueryBase === 'string' && state.mealSearchQueryBase) {
        state.mealSearchQueryByTab.base = state.mealSearchQueryBase;
        state.mealSearchQueryBase = '';
    }

    const mealOptions = getMealSearchOptions();
    if (!mealOptions.some(opt => opt.id === state.currentMealId)) {
        state.currentMealId = mealOptions[0]?.id || 'meal1';
    }

    let loadRequestId = 0;

    if (!state.mealSearchScrollByTab || typeof state.mealSearchScrollByTab !== 'object') {
        state.mealSearchScrollByTab = { all: 0, products: 0, recipes: 0, base: 0 };
    } else {
        // добавляем недостающие ключи, чтобы старые сохранения не ломали новые вкладки
        state.mealSearchScrollByTab.all ??= 0;
        state.mealSearchScrollByTab.products ??= 0;
        state.mealSearchScrollByTab.recipes ??= 0;
        state.mealSearchScrollByTab.base ??= 0;
    }

    const screen = createElement('div', 'meal-search-screen meal-search-screen--fill');
    const body = createElement('div', 'meal-search-body');
    let searchDisposed = false;
    let mealSearchCarouselRaf = 0;
    let mealSearchCarouselScrollEndTimer = 0;
    let mealSearchPostTabReloadTimer = 0;
    let mealSearchPreloadTimer = 0;
    let mealSearchPreloadGeneration = 0;
    let historyLoadGeneration = 0;
    let historyLoaded = false;
    let historyLoadPromise = null;
    let windowResizeHandler = null;
    const searchAnimationFrames = new Set();
    const searchDebouncers = new Set();
    const activeSearchControllers = new Set();

    function requestMealSearchFrame(callback) {
        if (searchDisposed) return 0;
        const frameId = requestAnimationFrame(() => {
            searchAnimationFrames.delete(frameId);
            if (!searchDisposed) callback();
        });
        searchAnimationFrames.add(frameId);
        return frameId;
    }

    function abortMealSearchReadRequests() {
        activeSearchControllers.forEach((controller) => {
            try { controller.abort(); } catch (_) {}
        });
        activeSearchControllers.clear();
    }

    function disposeMealSearch() {
        if (searchDisposed) return;
        searchDisposed = true;
        loadRequestId += 1;
        mealSearchPreloadGeneration += 1;
        historyLoadGeneration += 1;
        productsPager.generation += 1;
        recipesPager.generation += 1;
        abortMealSearchReadRequests();
        searchDebouncers.forEach((debounced) => debounced.cancel?.());
        searchDebouncers.clear();
        if (mealSearchCarouselScrollEndTimer) {
            clearTimeout(mealSearchCarouselScrollEndTimer);
            mealSearchCarouselScrollEndTimer = 0;
        }
        if (mealSearchPostTabReloadTimer) {
            clearTimeout(mealSearchPostTabReloadTimer);
            mealSearchPostTabReloadTimer = 0;
        }
        if (mealSearchPreloadTimer) {
            clearTimeout(mealSearchPreloadTimer);
            mealSearchPreloadTimer = 0;
        }
        searchAnimationFrames.forEach((frameId) => cancelAnimationFrame(frameId));
        searchAnimationFrames.clear();
        mealSearchCarouselRaf = 0;
        if (windowResizeHandler) {
            window.removeEventListener('resize', windowResizeHandler);
            windowResizeHandler = null;
        }
        screen.querySelectorAll('.meal-search-add-btn').forEach(clearMealSearchAddButtonTimers);
        if (mealSearchReloadCurrent === loadAndRender) {
            mealSearchReloadCurrent = null;
        }
    }

    function refreshMealSearchScreenMode() {
        const tab = state.mealSearchTab || 'all';
        screen.classList.toggle('meal-search-screen--history', tab === 'all');
    }

    // ===== Верхняя строка: назад слева, выбор приема по центру, действия справа
    const topRow = createElement('div', 'meal-search-topbar');
    topRow.classList.add('meal-search-topbar--inline-actions', 'meal-search-topbar--product-search-page');

    const handleMealSearchBack = () => {
        blurMealTabSearchInputs();
        resetMealSearchStateOnExit();
        state.mealSearchTab = 'all';
        state.mealSearchScrollByTab = { all: 0, products: 0, recipes: 0, base: 0 };
        disposeMealSearch();
        closeMealOverlayAndShowMealMain();
    };

    const leadingWrap = createElement('div', 'meal-search-topbar__leading');
    const backBtn = createElement('button', 'meal-search-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', 'Назад');
    backBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="m3.55 12l7.35 7.35q.375.375.363.875t-.388.875t-.875.375t-.875-.375l-7.7-7.675q-.3-.3-.45-.675T.825 12t.15-.75t.45-.675l7.7-7.7q.375-.375.888-.363t.887.388t.375.875t-.375.875z"></path>
        </svg>
    `;
    backBtn.onclick = handleMealSearchBack;
    attachMealPressedClassEffect(backBtn, 'meal-control-pressed');
    leadingWrap.append(backBtn);

    const centerWrap = createElement('div', 'meal-search-topbar__center');
    const titleWrap = createElement('div', 'meal-search-meal-picker');
    const titleBtn = createElement('button', 'meal-search-meal-trigger');
    titleBtn.type = 'button';
    titleBtn.setAttribute('aria-haspopup', 'true');
    titleBtn.setAttribute('aria-expanded', 'false');

    const titleCopy = createElement('span', 'meal-search-meal-copy');
    const titlePrimary = createElement('span', 'meal-search-meal-copy__primary');
    const titleText = createElement('span', 'meal-search-meal-text', getMealSearchCurrentLabel());
    const titleArrow = createElement('span', 'meal-search-meal-arrow');
    titleArrow.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="m12.37 15.835l6.43-6.63C19.201 8.79 18.958 8 18.43 8H5.57c-.528 0-.771.79-.37 1.205l6.43 6.63c.213.22.527.22.74 0"/>
        </svg>
    `;
    const titleSubtitle = createElement('span', 'meal-search-meal-subtitle', getMealSearchCurrentDateLabel());

    titlePrimary.append(titleText, titleArrow);
    titleCopy.append(titlePrimary, titleSubtitle);
    titleBtn.append(titleCopy);
    titleWrap.append(titleBtn);
    centerWrap.append(titleWrap);

    const actionsWrap = createElement('div', 'meal-search-actions meal-search-topbar__actions');
    attachMealPressedClassEffect(actionsWrap, 'meal-control-pressed');

    const menuBackdrop = createElement('button', 'meal-search-picker-backdrop');
    menuBackdrop.type = 'button';

    const dropdown = createElement('div', 'meal-search-picker-menu');
    dropdown.setAttribute('aria-hidden', 'true');

    const dropdownLabel = createElement('div', 'meal-search-picker-section-label', 'приёмы дня');
    const dropdownList = createElement('div', 'meal-search-picker-list');
    dropdown.append(dropdownLabel, dropdownList);

    function syncMealPickerState(isOpen) {
        titleWrap.classList.toggle('open', isOpen);
        dropdown.classList.toggle('open', isOpen);
        titleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        dropdown.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }

    function positionMealPickerDropdown() {
        const pad = 12;
        const rect = titleBtn.getBoundingClientRect();
        const vw = window.innerWidth || document.documentElement.clientWidth || 320;

        dropdown.style.top = `${Math.round(rect.bottom + 8)}px`;
        dropdown.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
        dropdown.style.transform = 'translateX(-50%)';
        dropdown.style.maxWidth = `calc(${vw}px - 24px)`;

        if (!dropdown.isConnected) {
            screen.append(dropdown);
        }

        void dropdown.offsetWidth;

        const menuWidth = dropdown.getBoundingClientRect().width || dropdown.offsetWidth || 150;
        const halfWidth = menuWidth / 2;
        const minLeft = pad + halfWidth;
        const maxLeft = vw - pad - halfWidth;
        const nextLeft = Math.min(maxLeft, Math.max(minLeft, rect.left + rect.width / 2));

        if (minLeft > maxLeft) {
            dropdown.style.left = `${pad}px`;
            dropdown.style.transform = 'none';
            dropdown.style.maxWidth = `${Math.max(120, vw - pad * 2)}px`;
            return;
        }

        dropdown.style.left = `${Math.round(nextLeft)}px`;
        dropdown.style.transform = 'translateX(-50%)';
        dropdown.style.maxWidth = `calc(${vw}px - 24px)`;
    }

    function updateMealPickerSelection(mealId) {
        const nextOption = mealOptions.find(opt => opt.id === mealId);
        if (!nextOption) return;

        state.currentMealId = nextOption.id;
        titleText.textContent = nextOption.label;
        titleWrap.dataset.currentMealId = nextOption.id;
        titleBtn.dataset.currentMealId = nextOption.id;
        titleBtn.classList.add('active');
        titleText.classList.add('active');

        dropdownList.querySelectorAll('.meal-search-picker-item').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.mealId === nextOption.id);
            btn.setAttribute('aria-pressed', btn.dataset.mealId === nextOption.id ? 'true' : 'false');
        });
    }

    function closeMealPicker() {
        syncMealPickerState(false);
        menuBackdrop.remove();
        dropdown.remove();
    }

    function openMealPicker() {
        positionMealPickerDropdown();
        if (!menuBackdrop.isConnected) {
            screen.append(menuBackdrop);
        }
        syncMealPickerState(true);
    }

    menuBackdrop.onclick = closeMealPicker;

    titleBtn.onclick = () => {
        if (titleWrap.classList.contains('open')) {
            closeMealPicker();
        } else {
            openMealPicker();
        }
    };

    function selectMealFromPicker(mealId, event) {
        if (!mealId) return;

        if (event) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
        }

        updateMealPickerSelection(mealId);
        closeMealPicker();
    }

    mealOptions.forEach(opt => {
        const item = createElement('button', 'meal-search-picker-item', opt.label);
        item.type = 'button';
        item.dataset.mealId = opt.id;
        item.classList.toggle('active', opt.id === state.currentMealId);
        item.setAttribute('aria-pressed', opt.id === state.currentMealId ? 'true' : 'false');

        item.onclick = (event) => {
            selectMealFromPicker(opt.id, event);
        };

        dropdownList.append(item);
    });

    function createMealSearchTopbarActionButton({
        text = '',
        html = '',
        label = '',
        icon = false,
        hidden = false,
        onClick = null
    } = {}) {
        const btn = createElement(
            'button',
            `meal-search-topbar-action${icon ? ' meal-search-topbar-action--icon' : ' meal-search-topbar-action--text'}`
        );
        btn.classList.toggle('meal-search-topbar-action--hidden', Boolean(hidden));
        btn.type = 'button';
        if (html) {
            btn.innerHTML = html;
        } else {
            btn.textContent = text;
        }
        if (label || text) {
            btn.setAttribute('aria-label', label || text);
        }
        if (typeof onClick === 'function') {
            btn.onclick = onClick;
        }
        attachMealPressedClassEffect(btn, 'meal-control-pressed');
        return btn;
    }

    function getMealSearchBaseModeLabel() {
        return state.mealSearchBaseMode === 'user' ? 'База пользователей' : 'Англ. база';
    }

    function createMealSearchBaseModeActionButton() {
        const btn = createElement('button', 'meal-search-topbar-action meal-search-base-mode-action');
        btn.type = 'button';
        btn.setAttribute('aria-label', 'Сменить поиск');
        attachMealPressedClassEffect(btn, 'meal-control-pressed');

        const arrow = createElement('span', 'meal-search-base-mode-action__arrow meal-search-meal-arrow');
        arrow.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="m12.37 15.835l6.43-6.63C19.201 8.79 18.958 8 18.43 8H5.57c-.528 0-.771.79-.37 1.205l6.43 6.63c.213.22.527.22.74 0"/>
            </svg>
        `;

        const textWrap = createElement('span', 'meal-search-base-mode-action__text');
        const title = createElement('span', 'meal-search-base-mode-action__title', 'Сменить поиск');
        const value = createElement('span', 'meal-search-base-mode-action__value', getMealSearchBaseModeLabel());
        textWrap.append(title, value);

        btn.append(arrow, textWrap);
        btn.onclick = (e) => {
            e.stopPropagation();
            if (activeTabSortOwner === btn) {
                closeTabSortDropdown();
            } else {
                openMealSearchBaseSourceDropdown(btn, btn);
            }
        };

        return btn;
    }

    function buildMealSearchTopbarActions(tab) {
        const currentTab = tab || state.mealSearchTab || 'all';

        if (currentTab === 'all') {
            return [
                {
                    text: 'Быстрое добавление',
                    label: 'Быстрое добавление',
                    onClick: () => openQuickAddForm('search')
                },
                {
                    html: getMealCameraIconMarkup(),
                    label: 'Сделать фото',
                    icon: true,
                    hidden: true,
                    onClick: (event) => openMealPhotoCaptureFlow(state.currentMealId, event.currentTarget)
                }
            ];
        }

        if (currentTab === 'products') {
            return [
                {
                    text: 'Новый продукт',
                    label: 'Новый продукт',
                    onClick: () => {
                        resetMealSearchStateOnExit();
                        state.mealSearchReturnTab = state.mealSearchTab || 'products';
                        state.createFoodBarcodeDraft = '';
                        state.createFoodBackTarget = 'search';
                        state.mealView = 'create';
                        renderCreateFood();
                    }
                }
            ];
        }

        if (currentTab === 'recipes') {
            return [
                {
                    text: 'Новый рецепт',
                    label: 'Новый рецепт',
                    onClick: () => {
                        resetMealSearchStateOnExit();
                        saveMealPageScroll();
                        mealScrollRestorePending = true;
                        state.mealSearchReturnTab = state.mealSearchTab || 'recipes';
                        state.recipeDraft = createEmptyRecipeDraft();
                        state.mealView = 'recipe';
                        renderMealPage();
                    }
                }
            ];
        }

        if (currentTab === 'base') {
            return [createMealSearchBaseModeActionButton()];
        }

        return [];
    }

    function renderTopbarActionsForTab(tab) {
        actionsWrap.innerHTML = '';
        buildMealSearchTopbarActions(tab).forEach((action) => {
            actionsWrap.append(action instanceof Node ? action : createMealSearchTopbarActionButton(action));
        });
    }

    updateMealPickerSelection(state.currentMealId);

    topRow.append(leadingWrap, centerWrap, actionsWrap);

    // ===== Tabs
    const tabsRow = createElement('div', 'meal-search-tabs');

    const tabAll = createElement('button', 'meal-search-tab', 'история');
    const tabProducts = createElement('button', 'meal-search-tab', 'продукты');
    const tabRecipes = createElement('button', 'meal-search-tab', 'рецепты');
    const tabBase = createElement('button', 'meal-search-tab', 'база');
    const tabButtonsMap = {
        all: tabAll,
        products: tabProducts,
        recipes: tabRecipes,
        base: tabBase
    };

    const tabSortBackdrop = createElement('button', 'meal-search-tab-sort-backdrop');
    tabSortBackdrop.type = 'button';

    let activeTabSortDropdown = null;
    let activeTabSortOwner = null;

    function closeTabSortDropdown() {
        if (activeTabSortDropdown) {
            activeTabSortDropdown.remove();
            activeTabSortDropdown = null;
        }

        if (activeTabSortOwner) {
            activeTabSortOwner.classList.remove('open');
            activeTabSortOwner = null;
        }

        tabSortBackdrop.remove();
    }

    /** Центр под вкладкой + clamp по краям экрана (история слева, база справа). */
    function positionMealSearchTabSortDropdown(dropdown, anchorBtn) {
        const pad = 12;
        const rect = anchorBtn.getBoundingClientRect();
        dropdown.style.position = 'fixed';
        dropdown.style.top = `${rect.bottom + 8}px`;
        dropdown.style.zIndex = '90';
        screen.append(dropdown);
        void dropdown.offsetWidth;

        const vw = window.innerWidth || document.documentElement.clientWidth || 320;
        const menuW = dropdown.getBoundingClientRect().width || dropdown.offsetWidth || 220;
        const halfW = menuW / 2;
        let centerX = rect.left + rect.width / 2;
        const minCenter = pad + halfW;
        const maxCenter = vw - pad - halfW;

        if (minCenter > maxCenter) {
            dropdown.style.left = `${pad}px`;
            dropdown.style.transform = 'translateX(0)';
            dropdown.style.maxWidth = `${Math.max(120, vw - pad * 2)}px`;
        } else {
            centerX = Math.min(maxCenter, Math.max(minCenter, centerX));
            dropdown.style.left = `${Math.round(centerX)}px`;
            dropdown.style.transform = 'translateX(-50%)';
            dropdown.style.maxWidth = '';
        }
    }

    function buildTabSortDropdown(tabKey) {
        const dropdown = createElement('div', 'meal-search-tab-sort-menu');
        const options = getMealSearchSortOptionsByTab(tabKey);
        const currentSort = state.mealSearchSortByTab?.[tabKey];

        options.forEach(option => {
            const item = createElement(
                'button',
                `meal-search-tab-sort-item${option.id === currentSort ? ' active' : ''}`,
                option.label
            );
            item.type = 'button';

            item.onclick = async (e) => {
                e.stopPropagation();
                setMealSearchCurrentSort(option.id, tabKey);
                closeTabSortDropdown();
                updateActiveTabSortUI();
                await loadAndRender();
            };

            dropdown.append(item);
        });

        return dropdown;
    }

    function buildMealSearchBaseSourceDropdown() {
        const dropdown = createElement('div', 'meal-search-tab-sort-menu');
        const current = state.mealSearchBaseMode === 'user' ? 'user' : 'english';
        const options = [
            { id: 'english', label: 'Англ. база' },
            { id: 'user', label: 'База пользователей' }
        ];

        options.forEach(option => {
            const item = createElement(
                'button',
                `meal-search-tab-sort-item${option.id === current ? ' active' : ''}`,
                option.label
            );
            item.type = 'button';

            item.onclick = async (e) => {
                e.stopPropagation();
                state.mealSearchBaseMode = option.id === 'user' ? 'user' : 'english';
                try {
                    localStorage.setItem('mealSearchBaseMode:v1', state.mealSearchBaseMode);
                } catch (_) {}
                // Мгновенно обновляем placeholder/подпись, не дожидаясь async loadAndRender().
                updateBaseSearchUiFromMode();
                closeTabSortDropdown();
                renderTopbarActionsForTab(state.mealSearchTab || 'all');
                updateActiveTabSortUI();
                await loadAndRender();
            };

            dropdown.append(item);
        });

        return dropdown;
    }

    function openMealSearchBaseSourceDropdown(anchorBtn = tabBase, ownerBtn = anchorBtn) {
        closeTabSortDropdown();

        const dropdown = buildMealSearchBaseSourceDropdown();

        ownerBtn.classList.add('open');
        positionMealSearchTabSortDropdown(dropdown, anchorBtn);

        activeTabSortDropdown = dropdown;
        activeTabSortOwner = ownerBtn;

        screen.append(tabSortBackdrop);
    }

    function openTabSortDropdown(tabKey) {
        closeTabSortDropdown();

        const tabBtn = tabButtonsMap[tabKey];
        if (!tabBtn) return;

        const dropdown = buildTabSortDropdown(tabKey);

        tabBtn.classList.add('open');
        // Вкладки живут внутри маски (fade по краям). Если вставлять меню внутрь вкладки,
        // оно будет обрезаться mask-image. Поэтому рендерим меню рядом с экраном.
        positionMealSearchTabSortDropdown(dropdown, tabBtn);

        activeTabSortDropdown = dropdown;
        activeTabSortOwner = tabBtn;

        screen.append(tabSortBackdrop);
    }

    tabSortBackdrop.onclick = closeTabSortDropdown;


    function updateActiveTabSortUI() {
        [tabAll, tabProducts, tabRecipes, tabBase].forEach(tab => {
            tab.classList.remove('has-sort-open');
            tab.querySelector('.meal-search-tab-sort-label')?.remove();
            tab.querySelector('.meal-search-tab-sort-arrow')?.remove();
        });

        const activeTabKey = state.mealSearchTab || 'all';
        if (activeTabKey === 'all' || activeTabKey === 'base') return;

        const activeBtn = tabButtonsMap[activeTabKey];
        if (!activeBtn) return;

        const arrow = createElement('span', 'meal-search-tab-sort-arrow');
        arrow.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;

        activeBtn.append(arrow);

        if (activeBtn.classList.contains('open')) {
            activeBtn.classList.add('has-sort-open');
        }
    }

    const listAll = createElement('div', 'food-list meal-search-list');
    const listProducts = createElement('div', 'food-list meal-search-list');
    const listRecipes = createElement('div', 'food-list meal-search-list');
    const listBase = createElement('div', 'food-list meal-search-list');
    const basePager = {
        query: '',
        page: 0,
        maxResults: 20,
        totalResults: null,
        loading: false,
        exhausted: false,
        userCatalogLastDoc: null
    };
    const localPageSize = 20;
    const productsPager = {
        pageIndex: 0,
        sortId: null,
        query: '',
        pages: [],
        loading: false,
        loadPromise: null,
        generation: 0,
        exhausted: false,
        renderedSignature: ''
    };
    const recipesPager = {
        pageIndex: 0,
        sortId: null,
        query: '',
        pages: [],
        loading: false,
        loadPromise: null,
        generation: 0,
        exhausted: false,
        renderedSignature: ''
    };

    function getPagerForTab(tabKey) {
        if (tabKey === 'recipes') return recipesPager;
        return productsPager;
    }

    function resetPager(pager, { sortId, query }) {
        pager.generation = (pager.generation || 0) + 1;
        pager.pageIndex = 0;
        pager.sortId = sortId || null;
        pager.query = query || '';
        pager.pages = [];
        pager.loading = false;
        pager.loadPromise = null;
        pager.exhausted = false;
        pager.renderedSignature = '';
    }

    function getLocalPagerUiState(pager) {
        const hasPrevPage = pager.pageIndex > 0;
        const hasLoadedNextPage = Boolean(pager.pages[pager.pageIndex + 1]);
        const canLoadNextPage = !pager.exhausted;
        const hasNextPage = hasLoadedNextPage || canLoadNextPage;
        const knownTotalPages = pager.exhausted ? pager.pages.length : null;

        return {
            hasPrevPage,
            hasLoadedNextPage,
            hasNextPage,
            knownTotalPages
        };
    }

    function renderPagedControls(listEl, pager) {
        if (searchDisposed) return;
        const existing = listEl.querySelector('.meal-search-pager');
        if (existing) existing.remove();

        const totalPages = pager.pages.length;
        if (!totalPages) return;

        const {
            hasPrevPage,
            hasLoadedNextPage,
            hasNextPage,
            knownTotalPages
        } = getLocalPagerUiState(pager);

        if (!hasPrevPage && !hasNextPage) return;

        const wrap = createElement('div', 'meal-search-pager');

        const prevBtn = createElement('button', 'meal-search-pager-btn', 'Назад');
        prevBtn.type = 'button';
        prevBtn.disabled = pager.loading || !hasPrevPage;

        const nextBtn = createElement('button', 'meal-search-pager-btn', 'Далее');
        nextBtn.type = 'button';
        nextBtn.disabled = pager.loading || !hasNextPage;

        prevBtn.onclick = async () => {
            if (pager.loading) return;
            pager.pageIndex = Math.max(0, pager.pageIndex - 1);
            renderProductsOrRecipesPage(listEl, pager);
        };

        nextBtn.onclick = async () => {
            if (pager.loading) return;
            const nextPageIndex = pager.pageIndex + 1;

            if (pager.pages[nextPageIndex]) {
                pager.pageIndex = nextPageIndex;
                renderProductsOrRecipesPage(listEl, pager);
                return;
            }

            if (!hasLoadedNextPage) {
                await ensureNextPageLoaded(pager);
            }

            if (searchDisposed) return;
            if (pager.pages[nextPageIndex]) {
                pager.pageIndex = nextPageIndex;
            }

            renderProductsOrRecipesPage(listEl, pager);
        };

        const labelText = knownTotalPages
            ? `${pager.pageIndex + 1} / ${knownTotalPages}`
            : `${pager.pageIndex + 1}`;
        const label = createElement('div', 'meal-search-pager-label', labelText);
        wrap.append(prevBtn, label, nextBtn);
        listEl.append(wrap);
    }

    function renderProductsOrRecipesPage(listEl, pager, { force = false } = {}) {
        if (searchDisposed) return;
        const page = pager.pages[pager.pageIndex];
        if (!page) return;

        const renderSignature = [
            pager.generation,
            pager.pageIndex,
            pager.pages.length,
            page.type,
            page.items.length,
            page.firstDoc?.id || '',
            page.lastDoc?.id || ''
        ].join('|');
        if (!force && pager.renderedSignature === renderSignature && listEl.childElementCount > 0) {
            return;
        }

        listEl.innerHTML = '';
        if (page.type === 'foods') {
            renderFoodListAppend(listEl, page.items, refreshMealSearchHistoryAfterAdd);
        } else if (page.type === 'recipes') {
            renderRecipeListAppend(listEl, page.items, refreshMealSearchHistoryAfterAdd);
        }
        renderPagedControls(listEl, pager);
        pager.renderedSignature = renderSignature;
    }

    function getFoodsSortQuery(sortId, foodsCol, afterDoc = null) {
        let field = 'createdAt';
        let dir = 'desc';
        if (sortId === 'popular') field = 'usageCount';
        if (sortId === 'az') { field = 'name'; dir = 'asc'; }
        if (sortId === 'za') { field = 'name'; dir = 'desc'; }

        // IMPORTANT: avoid multi-field orderBy here — it commonly requires a manual composite index.
        // Pagination uses startAfter(lastSnapshot) on the same single orderBy field.
        const parts = [foodsCol, orderBy(field, dir), limit(localPageSize)];
        if (afterDoc) parts.splice(2, 0, startAfter(afterDoc));
        return query(...parts);
    }

    function getFoodsSearchQuery(searchText, foodsCol, afterDoc = null) {
        const token = getMealSearchPrimaryToken(searchText);
        const constraints = [
            foodsCol,
            where('searchTokens', 'array-contains', token),
            limit(Math.max(localPageSize, 80))
        ];
        if (afterDoc) {
            constraints.splice(constraints.length - 1, 0, startAfter(afterDoc));
        }
        return query(...constraints);
    }

    function getRecipesSortQuery(sortId, recipesCol, afterDoc = null) {
        let field = 'createdAt';
        let dir = 'desc';
        if (sortId === 'popular') field = 'usageCount';
        if (sortId === 'az') { field = 'title'; dir = 'asc'; }
        if (sortId === 'za') { field = 'title'; dir = 'desc'; }

        const parts = [recipesCol, orderBy(field, dir), limit(localPageSize)];
        if (afterDoc) parts.splice(2, 0, startAfter(afterDoc));
        return query(...parts);
    }

    function getRecipesSearchQuery(searchText, recipesCol, afterDoc = null) {
        const token = getMealSearchPrimaryToken(searchText);
        const constraints = [
            recipesCol,
            where('searchTokens', 'array-contains', token),
            limit(Math.max(localPageSize, 80))
        ];
        if (afterDoc) {
            constraints.splice(constraints.length - 1, 0, startAfter(afterDoc));
        }
        return query(...constraints);
    }

    async function ensureNextPageLoaded(pager) {
        if (searchDisposed) return;
        if (pager.loadPromise) {
            await pager.loadPromise;
            return;
        }
        if (pager.exhausted) return;

        const foodsCol = getMealLibraryFoodsCollection();
        const recipesCol = getMealLibraryRecipesCollection();
        const generation = pager.generation || 0;

        pager.loading = true;
        const loadPromise = (async () => {
            const lastPage = pager.pages[pager.pages.length - 1] || null;
            const afterDoc = lastPage?.lastDoc || null;

            if (pager.type === 'foods') {
                if (!foodsCol) {
                    pager.pages.push({ type: 'foods', items: [], firstDoc: null, lastDoc: null });
                    pager.exhausted = true;
                    return;
                }
                const hasSearch = getMealSearchPrimaryToken(pager.query).length >= 2;
                const qRef = hasSearch
                    ? getFoodsSearchQuery(pager.query, foodsCol, afterDoc)
                    : getFoodsSortQuery(pager.sortId, foodsCol, afterDoc);
                let snap;
                try {
                    snap = await getMealDocsCacheAware(qRef);
                } catch (e) {
                    if (pager.generation !== generation) return;
                    console.warn('foods page query failed', e);
                    const hint = e?.code === 'permission-denied'
                        ? ' Войдите в аккаунт или проверьте правила Firestore для mealLibraryFoods.'
                        : (String(e?.message || '').includes('index') ? ' Откройте консоль (F12) — ссылка на индекс в ошибке.' : '');
                    showToast(`Не удалось загрузить продукты.${hint}`);
                    pager.pages.push({ type: 'foods', items: [], firstDoc: null, lastDoc: null });
                    pager.exhausted = true;
                    return;
                }
                if (pager.generation !== generation) return;
                const docs = snap.docs || [];
                const serverItems = docs.map(d => ({ id: d.id, ...d.data() }));
                const projectedItems = await projectPendingDurableCollectionSnapshot(
                    foodsCol.path,
                    serverItems,
                    { ownerUid: getCurrentAuthUid() }
                );
                if (pager.generation !== generation) return;
                const serverIds = new Set(serverItems.map((item) => item.id));
                const rawItems = afterDoc
                    ? projectedItems.filter((item) => serverIds.has(item.id))
                    : projectedItems;
                const items = hasSearch
                    ? filterMealSearchRowsByText(rawItems, pager.query, item => [
                        item.name,
                        item.description,
                        item.brand,
                        item.barcode
                    ].filter(Boolean).join(' '))
                    : rawItems;
                pager.pages.push({
                    type: 'foods',
                    items,
                    firstDoc: docs[0] || null,
                    lastDoc: docs[docs.length - 1] || null
                });
                pager.exhausted = docs.length < Math.max(localPageSize, hasSearch ? 80 : localPageSize);
            } else {
                if (!recipesCol) {
                    pager.pages.push({ type: 'recipes', items: [], firstDoc: null, lastDoc: null });
                    pager.exhausted = true;
                    return;
                }
                const hasSearch = getMealSearchPrimaryToken(pager.query).length >= 2;
                const qRef = hasSearch
                    ? getRecipesSearchQuery(pager.query, recipesCol, afterDoc)
                    : getRecipesSortQuery(pager.sortId, recipesCol, afterDoc);
                let snap;
                try {
                    snap = await getMealDocsCacheAware(qRef);
                } catch (e) {
                    if (pager.generation !== generation) return;
                    console.warn('recipes page query failed', e);
                    const hint = e?.code === 'permission-denied'
                        ? ' Войдите в аккаунт или проверьте правила Firestore для mealLibraryRecipes.'
                        : (String(e?.message || '').includes('index') ? ' Откройте консоль (F12) — ссылка на индекс в ошибке.' : '');
                    showToast(`Не удалось загрузить рецепты.${hint}`);
                    pager.pages.push({ type: 'recipes', items: [], firstDoc: null, lastDoc: null });
                    pager.exhausted = true;
                    return;
                }
                if (pager.generation !== generation) return;
                const docs = snap.docs || [];
                const serverItems = docs.map(d => ({ id: d.id, ...d.data() }));
                const projectedItems = await projectPendingDurableCollectionSnapshot(
                    recipesCol.path,
                    serverItems,
                    { ownerUid: getCurrentAuthUid() }
                );
                if (pager.generation !== generation) return;
                const serverIds = new Set(serverItems.map((item) => item.id));
                const rawItems = afterDoc
                    ? projectedItems.filter((item) => serverIds.has(item.id))
                    : projectedItems;
                const items = hasSearch
                    ? filterMealSearchRowsByText(rawItems, pager.query, item => [
                        item.title,
                        item.description
                    ].filter(Boolean).join(' '))
                    : rawItems;
                pager.pages.push({
                    type: 'recipes',
                    items,
                    firstDoc: docs[0] || null,
                    lastDoc: docs[docs.length - 1] || null
                });
                pager.exhausted = docs.length < Math.max(localPageSize, hasSearch ? 80 : localPageSize);
            }
        })();

        pager.loadPromise = loadPromise;
        try {
            await loadPromise;
        } finally {
            if (pager.loadPromise === loadPromise) {
                pager.loadPromise = null;
                pager.loading = false;
            }
        }
    }

    // -------------------------------------------------------------------------
    // TAB_SYNC_ANCHOR_B · «Якорь»
    // Текущий эталон синхронизации полоски вкладок и горизонтальной карусели
    // на экране поиска еды. Ищи в репозитории по TAB_SYNC_ANCHOR_B, чтобы найти
    // этот блок или откатиться к нему из git.
    // Кратко: ряд табов — translate3d; measureTabsTrack + спейсеры; один RAF на кадр;
    // при свайпе только классы активной вкладки без полного updateTabs; тяжёлый
    // пересчёт — scrollend + 140ms.
    // Paging как у iOS: CSS scroll-snap mandatory + scroll-behavior auto; доля табов
    // t ≈ scrollLeft / clientWidth (аналог contentOffset.x / bounds.width).
    // -------------------------------------------------------------------------

    const carousel = createElement('div', 'meal-search-tab-carousel');
    const panelAll = createElement('div', 'meal-search-tab-panel');
    const panelProducts = createElement('div', 'meal-search-tab-panel');
    const panelRecipes = createElement('div', 'meal-search-tab-panel');
    const panelBase = createElement('div', 'meal-search-tab-panel');
    panelAll.dataset.tab = 'all';
    panelProducts.dataset.tab = 'products';
    panelRecipes.dataset.tab = 'recipes';
    panelBase.dataset.tab = 'base';

    function buildMealTabSearchRow(placeholder, tabKey) {
        const row = createElement('div', 'meal-search-panel-search');
        const clearBtn = createElement('button', 'meal-search-clear-btn meal-search-clear-btn--tab');
        clearBtn.type = 'button';
        clearBtn.setAttribute('aria-label', 'Очистить поиск');
        clearBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M6.225 4.811a1 1 0 0 0-1.414 1.414L10.586 12l-5.775 5.775a1 1 0 1 0 1.414 1.414L12 13.414l5.775 5.775a1 1 0 0 0 1.414-1.414L13.414 12l5.775-5.775a1 1 0 0 0-1.414-1.414L12 10.586z"/>
        </svg>
    `;
        const box = createElement('div', 'meal-search-box meal-search-box--tabbed');
        const icon = createElement('div', 'meal-search-icon');
        icon.innerHTML = `
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/>
            <path d="M16 16l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
    `;
        const inp = createElement('input', 'meal-search-input');
        inp.placeholder = placeholder;
        inp.autocomplete = 'off';
        inp.spellcheck = false;
        const syncUi = () => {
            const hasValue = String(inp.value || '').trim().length > 0;
            const isFocused = document.activeElement === inp;
            row.classList.toggle('meal-search-panel-search--clear-visible', hasValue || isFocused);
        };

        clearBtn.addEventListener('pointerdown', (event) => {
            event.preventDefault();
        });
        clearBtn.addEventListener('mousedown', (event) => {
            event.preventDefault();
        });
        clearBtn.onclick = () => {
            clearMealSearchQueryForTab(tabKey);
            inp.blur();
            syncUi();
            if ((state.mealSearchTab || 'all') === tabKey) {
                closeTabSortDropdown();
                void loadAndRender();
            }
        };

        inp.addEventListener('focus', syncUi);
        inp.addEventListener('blur', () => {
            requestMealSearchFrame(syncUi);
        });
        inp.addEventListener('input', syncUi);

        box.append(icon, inp);
        row.append(clearBtn, box);
        return { row, input: inp, syncUi };
    }

    const searchProducts = buildMealTabSearchRow('Поиск продуктов', 'products');
    const searchRecipes = buildMealTabSearchRow('Поиск рецептов', 'recipes');
    const searchBase = buildMealTabSearchRow('Поиск по англ. базе', 'base');
    const baseControls = createElement('div', 'meal-search-base-controls');
    searchBase.row.classList.add('meal-search-base-panel-search');

    const historyBarcodeRow = createElement('div', 'meal-search-panel-search meal-search-history-barcode-row');
    const historyBarcodeBtn = createElement('button', 'meal-search-history-barcode-btn');
    historyBarcodeBtn.type = 'button';
    historyBarcodeBtn.innerHTML = `
        <span class="meal-search-history-barcode-btn__icon">${getMealBarcodeIconMarkup()}</span>
        <span class="meal-search-history-barcode-btn__text">поиск по штрихкоду</span>
    `;
    historyBarcodeBtn.onclick = () => openMealBarcodeScreen({
        purpose: 'search',
        baseMode: 'user'
    });
    attachMealPressedClassEffect(historyBarcodeBtn, 'meal-control-pressed');
    historyBarcodeRow.append(historyBarcodeBtn);

    const baseBarcodeBtn = createElement('button', 'meal-search-barcode-btn');
    baseBarcodeBtn.type = 'button';
    baseBarcodeBtn.setAttribute('aria-label', 'Поиск по штрихкоду');
    baseBarcodeBtn.innerHTML = getMealBarcodeIconMarkup();
    baseBarcodeBtn.onclick = () => openMealBarcodeScreen({
        purpose: 'search',
        baseMode: 'user'
    });
    attachMealPressedClassEffect(baseBarcodeBtn, 'meal-control-pressed');

    const inputProducts = searchProducts.input;
    const inputRecipes = searchRecipes.input;
    const inputBase = searchBase.input;
    const mealTabSearchRows = {
        products: searchProducts,
        recipes: searchRecipes,
        base: searchBase
    };

    function syncMealTabSearchRowsUi() {
        Object.values(mealTabSearchRows).forEach((entry) => entry?.syncUi?.());
    }

    function blurMealTabSearchInputs() {
        [inputProducts, inputRecipes, inputBase].forEach((input) => {
            input?.blur?.();
        });
        syncMealTabSearchRowsUi();
    }

    function syncMealSearchInputsFromState() {
        inputProducts.value = String(state.mealSearchQueryByTab?.products || '');
        inputRecipes.value = String(state.mealSearchQueryByTab?.recipes || '');
        inputBase.value = String(state.mealSearchQueryByTab?.base || '');
        syncMealTabSearchRowsUi();
    }

    function updateBaseSearchUiFromMode() {
        const isUser = state.mealSearchBaseMode === 'user';
        inputBase.placeholder = isUser ? 'Поиск по базе пользователей' : 'Поиск по англ. базе';
        baseControls.classList.toggle('meal-search-base-controls--with-barcode', isUser);
        if (isUser) {
            if (!baseBarcodeBtn.isConnected) {
                baseControls.append(baseBarcodeBtn);
            }
        } else {
            baseBarcodeBtn.remove();
        }
    }

    function clearMealSearchQueryForTab(tabKey) {
        if (!state.mealSearchQueryByTab || typeof state.mealSearchQueryByTab !== 'object') return;

        if (tabKey === 'products') {
            state.mealSearchQueryByTab.products = '';
            inputProducts.value = '';
            resetPager(productsPager, { sortId: productsPager.sortId || (state.mealSearchSortByTab?.products || 'new'), query: '' });
            state.mealSearchScrollByTab.products = 0;
        }
        if (tabKey === 'recipes') {
            state.mealSearchQueryByTab.recipes = '';
            inputRecipes.value = '';
            resetPager(recipesPager, { sortId: recipesPager.sortId || (state.mealSearchSortByTab?.recipes || 'new'), query: '' });
            state.mealSearchScrollByTab.recipes = 0;
        }
        if (tabKey === 'base') {
            state.mealSearchQueryByTab.base = '';
            inputBase.value = '';
            basePager.query = '';
            basePager.page = 0;
            basePager.totalResults = null;
            basePager.exhausted = false;
            basePager.userCatalogLastDoc = null;
            state.mealSearchScrollByTab.base = 0;
        }

        mealTabSearchRows[tabKey]?.syncUi?.();
    }

    panelAll.append(historyBarcodeRow, listAll);
    panelProducts.append(searchProducts.row, listProducts);
    panelRecipes.append(searchRecipes.row, listRecipes);
    baseControls.append(searchBase.row);
    panelBase.append(baseControls, listBase);
    carousel.append(panelAll, panelProducts, panelRecipes, panelBase);

    syncMealSearchInputsFromState();
    updateBaseSearchUiFromMode();

    const mealSearchTabsOrder = ['all', 'products', 'recipes', 'base'];

    function getSearchListByTab(t) {
        if (t === 'products') return listProducts;
        if (t === 'recipes') return listRecipes;
        if (t === 'base') return listBase;
        return listAll;
    }

    function getSearchScrollHostByTab(t) {
        if (t === 'products') return listProducts;
        if (t === 'recipes') return listRecipes;
        if (t === 'base') return listBase;
        return listAll;
    }

    const tabsWrap = createElement('div', 'meal-search-tabs-wrap');

    const tabsIndicator = createElement('div', 'meal-search-tabs-indicator');
    tabsIndicator.innerHTML = `
        <svg class="meal-search-tabs-indicator-svg" viewBox="0 0 16 7" width="16" height="7" aria-hidden="true">
            <path d="M0 7 L8 0 L16 7 Z" fill="#f2f2f7"/>
        </svg>
    `;

    function getTabCenterInScroll(tabBtn) {
        return (tabBtn?.offsetLeft || 0) + (tabBtn?.offsetWidth || 0) * 0.5;
    }

    let lastTabsTranslate = NaN;
    let tabsMetrics = null;
    function applyTabsTranslate(x) {
        // Tabs are now static (no horizontal translate).
        // Keep function for backwards compatibility with the old carousel logic.
        void x;
    }

    function scheduleMealSearchCarouselFrame() {
        if (mealSearchCarouselRaf || searchDisposed) return;
        mealSearchCarouselRaf = requestMealSearchFrame(() => {
            mealSearchCarouselRaf = 0;
            applyMealSearchTabPreviewFromCarouselScroll();
        });
    }

    function measureTabsTrack() {
        const viewportW = tabsWrap.clientWidth || tabsWrap.getBoundingClientRect().width || 0;
        if (!viewportW) return null;

        const firstBtn = tabButtonsMap[mealSearchTabsOrder[0]];
        const lastBtn = tabButtonsMap[mealSearchTabsOrder[mealSearchTabsOrder.length - 1]];

        const leftSpacer = tabsRow.querySelector('.meal-search-tabs-spacer:first-child');
        const rightSpacer = tabsRow.querySelector('.meal-search-tabs-spacer:last-child');
        if (leftSpacer && firstBtn) {
            const leftW = Math.max(0, (viewportW / 2) - (firstBtn.offsetWidth / 2));
            leftSpacer.style.width = `${leftW}px`;
        }
        if (rightSpacer && lastBtn) {
            const rightW = Math.max(0, (viewportW / 2) - (lastBtn.offsetWidth / 2));
            rightSpacer.style.width = `${rightW}px`;
        }

        const centers = mealSearchTabsOrder.map(key => {
            const btn = tabButtonsMap[key];
            return getTabCenterInScroll(btn);
        });

        const maxTranslate = Math.max(0, tabsRow.scrollWidth - viewportW);

        return {
            viewportW,
            centers,
            maxTranslate
        };
    }

    /** TAB_SYNC_ANCHOR_B: доля пути как у UIScrollView paging — scrollLeft / ширина страницы. */
    function getMealSearchCarouselTabT() {
        const n = mealSearchTabsOrder.length;
        if (n <= 1) return 0;

        const pageW = carousel.clientWidth || 0;
        if (pageW <= 0) {
            const i = Math.max(0, mealSearchTabsOrder.indexOf(state.mealSearchTab || 'all'));
            return Math.min(n - 1, i);
        }

        const raw = carousel.scrollLeft / pageW;
        return Math.max(0, Math.min(n - 1, raw));
    }

    function syncMealSearchTabsTransform() {
        if (!tabsMetrics) {
            tabsMetrics = measureTabsTrack();
        }
        if (!tabsMetrics) return;

        const { viewportW, centers, maxTranslate } = tabsMetrics;
        const n = mealSearchTabsOrder.length;
        if (!n) return;

        const t = getMealSearchCarouselTabT();

        const leftIdx = Math.floor(t);
        const rightIdx = Math.min(n - 1, leftIdx + 1);
        const frac = t - leftIdx;

        const leftCenter = centers[leftIdx] ?? 0;
        const rightCenter = centers[rightIdx] ?? leftCenter;
        const currentCenter = leftCenter + (rightCenter - leftCenter) * frac;

        let translate = currentCenter - (viewportW / 2);
        translate = Math.max(0, Math.min(maxTranslate, translate));

        applyTabsTranslate(translate);
    }

    function applyMealSearchTabActiveClasses() {
        [tabAll, tabProducts, tabRecipes, tabBase].forEach(tab => {
            tab.classList.remove('active');
        });

        if (state.mealSearchTab === 'all') tabAll.classList.add('active');
        if (state.mealSearchTab === 'products') tabProducts.classList.add('active');
        if (state.mealSearchTab === 'recipes') tabRecipes.classList.add('active');
        if (state.mealSearchTab === 'base') tabBase.classList.add('active');
    }

    function updateTabs() {
        applyMealSearchTabActiveClasses();
        tabsMetrics = null;
        lastTabsTranslate = NaN;
        updateActiveTabSortUI();
        syncTabsIndicatorToActive();
        scheduleMealSearchCarouselFrame();
    }

    function syncTabsIndicatorToActive(tabKey = state.mealSearchTab || 'all') {
        const key = tabKey || 'all';
        const btn = tabButtonsMap[key];
        if (!btn) return;
        const wrapRect = tabsWrap.getBoundingClientRect();
        const btnRect = btn.getBoundingClientRect();
        const left = Math.round(btnRect.left - wrapRect.left);
        const width = Math.round(btnRect.width);
        const noAnim = Boolean(state._mealSearchRestoreNoIndicatorAnim);
        tabsIndicator.style.transition = noAnim
            ? 'none'
            : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        // Indicator is absolutely positioned inside tabsWrap (left:0).
        // Move it via transform for the smoothest animation on mobile.
        tabsIndicator.style.transform = `translate3d(${left}px, 0, 0)`;
        tabsIndicator.style.width = `${width}px`;
        if (noAnim) state._mealSearchRestoreNoIndicatorAnim = false;
    }

    /** Индикатор следует дробной позиции карусели (как scroll / page width), пиксель в пиксель со скроллом. */
    function syncTabsIndicatorToCarouselScroll({ animated = false } = {}) {
        const n = mealSearchTabsOrder.length;
        if (!n) return;

        const t = getMealSearchCarouselTabT();
        const leftIdx = Math.min(n - 1, Math.max(0, Math.floor(t)));
        const rightIdx = Math.min(n - 1, leftIdx + 1);
        const frac = t - leftIdx;

        const keyL = mealSearchTabsOrder[leftIdx];
        const keyR = mealSearchTabsOrder[rightIdx];
        const btnL = tabButtonsMap[keyL];
        const btnR = tabButtonsMap[keyR];
        if (!btnL || !btnR) return;

        const wrapRect = tabsWrap.getBoundingClientRect();
        const rectL = btnL.getBoundingClientRect();
        const rectR = btnR.getBoundingClientRect();
        const leftL = rectL.left - wrapRect.left;
        const leftR = rectR.left - wrapRect.left;
        const wL = rectL.width;
        const wR = rectR.width;

        const left = leftL + (leftR - leftL) * frac;
        const width = Math.max(12, wL + (wR - wL) * frac);

        tabsIndicator.style.transition = animated
            ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'none';
        tabsIndicator.style.transform = `translate3d(${left}px, 0, 0)`;
        tabsIndicator.style.width = `${width}px`;
    }

    function applyMealSearchTabPreviewFromCarouselScroll() {
        const n = mealSearchTabsOrder.length;
        if (!n || !carousel.clientWidth) return;

        const idx = Math.min(n - 1, Math.max(0, Math.round(getMealSearchCarouselTabT())));
        const tab = mealSearchTabsOrder[idx];
        if (!tab) return;

        // During swipe: update ONLY lightweight visuals. Avoid mutating state + heavy reloads.
        [tabAll, tabProducts, tabRecipes, tabBase].forEach(t => t.classList.remove('active'));
        if (tab === 'all') tabAll.classList.add('active');
        if (tab === 'products') tabProducts.classList.add('active');
        if (tab === 'recipes') tabRecipes.classList.add('active');
        if (tab === 'base') tabBase.classList.add('active');

        syncTabsIndicatorToCarouselScroll({ animated: false });
        syncMealSearchTopbarActionForTab(tab);
    }

    function scheduleMealSearchCarouselScrollEndFallback() {
        if (searchDisposed) return;
        if (mealSearchCarouselScrollEndTimer) {
            clearTimeout(mealSearchCarouselScrollEndTimer);
        }
        mealSearchCarouselScrollEndTimer = setTimeout(() => {
            mealSearchCarouselScrollEndTimer = 0;
            onMealSearchCarouselScrollSettled();
        }, 140);
    }

    function onMealSearchCarouselScrollSettled() {
        tabsMetrics = null;
        lastTabsTranslate = NaN;

        const n = mealSearchTabsOrder.length;
        if (!n || !carousel.clientWidth) {
            updateActiveTabSortUI();
            scheduleMealSearchCarouselFrame();
            return;
        }

        const idx = Math.min(n - 1, Math.max(0, Math.round(getMealSearchCarouselTabT())));
        const tab = mealSearchTabsOrder[idx];
        if (tab && tab !== state.mealSearchTab) {
            const prevTab = state.mealSearchTab;
            blurMealTabSearchInputs();
            // По UX: ушли со вкладки — очистили её поиск (products/recipes/base).
            clearMealSearchQueryForTab(prevTab);
            state.mealSearchTab = tab;
            applyMealSearchTabActiveClasses();
            updateActiveTabSortUI();
            renderActionsForTab(tab);
            syncTabsIndicatorToCarouselScroll({ animated: false });
            refreshMealSearchScreenMode();
            void loadAndRender();
        } else {
            updateActiveTabSortUI();
            scheduleMealSearchCarouselFrame();
        }
    }











    function handleMealSearchTabClick(e, tabKey) {
        e.stopPropagation();

        if (state.mealSearchTab !== tabKey) {
            goToTab(tabKey);
            return;
        }

        if (tabKey === 'products') {
            if (activeTabSortOwner === tabProducts) closeTabSortDropdown();
            else openTabSortDropdown('products');
            return;
        }

        if (tabKey === 'recipes') {
            if (activeTabSortOwner === tabRecipes) closeTabSortDropdown();
            else openTabSortDropdown('recipes');
            return;
        }

        if (tabKey === 'base') {
            return;
        }
    }

    tabAll.onclick = (e) => handleMealSearchTabClick(e, 'all');
    tabProducts.onclick = (e) => handleMealSearchTabClick(e, 'products');
    tabRecipes.onclick = (e) => handleMealSearchTabClick(e, 'recipes');
    tabBase.onclick = (e) => handleMealSearchTabClick(e, 'base');

    const tabsSpacerLeft = createElement('div', 'meal-search-tabs-spacer');
    const tabsSpacerRight = createElement('div', 'meal-search-tabs-spacer');

    tabsRow.append(tabsSpacerLeft, tabAll, tabProducts, tabRecipes, tabBase, tabsSpacerRight);
    tabsWrap.append(tabsRow, tabsIndicator);
    updateTabs();

    let tabGestureStartX = 0;
    let tabGestureStartY = 0;
    let tabPanAxis = null;
    tabsWrap.addEventListener('touchstart', (e) => {
        if (!e.touches?.length) return;
        tabGestureStartX = e.touches[0].clientX;
        tabGestureStartY = e.touches[0].clientY;
        tabPanAxis = null;
    }, { passive: true });
    tabsWrap.addEventListener('touchmove', (e) => {
        if (!e.touches?.length) return;
        const dx = e.touches[0].clientX - tabGestureStartX;
        const dy = e.touches[0].clientY - tabGestureStartY;
        if (!tabPanAxis) {
            tabPanAxis = resolveSwipePanAxis(dx, dy);
            if (tabPanAxis == null) return;
        }
        if (tabPanAxis === 'x' && e.cancelable) e.preventDefault();
    }, { passive: false });
    tabsWrap.addEventListener('touchend', () => { tabPanAxis = null; });
    tabsWrap.addEventListener('touchcancel', () => { tabPanAxis = null; });

    const controlsStrip = createElement('div', 'meal-search-controls-strip');

    // ===== History title + sort


    // Tabs row (each tab page has its own search UI inside the carousel panel).
    controlsStrip.append(tabsWrap);
    refreshMealSearchScreenMode();




    function wireMealSearchListScroll(scrollHost, tabKey) {
        scrollHost.addEventListener(
            'scroll',
            () => {
                state.mealSearchScrollByTab[tabKey] = scrollHost.scrollTop;
            },
            { passive: true }
        );
    }

    wireMealSearchListScroll(listAll, 'all');
    wireMealSearchListScroll(listProducts, 'products');
    wireMealSearchListScroll(listRecipes, 'recipes');
    wireMealSearchListScroll(listBase, 'base');

    function syncMealSearchTopbarActionForTab(tab) {
        renderTopbarActionsForTab(tab);
    }

    function renderActionsForTab(tab) {
        syncMealSearchTopbarActionForTab(tab);
    }

    function syncCarouselToState() {
        const idx = Math.max(0, mealSearchTabsOrder.indexOf(state.mealSearchTab || 'all'));
        requestMealSearchFrame(() => {
            const w = carousel.clientWidth;
            if (w <= 0) return;
            const target = idx * w;
            if (Math.abs(carousel.scrollLeft - target) > 2) {
                const prevSnap = carousel.style.scrollSnapType;
                carousel.style.scrollSnapType = 'none';
                carousel.scrollLeft = target;
                void carousel.offsetWidth;
                carousel.style.scrollSnapType = prevSnap || '';
            }
        });
    }

    function goToTab(tab) {
        if (!mealSearchTabsOrder.includes(tab)) return;

        const idx = mealSearchTabsOrder.indexOf(tab);
        const w = carousel.clientWidth;
        if (w > 0 && state.mealSearchTab === tab && Math.abs(carousel.scrollLeft - idx * w) < 6) {
            return;
        }

        if (state.mealSearchTab !== tab) {
            const prevTab = state.mealSearchTab;
            blurMealTabSearchInputs();
            clearMealSearchQueryForTab(prevTab);
            state.mealSearchTab = tab;
            renderActionsForTab(tab);
            updateActiveTabSortUI();
            refreshMealSearchScreenMode();

        }
        closeTabSortDropdown();
        updateTabs();

        if (w > 0) {
            const target = idx * w;
            const prevSnap = carousel.style.scrollSnapType;
            carousel.style.scrollSnapType = 'none';
            carousel.scrollLeft = target;
            void carousel.offsetWidth;
            carousel.style.scrollSnapType = prevSnap || '';
        }

        requestMealSearchFrame(() => {
            const newScrollHost = getSearchScrollHostByTab(tab);
            if (newScrollHost) {
                newScrollHost.scrollTop = 0;
            }
        });

        void loadAndRender();
    }

    carousel.addEventListener(
        'scroll',
        () => {
            scheduleMealSearchCarouselFrame();
            scheduleMealSearchCarouselScrollEndFallback();
        },
        { passive: true }
    );

    if ('onscrollend' in window) {
        carousel.addEventListener(
            'scrollend',
            () => {
                if (mealSearchCarouselScrollEndTimer) {
                    clearTimeout(mealSearchCarouselScrollEndTimer);
                    mealSearchCarouselScrollEndTimer = 0;
                }
                onMealSearchCarouselScrollSettled();
            },
            { passive: true }
        );
    }

    windowResizeHandler = () => {
        if (searchDisposed) return;
        tabsMetrics = null;
        lastTabsTranslate = NaN;
        syncCarouselToState();
    };
    window.addEventListener('resize', windowResizeHandler, { passive: true });

    /** Позиция карусели — источник правды для вкладки до debounce input (иначе поиск «базы» не стартует). */
    function syncMealSearchTabFromCarouselScroll() {
        if (state._mealSearchRestoreSkipCarouselSyncOnce) return;
        const n = mealSearchTabsOrder.length;
        if (!n || !carousel?.clientWidth) return;
        const idx = Math.min(n - 1, Math.max(0, Math.round(getMealSearchCarouselTabT())));
        const tab = mealSearchTabsOrder[idx];
        if (tab && tab !== state.mealSearchTab) {
            state.mealSearchTab = tab;
            applyMealSearchTabActiveClasses();
            updateActiveTabSortUI();
            renderActionsForTab(tab);
            refreshMealSearchScreenMode();
        }
    }

    function getHistoryScrollTopForRender() {
        const hasRenderedHistory = Boolean(listAll.querySelector('.meal-search-item'));
        const sourceValue = hasRenderedHistory
            ? listAll.scrollTop
            : state.mealSearchScrollByTab?.all;
        return Math.max(0, Number(sourceValue || 0));
    }

    function renderHistoryPreviewPreservingScroll(preview, preservedScrollTop = getHistoryScrollTopForRender()) {
        renderMixedFoodAndRecipes(
            listAll,
            preview?.foods || [],
            preview?.recipes || [],
            loadAndRender
        );

        listAll.scrollTop = preservedScrollTop;
        if (state.mealSearchScrollByTab && typeof state.mealSearchScrollByTab === 'object') {
            state.mealSearchScrollByTab.all = preservedScrollTop;
        }
    }

    function ensureMealSearchLoadingIfEmpty(list, text) {
        if (!list) return;
        const hasAnyContent = list.childNodes.length > 0 && String(list.textContent || '').trim().length > 0;
        if (hasAnyContent) return;
        list.replaceChildren(
            createElement('div', 'meal-search-empty meal-search-empty--loading', text)
        );
    }

    async function loadMealSearchHistory({ force = false } = {}) {
        if (searchDisposed || (historyLoaded && !force)) return;
        if (historyLoadPromise && !force) {
            await historyLoadPromise;
            return;
        }

        ensureMealSearchLoadingIfEmpty(listAll, 'Загрузка истории…');
        const generation = ++historyLoadGeneration;
        const preservedScrollTop = getHistoryScrollTopForRender();
        const loadPromise = getHistoryPreview('recentlyUsed', 20, {
            onLiveRefresh: (freshPreview) => {
                if (
                    searchDisposed
                    || generation !== historyLoadGeneration
                    || !listAll?.isConnected
                ) return;
                renderHistoryPreviewPreservingScroll(freshPreview);
            }
        });
        historyLoadPromise = loadPromise;

        try {
            const historyPreview = await loadPromise;
            if (searchDisposed || generation !== historyLoadGeneration) return;
            renderHistoryPreviewPreservingScroll(historyPreview, preservedScrollTop);
            historyLoaded = true;
        } finally {
            if (historyLoadPromise === loadPromise) {
                historyLoadPromise = null;
            }
        }
    }

    async function loadMealSearchProducts({ force = false } = {}) {
        if (searchDisposed) return;
        ensureMealSearchLoadingIfEmpty(listProducts, 'Загрузка продуктов…');
        const queryText = String(state.mealSearchQueryByTab?.products || '').toLowerCase().trim();
        const sortId = state.mealSearchSortByTab?.products || 'new';

        if (force || productsPager.sortId !== sortId || productsPager.query !== queryText) {
            productsPager.type = 'foods';
            resetPager(productsPager, { sortId, query: queryText });
        }
        if (!productsPager.pages.length && !productsPager.exhausted) {
            await ensureNextPageLoaded(productsPager);
        }
        if (searchDisposed) return;
        renderProductsOrRecipesPage(listProducts, productsPager);
        listProducts.scrollTop = state.mealSearchScrollByTab.products || 0;
    }

    async function loadMealSearchRecipes({ force = false } = {}) {
        if (searchDisposed) return;
        ensureMealSearchLoadingIfEmpty(listRecipes, 'Загрузка рецептов…');
        const queryText = String(state.mealSearchQueryByTab?.recipes || '').toLowerCase().trim();
        const sortId = state.mealSearchSortByTab?.recipes || 'new';

        if (force || recipesPager.sortId !== sortId || recipesPager.query !== queryText) {
            recipesPager.type = 'recipes';
            resetPager(recipesPager, { sortId, query: queryText });
        }
        if (!recipesPager.pages.length && !recipesPager.exhausted) {
            await ensureNextPageLoaded(recipesPager);
        }
        if (searchDisposed) return;
        renderProductsOrRecipesPage(listRecipes, recipesPager);
        listRecipes.scrollTop = state.mealSearchScrollByTab.recipes || 0;
    }

    async function loadMealSearchBase(requestId) {
        if (searchDisposed || requestId !== loadRequestId) return;
        const queryText = String(state.mealSearchQueryByTab?.base || '').toLowerCase().trim();
        listBase.scrollTop = state.mealSearchScrollByTab.base || 0;

        // FatSecret and the shared user catalog remain strictly on-demand: without
        // a query there is no useful neighboring content to preload for the carousel.
        if (state.mealSearchBaseMode === 'user') {
            basePager.totalResults = null;
            if (!queryText || queryText.length < 2) {
                basePager.query = '';
                basePager.page = 0;
                basePager.exhausted = false;
                basePager.userCatalogLastDoc = null;
                listBase.innerHTML = `<div class="meal-search-empty">Начните вводить (минимум 2 символа)</div>`;
                return;
            }
            await loadAndRenderBaseTabUserCatalog(queryText, requestId, { append: false });
            return;
        }

        if (!queryText || queryText.length < 2) {
            basePager.query = '';
            basePager.page = 0;
            basePager.totalResults = null;
            basePager.exhausted = false;
            listBase.innerHTML = `<div class="meal-search-empty">Начните вводить (минимум 2 символа)</div>`;
            return;
        }
        await loadAndRenderBaseTab(queryText, requestId, { append: false });
    }

    async function loadMealSearchTab(tabKey, requestId, { force = false } = {}) {
        if (searchDisposed) return;
        if (tabKey === 'all') {
            await loadMealSearchHistory({ force });
            return;
        }
        if (tabKey === 'products') {
            await loadMealSearchProducts({ force });
            return;
        }
        if (tabKey === 'recipes') {
            await loadMealSearchRecipes({ force });
            return;
        }
        if (tabKey === 'base') {
            await loadMealSearchBase(requestId);
        }
    }

    function cancelMealSearchBackgroundPreload() {
        mealSearchPreloadGeneration += 1;
        if (mealSearchPreloadTimer) {
            clearTimeout(mealSearchPreloadTimer);
            mealSearchPreloadTimer = 0;
        }
    }

    function scheduleMealSearchBackgroundPreload(activeTab, requestId, forceTabs = new Set()) {
        cancelMealSearchBackgroundPreload();
        const generation = mealSearchPreloadGeneration;
        const activeIndex = mealSearchTabsOrder.indexOf(activeTab);
        const preloadableTabs = ['all', 'products', 'recipes'].filter(tab => tab !== activeTab);
        const adjacentTabs = preloadableTabs.filter(tab => {
            const index = mealSearchTabsOrder.indexOf(tab);
            return activeIndex >= 0 && Math.abs(index - activeIndex) === 1;
        });
        const remainingTabs = preloadableTabs.filter(tab => !adjacentTabs.includes(tab));
        const byPriority = (left, right) => Number(forceTabs.has(right)) - Number(forceTabs.has(left));
        adjacentTabs.sort(byPriority);
        remainingTabs.sort(byPriority);

        const isCurrentPlan = () => (
            !searchDisposed
            && generation === mealSearchPreloadGeneration
            && requestId === loadRequestId
        );
        const loadQuietly = async (tab) => {
            try {
                await loadMealSearchTab(tab, requestId, { force: forceTabs.has(tab) });
            } catch (error) {
                if (isCurrentPlan()) {
                    console.warn('[meal-search] background tab preload skipped:', tab, error?.code || error);
                }
            }
        };
        const loadRemaining = async (index = 0) => {
            if (!isCurrentPlan() || index >= remainingTabs.length) return;
            await loadQuietly(remainingTabs[index]);
            if (!isCurrentPlan()) return;
            mealSearchPreloadTimer = setTimeout(() => {
                mealSearchPreloadTimer = 0;
                void loadRemaining(index + 1);
            }, 80);
        };

        requestMealSearchFrame(() => {
            if (!isCurrentPlan()) return;
            void Promise.allSettled(adjacentTabs.map(loadQuietly)).then(() => {
                if (!isCurrentPlan()) return;
                mealSearchPreloadTimer = setTimeout(() => {
                    mealSearchPreloadTimer = 0;
                    void loadRemaining();
                }, adjacentTabs.length ? 80 : 0);
            });
        });
    }

    function refreshMealSearchHistoryAfterAdd() {
        if (searchDisposed) return Promise.resolve();
        return loadAndRender({ forceTabs: ['all'] });
    }

    async function loadAndRender(options = {}) {
        if (searchDisposed) return;
        abortMealSearchReadRequests();
        if (state._mealSearchRestoreSkipCarouselSyncOnce) {
            state._mealSearchRestoreSkipCarouselSyncOnce = false;
            syncCarouselToState();
        } else {
            syncMealSearchTabFromCarouselScroll();
        }

        const requestId = ++loadRequestId;
        const activeTab = state.mealSearchTab || 'all';
        const forceTabs = new Set(Array.isArray(options.forceTabs) ? options.forceTabs : []);
        renderActionsForTab(activeTab);

        // Keep lightweight placeholders in every carousel panel so even an immediate
        // swipe never reveals an empty page. Real neighboring content is loaded below.
        ensureMealSearchLoadingIfEmpty(listAll, 'Загрузка истории…');
        ensureMealSearchLoadingIfEmpty(listProducts, 'Загрузка продуктов…');
        ensureMealSearchLoadingIfEmpty(listRecipes, 'Загрузка рецептов…');
        if (!listBase.childNodes.length) {
            listBase.innerHTML = `<div class="meal-search-empty">Начните вводить (минимум 2 символа)</div>`;
        }

        const activeTask = loadMealSearchTab(activeTab, requestId, {
            force: forceTabs.has(activeTab)
        });
        scheduleMealSearchBackgroundPreload(activeTab, requestId, forceTabs);

        syncCarouselToState();
        scheduleMealSearchCarouselFrame();
        syncMealSearchInputsFromState();

        await activeTask;
    }

    function scheduleMealSearchReloadAfterCarouselSettle() {
        if (searchDisposed) return;
        if (mealSearchPostTabReloadTimer) {
            clearTimeout(mealSearchPostTabReloadTimer);
        }
        mealSearchPostTabReloadTimer = setTimeout(() => {
            mealSearchPostTabReloadTimer = 0;
            void loadAndRender();
        }, 60);
    }

    const productsInputDebounced = debounce(() => {
        if (searchDisposed) return;
        if (state.mealSearchQueryByTab && typeof state.mealSearchQueryByTab === 'object') {
            state.mealSearchQueryByTab.products = inputProducts.value || '';
        }
        loadAndRender();
    }, 250);
    searchDebouncers.add(productsInputDebounced);
    inputProducts.addEventListener('input', productsInputDebounced);

    const recipesInputDebounced = debounce(() => {
        if (searchDisposed) return;
        if (state.mealSearchQueryByTab && typeof state.mealSearchQueryByTab === 'object') {
            state.mealSearchQueryByTab.recipes = inputRecipes.value || '';
        }
        loadAndRender();
    }, 250);
    searchDebouncers.add(recipesInputDebounced);
    inputRecipes.addEventListener('input', recipesInputDebounced);

    const baseInputDebounced = debounce(() => {
        if (searchDisposed) return;
        if (state.mealSearchQueryByTab && typeof state.mealSearchQueryByTab === 'object') {
            state.mealSearchQueryByTab.base = inputBase.value || '';
        }
        loadAndRender();
    }, 250);
    searchDebouncers.add(baseInputDebounced);
    inputBase.addEventListener('input', baseInputDebounced);

    function getActiveMealSearchInput() {
        const active = document.activeElement;
        if (active === inputProducts || active === inputRecipes || active === inputBase) {
            return active;
        }
        return null;
    }

    screen.addEventListener(
        'pointerdown',
        (event) => {
            const activeInput = getActiveMealSearchInput();
            if (!activeInput) return;

            const target = event.target;
            if (!target) return;

            const activeRow = activeInput.closest('.meal-search-panel-search');
            if (activeRow?.contains(target)) return;

            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            activeInput.blur();
            syncMealTabSearchRowsUi();
        },
        true
    );

    function renderBasePaginationFooter(requestId) {
        if (requestId !== loadRequestId) return;
        const existing = listBase.querySelector('.meal-search-base-pager');
        if (existing) existing.remove();

        if (!basePager.query || basePager.query.length < 2) return;
        if (basePager.exhausted) return;

        const wrap = createElement('div', 'meal-search-base-pager');
        const btn = createElement('button', 'meal-search-base-pager-btn', 'Показать ещё');
        btn.type = 'button';

        btn.onclick = async () => {
            if (basePager.loading) return;
            basePager.loading = true;
            btn.disabled = true;
            btn.textContent = 'Загрузка…';
            try {
                basePager.page += 1;
                if (state.mealSearchBaseMode === 'user') {
                    await loadAndRenderBaseTabUserCatalog(basePager.query, loadRequestId, { append: true });
                } else {
                    await loadAndRenderBaseTab(basePager.query, loadRequestId, { append: true });
                }
            } finally {
                basePager.loading = false;
            }
        };

        wrap.append(btn);
        listBase.append(wrap);
    }

    async function loadAndRenderBaseTabUserCatalog(searchText, requestId, opts = {}) {
        if (searchDisposed || requestId !== loadRequestId) return;
        const append = Boolean(opts.append);
        const prefix = normalizeSearchText(searchText);
        const primaryToken = getMealSearchPrimaryToken(prefix);
        if (!primaryToken || primaryToken.length < 2) {
            basePager.query = '';
            basePager.page = 0;
            basePager.totalResults = null;
            basePager.exhausted = false;
            basePager.userCatalogLastDoc = null;
            listBase.innerHTML = `<div class="meal-search-empty">Начните вводить (минимум 2 символа)</div>`;
            return;
        }

        if (!append || basePager.query !== prefix) {
            basePager.query = prefix;
            basePager.page = 0;
            basePager.totalResults = null;
            basePager.exhausted = false;
            basePager.userCatalogLastDoc = null;
        }

        if (!append) {
            listBase.innerHTML = `
                <div class="meal-search-empty meal-search-empty--loading">
                    Поиск в базе пользователей…
                </div>
            `;
        } else {
            const existing = listBase.querySelector('.meal-search-base-pager');
            if (existing) existing.remove();
        }

        if (isOfflineModeActive()) {
            if (requestId !== loadRequestId) return;
            listBase.innerHTML = `<div class="meal-search-empty">${GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE}</div>`;
            return;
        }

        const gCol = getGlobalFoodCatalogCollection();
        if (!gCol) {
            if (requestId !== loadRequestId) return;
            listBase.innerHTML = `<div class="meal-search-empty">Каталог недоступен</div>`;
            return;
        }

        let qy = query(
            gCol,
            where('searchTokens', 'array-contains', primaryToken),
            limit(basePager.maxResults)
        );
        if (append && basePager.userCatalogLastDoc) {
            qy = query(
                gCol,
                where('searchTokens', 'array-contains', primaryToken),
                startAfter(basePager.userCatalogLastDoc),
                limit(basePager.maxResults)
            );
        }

        let snap;
        try {
            snap = await getDocs(qy);
        } catch (e) {
            if (requestId !== loadRequestId) return;
            console.warn('globalFoodCatalog search failed', e);
            if (!append) {
                listBase.innerHTML = `<div class="meal-search-empty">Не удалось выполнить поиск. Если Firestore просит индекс — создайте его по ссылке из консоли.</div>`;
            } else {
                showToast('Не удалось загрузить ещё');
            }
            return;
        }

        if (requestId !== loadRequestId) return;

        const docs = snap.docs || [];
        const matchedDocs = docs.filter((dSnap) => {
            const row = dSnap.data() || {};
            const searchSource = [
                row.name,
                row.description,
                row.brand,
                row.barcode
            ].map(value => String(value || '').trim()).filter(Boolean).join(' ');
            return mealSearchTextMatchesQuery(searchSource, prefix);
        });

        if (!matchedDocs.length) {
            if (!append) {
                listBase.innerHTML = `<div class="meal-search-empty">Ничего не найдено в общем каталоге. Сюда попадают только продукты, сохранённые в вашу библиотеку (не FatSecret). Если записей ещё нет — добавьте свой продукт во вкладке «продукты».</div>`;
            }
            basePager.userCatalogLastDoc = docs[docs.length - 1] || basePager.userCatalogLastDoc;
            basePager.exhausted = docs.length < basePager.maxResults;
            if (!basePager.exhausted && !append) {
                renderBasePaginationFooter(requestId);
            }
            return;
        }

        if (!append) listBase.innerHTML = '';

        basePager.userCatalogLastDoc = docs[docs.length - 1] || basePager.userCatalogLastDoc;
        basePager.exhausted = docs.length < basePager.maxResults;

        matchedDocs.forEach((dSnap) => {
            const row = dSnap.data() || {};
            const catalogId = dSnap.id;
            const pseudoFood = {
                name: String(row.name || 'Продукт').trim(),
                description: String(row.description || '').trim(),
                baseAmount: Number(row.baseAmount || 100),
                baseUnit: String(row.baseUnit || 'г'),
                calories: Number(row.calories || 0),
                protein: Number(row.protein || 0),
                fat: Number(row.fat || 0),
                carbs: Number(row.carbs || 0),
                defaultAmount: Number(row.defaultAmount ?? row.baseAmount ?? 100),
                barcode: normalizeMealBarcode(row.barcode)
            };

            const itemEl = createElement('div', 'food-item meal-search-item');
            itemEl.dataset.globalFoodCatalogId = catalogId;
            attachMealPressedClassEffect(itemEl, 'meal-surface-pressed', {
                activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
                moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX
            });

            const contentHeader = createElement('div', 'food-info-header-content');
            const header = createElement('div', 'food-info-header');
            const info = createElement('div', 'food-info meal-search-item-info');

            const _gAmt = Number(pseudoFood.defaultAmount || pseudoFood.baseAmount || 100);
            const _gUnit = pseudoFood.baseUnit || 'г';
            const _gM = calcFoodMacrosByAmount(pseudoFood, _gAmt);

            info.innerHTML = `
                ${buildMealSearchFoodNameMarkup(pseudoFood.name, true, pseudoFood.barcode)}
                ${pseudoFood.description ? `<div class="meal-search-item-desc">${escapeHtml(pseudoFood.description)}</div>` : ''}
                <div class="meal-search-item-macros"><span class="meal-search-item-weight">${_gAmt}${escapeHtml(_gUnit)}</span>Б ${formatMacro(_gM.protein, 1)} · Ж ${formatMacro(_gM.fat, 1)} · У ${formatMacro(_gM.carbs, 1)} · ${Math.round(_gM.calories)} ккал</div>
            `;

            info.style.cursor = 'pointer';
            info.onclick = (e) => {
                e.stopPropagation();
                scheduleMealPressedNavigation(() => openGlobalCatalogItemDetails(catalogId));
            };

            const addBtn = createElement('button', 'food-add-btn meal-search-add-btn');
            addBtn.type = 'button';
            setMealSearchAddButtonIdle(addBtn);

            addBtn.onclick = async (e) => {
                e.stopPropagation();
                const target = captureMealWriteTarget();
                try {
                    setMealSearchAddButtonPending(addBtn);
                    if (isOfflineModeActive()) {
                        showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
                        return;
                    }
                    const snapRow = await getDoc(doc(gCol, catalogId));
                    if (!snapRow.exists()) {
                        showToast('Запись не найдена');
                        return;
                    }
                    const d = snapRow.data() || {};
                    const foodId = await ensureGlobalCatalogFoodSaved(d, catalogId);
                    if (!foodId) return;
                    const saved = await addFoodToMeal({ id: foodId, ...pseudoFood }, { target });
                    if (!saved) return;
                    showMealProductAddedToast(saved);
                    await showMealSearchAddButtonConfirm(addBtn, {
                        awaitingSync: saved.awaitingSync === true
                    });
                } catch (err) {
                    console.error(err);
                    showToast('Не удалось добавить продукт');
                } finally {
                    if (addBtn.classList.contains('meal-search-add-btn--pending')) {
                        setMealSearchAddButtonIdle(addBtn, { animateRestore: true });
                    }
                    addBtn.disabled = false;
                }
            };

            header.append(info, addBtn);
            contentHeader.append(header);
            itemEl.append(contentHeader);
            listBase.append(itemEl);
        });

        renderBasePaginationFooter(requestId);
    }

    function openGlobalCatalogItemDetails(catalogFoodId) {
        const id = String(catalogFoodId || '').trim();
        if (!id) return;
        if (isOfflineModeActive()) {
            showToast(GLOBAL_CATALOG_ONLINE_ONLY_MESSAGE);
            return;
        }

        saveMealPageScroll();
        mealScrollRestorePending = true;

        state.mealSearchReturnTab = state.mealSearchTab || 'all';
        state.foodDetailsSource = 'globalCatalog';
        state.currentFoodId = id;
        state.currentMealItemIndex = null;
        state.currentMealDetailsId = null;
        state.mealView = 'foodDetails';
        renderMealPage();
    }

    async function loadAndRenderBaseTab(query, requestId, opts = {}) {
        if (searchDisposed || requestId !== loadRequestId) return;
        const append = Boolean(opts.append);
        // Не дергаем API на пустой строке или одиночной букве.
        if (!query || query.length < 2) {
            basePager.query = '';
            basePager.page = 0;
            basePager.totalResults = null;
            basePager.exhausted = false;
            listBase.innerHTML = `<div class="meal-search-empty">Начните вводить (минимум 2 символа)</div>`;
            return;
        }

        if (!append || basePager.query !== query) {
            basePager.query = query;
            basePager.page = 0;
            basePager.totalResults = null;
            basePager.exhausted = false;
        }

        if (!append) {
            listBase.innerHTML = `
                <div class="meal-search-empty meal-search-empty--loading">
                    Поиск в базе…
                </div>
            `;
        } else {
            const existing = listBase.querySelector('.meal-search-base-pager');
            if (existing) existing.remove();
        }

        if (isOfflineModeActive()) {
            listBase.innerHTML = `
                <div class="meal-search-empty">
                    Офлайн-режим: база FatSecret недоступна без интернета. Используйте ваши локальные продукты и рецепты.
                </div>
            `;
            return;
        }

        let data = null;
        const searchController = typeof AbortController === 'function'
            ? new AbortController()
            : null;
        if (searchController) activeSearchControllers.add(searchController);
        try {
            const headers = await getAuthenticatedApiHeaders({ 'content-type': 'application/json' });
            if (searchDisposed || requestId !== loadRequestId) {
                searchController?.abort();
                return;
            }
            const resp = await fetch(resolveServerApiUrl('/api/fatsecret/search'), {
                method: 'POST',
                headers,
                body: JSON.stringify({ q: query, page: basePager.page, maxResults: basePager.maxResults }),
                signal: searchController?.signal
            });
            data = await resp.json().catch(() => null);

            if (requestId !== loadRequestId) return;

            if (!resp.ok) {
                if (resp.status === 429 && data?.error === 'quota_exhausted') {
                    const resetAt = data?.quota?.resetAt ? new Date(data.quota.resetAt) : null;
                    const resetText = resetAt ? resetAt.toLocaleString('ru-RU') : 'завтра';
                    listBase.innerHTML = `
                        <div class="meal-search-banner meal-search-banner--limit">
                            <div class="meal-search-banner__title">Лимит базы исчерпан</div>
                            <div class="meal-search-banner__text">
                                Сегодня запросы к базе продуктов недоступны. Счётчик обновится: <strong>${resetText}</strong>.
                            </div>
                        </div>
                    `;
                    return;
                }

                if (!append) {
                    listBase.innerHTML = `<div class="meal-search-empty">Не удалось загрузить базу. Попробуйте позже.</div>`;
                } else {
                    showToast('Не удалось загрузить ещё');
                }
                return;
            }
        } catch (error) {
            if (searchController?.signal.aborted || searchDisposed) return;
            if (requestId !== loadRequestId) return;
            if (!append) {
                listBase.innerHTML = `<div class="meal-search-empty">Нет соединения. Проверьте интернет.</div>`;
            } else {
                showToast('Нет соединения');
            }
            return;
        } finally {
            if (searchController) activeSearchControllers.delete(searchController);
        }

        if (requestId !== loadRequestId) return;

        const items = Array.isArray(data?.items) ? data.items : [];
        if (!items.length) {
            const hasCyrillic = /[а-яё]/i.test(query);
            if (!append) {
                listBase.innerHTML = hasCyrillic
                    ? `<div class="meal-search-empty">Ничего не найдено. В бесплатной базе FatSecret результаты обычно на английском — попробуйте запрос на английском (например: <strong>milk</strong>, <strong>banana</strong>).</div>`
                    : `<div class="meal-search-empty">Ничего не найдено</div>`;
            }
            return;
        }

        if (!append) listBase.innerHTML = '';

        const totalResults = Number(data?.meta?.totalResults);
        if (Number.isFinite(totalResults) && totalResults >= 0) {
            basePager.totalResults = totalResults;
        }

        items.forEach((it) => {
            const fatId = String(it.id || '').trim();
            if (!fatId) return;

            const parsed = parseFatSecretDescription(it?.description);
            const hasMacros =
                Number.isFinite(parsed.calories) &&
                Number.isFinite(parsed.protein) &&
                Number.isFinite(parsed.fat) &&
                Number.isFinite(parsed.carbs);

            const pseudoFood = {
                name: String(it?.name || 'Продукт').trim(),
                description: String(it?.brand || '') || '',
                baseAmount: Number(parsed.baseAmount || 100),
                baseUnit: String(parsed.baseUnit || 'г'),
                calories: hasMacros ? Number(parsed.calories) : 0,
                protein: hasMacros ? Number(parsed.protein) : 0,
                fat: hasMacros ? Number(parsed.fat) : 0,
                carbs: hasMacros ? Number(parsed.carbs) : 0,
                defaultAmount: Number(parsed.baseAmount || 100)
            };

            const itemEl = createElement('div', 'food-item meal-search-item');
            itemEl.dataset.fatsecretId = fatId;
            attachMealPressedClassEffect(itemEl, 'meal-surface-pressed', {
                activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
                moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX
            });

            const contentHeader = createElement('div', 'food-info-header-content');
            const header = createElement('div', 'food-info-header');
            const info = createElement('div', 'food-info meal-search-item-info');

            const _fAmt = Number(pseudoFood.defaultAmount || pseudoFood.baseAmount || 100);
            const _fUnit = pseudoFood.baseUnit || 'г';
            const _fM = hasMacros ? calcFoodMacrosByAmount(pseudoFood, _fAmt) : null;
            const descText = String(it?.description || '').trim();

            info.innerHTML = `
                <div class="meal-search-item-name">${escapeMealHtml(pseudoFood.name)}</div>
                ${descText ? `<div class="meal-search-item-desc">${escapeHtml(descText)}</div>` : ''}
                ${_fM
                    ? `<div class="meal-search-item-macros"><span class="meal-search-item-weight">${_fAmt}${escapeMealHtml(_fUnit)}</span>Б ${formatMacro(_fM.protein, 1)} · Ж ${formatMacro(_fM.fat, 1)} · У ${formatMacro(_fM.carbs, 1)} · ${Math.round(_fM.calories)} ккал</div>`
                    : `<div class="meal-search-item-macros">Детали · выберите порцию</div>`}
            `;

            info.style.cursor = 'pointer';
            info.onclick = async (e) => {
                e.stopPropagation();
                scheduleMealPressedNavigation(() => openFatSecretItemDetails(it));
            };

            const addBtn = createElement('button', 'food-add-btn meal-search-add-btn');
            addBtn.type = 'button';
            setMealSearchAddButtonIdle(addBtn);

            addBtn.onclick = async (e) => {
                e.stopPropagation();
                const target = captureMealWriteTarget();
                try {
                    setMealSearchAddButtonPending(addBtn);
                    const foodId = await ensureFatSecretFoodSaved(it);
                    if (!foodId) return;
                    const saved = await addFoodToMeal(foodId, { target });
                    if (!saved) return;
                    showMealProductAddedToast(saved);
                    await showMealSearchAddButtonConfirm(addBtn, {
                        awaitingSync: saved.awaitingSync === true
                    });
                } catch (err) {
                    console.error(err);
                    showToast('Не удалось добавить продукт');
                } finally {
                    if (addBtn.classList.contains('meal-search-add-btn--pending')) {
                        setMealSearchAddButtonIdle(addBtn, { animateRestore: true });
                    }
                    addBtn.disabled = false;
                }
            };

            header.append(info, addBtn);
            contentHeader.append(header);
            itemEl.append(contentHeader);
            listBase.append(itemEl);
        });

        const nextCount = (basePager.page + 1) * basePager.maxResults;
        if (Number.isFinite(basePager.totalResults) && basePager.totalResults != null) {
            basePager.exhausted = nextCount >= basePager.totalResults;
        } else {
            basePager.exhausted = items.length < basePager.maxResults;
        }

        renderBasePaginationFooter(requestId);
    }

    function parseFatSecretDescription(desc) {
        const raw = String(desc || '');
        // Typical: "Per 100g - Calories: 89kcal | Fat: 0.3g | Carbs: 22.8g | Protein: 1.1g"
        const perMatch = raw.match(/Per\s+(\d+(?:[.,]\d+)?)\s*([a-zA-Z\u0430-\u044f\u0410-\u042f]+)/i);
        const baseAmount = perMatch ? Number(String(perMatch[1]).replace(',', '.')) : 100;
        const baseUnit = perMatch ? String(perMatch[2]).toLowerCase() : 'g';

        const cal = raw.match(/Calories:\s*([\d.,]+)\s*kcal/i);
        const fat = raw.match(/Fat:\s*([\d.,]+)\s*g/i);
        const carbs = raw.match(/Carbs?:\s*([\d.,]+)\s*g/i);
        const prot = raw.match(/Protein:\s*([\d.,]+)\s*g/i);

        const toNum = (m) => (m ? Number(String(m[1]).replace(',', '.')) : null);
        return {
            baseAmount: Number.isFinite(baseAmount) && baseAmount > 0 ? baseAmount : 100,
            baseUnit: baseUnit === 'g' || baseUnit === 'гр' || baseUnit === 'г' ? 'г' : baseUnit,
            calories: toNum(cal),
            fat: toNum(fat),
            carbs: toNum(carbs),
            protein: toNum(prot)
        };
    }

    function escapeHtml(s) {
        return escapeUserHtml(s);
    }

    async function ensureFatSecretFoodSaved(searchItem) {
        const fatId = String(searchItem?.id || '').trim();
        if (!fatId) return null;

        const foodsMap = await getFoodsMap();
        const existingId = Object.keys(foodsMap).find((id) => {
            const f = foodsMap[id];
            return f && f.source === 'fatsecret' && String(f.externalId || '') === fatId;
        });
        if (existingId) return existingId;

        const parsed = parseFatSecretDescription(searchItem?.description);
        const hasMacros =
            Number.isFinite(parsed.calories) &&
            Number.isFinite(parsed.protein) &&
            Number.isFinite(parsed.fat) &&
            Number.isFinite(parsed.carbs);

        // Если поиск не дал БЖУ — подтянем детали и возьмём первую подходящую порцию.
        let payload = null;
        if (hasMacros) {
            payload = {
                name: String(searchItem?.name || 'Продукт').trim(),
                description: String(searchItem?.brand || '').trim() || String(searchItem?.description || '').trim(),
                calories: Number(parsed.calories),
                protein: Number(parsed.protein),
                fat: Number(parsed.fat),
                carbs: Number(parsed.carbs),
                baseAmount: Number(parsed.baseAmount || 100),
                baseUnit: String(parsed.baseUnit || 'г'),
                defaultAmount: Number(parsed.baseAmount || 100),
                source: 'fatsecret',
                externalId: fatId
            };
        } else {
            if (isOfflineModeActive()) {
                throw new Error('fatsecret_offline_unavailable');
            }
            const resp = await fetch(resolveServerApiUrl('/api/fatsecret/food'), {
                method: 'POST',
                headers: await getAuthenticatedApiHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ foodId: fatId })
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok) throw new Error(data?.message || 'fatsecret_food_failed');

            const food = data?.food;
            const servingsRaw = food?.servings?.serving;
            const servings = Array.isArray(servingsRaw) ? servingsRaw : (servingsRaw ? [servingsRaw] : []);
            const pick =
                servings.find((s) => String(s.metric_serving_unit || '').toLowerCase() === 'g' && Number(s.metric_serving_amount || 0) === 100) ||
                servings.find((s) => String(s.metric_serving_unit || '').toLowerCase() === 'g') ||
                servings[0] ||
                null;
            if (!pick) throw new Error('fatsecret_no_servings');

            payload = {
                name: String(food?.food_name || searchItem?.name || 'Продукт').trim(),
                description: String(food?.food_description || searchItem?.description || '').trim(),
                calories: Number(pick.calories || 0),
                protein: Number(pick.protein || 0),
                fat: Number(pick.fat || 0),
                carbs: Number(pick.carbohydrate || 0),
                baseAmount: Number(pick.metric_serving_amount || 100) || 100,
                baseUnit: String(pick.metric_serving_unit || 'г') || 'г',
                defaultAmount: Number(pick.metric_serving_amount || 100) || 100,
                source: 'fatsecret',
                externalId: fatId
            };
        }

        const foodId = await addFood(payload);
        return foodId;
    }

    function openFatSecretItemDetails(searchItem) {
        const fatId = String(searchItem?.id || '').trim();
        if (!fatId) return;

        saveMealPageScroll();
        mealScrollRestorePending = true;

        state.mealSearchReturnTab = state.mealSearchTab || 'all';
        state.fatsecretDetails = {
            foodId: fatId,
            fromSearch: {
                id: fatId,
                name: String(searchItem?.name || '').trim(),
                description: String(searchItem?.description || '').trim(),
                brand: String(searchItem?.brand || '').trim()
            }
        };

        state.foodDetailsSource = 'fatsecret';
        state.currentMealItemIndex = null;
        state.currentMealDetailsId = null;
        state.mealView = 'foodDetails';
        renderMealPage();
    }

    body.append(carousel);
    screen.append(topRow, controlsStrip, body);
    appendMealOverlayCleanup(screen, disposeMealSearch);
    attachMealOverlayBottomNavSync(screen, () => {
        clearMealBottomNavOverlayMode();
        setMealBottomNavSuppressed(true);
    });
    pushMealOverlay(screen, { isSearch: true });

    scheduleMealSearchCarouselFrame();

    if (mealOverlayEl) {
        mealOverlayEl.classList.add('meal-overlay-layer--search');
    }

    mealSearchReloadCurrent = loadAndRender;
    // Register the active refresh callback before the migration starts. A very
    // fast migration must still be able to repaint a preview that initially
    // omitted legacy documents without sort fields.
    void ensureMealSearchIndexFieldsOnce();
    loadAndRender();
}


// ================================ страница поиск продуктов для рецепта
async function renderRecipeFoodSearch() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    if (typeof state.recipeFoodSearchQuery !== 'string') {
        state.recipeFoodSearchQuery = '';
    }

    const screen = createElement('div', 'meal-search-screen recipe-food-search-screen meal-search-screen--fill');
    const sticky = createElement('div', 'meal-search-sticky');
    const body = createElement('div', 'meal-search-body');
    let recipeFoodSearchDisposed = false;
    let recipeFoodSearchRequestId = 0;
    let recipeFoodSearchFrame = 0;
    let searchTimer = 0;

    const disposeRecipeFoodSearch = () => {
        if (recipeFoodSearchDisposed) return;
        recipeFoodSearchDisposed = true;
        recipeFoodSearchRequestId += 1;
        if (searchTimer) {
            clearTimeout(searchTimer);
            searchTimer = 0;
        }
        if (recipeFoodSearchFrame) {
            cancelAnimationFrame(recipeFoodSearchFrame);
            recipeFoodSearchFrame = 0;
        }
        screen.querySelectorAll('.meal-search-add-btn').forEach(clearMealSearchAddButtonTimers);
    };

    const handleBack = () => {
        disposeRecipeFoodSearch();
        state.recipeIngredientEditIndex = null;
        state.mealView = state.createRecipeBackTarget === 'editRecipe' ? 'editRecipe' : 'recipe';

        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
            return;
        }

        renderMealPage();
    };

    const newProductBtn = createMealOverlayTopbarActionButton({
        text: 'Новый продукт',
        label: 'Новый продукт',
        onClick: () => {
            state.createFoodBarcodeDraft = '';
            state.createFoodBackTarget = 'recipeFoodSearch';
            state.mealSearchReturnTab = 'products';
            state.mealView = 'create';
            renderMealPage();
        }
    });
    const { topBar: topRow } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [newProductBtn]
    });
    topRow.classList.add('recipe-food-search-topbar');

    const searchControls = createElement('div', 'recipe-food-search-controls');
    const searchRow = createElement('div', 'meal-search-panel-search recipe-food-search-panel-search');
    const searchWrap = createElement('div', 'meal-search-box meal-search-box--tabbed recipe-food-search-input-wrap');

    const searchInput = createElement('input', 'meal-search-input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Поиск продуктов';
    searchInput.value = state.recipeFoodSearchQuery || '';
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;

    const searchIcon = createElement('div', 'meal-search-icon recipe-food-search-input-icon');
    searchIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24">
            <path fill="currentColor" d="m21.53 20.47l-4.694-4.694a8 8 0 1 0-1.06 1.06l4.694 4.694a.75.75 0 1 0 1.06-1.06M4.5 10.5a6 6 0 1 1 12 0a6 6 0 0 1-12 0"/>
        </svg>
    `;

    const clearBtn = createElement('button', 'meal-search-clear-btn meal-search-clear-btn--tab');
    clearBtn.type = 'button';
    clearBtn.setAttribute('aria-label', 'Очистить поиск');
    clearBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
            <path fill="currentColor" d="M6.225 4.811a1 1 0 0 0-1.414 1.414L10.586 12l-5.775 5.775a1 1 0 1 0 1.414 1.414L12 13.414l5.775 5.775a1 1 0 0 0 1.414-1.414L13.414 12l5.775-5.775a1 1 0 0 0-1.414-1.414L12 10.586z"/>
        </svg>
    `;

    const barcodeBtn = createElement('button', 'recipe-food-search-sort-btn recipe-food-search-barcode-btn');
    barcodeBtn.type = 'button';
    barcodeBtn.setAttribute('aria-label', 'Найти по штрихкоду');
    barcodeBtn.innerHTML = getMealBarcodeIconMarkup();
    barcodeBtn.onclick = () => openMealBarcodeScreen({
        purpose: 'search',
        backTarget: 'recipeFoodSearch',
        baseMode: 'user'
    });
    attachMealPressedClassEffect(barcodeBtn, 'meal-control-pressed');

    function updateRecipeSearchClearBtn() {
        const hasValue = String(searchInput.value || '').trim().length > 0;
        const isFocused = document.activeElement === searchInput;
        searchRow.classList.toggle('meal-search-panel-search--clear-visible', hasValue || isFocused);
    }

    clearBtn.addEventListener('pointerdown', (event) => {
        event.preventDefault();
    });
    clearBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
    });

    clearBtn.onclick = () => {
        searchInput.value = '';
        state.recipeFoodSearchQuery = '';
        searchInput.blur();
        updateRecipeSearchClearBtn();
        loadAndRenderFoods();
    };

    searchInput.addEventListener('focus', updateRecipeSearchClearBtn);
    searchInput.addEventListener('blur', () => {
        if (recipeFoodSearchDisposed) return;
        recipeFoodSearchFrame = requestAnimationFrame(() => {
            recipeFoodSearchFrame = 0;
            if (!recipeFoodSearchDisposed) updateRecipeSearchClearBtn();
        });
    });

    searchWrap.append(searchIcon, searchInput);
    searchRow.append(clearBtn, searchWrap);
    searchControls.append(searchRow, barcodeBtn);
    updateRecipeSearchClearBtn();

    const list = createElement('div', 'food-list meal-search-list recipe-food-search-list');
    const recipeFoodSearchPager = {
        pageIndex: 0,
        pageSize: 20,
        totalItems: 0,
        lastQuery: '',
        lastSortId: ''
    };
    let recipeFoodSearchItems = [];

    function renderRecipeFoodSearchPager() {
        const existing = list.querySelector('.meal-search-pager');
        if (existing) existing.remove();

        const totalPages = Math.ceil(recipeFoodSearchPager.totalItems / recipeFoodSearchPager.pageSize);
        if (totalPages <= 1) return;

        const wrap = createElement('div', 'meal-search-pager');
        const prevBtn = createElement('button', 'meal-search-pager-btn', 'Назад');
        prevBtn.type = 'button';
        prevBtn.disabled = recipeFoodSearchPager.pageIndex <= 0;

        const nextBtn = createElement('button', 'meal-search-pager-btn', 'Далее');
        nextBtn.type = 'button';
        nextBtn.disabled = recipeFoodSearchPager.pageIndex >= totalPages - 1;

        const label = createElement(
            'div',
            'meal-search-pager-label',
            `${recipeFoodSearchPager.pageIndex + 1} / ${totalPages}`
        );

        prevBtn.onclick = () => {
            if (recipeFoodSearchPager.pageIndex <= 0) return;
            recipeFoodSearchPager.pageIndex -= 1;
            renderRecipeFoodSearchPage();
        };

        nextBtn.onclick = () => {
            if (recipeFoodSearchPager.pageIndex >= totalPages - 1) return;
            recipeFoodSearchPager.pageIndex += 1;
            renderRecipeFoodSearchPage();
        };

        wrap.append(prevBtn, label, nextBtn);
        list.append(wrap);
    }

    function renderRecipeFoodSearchPage() {
        const totalItems = recipeFoodSearchItems.length;
        recipeFoodSearchPager.totalItems = totalItems;

        const totalPages = Math.max(1, Math.ceil(totalItems / recipeFoodSearchPager.pageSize));
        if (recipeFoodSearchPager.pageIndex > totalPages - 1) {
            recipeFoodSearchPager.pageIndex = totalPages - 1;
        }

        const startIndex = recipeFoodSearchPager.pageIndex * recipeFoodSearchPager.pageSize;
        const pageItems = recipeFoodSearchItems.slice(
            startIndex,
            startIndex + recipeFoodSearchPager.pageSize
        );

        renderRecipeFoodSearchList(list, pageItems, loadAndRenderFoods);
        renderRecipeFoodSearchPager();
    }

    async function loadAndRenderFoods() {
        if (recipeFoodSearchDisposed) return;
        const requestId = ++recipeFoodSearchRequestId;
        const query = (state.recipeFoodSearchQuery || '').trim();
        const currentSort = getMealSearchSortForTab('products');
        const shouldResetPage =
            query !== recipeFoodSearchPager.lastQuery ||
            currentSort !== recipeFoodSearchPager.lastSortId;

        const loadedItems = sortFoodsForMealSearch(await getFoods(query), {
            tab: 'products',
            sort: currentSort
        });
        if (recipeFoodSearchDisposed || requestId !== recipeFoodSearchRequestId) return;
        recipeFoodSearchItems = loadedItems;

        recipeFoodSearchPager.lastQuery = query;
        recipeFoodSearchPager.lastSortId = currentSort;

        if (shouldResetPage) {
            recipeFoodSearchPager.pageIndex = 0;
        }

        renderRecipeFoodSearchPage();
    }

    searchInput.oninput = (e) => {
        if (recipeFoodSearchDisposed) return;
        state.recipeFoodSearchQuery = e.target.value;
        updateRecipeSearchClearBtn();

        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            searchTimer = 0;
            if (!recipeFoodSearchDisposed) void loadAndRenderFoods();
        }, 180);
    };

    sticky.append(topRow, searchControls);
    body.append(list);
    screen.append(sticky, body);

    attachMealOverlayTopbarMode(screen);
    appendMealOverlayCleanup(screen, disposeRecipeFoodSearch);

    pushMealOverlay(screen, { isSearch: true });
    await loadAndRenderFoods();
}
async function renderRecipeFoodPreview() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const foodsMap = await getFoodsMap();
    const food = foodsMap[state.recipeSelectedFoodId];

    if (!food) {
        const container = createElement('div', 'create-food');
        const handleBack = () => {
            state.mealView = state.recipeFoodPreviewBackTarget === 'recipeForm'
                ? (state.createRecipeBackTarget === 'editRecipe' ? 'editRecipe' : 'recipe')
                : 'recipeFoodSearch';
            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
                return;
            }
            renderMealPage();
        };
        const { topBar } = createMealOverlayInlineTopbar({
            onBack: handleBack
        });

        container.append(
            topBar,
            createElement('h3', null, 'Продукт не найден')
        );
        attachMealOverlayTopbarMode(container);

        pushMealOverlay(container);
        return;
    }

    const draft = getRecipeDraft();
    const editIndex = Number.isInteger(state.recipeIngredientEditIndex)
        ? state.recipeIngredientEditIndex
        : -1;
    const editingIngredient = editIndex >= 0 && Array.isArray(draft.ingredients)
        ? draft.ingredients[editIndex]
        : null;
    const foodId = String(state.recipeSelectedFoodId || '').trim();
    const foodWithId = { id: foodId, ...food };
    let currentAmount = Number(
        editingIngredient?.selectedAmount ||
        parseFloat(editingIngredient?.amount) ||
        food.defaultAmount ||
        food.baseAmount ||
        100
    );
    const getPreviewReturnView = () => (
        state.recipeFoodPreviewBackTarget === 'recipeForm'
            ? (state.createRecipeBackTarget === 'editRecipe' ? 'editRecipe' : 'recipe')
            : 'recipeFoodSearch'
    );

    const container = createElement('div', 'create-food');

    const handleBack = () => {
        state.recipeIngredientEditIndex = null;
        state.mealView = getPreviewReturnView();
        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
            return;
        }
        renderMealPage();
    };
    const isEditingIngredient = editIndex >= 0 && Boolean(editingIngredient);
    const initialPreviewAmount = Number(currentAmount || 0);
    const topBarActionText = isEditingIngredient ? 'Сохранить' : 'Добавить';
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: topBarActionText,
        label: topBarActionText,
        hidden: isEditingIngredient
    });
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [topBarActionBtn]
    });

    const title = createElement('h3', 'create-food-sticky-h3', food.name || 'Продукт');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, title);

    const titleDesc = food.description?.trim()
        ? createElement('div', 'food-title-description', food.description)
        : null;

    const topBlockCreateFood = createElement('div', 'topBlock-create-food');
    const amountInput = createElement('input', 'input');
    amountInput.type = 'number';
    amountInput.placeholder = 'Порция';
    amountInput.value = currentAmount;

    const unitInput = createElement('input', 'input');
    unitInput.value = food.baseUnit || 'г';
    unitInput.disabled = true;

    const saveBtn = createElement('button', 'food-add-btn meal-search-add-btn');
    saveBtn.type = 'button';
    setMealSearchAddButtonIdle(saveBtn);

    const currentValuesWrap = createElement('div', 'food-current-card');
    function renderCurrentValuesBlock() {
        const currentValues = getScaledFoodValues(
            food,
            Number(amountInput.value) || Number(food.defaultAmount || food.baseAmount || 100)
        );

        const circumference = 301.59;
        const carbsLen = (currentValues.carbsPercent / 100) * circumference;
        const fatLen = (currentValues.fatPercent / 100) * circumference;
        const proteinLen = (currentValues.proteinPercent / 100) * circumference;

        currentValuesWrap.innerHTML = `
            <div class="food-current-ring-block">
                <div class="food-current-ring">
                    <svg viewBox="0 0 120 120" class="food-ring-svg">
                        <circle class="food-ring-bg" cx="60" cy="60" r="48"></circle>

                        <circle
                            class="food-ring-segment food-ring-carbs"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${carbsLen} ${circumference}"
                            stroke-dashoffset="0"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-fat"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${fatLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen}"
                        ></circle>

                        <circle
                            class="food-ring-segment food-ring-protein"
                            cx="60"
                            cy="60"
                            r="48"
                            stroke-dasharray="${proteinLen} ${circumference}"
                            stroke-dashoffset="-${carbsLen + fatLen}"
                        ></circle>
                    </svg>

                    <div class="food-ring-center">
                        <div class="food-ring-kcal">${currentValues.calories}</div>
                        <div class="food-ring-label">ккал</div>
                    </div>
                </div>
            </div>

            <div class="food-current-macros">
                <div class="food-current-macro food-current-macro-carbs">
                    <div class="food-current-percent">${currentValues.carbsPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.carbs).replace('.', ',')} г</div>
                    <div class="food-current-name">Углев.</div>
                </div>

                <div class="food-current-macro food-current-macro-fat">
                    <div class="food-current-percent">${currentValues.fatPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.fat).replace('.', ',')} г</div>
                    <div class="food-current-name">Жиры</div>
                </div>

                <div class="food-current-macro food-current-macro-protein">
                    <div class="food-current-percent">${currentValues.proteinPercent} %</div>
                    <div class="food-current-grams">${String(currentValues.protein).replace('.', ',')} г</div>
                    <div class="food-current-name">Белки</div>
                </div>
            </div>
        `;
    }

    renderCurrentValuesBlock();

    const getCurrentPreviewAmount = () => Number(amountInput.value || 0);
    const hasRecipeFoodPreviewChanges = () => (
        isEditingIngredient && getCurrentPreviewAmount() !== initialPreviewAmount
    );
    const syncRecipeFoodPreviewTopbarAction = () => {
        const currentPreviewAmount = getCurrentPreviewAmount();
        const isAmountValid = Number.isFinite(currentPreviewAmount) && currentPreviewAmount > 0;

        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: topBarActionText,
            label: topBarActionText,
            hidden: isEditingIngredient && !hasRecipeFoodPreviewChanges(),
            disabled: !isAmountValid,
            onClick: () => saveBtn?.onclick?.()
        });
    };

    amountInput.addEventListener('input', () => {
        renderCurrentValuesBlock();
        syncRecipeFoodPreviewTopbarAction();
    });

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        const newAmount = Number(amountInput.value || 0);

        if (!newAmount || newAmount <= 0) {
            showToast('Введите корректное количество');
            return;
        }

        try {
            saveBtn.disabled = true;
            syncRecipeFoodPreviewTopbarAction();

            addFoodToRecipeDraft(foodWithId, newAmount, editIndex);
            state.recipeIngredientEditIndex = null;
            state.mealView = getPreviewReturnView();

            showToast(isEditingIngredient ? 'Ингредиент обновлен' : 'Ингредиент добавлен в рецепт');

            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
            } else {
                renderMealPage();
            }
        } catch (error) {
            console.error(error);
            showToast(isEditingIngredient ? 'Ошибка при сохранении' : 'Ошибка при добавлении');
        } finally {
            saveBtn.disabled = false;
            syncRecipeFoodPreviewTopbarAction();
        }
    };
    syncRecipeFoodPreviewTopbarAction();

    const passportBlock = createElement('div', 'food-passport-block');
    passportBlock.innerHTML = `
        <div class="food-passport-title">Пищевая ценность</div>
        <div class="food-passport-divider"></div>

        <div class="food-passport-portion-row">
            <span>Порция</span>
            <span>${Number(food.baseAmount || 100)} ${escapeMealHtml(food.baseUnit || 'г')}</span>
        </div>

        <div class="food-passport-bar"></div>

        <div class="food-passport-portion-label">в порции</div>

        <div class="food-passport-bar"></div>

        <div class="food-passport-row food-passport-row-energy">
            <div class="food-passport-name food-passport-name-energy">Энергетическая<br>ценность</div>
            <div class="food-passport-value">${Math.round(Number(food.calories || 0))} кал</div>
        </div>

        <div class="food-passport-row">
            <div class="food-passport-name">Жир</div>
            <div class="food-passport-value">${formatMacro(Number(food.fat || 0), 1)}г</div>
        </div>

        <div class="food-passport-row">
            <div class="food-passport-name">Углеводы</div>
            <div class="food-passport-value">${formatMacro(Number(food.carbs || 0), 1)}г</div>
        </div>

        <div class="food-passport-row food-passport-row-last">
            <div class="food-passport-name">Белок</div>
            <div class="food-passport-value">${formatMacro(Number(food.protein || 0), 1)}г</div>
        </div>

        <div class="food-passport-bar food-passport-bar-bottom"></div>
    `;

    const amountRow = createElement('div', 'food-input-row');
    const unitRow = createElement('div', 'food-input-row');

    const plusMinusIcon = document.createElement('div');
    plusMinusIcon.className = 'food-input-icon';
    plusMinusIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 256 256">
            <title>Plus-minus SVG Icon</title>
            <path fill="currentColor" d="m205.66 61.66l-144 144a8 8 0 0 1-11.32-11.32l144-144a8 8 0 0 1 11.32 11.32M64 112a8 8 0 0 0 16 0V80h32a8 8 0 0 0 0-16H80V32a8 8 0 0 0-16 0v32H32a8 8 0 0 0 0 16h32Zm160 64h-80a8 8 0 0 0 0 16h80a8 8 0 0 0 0-16"/>
        </svg>
    `;

    const listIcon = document.createElement('div');
    listIcon.className = 'food-input-icon';
    listIcon.innerHTML = `
        <svg viewBox="0 0 24 24" width="20" height="20">
            <path d="M8 6h12M8 12h12M8 18h12"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  fill="none"/>
            <circle cx="4" cy="6" r="1.5" fill="currentColor"/>
            <circle cx="4" cy="12" r="1.5" fill="currentColor"/>
            <circle cx="4" cy="18" r="1.5" fill="currentColor"/>
        </svg>
    `;

    amountRow.append(plusMinusIcon, amountInput);
    unitRow.append(listIcon, unitInput);
    topBlockCreateFood.append(amountRow, unitRow);

    container.append(
        stickyHeader,
        ...(titleDesc ? [titleDesc] : []),
        topBlockCreateFood,
        currentValuesWrap,
        passportBlock
    );

    attachMealOverlayTopbarMode(container);

    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: title,
            watchEl: titleDesc || topBlockCreateFood
        });
    });
}

// =================================================================
function createCreateFoodLabelBlock(labelText, required = false) {
    const left = createElement('div', 'create-food-row-label-left');
    const labelLine = createElement('div', 'create-food-row-label-line');
    const label = createElement('div', 'create-food-row-label', labelText);

    labelLine.append(label);

    if (required) {
        labelLine.append(createElement('span', 'create-food-row-required-mark', '*'));
    }

    left.append(labelLine);
    return left;
}

function createCreateFoodRequiredNote() {
    const note = createElement('div', 'create-food-form-required-note');
    note.append(
        document.createTextNode('Поля, отмеченные '),
        createElement('span', 'create-food-row-required-mark', '*'),
        document.createTextNode(', обязательны для заполнения.')
    );
    return note;
}

// ⚡ Быстрое добавление
// =================================================================
function renderQuickAddStub() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const container = createElement(
        'div',
        'create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only meal-quick-add-page'
    );

    const handleBack = () => {
        const target = state.quickAddBackTarget || (hasUnderlyingMealSearch() ? 'search' : 'main');

        if (target === 'main') {
            state.quickAddBackTarget = null;
            closeMealOverlayAndShowMealMain();
            return;
        }

        if (state.mealSearchReturnTab) {
            state.mealSearchTab = state.mealSearchReturnTab;
            state._mealSearchRestoreNoIndicatorAnim = true;
            state._mealSearchRestoreSkipCarouselSyncOnce = true;
        }
        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
            return;
        }
        state.mealView = 'search';
        renderMealSearch();
    };
    let saveBtn = null;
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: 'Сохранить',
        label: 'Сохранить',
        disabled: true,
        onClick: () => saveBtn?.onclick?.()
    });
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [topBarActionBtn]
    });

    const pageTitle = createElement('h3', 'create-food-sticky-h3', 'Быстрое добавление');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, pageTitle);

    const formScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );
    const formCard = createElement('div', 'create-food-form-card meal-quick-add-form-card');

    function createFormRow(labelText, controlEl, required = false, extraClass = '') {
        const row = createElement('div', `create-food-row ${extraClass}`.trim());
        const labelWrap = createElement('div', 'create-food-row-label-wrap');
        labelWrap.append(createCreateFoodLabelBlock(labelText, required));

        const controlWrap = createElement('div', 'create-food-row-control');
        controlWrap.append(controlEl);

        row.append(labelWrap, controlWrap);
        return row;
    }

    const name = createElement('input', 'create-food-input');
    name.placeholder = 'Введите название';

    const portion = createElement('input', 'create-food-input');
    portion.type = 'number';
    portion.inputMode = 'decimal';
    portion.placeholder = 'Например 250';

    const protein = createElement('input', 'create-food-input');
    protein.type = 'number';
    protein.inputMode = 'decimal';
    protein.placeholder = '0';

    const fat = createElement('input', 'create-food-input');
    fat.type = 'number';
    fat.inputMode = 'decimal';
    fat.placeholder = '0';

    const carbs = createElement('input', 'create-food-input');
    carbs.type = 'number';
    carbs.inputMode = 'decimal';
    carbs.placeholder = '0';

    const calories = createElement('input', 'create-food-input');
    calories.type = 'number';
    calories.inputMode = 'decimal';
    calories.placeholder = '0';

    const rows = [
        createFormRow('Название', name, true),
        createFormRow('Размер порции', portion, false),
        createFormRow('Белки', protein, false),
        createFormRow('Жиры', fat, false),
        createFormRow('Углеводы', carbs, false),
        createFormRow('Калории', calories, false, 'create-food-row--quick-add-last')
    ];

    rows.forEach((row) => formCard.append(row));
    formCard.append(createCreateFoodRequiredNote());

    saveBtn = createElement('button', 'save-btn create-food-submit-btn', 'Сохранить');
    saveBtn.disabled = true;

    function validateForm() {
        const canSave = String(name.value || '').trim().length > 0;
        saveBtn.disabled = !canSave;
        saveBtn.classList.toggle('active', canSave);
        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: 'Сохранить',
            label: 'Сохранить',
            disabled: saveBtn.disabled,
            onClick: () => saveBtn?.onclick?.()
        });
    }

    [name, portion, protein, fat, carbs, calories].forEach((el) => {
        el.addEventListener('input', validateForm);
        el.addEventListener('change', validateForm);
    });

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        try {
            saveBtn.disabled = true;

            const saved = await addQuickFoodToCurrentMeal({
                name: name.value,
                portionSize: portion.value,
                protein: protein.value,
                fat: fat.value,
                carbs: carbs.value,
                calories: calories.value
            });

            if (!saved) {
                return;
            }

            showMealProductAddedToast(saved);

            const target = state.quickAddBackTarget || (hasUnderlyingMealSearch() ? 'search' : 'main');

            if (target === 'main') {
                state.quickAddBackTarget = null;
                closeMealOverlayAndShowMealMain();
                return;
            }

            if (state.mealSearchReturnTab) {
                state.mealSearchTab = state.mealSearchReturnTab;
                state._mealSearchRestoreNoIndicatorAnim = true;
                state._mealSearchRestoreSkipCarouselSyncOnce = true;
            }

            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
            } else {
                state.mealView = 'search';
                renderMealSearch();
            }
        } catch (error) {
            console.error(error);
            showToast('Не удалось сохранить продукт в прием');
        } finally {
            if (container.isConnected) {
                saveBtn.disabled = false;
                validateForm();
            }
        }
    };

    formScrollHost.append(formCard);

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, formScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: pageTitle,
            watchEl: formCard
        });
    });

    validateForm();
}

// =================================================================
// ➕ СОЗДАНИЕ ПРОДУКТА
// =================================================================
function renderCreateFood() {
    ensureMealShell();
    let draftBarcode = normalizeMealBarcode(state.createFoodBarcodeDraft);

    const container = createElement(
        'div',
        'create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only'
    );

    const handleBack = () => {
        const target = state.createFoodBackTarget || 'search';
        state.createFoodBackTarget = null;

        if (target === 'search') {
            if (state.mealSearchReturnTab) {
                state.mealSearchTab = state.mealSearchReturnTab;
                state._mealSearchRestoreNoIndicatorAnim = true;
                state._mealSearchRestoreSkipCarouselSyncOnce = true;
            }
            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
            } else {
                state.mealView = 'search';
                renderMealSearch();
            }
            return;
        }

        if (target === 'recipeFoodSearch') {
            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
            } else {
                state.mealView = 'recipeFoodSearch';
                renderMealPage();
            }
            return;
        }

        state.mealView = target;
        renderMealPage();
    };
    let saveBtn = null;
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: 'Сохранить продукт',
        label: 'Сохранить продукт',
        disabled: true,
        onClick: () => saveBtn?.onclick?.()
    });
    bindMealTopbarImmediateSubmit(topBarActionBtn, () => saveBtn?.onclick);
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [topBarActionBtn]
    });

    const pageTitle = createElement('h3', 'create-food-sticky-h3', 'Новый продукт');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, pageTitle);

    const formScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );
    const formCard = createElement('div', 'create-food-form-card');

    function createFormRow(labelText, controlEl, required = true, extraClass = '', rightActionEl = null) {
        const row = createElement('div', `create-food-row ${extraClass}`.trim());

        const labelWrap = createElement('div', 'create-food-row-label-wrap');
        labelWrap.append(createCreateFoodLabelBlock(labelText, required));

        // 👉 ВСТАВКА КНОПКИ СПРАВА
        if (rightActionEl) {
            const right = createElement('div', 'create-food-row-label-right');
            right.append(rightActionEl);
            labelWrap.append(right);
        }

        const controlWrap = createElement('div', 'create-food-row-control');
        controlWrap.append(controlEl);

        row.append(labelWrap, controlWrap);
        return row;
    }

    const name = createElement('input', 'create-food-input');
    name.placeholder = 'Введите название';

    const description = document.createElement('textarea');
    description.className = 'create-food-input create-food-textarea';
    description.placeholder = 'Краткое описание';
    description.rows = 3;

    let selectedUnit = 'г';
    let selectedPortionMeasureUnit = 'г';
    let customPortionValue = '';
    let isPortionModeActive = false;

    const unitWrap = createElement('div', 'create-food-picker-wrap');
    unitWrap.style.position = 'relative';

    const unitField = createElement('div', 'create-food-input create-food-picker-field');
    unitField.tabIndex = 0;

    const unitValue = createElement('span', 'create-food-picker-value', selectedUnit);

    const unitArrow = createElement('span', 'create-food-picker-arrow');
    unitArrow.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;

    unitField.append(unitValue, unitArrow);

    const unitDropdown = createElement('div', 'create-food-unit-dropdown');
    unitDropdown.style.display = 'none';

    FOOD_NUTRITION_BASIS_OPTIONS.forEach(unit => {
        const option = createElement('button', 'create-food-unit-dropdown-item', unit);
        option.type = 'button';

        option.onclick = (e) => {
            e.stopPropagation();
            selectedUnit = unit;
            unitValue.textContent = unit;
            unitDropdown.style.display = 'none';
            unitWrap.classList.remove('open');
            syncPortionInputState();
            validateForm();
        };

        unitDropdown.append(option);
    });

    unitField.onclick = (e) => {
        e.stopPropagation();
        const isOpen = unitDropdown.style.display === 'block';
        unitDropdown.style.display = isOpen ? 'none' : 'block';
        unitWrap.classList.toggle('open', !isOpen);
    };

    const portionUnitWrap = createElement('div', 'create-food-picker-wrap create-food-portion-unit-wrap');
    portionUnitWrap.style.position = 'relative';

    const portionUnitField = createElement('div', 'create-food-input create-food-picker-field');
    portionUnitField.tabIndex = 0;

    const portionUnitValue = createElement('span', 'create-food-picker-value', selectedPortionMeasureUnit);

    const portionUnitArrow = createElement('span', 'create-food-picker-arrow');
    portionUnitArrow.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;

    portionUnitField.append(portionUnitValue, portionUnitArrow);

    const portionUnitDropdown = createElement('div', 'create-food-unit-dropdown');
    portionUnitDropdown.style.display = 'none';

    FOOD_PORTION_MEASURE_OPTIONS.forEach(unit => {
        const option = createElement('button', 'create-food-unit-dropdown-item', unit);
        option.type = 'button';

        option.onclick = (e) => {
            e.stopPropagation();
            selectedPortionMeasureUnit = unit;
            portionUnitValue.textContent = unit;
            portionUnitDropdown.style.display = 'none';
            portionUnitWrap.classList.remove('open');
            validateForm();
        };

        portionUnitDropdown.append(option);
    });

    portionUnitField.onclick = (e) => {
        e.stopPropagation();
        if (selectedUnit !== 'порция') return;
        const isOpen = portionUnitDropdown.style.display === 'block';
        portionUnitDropdown.style.display = isOpen ? 'none' : 'block';
        portionUnitWrap.classList.toggle('open', !isOpen);
    };

    portionUnitWrap.append(portionUnitField, portionUnitDropdown);

    document.addEventListener('click', () => {
        unitDropdown.style.display = 'none';
        unitWrap.classList.remove('open');
        portionUnitDropdown.style.display = 'none';
        portionUnitWrap.classList.remove('open');
    });

    unitWrap.append(unitField, unitDropdown);

    const portion = createElement('input', 'create-food-input');
    portion.type = 'number';
    portion.inputMode = 'decimal';
    portion.placeholder = '';

    const portionControl = createElement('div', 'create-food-portion-control');
    portionControl.append(portion, portionUnitWrap);
    const portionRow = createFormRow('Размер порции', portionControl, true);

    function syncPortionInputState() {
        const isPortionMode = selectedUnit === 'порция';

        if (!isPortionMode && isPortionModeActive && String(portion.value || '').trim() !== '') {
            customPortionValue = String(portion.value).trim();
        }

        if (isPortionMode) {
            portion.value = customPortionValue || '';
            portion.placeholder = '';
        } else {
            portion.value = String(FOOD_LOCKED_PORTION_AMOUNT);
            portion.placeholder = String(FOOD_LOCKED_PORTION_AMOUNT);
            portionUnitDropdown.style.display = 'none';
            portionUnitWrap.classList.remove('open');
        }

        portion.readOnly = !isPortionMode;
        portion.classList.toggle('is-locked', !isPortionMode);
        portion.classList.toggle('create-food-input--with-portion-unit', isPortionMode);
        portionRow.classList.toggle('create-food-row--with-portion-unit', isPortionMode);
        portionUnitWrap.style.display = isPortionMode ? '' : 'none';
        isPortionModeActive = isPortionMode;
    }

    const protein = createElement('input', 'create-food-input');
    protein.type = 'number';
    protein.inputMode = 'decimal';
    protein.placeholder = '0';

    const fat = createElement('input', 'create-food-input');
    fat.type = 'number';
    fat.inputMode = 'decimal';
    fat.placeholder = '0';

    const carbs = createElement('input', 'create-food-input');
    carbs.type = 'number';
    carbs.inputMode = 'decimal';
    carbs.placeholder = '0';

    const calories = createElement('input', 'create-food-input');
    calories.type = 'number';
    calories.inputMode = 'decimal';
    calories.placeholder = '0';

    syncPortionInputState();

    const barcodeControl = createMealBarcodeFormControl(
        () => draftBarcode,
        () => openMealBarcodeScreen({
            purpose: 'create',
            backTarget: 'create',
            onResolved: (barcode) => {
                draftBarcode = normalizeMealBarcode(barcode);
                state.createFoodBarcodeDraft = draftBarcode;
                barcodeControl.render();
            }
        })
    );
    formCard.append(barcodeControl.element);

    const rows = [
        createFormRow('Название', name, true),
        createFormRow('Описание', description, false, 'is-textarea'),
        createFormRow('Ед. изм.', unitWrap, true),
        portionRow,
        createFormRow('Белки', protein, true),
        createFormRow('Жиры', fat, true),
        createFormRow('Углеводы', carbs, true),
        createFormRow('Калории', calories, true)
    ];

    rows.forEach(row => formCard.append(row));
    formCard.append(createCreateFoodRequiredNote());

    saveBtn = createElement('button', 'save-btn create-food-submit-btn', 'Сохранить продукт');
    saveBtn.disabled = true;

    function syncCreateFoodTopbarAction() {
        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: 'Сохранить продукт',
            label: 'Сохранить продукт',
            disabled: saveBtn.disabled,
            onClick: () => saveBtn?.onclick?.()
        });
    }

    function isFilled(value) {
        return String(value ?? '').trim() !== '';
    }

    function validateForm() {
        const isPortionMode = selectedUnit === 'порция';
        const allFilled =
            isFilled(name.value) &&
            isFilled(selectedUnit) &&
            isFilled(portion.value) &&
            (!isPortionMode || isFilled(selectedPortionMeasureUnit)) &&
            isFilled(protein.value) &&
            isFilled(fat.value) &&
            isFilled(carbs.value) &&
            isFilled(calories.value);

        saveBtn.disabled = !allFilled;
        saveBtn.classList.toggle('active', allFilled);
        syncCreateFoodTopbarAction();
    }

    [
        name,
        description,
        unitField,
        portion,
        portionUnitField,
        protein,
        fat,
        carbs,
        calories
    ].forEach(el => {
        el.addEventListener('input', validateForm);
        el.addEventListener('change', validateForm);
    });

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        try {
            saveBtn.disabled = true;
            const nutritionPayload = buildFoodNutritionPayload(
                selectedUnit,
                portion.value,
                selectedPortionMeasureUnit
            );
            const foodId = await addFood({
                name: name.value.trim(),
                description: description.value.trim(),
                barcode: draftBarcode,
                ...nutritionPayload,
                protein: Number(protein.value),
                fat: Number(fat.value),
                carbs: Number(carbs.value),
                calories: Number(calories.value)
            }, {
                skipBarcodeDuplicateCheck: Boolean(draftBarcode),
                backgroundGlobalMirror: true
            });

            if (!foodId) {
                showToast('Не удалось сохранить: нет доступа к библиотеке продуктов (режим, клиент или вход в аккаунт).');
                return;
            }

            foodsPreviewCache = null;
            foodsPreviewCacheKey = null;
            historyPreviewCache = null;
            historyPreviewCacheKey = null;

            const newFood = {
                id: foodId,
                name: name.value.trim(),
                description: description.value.trim(),
                barcode: draftBarcode,
                ...nutritionPayload,
                protein: Number(protein.value),
                fat: Number(fat.value),
                carbs: Number(carbs.value),
                calories: Number(calories.value)
            };
            if (draftBarcode) {
                newFood.sharedGlobalCatalogId = getGlobalBarcodeCatalogId(draftBarcode);
                newFood.sharedGlobalSharedAt = Date.now();
                newFood.sharedGlobalCreatedByUid = getCurrentAuthUid();
            }

            const target = state.createFoodBackTarget || 'search';
            state.createFoodBackTarget = null;
            state.createFoodBarcodeDraft = '';

            if (target === 'search') {
                if (state.mealSearchReturnTab) {
                    state.mealSearchTab = state.mealSearchReturnTab;
                    state._mealSearchRestoreNoIndicatorAnim = true;
                    state._mealSearchRestoreSkipCarouselSyncOnce = true;
                }
                if (hasUnderlyingMealSearch()) {
                    popMealOverlay();
                    prependFoodCardToSearchDOM(newFood);
                } else {
                    state.mealView = 'search';
                    renderMealSearch();
                }
            } else if (target === 'recipeFoodSearch') {
                if (hasUnderlyingMealSearch()) {
                    popMealOverlay();
                    prependFoodCardToRecipeFoodSearchDOM(newFood);
                } else {
                    state.mealView = 'recipeFoodSearch';
                    renderMealPage();
                }
            } else {
                state.mealView = target;
                renderMealPage();
            }
        } catch (e) {
            console.error(e);
            if (e?.code === 'meal/barcode-duplicate') {
                showToast('Такой штрихкод уже есть в общей базе');
                return;
            }
            const hint = e?.code === 'permission-denied'
                ? 'Нет прав на запись в библиотеку.'
                : 'Проверьте сеть и что правила Firestore разрешают запись.';
            showToast(`Не удалось сохранить продукт. ${hint}`);
        } finally {
            saveBtn.disabled = false;
            validateForm();
        }
    };

    formScrollHost.append(formCard);

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, formScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: pageTitle,
            watchEl: formCard
        });
    });

    validateForm();
}

// =================================================================
// ➕ СОЗДАНИЕ рецепта
// =================================================================
// =============== хелперы
function isRecipeFilled(value) {
    return String(value ?? '').trim() !== '';
}

function isRecipeDraftValid() {
    const draft = getRecipeDraft();

    const hasTitle = isRecipeFilled(draft.title);
    const hasServings = Number(draft.servings || 0) > 0;

    const filledIngredients = (draft.ingredients || []).filter(item =>
        isRecipeFilled(item?.name) && isRecipeFilled(item?.amount)
    );

    const hasPhoto = Array.isArray(draft.photos) && draft.photos.length >= 1;

    return (
        hasTitle &&
        hasServings &&
        filledIngredients.length >= 3 &&
        hasPhoto
    );
}

function updateRecipeSaveButtonState(container = document) {
    const btn = container.querySelector('.recipe-create-save-btn');
    if (!btn) return;

    const valid = isRecipeDraftValid();

    btn.disabled = !valid;
    btn.classList.toggle('disabled', !valid);
    btn.classList.toggle('active', valid);
}









// =============== страница
function renderCreateRecipe() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    const draft = getRecipeDraft();

    const container = createElement(
        'div',
        'create-food create-food-form-page create-food-form-page--sticky-topbar create-food-form-page--keyboard-padding-only recipe-create-page'
    );

    const handleBack = () => {
        state.mealView = 'search';
        if (state.mealSearchReturnTab) {
            state.mealSearchTab = state.mealSearchReturnTab;
            state._mealSearchRestoreNoIndicatorAnim = true;
            state._mealSearchRestoreSkipCarouselSyncOnce = true;
        }
        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
        } else {
            renderMealPage();
        }
    };

    let saveBtn = null;
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: 'Сохранить рецепт',
        label: 'Сохранить рецепт',
        disabled: true,
        onClick: () => saveBtn?.onclick?.()
    });
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [topBarActionBtn]
    });


    const pageTitle = createElement('h3', 'create-food-sticky-h3', 'Новый рецепт');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, pageTitle);
    const formScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );

    const formCard = createElement('div', 'create-food-form-card create-food-form-card--new-recipe');

    function createFormRow(labelText, controlEl, required = true, extraClass = '', rightActionEl = null) {
        const row = createElement('div', `create-food-row ${extraClass}`.trim());

        const labelWrap = createElement('div', 'create-food-row-label-wrap');
        labelWrap.append(createCreateFoodLabelBlock(labelText, required));

        if (rightActionEl) {
            const right = createElement('div', 'create-food-row-label-right');
            right.append(rightActionEl);
            labelWrap.append(right);
        }

        const controlWrap = createElement('div', 'create-food-row-control');
        controlWrap.append(controlEl);

        row.append(labelWrap, controlWrap);
        return row;
    }

    const titleInput = createElement('input', 'create-food-input');
    titleInput.placeholder = 'Введите название';
    titleInput.value = draft.title || '';

    const descriptionInput = document.createElement('textarea');
    descriptionInput.className = 'create-food-input create-food-textarea';
    descriptionInput.placeholder = 'Краткое описание';
    descriptionInput.rows = 3;
    descriptionInput.value = draft.description || '';

    const servingsInput = createElement('input', 'create-food-input');
    servingsInput.type = 'number';
    servingsInput.inputMode = 'decimal';
    servingsInput.placeholder = 'Например 4';
    servingsInput.value = draft.servings || '';
    servingsInput.autocomplete = 'off';

    const ingredientsWrap = createElement('div', 'recipe-form-ingredients-wrap');
    const ingredientsControl = createElement('div', 'recipe-ingredients-control');

    const addIngredientBtn = createElement('button', 'meal-search-main-action recipe-add-ingredient-btn');
    addIngredientBtn.type = 'button';
    addIngredientBtn.innerHTML = `
                             добаваить
                         `;
    addIngredientBtn.onclick = () => {
        state.recipeDraft = draft;
        state.recipeIngredientEditIndex = null;
        state.mealView = 'recipeFoodSearch';
        renderMealPage();
    };

    const ingredientsList = createElement('div', 'recipe-form-ingredients-list');
    const ingredientsTotals = createElement('div', 'recipe-form-ingredients-totals');
    ingredientsWrap.append(ingredientsList, ingredientsTotals);
    ingredientsControl.append(ingredientsWrap);
    function renderIngredientsBlock() {
        const ingredients = Array.isArray(draft.ingredients) ? draft.ingredients : [];
        ingredientsList.innerHTML = '';

        if (!ingredients.length) {
            ingredientsList.append(
                createElement('div', 'meal-search-empty recipe-form-empty', 'Ингредиенты не добавлены')
            );
            ingredientsTotals.innerHTML = '';
            return;
        }

        ingredients.forEach((item, index) => {
            const row = createElement('div', 'recipe-ingredient-row');

            const left = createElement('div', 'recipe-ingredient-main');
            const name = createElement('div', 'recipe-ingredient-name', item.name || 'Без названия');
            const amount = createElement('div', 'recipe-ingredient-amount', item.amount || `${item.grams || 0} ${item.baseUnit || 'г'}`);

            const macros = createElement(
                'div',
                'recipe-ingredient-macros',
                `Б ${formatMacro(item.protein, 1)} · Ж ${formatMacro(item.fat, 1)} · У ${formatMacro(item.carbs, 1)} · К ${Math.round(Number(item.calories || 0))}`
            );

            left.append(name, amount, macros);

            const removeBtn = createElement('button', 'recipe-ingredient-remove-btn');
            removeBtn.type = 'button';
            removeBtn.textContent = 'Удалить';
            removeBtn.onclick = (e) => {
                e.stopPropagation();
                draft.ingredients.splice(index, 1);
                renderIngredientsBlock();
                validateRecipeForm();
            };

            row.onclick = () => {
                if (!item.foodId) return;
                state.recipeDraft = draft;
                state.recipeIngredientEditIndex = index;
                state.recipeSelectedFoodId = item.foodId;
                state.recipeFoodPreviewBackTarget = 'recipeForm';
                state.mealView = 'recipeFoodPreview';
                renderMealPage();
            };

            row.append(left, removeBtn);
            ingredientsList.append(row);
        });

        const totals = calcRecipeIngredientsTotals(draft.ingredients);
        ingredientsTotals.innerHTML = `
            <div class="recipe-ingredients-total-title">Всего</div>
            <div class="recipe-ingredients-total-values">
                <span>Б ${formatMacro(totals.protein, 1)}</span>
                <span>Ж ${formatMacro(totals.fat, 1)}</span>
                <span>У ${formatMacro(totals.carbs, 1)}</span>
                <span>К ${Math.round(totals.calories)}</span>
            </div>
        `;
    }

    titleInput.oninput = () => {
        draft.title = titleInput.value;
        validateRecipeForm();
    };

    descriptionInput.oninput = () => {
        draft.description = descriptionInput.value;
        validateRecipeForm();
    };

    servingsInput.oninput = () => {
        draft.servings = servingsInput.value;
        validateRecipeForm();
    };

    formCard.append(
        createFormRow('Название', titleInput, true),
        createFormRow('Описание', descriptionInput, false, 'is-textarea'),
        createFormRow('Кол-во порций', servingsInput, true),
        createFormRow(
            'Ингредиенты',
            ingredientsControl,
            true,
            'recipe-row-ingredients',
            addIngredientBtn
        )
    );
    formCard.append(createCreateFoodRequiredNote());
    renderIngredientsBlock();

    saveBtn = createElement('button', 'save-btn create-food-submit-btn recipe-create-save-btn', 'Сохранить рецепт');
    saveBtn.disabled = true;

    const syncRecipeDraftIngredients = () => {
        if (state.recipeDraft && state.recipeDraft !== draft && Array.isArray(state.recipeDraft.ingredients)) {
            draft.ingredients = state.recipeDraft.ingredients;
        }
        renderIngredientsBlock();
        validateRecipeForm();
    };
    window.addEventListener('recipeDraftIngredientsChanged', syncRecipeDraftIngredients);
    container._mealOverlayCleanup = () => {
        window.removeEventListener('recipeDraftIngredientsChanged', syncRecipeDraftIngredients);
    };

    function isFilled(value) {
        return String(value ?? '').trim() !== '';
    }

    function validateRecipeForm() {
        const hasRequiredTitle = isFilled(draft.title);
        const hasRequiredServings = isFilled(draft.servings);
        const hasEnoughIngredients = Array.isArray(draft.ingredients) && draft.ingredients.length >= 3;

        const isValid =
            hasRequiredTitle &&
            hasRequiredServings &&
            hasEnoughIngredients;

        saveBtn.disabled = !isValid;
        saveBtn.classList.toggle('active', isValid);
        saveBtn.classList.toggle('disabled', !isValid);
        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: 'Сохранить рецепт',
            label: 'Сохранить рецепт',
            disabled: saveBtn.disabled,
            onClick: () => saveBtn?.onclick?.()
        });
    }

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        const recipesCol = getMealLibraryRecipesCollection();
        if (!recipesCol) {
            showToast('Библиотека рецептов недоступна: выберите клиента / режим или войдите в аккаунт.');
            return;
        }

        const recipePayload = {
            title: String(draft.title || '').trim(),
            titleLower: normalizeSearchText(draft.title),
            searchTokens: buildMealSearchTokens(draft.title),
            searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
            description: String(draft.description || '').trim(),
            servings: String(draft.servings || '').trim(),
            ingredients: Array.isArray(draft.ingredients) ? draft.ingredients : [],
            createdAt: Date.now(),
            usageCount: 0,
            lastUsedAt: 0,
            libraryOwnerUid: String(getCurrentAuthUid() || ''),
            libraryContextKey: getMealLibraryContextKey()
        };

        try {
            saveBtn.disabled = true;
            const newRecipeRef = await createMealLibraryRecipe(recipesCol, recipePayload);

            // Invalidate recipe cache so search/history picks up the new recipe immediately.
            recipesCache = null;
            recipesCacheLibraryKey = null;
            recipesCachePromise = null;
            recipesPreviewCache = null;
            recipesPreviewCacheKey = null;
            historyPreviewCache = null;
            historyPreviewCacheKey = null;

            const newRecipe = { id: newRecipeRef.id, ...recipePayload };

            showToast('Рецепт сохранён');
            state.recipeDraft = createEmptyRecipeDraft();
            state.mealView = 'search';
            if (state.mealSearchReturnTab) {
                state.mealSearchTab = state.mealSearchReturnTab;
                state._mealSearchRestoreNoIndicatorAnim = true;
                state._mealSearchRestoreSkipCarouselSyncOnce = true;
            }
            if (hasUnderlyingMealSearch()) {
                popMealOverlay();
                prependRecipeCardToSearchDOM(newRecipe);
            } else {
                renderMealPage();
            }
        } catch (e) {
            console.error(e);
            const hint = e?.code === 'permission-denied'
                ? 'Нет прав на запись в библиотеку.'
                : 'Проверьте сеть и правила Firestore.';
            showToast(`Не удалось сохранить рецепт. ${hint}`);
        } finally {
            saveBtn.disabled = false;
            validateRecipeForm();
        }
    };

    formScrollHost.append(formCard);

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, formScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: pageTitle,
            watchEl: formCard
        });
    });

    validateRecipeForm();
}



async function renderEditRecipe() {
    ensureMealShell();
    setMealBaseTopBarVisible(false);

    if (!state.currentRecipeId) return;

    const recipeRef = await getRecipeDocumentRef(state.currentRecipeId);
    if (!recipeRef) return;

    const recipeSnap = await projectMealDocumentSnapshot(recipeRef, await getDoc(recipeRef));

    if (!recipeSnap.exists()) {
        showToast('Рецепт не найден');
        state.mealView = 'search';
        renderMealPage();
        return;
    }

    const recipe = {
        id: recipeSnap.id,
        ...recipeSnap.data()
    };

    const savedEditDraft = state.createRecipeBackTarget === 'editRecipe' && state.recipeDraft
        ? state.recipeDraft
        : null;

    const draft = savedEditDraft ? {
        title: String(savedEditDraft.title || ''),
        description: String(savedEditDraft.description || ''),
        servings: String(savedEditDraft.servings || ''),
        ingredients: Array.isArray(savedEditDraft.ingredients) ? savedEditDraft.ingredients.map(item => ({ ...item })) : []
    } : {
        title: String(recipe.title || ''),
        description: String(recipe.description || ''),
        servings: String(recipe.servings || ''),
        ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients.map(item => ({ ...item })) : []
    };

    const container = createElement('div', 'create-food create-food-form-page create-food-form-page--sticky-topbar recipe-create-page');

    const handleBack = () => {
        if (hasUnderlyingMealSearch()) {
            popMealOverlay();
            return;
        }
        state.mealView = 'recipeDetails';
        renderMealPage();
    };
    let saveBtn = null;
    const topBarActionBtn = createMealOverlayTopbarActionButton({
        text: 'Изменить рецепт',
        label: 'Изменить рецепт',
        disabled: true,
        hidden: true,
        onClick: () => saveBtn?.onclick?.()
    });
    const { topBar } = createMealOverlayInlineTopbar({
        onBack: handleBack,
        actions: [topBarActionBtn]
    });

    const pageTitle = createElement('h3', 'create-food-sticky-h3', 'Редактировать рецепт');

    const stickyHeader = createElement('div', 'create-food-sticky-header');
    stickyHeader.append(topBar, pageTitle);

    const formScrollHost = createElement(
        'div',
        'create-food-form-scroll-host create-food-form-scroll-host--keyboard-padding-only'
    );
    const formCard = createElement('div', 'create-food-form-card');

    function createFormRow(labelText, controlEl, required = true, extraClass = '', rightActionEl = null) {
        const row = createElement('div', `create-food-row ${extraClass}`.trim());

        const labelWrap = createElement('div', 'create-food-row-label-wrap');
        labelWrap.append(createCreateFoodLabelBlock(labelText, required));

        if (rightActionEl) {
            const right = createElement('div', 'create-food-row-label-right');
            right.append(rightActionEl);
            labelWrap.append(right);
        }

        const controlWrap = createElement('div', 'create-food-row-control');
        controlWrap.append(controlEl);

        row.append(labelWrap, controlWrap);
        return row;
    }

    const titleInput = createElement('input', 'create-food-input');
    titleInput.placeholder = 'Введите название';
    titleInput.value = draft.title || '';

    const descriptionInput = document.createElement('textarea');
    descriptionInput.className = 'create-food-input create-food-textarea';
    descriptionInput.placeholder = 'Краткое описание';
    descriptionInput.rows = 3;
    descriptionInput.value = draft.description || '';

    const servingsInput = createElement('input', 'create-food-input');
    servingsInput.type = 'number';
    servingsInput.inputMode = 'decimal';
    servingsInput.placeholder = 'Например 4';
    servingsInput.value = draft.servings || '';
    servingsInput.autocomplete = 'off';

    const ingredientsWrap = createElement('div', 'recipe-form-ingredients-wrap');
    const ingredientsControl = createElement('div', 'recipe-ingredients-control');

    const addIngredientBtn = createElement('button', 'meal-search-main-action recipe-add-ingredient-btn');
    addIngredientBtn.type = 'button';
    addIngredientBtn.innerHTML = `
                             <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"><title>Plus SVG Icon</title><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M12 20v-8m0 0V4m0 8h8m-8 0H4"></path></svg>
                         `;
    addIngredientBtn.onclick = () => {
        state.recipeDraft = draft;
        state.recipeIngredientEditIndex = null;
        state.createRecipeBackTarget = 'editRecipe';
        state.mealView = 'recipeFoodSearch';
        renderMealPage();
    };

    const ingredientsList = createElement('div', 'recipe-form-ingredients-list');
    const ingredientsTotals = createElement('div', 'recipe-form-ingredients-totals');

    ingredientsWrap.append(ingredientsList, ingredientsTotals);
    ingredientsControl.append(ingredientsWrap);
    function renderIngredientsBlock() {
        const ingredients = Array.isArray(draft.ingredients) ? draft.ingredients : [];
        ingredientsList.innerHTML = '';

        if (!ingredients.length) {
            ingredientsList.append(
                createElement('div', 'meal-search-empty recipe-form-empty', 'Ингредиенты не добавлены')
            );
            ingredientsTotals.innerHTML = '';
            return;
        }

        ingredients.forEach((item, index) => {
            const row = createElement('div', 'recipe-ingredient-row');

            const left = createElement('div', 'recipe-ingredient-main');
            const name = createElement('div', 'recipe-ingredient-name', item.name || 'Без названия');
            const amount = createElement(
                'div',
                'recipe-ingredient-amount',
                item.amount || `${item.grams || 0} ${item.baseUnit || 'г'}`
            );

            const macros = createElement(
                'div',
                'recipe-ingredient-macros',
                `Б ${formatMacro(item.protein, 1)} · Ж ${formatMacro(item.fat, 1)} · У ${formatMacro(item.carbs, 1)} · К ${Math.round(Number(item.calories || 0))}`
            );

            left.append(name, amount, macros);

            const removeBtn = createElement('button', 'recipe-ingredient-remove-btn');
            removeBtn.type = 'button';
            removeBtn.innerHTML = `
                                  <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24">
                                     <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                                     <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
                                 </svg>`;
            removeBtn.onclick = (e) => {
                e.stopPropagation();
                draft.ingredients.splice(index, 1);
                renderIngredientsBlock();
                validateRecipeForm();
            };

            row.onclick = () => {
                if (!item.foodId) return;
                state.recipeDraft = draft;
                state.recipeIngredientEditIndex = index;
                state.recipeSelectedFoodId = item.foodId;
                state.recipeFoodPreviewBackTarget = 'recipeForm';
                state.mealView = 'recipeFoodPreview';
                renderMealPage();
            };

            row.append(left, removeBtn);
            ingredientsList.append(row);
        });

        const totals = calcRecipeIngredientsTotals(draft.ingredients);
        ingredientsTotals.innerHTML = `
            <div class="recipe-ingredients-total-title">Всего</div>
            <div class="recipe-ingredients-total-values">
                <span>Б ${formatMacro(totals.protein, 1)}</span>
                <span>Ж ${formatMacro(totals.fat, 1)}</span>
                <span>У ${formatMacro(totals.carbs, 1)}</span>
                <span>К ${Math.round(totals.calories)}</span>
            </div>
        `;
    }

    titleInput.oninput = () => {
        draft.title = titleInput.value;
        validateRecipeForm();
    };

    descriptionInput.oninput = () => {
        draft.description = descriptionInput.value;
        validateRecipeForm();
    };

    servingsInput.oninput = () => {
        draft.servings = servingsInput.value;
        validateRecipeForm();
    };

    formCard.append(
        createFormRow('Название', titleInput, true),
        createFormRow('Описание', descriptionInput, false, 'is-textarea'),
        createFormRow('Кол-во порций', servingsInput, true),
        createFormRow(
            'Ингредиенты',
            ingredientsControl,
            true,
            'recipe-row-ingredients',
            addIngredientBtn
        )
    );
    formCard.append(createCreateFoodRequiredNote());

    saveBtn = createElement('button', 'save-btn create-food-submit-btn recipe-create-save-btn', 'Сохранить рецепт');
    saveBtn.disabled = true;

    function normalizeEditableNumber(value) {
        const raw = String(value ?? '').trim();
        if (raw === '') return '';
        const numericValue = Number(raw);
        return Number.isFinite(numericValue) ? String(numericValue) : raw;
    }

    function normalizeRecipeIngredientSnapshot(item = {}) {
        return {
            foodId: String(item.foodId || '').trim(),
            name: String(item.name || '').trim(),
            amount: String(item.amount || '').trim(),
            grams: normalizeEditableNumber(item.grams),
            baseUnit: String(item.baseUnit || '').trim(),
            protein: normalizeEditableNumber(item.protein),
            fat: normalizeEditableNumber(item.fat),
            carbs: normalizeEditableNumber(item.carbs),
            calories: normalizeEditableNumber(item.calories)
        };
    }

    function getEditRecipeSnapshot(sourceDraft) {
        return JSON.stringify({
            title: String(sourceDraft?.title || '').trim(),
            description: String(sourceDraft?.description || '').trim(),
            servings: normalizeEditableNumber(sourceDraft?.servings),
            ingredients: Array.isArray(sourceDraft?.ingredients)
                ? sourceDraft.ingredients.map((item) => normalizeRecipeIngredientSnapshot(item))
                : []
        });
    }

    const initialEditRecipeSnapshot = getEditRecipeSnapshot({
        title: recipe.title,
        description: recipe.description,
        servings: recipe.servings,
        ingredients: recipe.ingredients
    });

    function isFilled(value) {
        return String(value ?? '').trim() !== '';
    }

    function validateRecipeForm() {
        const hasRequiredTitle = isFilled(draft.title);
        const hasRequiredServings = isFilled(draft.servings);
        const hasEnoughIngredients = Array.isArray(draft.ingredients) && draft.ingredients.length >= 3;
        const hasChanges = getEditRecipeSnapshot(draft) !== initialEditRecipeSnapshot;

        const isValid =
            hasRequiredTitle &&
            hasRequiredServings &&
            hasEnoughIngredients;

        saveBtn.disabled = !isValid;
        saveBtn.classList.toggle('active', isValid);
        saveBtn.classList.toggle('disabled', !isValid);
        syncMealOverlayTopbarActionButton(topBarActionBtn, {
            text: 'Изменить рецепт',
            label: 'Изменить рецепт',
            hidden: !hasChanges,
            disabled: saveBtn.disabled,
            onClick: () => saveBtn?.onclick?.()
        });
    }

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        const updatedRecipePayload = {
            title: String(draft.title || '').trim(),
            titleLower: normalizeSearchText(draft.title),
            searchTokens: buildMealSearchTokens(draft.title),
            searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
            description: String(draft.description || '').trim(),
            servings: String(draft.servings || '').trim(),
            prepMinutes: deleteField(),
            cookMinutes: deleteField(),
            categories: deleteField(),
            ingredients: Array.isArray(draft.ingredients) ? draft.ingredients : []
        };

        const recipeWriteRef = await getRecipeDocumentRef(recipe.id);
        if (!recipeWriteRef) {
            showToast('Нет доступа к библиотеке рецептов для сохранения.');
            return;
        }
        try {
            saveBtn.disabled = true;
            await updateMealLibraryRecipe(recipeWriteRef, updatedRecipePayload);

            showToast('Изменения сохранены');
            state.recipeDraft = createEmptyRecipeDraft();
            state.recipeServingsDraft = null;
            state.createRecipeBackTarget = null;
            popMealOverlay();
            const topAfter = mealOverlayStack.length ? mealOverlayStack[mealOverlayStack.length - 1] : null;
            if (topAfter && !topAfter.classList.contains('meal-search-screen')) {
                popMealOverlay();
            }
            state.mealView = 'recipeDetails';
            await renderRecipeDetails();
        } catch (e) {
            console.error(e);
            const hint = e?.code === 'permission-denied' ? 'Нет прав на запись.' : 'Проверьте сеть и правила Firestore.';
            showToast(`Не удалось сохранить рецепт. ${hint}`);
        } finally {
            saveBtn.disabled = false;
            validateRecipeForm();
        }
    };

    renderIngredientsBlock();

    const syncRecipeDraftIngredients = () => {
        if (state.recipeDraft && state.recipeDraft !== draft && Array.isArray(state.recipeDraft.ingredients)) {
            draft.ingredients = state.recipeDraft.ingredients;
        }
        renderIngredientsBlock();
        validateRecipeForm();
    };
    window.addEventListener('recipeDraftIngredientsChanged', syncRecipeDraftIngredients);
    container._mealOverlayCleanup = () => {
        window.removeEventListener('recipeDraftIngredientsChanged', syncRecipeDraftIngredients);
    };

    formScrollHost.append(formCard);

    attachMealOverlayTopbarMode(container);
    container.append(stickyHeader, formScrollHost);
    pushMealOverlay(container);

    requestAnimationFrame(() => {
        setupCreateFoodStickyTitleBorder({
            titleEl: pageTitle,
            watchEl: formCard
        });
    });

    validateRecipeForm();
}
// =================================================================
// 📦 FIREBASE
// =================================================================
async function getFoods(query = '') {
    const foodsMap = await getFoodsMap();
    const q = (query || '').toLowerCase().trim();

    return Object.entries(foodsMap)
        .map(([id, data]) => ({ id, ...data }))

        .filter(food => {
            const name = (food.name || '').toLowerCase();
            return !q || name.includes(q);
        })
        .sort((a, b) => {
            const aTime = Number(a.createdAt || 0);
            const bTime = Number(b.createdAt || 0);
            if (bTime !== aTime) return bTime - aTime;
            return (a.name || '').localeCompare(b.name || '', 'ru');
        });
}

async function getRecipes(query = '') {
    const libKey = getMealLibraryContextKey();
    if (!libKey || libKey === 'none') return [];

    if (recipesCacheLibraryKey != null && recipesCacheLibraryKey !== libKey) {
        recipesCache = null;
        recipesCachePromise = null;
    }

    const q = String(query || '').toLowerCase().trim();

    // Кэшируем рецепты как и продукты, чтобы вкладка "Рецепты" не мигала.
    if (recipesCache && recipesCacheLibraryKey === libKey) {
        return recipesCache
            .filter(recipe => {
                const title = String(recipe.title || '').toLowerCase();
                const description = String(recipe.description || '').toLowerCase();

                return !q ||
                    title.includes(q) ||
                    description.includes(q);
            })
            .sort((a, b) => {
                const aTitle = String(a.title || '');
                const bTitle = String(b.title || '');
                return aTitle.localeCompare(bTitle, 'ru');
            });
    }

    if (recipesCachePromise && recipesCacheLibraryKey === libKey) {
        await recipesCachePromise;
        return getRecipes(query);
    }

    recipesCacheLibraryKey = libKey;
    recipesCachePromise = (async () => {
        const libCol = getMealLibraryRecipesCollection();
        if (!libCol) {
            recipesCache = [];
            return;
        }
        try {
            const snap = await getMealDocsCacheAware(libCol);
            recipesCache = await projectPendingDurableCollectionSnapshot(
                libCol.path,
                snap.docs.map((recipeDoc) => ({ id: recipeDoc.id, ...recipeDoc.data() })),
                { ownerUid: getCurrentAuthUid() }
            );
        } catch (e) {
            console.warn('getRecipes cache: read failed', e?.code);
            recipesCache = [];
        }
    })();

    await recipesCachePromise;
    recipesCachePromise = null;

    return (recipesCache || [])
        .filter(recipe => {
            const title = String(recipe.title || '').toLowerCase();
            const description = String(recipe.description || '').toLowerCase();

            return !q ||
                title.includes(q) ||
                description.includes(q);
        })
        .sort((a, b) => {
            const aTitle = String(a.title || '');
            const bTitle = String(b.title || '');
            return aTitle.localeCompare(bTitle, 'ru');
        });
}
// ========================= helper для одной карточки продукта со свайпом
function promoteMealHistorySearchItem(item) {
    const historyPanel = item?.closest?.('.meal-search-tab-panel[data-tab="all"]');
    const historyList = historyPanel?.querySelector('.meal-search-list');
    if (!historyList || !historyList.contains(item)) return false;

    const preservedScrollTop = Math.max(0, Number(historyList.scrollTop || 0));
    item.querySelector('button:focus')?.blur();

    if (historyList.firstElementChild !== item) {
        historyList.prepend(item);
    }

    historyList.scrollTop = preservedScrollTop;
    if (state.mealSearchScrollByTab && typeof state.mealSearchScrollByTab === 'object') {
        state.mealSearchScrollByTab.all = preservedScrollTop;
    }

    return true;
}

function createFoodSearchSwipeItem(food, onDeleted) {
    const item = createElement('div', 'food-item meal-search-item');
    item.dataset.foodId = food.id;
    attachMealPressedClassEffect(item, 'meal-surface-pressed', {
        activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
        moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX
    });

    const contentHeader = createElement('div', 'food-info-header-content');
    const header = createElement('div', 'food-info-header');
    const info = createElement('div', 'food-info meal-search-item-info');
    const _amt = Number(food.defaultAmount || food.baseAmount || 100);
    const _unit = food.baseUnit || 'г';
    const _m = calcFoodMacrosByAmount(food, _amt);
    info.innerHTML = `
        ${buildMealSearchFoodNameMarkup(food.name, isFoodLinkedToGlobalCatalog(food), food.barcode)}
        ${food.description?.trim() ? `<div class="meal-search-item-desc">${escapeMealHtml(food.description)}</div>` : ''}
        <div class="meal-search-item-macros"><span class="meal-search-item-weight">${_amt}${escapeMealHtml(_unit)}</span>Б ${formatMacro(_m.protein, 1)} · Ж ${formatMacro(_m.fat, 1)} · У ${formatMacro(_m.carbs, 1)} · ${Math.round(_m.calories)} ккал</div>
    `;

    info.style.cursor = 'pointer';

    info.onclick = (e) => {
        e.stopPropagation();

        scheduleMealPressedNavigation(() => {
            saveMealPageScroll();
            mealScrollRestorePending = true;

            state.mealSearchReturnTab = state.mealSearchTab || 'all';

            const freshFood = {
                ...(getCurrentMealLibraryCachedFood(food.id) || {}),
                ...food,
                id: food.id
            };
            state.foodDetailsPrefill = {
                ...freshFood,
                id: food.id,
                _libraryContextKey: getMealLibraryContextKey()
            };

            state.currentFoodId = food.id;
            state.foodDetailsSource = 'foods';
            state.currentMealItemIndex = null;
            state.currentMealDetailsId = null;
            state.mealView = 'foodDetails';

            renderMealPage();
        });
    };

    const addBtn = createElement('button', 'food-add-btn meal-search-add-btn');
    addBtn.type = 'button';
    setMealSearchAddButtonIdle(addBtn);

    addBtn.onclick = async (e) => {
        e.stopPropagation();
        if (addBtn.disabled) return;

        try {
            setMealSearchAddButtonPending(addBtn);
            const saved = await addFoodToMeal(food);
            if (!saved) return;
            showMealProductAddedToast(saved);
            await showMealSearchAddButtonConfirm(addBtn, {
                awaitingSync: saved.awaitingSync === true
            });
            const promotedInHistory = promoteMealHistorySearchItem(item);
            if (!promotedInHistory && typeof onDeleted === 'function') {
                void onDeleted();
            }
        } catch (error) {
            console.error(error);
            showToast('Не удалось добавить продукт');
        } finally {
            if (addBtn.classList.contains('meal-search-add-btn--pending')) {
                setMealSearchAddButtonIdle(addBtn, { animateRestore: true });
            }
            addBtn.disabled = false;
        }
    };

    header.append(info, addBtn);
    contentHeader.append(header);
    item.append(contentHeader);

    return item;
}

function getScaledRecipeValues(recipe, servings) {
    const baseServings = Math.max(0.1, Number(recipe.servings || 1));
    const currentServings = Math.max(0.1, Number(servings || baseServings));
    const factor = currentServings / baseServings;

    const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];

    const totals = ingredients.reduce((acc, item) => {
        acc.protein += Number(item.protein || 0) * factor;
        acc.fat += Number(item.fat || 0) * factor;
        acc.carbs += Number(item.carbs || 0) * factor;
        acc.calories += Number(item.calories || 0) * factor;
        return acc;
    }, {
        protein: 0,
        fat: 0,
        carbs: 0,
        calories: 0
    });

    return {
        servings: currentServings,
        protein: totals.protein,
        fat: totals.fat,
        carbs: totals.carbs,
        calories: totals.calories
    };
}

function buildRecipeIngredientFromFood(food, foodId, selectedAmount, existing = null) {
    const scaled = calcFoodMacrosByAmount(food, selectedAmount);
    return {
        ...(existing || {}),
        id: existing?.id || crypto.randomUUID(),
        foodId,
        name: food.name || '',
        description: food.description || '',
        amount: `${selectedAmount} ${food.baseUnit || 'г'}`,
        selectedAmount,
        baseAmount: Number(food.baseAmount || 100) || 100,
        baseUnit: food.baseUnit || 'г',
        protein: Number(scaled.protein || 0),
        fat: Number(scaled.fat || 0),
        carbs: Number(scaled.carbs || 0),
        calories: Number(scaled.calories || 0)
    };
}

function addFoodToRecipeDraft(food, selectedAmount, editIndex = null) {
    const draft = getRecipeDraft();
    if (!Array.isArray(draft.ingredients)) {
        draft.ingredients = [];
    }

    const foodId = String(food?.id || state.recipeSelectedFoodId || state.currentFoodId || '').trim();
    const safeAmount = Number(selectedAmount || food?.defaultAmount || food?.baseAmount || 100) || 100;
    const existingIndex = Number.isInteger(editIndex) ? editIndex : -1;

    if (existingIndex >= 0 && existingIndex < draft.ingredients.length) {
        draft.ingredients[existingIndex] = buildRecipeIngredientFromFood(
            food,
            foodId,
            safeAmount,
            draft.ingredients[existingIndex]
        );
        notifyRecipeDraftIngredientsChanged();
        return draft.ingredients[existingIndex];
    }

    const item = buildRecipeIngredientFromFood(food, foodId, safeAmount);
    draft.ingredients.push(item);
    notifyRecipeDraftIngredientsChanged();
    return item;
}

function notifyRecipeDraftIngredientsChanged() {
    window.dispatchEvent(new CustomEvent('recipeDraftIngredientsChanged'));
}

function createRecipeSearchSwipeItem(recipe, onDeleted = null) {
    const item = createElement('div', 'food-item meal-search-item');
    item.dataset.recipeId = recipe.id;
    attachMealPressedClassEffect(item, 'meal-surface-pressed', {
        activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
        moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX
    });

    const contentHeader = createElement('div', 'food-info-header-content');
    const foodHeader = createElement('div', 'food-info-header');

    const info = createElement('div', 'food-info meal-search-item-info');

    const _displayServings = Number(recipe.defaultServings || recipe.servings || 1);
    const scaled = getScaledRecipeValues(recipe, _displayServings);

    info.innerHTML = `
        <div class="meal-search-item-name">${escapeMealHtml(recipe.title || 'Без названия')}</div>
        ${recipe.description?.trim() ? `<div class="meal-search-item-desc">${escapeMealHtml(recipe.description)}</div>` : ''}
        <div class="meal-search-item-macros"><span class="meal-search-item-weight">${_displayServings} порц.</span>Б ${formatMacro(scaled.protein, 1)} · Ж ${formatMacro(scaled.fat, 1)} · У ${formatMacro(scaled.carbs, 1)} · ${Math.round(scaled.calories)} ккал</div>
    `;

    info.style.cursor = 'pointer';

    const openRecipeDetails = () => {
        saveMealPageScroll();
        mealScrollRestorePending = true;

        state.mealSearchReturnTab = state.mealSearchTab || 'all';

        state.currentRecipeId = recipe.id;
        state.recipeDetailsPrefill = { ...recipe, id: recipe.id };
        state.recipeDetailsSource = 'search';
        state.mealView = 'recipeDetails';
        renderMealPage();
    };

    info.onclick = (e) => {
        e.stopPropagation();
        scheduleMealPressedNavigation(openRecipeDetails);
    };

    const addBtn = createElement('button', 'food-add-btn meal-search-add-btn');
    addBtn.type = 'button';
    setMealSearchAddButtonIdle(addBtn);

    addBtn.onclick = async (e) => {
        e.stopPropagation();

        if (addBtn.disabled) return;
        setMealSearchAddButtonPending(addBtn);
        try {
            const saved = await addRecipeToCurrentMeal(
                recipe,
                Number(recipe.defaultServings || recipe.servings || 1)
            );
            if (!saved) return;
            showToast('Рецепт добавлен в прием');
            await showMealSearchAddButtonConfirm(addBtn);
            const promotedInHistory = promoteMealHistorySearchItem(item);
            if (!promotedInHistory && typeof onDeleted === 'function') {
                void onDeleted();
            }
        } catch (error) {
            console.error(error);
            showToast('Не удалось добавить рецепт');
        } finally {
            if (addBtn.classList.contains('meal-search-add-btn--pending')) {
                setMealSearchAddButtonIdle(addBtn, { animateRestore: true });
            }
            addBtn.disabled = false;
        }
    };

    foodHeader.append(info, addBtn);
    contentHeader.append(foodHeader);
    item.append(contentHeader);

    return item;
}

function createMealFoodSwipeItem({ item, index, mealId, food }) {
    const swipeWrap = createElement('div', 'food-swipe food-swipe--meal-item');
    swipeWrap.dataset.mealId = mealId;
    swipeWrap.dataset.itemIndex = String(index);
    swipeWrap.dataset.itemId = String(item?.id || '');
    swipeWrap.dataset.foodId = String(item?.foodId || '');
    swipeWrap.dataset.recipeId = String(item?.recipeId || '');

    const row = createElement('div', 'meal-food-item');
    attachMealPressedClassEffect(row, 'meal-food-item-pressed', {
        activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
        moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX,
        skipPressStart: isMealFoodSwipePressSuppressed
    });

    const content = createElement('div', 'food-info-header-content');
    const header = createElement('div', 'food-info-header');
    const text = createElement('div', 'meal-food-text');

    let cal, p, f, c, displayAmount;

    if (item.isRecipe && Number(item.grams) === 0) {
        cal = Number(item.calories || 0);
        p = Number(item.protein || 0);
        f = Number(item.fat || 0);
        c = Number(item.carbs || 0);
        displayAmount = formatMacro(item.servings || 1, 1);
    } else {
        const amount = Number(item.grams);
        const baseAmount = Number(food.baseAmount);
        const factor = Number.isFinite(amount) && amount >= 0 && Number.isFinite(baseAmount) && baseAmount > 0
            ? amount / baseAmount
            : 0;
        cal = (Number(food.calories) || 0) * factor;
        p = (Number(food.protein) || 0) * factor;
        f = (Number(food.fat) || 0) * factor;
        c = (Number(food.carbs) || 0) * factor;
        displayAmount = formatMacro(item.grams, 1);
    }

    const weightLabel = item.isQuickAdded && item.hideWeightDisplay
        ? '-'
        : `${displayAmount} ${food.baseUnit || 'г'}`;

    text.style.cursor = 'pointer';
    text.innerHTML = `
        <div class="meal-food-top">
            <span>${escapeMealHtml(food.name)}</span>

        </div>
        <div class="meal-food-grams">
            <span class="meal-food-grams-amount">${escapeMealHtml(weightLabel)}</span>
            <span class="meal-food-grams-kcal"><span></span> ${Math.round(cal)}</span>
        </div>
        <div class="meal-food-macros">
            <div><span>б-</span> ${formatMacro(p, 1)},</div>
            <div><span>ж-</span> ${formatMacro(f, 1)},</div>
            <div><span>у-</span> ${formatMacro(c, 1)}</div>
        </div>
    `;
    const syncReviews = getMealSyncReviewsForItem(item, index, mealId, food);
    const syncWarning = createMealSyncReviewWarning(syncReviews);
    if (syncWarning) {
        text.querySelector('.meal-food-top')?.append(syncWarning);
    }

    const openArrow = createElement('div', 'meal-food-open-arrow');
    openArrow.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Arrow-drop-right-line SVG Icon</title><path fill="currentColor" d="M12.172 12L9.343 9.173l1.415-1.414L15 12l-4.242 4.242l-1.415-1.414z"/></svg>
    `;

    text.onclick = (e) => {
        e.stopPropagation();

        scheduleMealPressedNavigation(() => {
            saveMealPageScroll();
            mealScrollRestorePending = true;

            if (item.isRecipe && item.recipeId) {
                state.currentRecipeId = item.recipeId;
                state.recipeServingsDraft = item.servings || item.grams || 1;
                state.recipeDetailsSource = 'meal';
                state.currentMealItemIndex = index;
                state.currentMealDetailsId = mealId;
                state.recipeMealSnapshot = item;
                state.mealView = 'recipeDetails';
            } else {
                state.currentFoodId = item.foodId;
                state.foodDetailsSource = 'meal';
                state.currentMealItemIndex = index;
                state.currentMealDetailsId = mealId;
                state.currentMealItemId = String(item?.id || '');
                state.currentMealFoodSnapshot = {
                    mealId,
                    item: { ...item }
                };
                state.mealView = 'foodDetails';
            }

            renderMealPage();
        });
    };

    const deleteSlot = createElement('div', 'food-swipe-delete-slot');
    const deleteBtn = createElement('button', 'action-btn action-delete');
    deleteBtn.type = 'button';
    attachMealPressedClassEffect(deleteBtn, 'meal-action-delete-pressed');
    deleteBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
                <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
                <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
            </svg>
        `;
    deleteBtn.onclick = async (e) => {
        e.stopPropagation();

        openConfirmModal(`Удалить продукт «${food.name}»?`, async () => {
            const cycleRef = getCycleDocRef();
            if (!cycleRef) return;

            const mealRef = doc(cycleRef, 'meals', state.selectedDate);
            const mealItems = Array.isArray(state.mealsData?.[mealId])
                ? [...state.mealsData[mealId]]
                : [];

            mealItems.splice(index, 1);

            await saveSelectedMealItems(mealId, mealItems);
        });
    };
    deleteSlot.append(deleteBtn);

    const actionsStrip = createElement('div', 'food-swipe-meal-actions');

    const mealPlanUnplannedIconHtml = `<span class="action-plan-text" role="img" aria-label="Запланировать"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><title>Round-more-time SVG Icon</title><path fill="currentColor" d="M10.75 8c-.41 0-.75.34-.75.75v4.69c0 .35.18.67.47.85l3.64 2.24a.713.713 0 1 0 .74-1.22L11.5 13.3V8.75c0-.41-.34-.75-.75-.75"/><path fill="currentColor" d="M17.92 12A6.957 6.957 0 0 1 11 20c-3.9 0-7-3.1-7-7s3.1-7 7-7c.7 0 1.37.1 2 .29V4.23c-.64-.15-1.31-.23-2-.23c-5 0-9 4-9 9s4 9 9 9a8.963 8.963 0 0 0 8.94-10z"/><path fill="currentColor" d="M22 5h-2V3c0-.55-.45-1-1-1s-1 .45-1 1v2h-2c-.55 0-1 .45-1 1s.45 1 1 1h2v2c0 .55.45 1 1 1s1-.45 1-1V7h2c.55 0 1-.45 1-1s-.45-1-1-1"/></svg></span>`;

    const mealPlanPlannedIconHtml = `<span class="action-plan-text" role="img" aria-label="Съедено"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><title>Round-more-time-check SVG Icon</title><path fill="currentColor" d="M10.75 8c-.41 0-.75.34-.75.75v4.69c0 .35.18.67.47.85l3.64 2.24a.713.713 0 1 0 .74-1.22L11.5 13.3V8.75c0-.41-.34-.75-.75-.75"/><path fill="currentColor" d="M17.92 12A6.957 6.957 0 0 1 11 20c-3.9 0-7-3.1-7-7s3.1-7 7-7c.7 0 1.37.1 2 .29V4.23c-.64-.15-1.31-.23-2-.23c-5 0-9 4-9 9s4 9 9 9a8.963 8.963 0 0 0 8.94-10z"/><path fill="currentColor" d="M17.3 9.8a1 1 0 0 1-.7-.29L15 7.91a1 1 0 1 1 1.41-1.41l.89.89l2.69-2.69A1 1 0 1 1 21.41 6l-3.4 3.4a1 1 0 0 1-.71.4"/></svg></span>`;

    const planSlot = createElement('div', 'food-swipe-plan-slot');
    const planBtn = createElement('button', 'action-btn action-plan');
    planBtn.type = 'button';
    attachMealPressedClassEffect(planBtn, 'meal-action-plan-pressed');
    let isPlanned = item.planned === true;

    const planOverlay = createElement('div', 'food-planned-overlay');
    planOverlay.textContent = 'Запланировано';

    planBtn.onclick = async (e) => {
        e.stopPropagation();

        const cycleRef = getCycleDocRef();
        if (!cycleRef) {
            showToast('Не выбран цикл — нельзя сохранить приём');
            return;
        }

        const nextPlanned = !isPlanned;

        try {
            planBtn.disabled = true;

            const mealRef = doc(cycleRef, 'meals', state.selectedDate);
            const mealItems = Array.isArray(state.mealsData?.[mealId])
                ? [...state.mealsData[mealId]]
                : [];

            if (!mealItems[index]) return;

            mealItems[index] = {
                ...mealItems[index],
                planned: nextPlanned
            };

            await saveSelectedMealItems(mealId, mealItems);

            isPlanned = nextPlanned;

            if (nextPlanned) {
                header.classList.add('food-header--planned');
                if (!planOverlay.parentNode) header.append(planOverlay);
                planSlot.classList.add('food-swipe-plan-slot--planned');
                planBtn.innerHTML = mealPlanPlannedIconHtml;
            } else {
                header.classList.remove('food-header--planned');
                planOverlay.remove();
                planSlot.classList.remove('food-swipe-plan-slot--planned');
                planBtn.innerHTML = mealPlanUnplannedIconHtml;

            }

            closeSwipeRowVisual(swipeWrap);
        } catch (err) {
            console.error(err);
            showToast('Не удалось сохранить');
        } finally {
            planBtn.disabled = false;
        }
    };
    planSlot.append(planBtn);

    header.append(text, openArrow);

    if (isPlanned) {
        header.append(planOverlay);
        planSlot.classList.add('food-swipe-plan-slot--planned');
        planBtn.innerHTML = mealPlanPlannedIconHtml;
    } else {
        planBtn.innerHTML = mealPlanUnplannedIconHtml;
    }
    actionsStrip.append(planSlot, deleteSlot);
    content.append(header, actionsStrip);
    row.append(content);
    swipeWrap.append(row);

    return swipeWrap;
}

function createMealPhotoSwipeItem({ item, index, mealId }) {
    const swipeWrap = createElement('div', 'food-swipe food-swipe--meal-item food-swipe--meal-photo-item');
    swipeWrap.dataset.mealId = mealId;
    swipeWrap.dataset.itemIndex = String(index);

    const row = createElement('div', 'meal-food-item');
    attachMealPressedClassEffect(row, 'meal-food-item-pressed', {
        activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
        moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX,
        skipPressStart: isMealFoodSwipePressSuppressed
    });
    const content = createElement('div', 'food-info-header-content');
    const header = createElement('div', 'food-info-header');

    const text = createElement('div', 'meal-food-text meal-food-text--photo');
    text.style.cursor = 'pointer';
    const preview = createElement('img', 'meal-photo-thumb');
    applyOfflineMediaSource(preview, item.photoUrl, 'photo');
    preview.alt = item.name || 'Фото продукта';

    const meta = createElement('div', 'meal-photo-meta');
    const title = createElement('div', 'meal-food-photo-title', item.name || 'Фото продукта');
    const subtitle = createElement('div', 'meal-food-photo-subtitle', 'Открыть фото');
    meta.append(title, subtitle);
    text.append(preview, meta);

    const openArrow = createElement('div', 'meal-food-open-arrow meal-food-open-arrow--photo');
    openArrow.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Arrow-drop-right-line SVG Icon</title><path fill="currentColor" d="M12.172 12L9.343 9.173l1.415-1.414L15 12l-4.242 4.242l-1.415-1.414z"></path></svg>
    `;

    const openPhoto = (e) => {
        e.stopPropagation();
        openMediaFullScreen(item.photoUrl, 'photo');
    };

    text.onclick = openPhoto;
    preview.onclick = openPhoto;
    openArrow.onclick = openPhoto;

    const mealPlanUnplannedIconHtml = `<span class="action-plan-text" role="img" aria-label="Запланировать"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><title>Round-more-time SVG Icon</title><path fill="currentColor" d="M10.75 8c-.41 0-.75.34-.75.75v4.69c0 .35.18.67.47.85l3.64 2.24a.713.713 0 1 0 .74-1.22L11.5 13.3V8.75c0-.41-.34-.75-.75-.75"/><path fill="currentColor" d="M17.92 12A6.957 6.957 0 0 1 11 20c-3.9 0-7-3.1-7-7s3.1-7 7-7c.7 0 1.37.1 2 .29V4.23c-.64-.15-1.31-.23-2-.23c-5 0-9 4-9 9s4 9 9 9a8.963 8.963 0 0 0 8.94-10z"/><path fill="currentColor" d="M22 5h-2V3c0-.55-.45-1-1-1s-1 .45-1 1v2h-2c-.55 0-1 .45-1 1s.45 1 1 1h2v2c0 .55.45 1 1 1s1-.45 1-1V7h2c.55 0 1-.45 1-1s-.45-1-1-1"/></svg></span>`;
    const mealPlanPlannedIconHtml = `<span class="action-plan-text" role="img" aria-label="Съедено"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><title>Round-more-time-check SVG Icon</title><path fill="currentColor" d="M10.75 8c-.41 0-.75.34-.75.75v4.69c0 .35.18.67.47.85l3.64 2.24a.713.713 0 1 0 .74-1.22L11.5 13.3V8.75c0-.41-.34-.75-.75-.75"/><path fill="currentColor" d="M17.92 12A6.957 6.957 0 0 1 11 20c-3.9 0-7-3.1-7-7s3.1-7 7-7c.7 0 1.37.1 2 .29V4.23c-.64-.15-1.31-.23-2-.23c-5 0-9 4-9 9s4 9 9 9a8.963 8.963 0 0 0 8.94-10z"/><path fill="currentColor" d="M17.3 9.8a1 1 0 0 1-.7-.29L15 7.91a1 1 0 1 1 1.41-1.41l.89.89l2.69-2.69A1 1 0 1 1 21.41 6l-3.4 3.4a1 1 0 0 1-.71.4"/></svg></span>`;
    const planSlot = createElement('div', 'food-swipe-plan-slot');
    const planBtn = createElement('button', 'action-btn action-plan');
    planBtn.type = 'button';
    attachMealPressedClassEffect(planBtn, 'meal-action-plan-pressed');
    let isPlanned = item.planned === true;

    const planOverlay = createElement('div', 'food-planned-overlay');
    planOverlay.textContent = 'Запланировано';

    planBtn.onclick = async (e) => {
        e.stopPropagation();

        const cycleRef = getCycleDocRef();
        if (!cycleRef) {
            showToast('Не выбран цикл — нельзя сохранить прием');
            return;
        }

        const nextPlanned = !isPlanned;

        try {
            planBtn.disabled = true;

            const mealRef = doc(cycleRef, 'meals', state.selectedDate);
            const mealItems = Array.isArray(state.mealsData?.[mealId])
                ? [...state.mealsData[mealId]]
                : [];

            if (!mealItems[index]) return;

            mealItems[index] = {
                ...mealItems[index],
                planned: nextPlanned
            };

            await saveSelectedMealItems(mealId, mealItems);

            isPlanned = nextPlanned;

            if (nextPlanned) {
                header.classList.add('food-header--planned');
                if (!planOverlay.parentNode) header.append(planOverlay);
                planSlot.classList.add('food-swipe-plan-slot--planned');
                planBtn.innerHTML = mealPlanPlannedIconHtml;
            } else {
                header.classList.remove('food-header--planned');
                planOverlay.remove();
                planSlot.classList.remove('food-swipe-plan-slot--planned');
                planBtn.innerHTML = mealPlanUnplannedIconHtml;
            }

            closeSwipeRowVisual(swipeWrap);
        } catch (error) {
            console.error(error);
            showToast('Не удалось сохранить');
        } finally {
            planBtn.disabled = false;
        }
    };
    planSlot.append(planBtn);

    const deleteSlot = createElement('div', 'food-swipe-delete-slot');
    const deleteBtn = createElement('button', 'action-btn action-delete');
    deleteBtn.type = 'button';
    attachMealPressedClassEffect(deleteBtn, 'meal-action-delete-pressed');
    deleteBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
            <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
            <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path>
        </svg>
    `;
    deleteBtn.onclick = (e) => {
        e.stopPropagation();
        openConfirmModal('Удалить фото из приема?', async () => {
            const removed = await removeFoodFromMeal(mealId, index);
            if (!removed) return;
            renderMealsFromData(state.mealsData || {});
        });
    };
    deleteSlot.append(deleteBtn);

    const actionsStrip = createElement('div', 'food-swipe-meal-actions');
    actionsStrip.append(planSlot, deleteSlot);

    header.append(text, openArrow);

    if (isPlanned) {
        header.classList.add('food-header--planned');
        header.append(planOverlay);
        planSlot.classList.add('food-swipe-plan-slot--planned');
        planBtn.innerHTML = mealPlanPlannedIconHtml;
    } else {
        planBtn.innerHTML = mealPlanUnplannedIconHtml;
    }

    content.append(header, actionsStrip);
    row.append(content);
    swipeWrap.append(row);

    return swipeWrap;
}

function createRecipeFoodSearchSwipeItem(food, onDeleted = null) {
    const item = createElement('div', 'food-item meal-search-item');
    item.dataset.foodId = food.id;
    attachMealPressedClassEffect(item, 'meal-surface-pressed', {
        activationDelayMs: MEAL_CARD_PRESS_DELAY_MS,
        moveCancelPx: MEAL_SWIPE_PRESS_MOVE_CANCEL_PX
    });

    const contentHeader = createElement('div', 'food-info-header-content');
    const foodHeader = createElement('div', 'food-info-header');

    const info = createElement('div', 'food-info meal-search-item-info');
    const actualAmt = Number(food.defaultAmount || food.baseAmount || 100);
    const scaledPreview = calcFoodMacrosByAmount(food, actualAmt);
    const unit = food.baseUnit || 'г';
    info.innerHTML = `
        ${buildMealSearchFoodNameMarkup(food.name, isFoodLinkedToGlobalCatalog(food), food.barcode)}
        ${food.description?.trim() ? `<div class="meal-search-item-desc">${escapeMealHtml(food.description)}</div>` : ''}
        <div class="meal-search-item-macros"><span class="meal-search-item-weight">${actualAmt}${escapeMealHtml(unit)}</span>Б ${formatMacro(scaledPreview.protein, 1)} · Ж ${formatMacro(scaledPreview.fat, 1)} · У ${formatMacro(scaledPreview.carbs, 1)} · ${Math.round(scaledPreview.calories)} ккал</div>
    `;

    info.style.cursor = 'pointer';

    const openPreview = () => {
        saveMealPageScroll();
        mealScrollRestorePending = true;

        state.recipeIngredientEditIndex = null;
        state.recipeSelectedFoodId = food.id;
        state.recipeFoodPreviewBackTarget = 'recipeFoodSearch';
        state.mealView = 'recipeFoodPreview';
        renderMealPage();
    };

    info.onclick = (e) => {
        e.stopPropagation();
        scheduleMealPressedNavigation(openPreview);
    };
    item.onclick = () => scheduleMealPressedNavigation(openPreview);

    const addBtn = createElement('button', 'food-add-btn meal-search-add-btn');
    addBtn.type = 'button';
    setMealSearchAddButtonIdle(addBtn);

    addBtn.onclick = async (e) => {
        e.stopPropagation();
        if (addBtn.disabled) return;

        try {
            addBtn.disabled = true;
            addFoodToRecipeDraft({ id: food.id, ...food }, actualAmt, null);
            showToast('Добавлено в рецепт');
            await showMealSearchAddButtonConfirm(addBtn);
        } finally {
            addBtn.disabled = false;
        }
    };

    foodHeader.append(info, addBtn);
    contentHeader.append(foodHeader);
    item.append(contentHeader);

    return item;
}
function renderRecipeFoodSearchList(container, foods, onDeleted = null) {
    container.innerHTML = '';

    if (!foods.length) {
        const empty = createElement('div', 'meal-search-empty', 'Ничего не найдено');
        container.append(empty);
        return;
    }

    foods.forEach(food => {
        container.append(createRecipeFoodSearchSwipeItem(food, onDeleted));
    });
}

function renderFoodList(container, foods, onDeleted = null) {
    container.innerHTML = '';

    if (!foods.length) {
        const empty = createElement('div', 'meal-search-empty', 'Ничего не найдено');
        container.append(empty);
        return;
    }

    foods.forEach(food => {
        container.append(createFoodSearchSwipeItem(food, onDeleted));
    });
}

function renderRecipeList(container, recipes, onDeleted = null) {
    container.innerHTML = '';

    if (!recipes.length) {
        const empty = createElement('div', 'meal-search-empty', 'Рецептов пока нет');
        container.append(empty);
        return;
    }

    recipes.forEach(recipe => {
        container.append(createRecipeSearchSwipeItem(recipe, onDeleted));
    });
}


function renderMixedFoodAndRecipes(container, foods, recipes, onDeleted = null) {
    container.innerHTML = '';

    if ((!foods || !foods.length) && (!recipes || !recipes.length)) {
        const empty = createElement('div', 'meal-search-empty', 'Ничего не найдено');
        container.append(empty);
        return;
    }

    const mixed = [
        ...(foods || []).map(item => ({ ...item, entityType: 'food' })),
        ...(recipes || []).map(item => ({ ...item, entityType: 'recipe' }))
    ];

    mixed.sort((a, b) => Number(b.lastUsedAt || 0) - Number(a.lastUsedAt || 0));

    mixed.forEach(item => {
        if (item.entityType === 'food') {
            container.append(createFoodSearchSwipeItem(item, onDeleted));
        } else {
            container.append(createRecipeSearchSwipeItem(item, onDeleted));
        }
    });

    setTimeout(() => {
        initMealSwipe();
    }, 0);
}

function renderFoodListAppend(container, foods, onDeleted = null) {
    foods.forEach(food => {
        container.append(createFoodSearchSwipeItem(food, onDeleted));
    });

    setTimeout(() => {
        initMealSwipe();
    }, 0);
}

function renderRecipeListAppend(container, recipes, onDeleted = null) {
    recipes.forEach(recipe => {
        container.append(createRecipeSearchSwipeItem(recipe, onDeleted));
    });

    setTimeout(() => {
        initMealSwipe();
    }, 0);
}



async function addFood(food, opts = {}) {
    const skipGlobalMirror = Boolean(opts.skipGlobalMirror);
    const skipBarcodeDuplicateCheck = Boolean(opts.skipBarcodeDuplicateCheck);
    const backgroundGlobalMirror = opts.backgroundGlobalMirror !== false;
    const libCol = getMealLibraryFoodsCollection();
    if (!libCol) {
        showToast('Не выбран контекст для сохранения продукта');
        return null;
    }
    const barcode = normalizeMealBarcode(food?.barcode);

    if (barcode && !skipGlobalMirror && !skipBarcodeDuplicateCheck) {
        const duplicate = await findGlobalFoodByBarcode(barcode);
        if (duplicate) {
            const error = new Error('meal_barcode_duplicate');
            error.code = 'meal/barcode-duplicate';
            error.existing = duplicate;
            throw error;
        }
    }

    const payload = {
        ...food,
        ...(barcode ? { barcode } : {}),
        nameLower: normalizeSearchText(food?.name),
        searchTokens: buildMealSearchTokens([
            food?.name,
            food?.description,
            food?.brand,
            barcode
        ].filter(Boolean).join(' ')),
        searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
        createdAt: Date.now(),
        usageCount: Number.isFinite(Number(food?.usageCount))
            ? Number(food.usageCount)
            : 0,
        lastUsedAt: Number.isFinite(Number(food?.lastUsedAt))
            ? Number(food.lastUsedAt)
            : 0,
        libraryOwnerUid: String(getCurrentAuthUid() || ''),
        libraryContextKey: getMealLibraryContextKey()
    };

    const docRef = await createMealLibraryFood(libCol, payload);

    if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()) {
        foodsMapCache[docRef.id] = payload;
    }

    if (barcode && !skipGlobalMirror) {
        const publishPromise = publishBarcodeFoodToGlobalCatalog(docRef.id, payload)
            .then((globalId) => {
                payload.sharedGlobalCatalogId = globalId;
                payload.sharedGlobalSharedAt = Date.now();
                payload.sharedGlobalCreatedByUid = getCurrentAuthUid();
                return globalId;
            })
            .catch((error) => {
                console.warn('barcode global catalog publish failed', error?.code || error);
                if (error?.code === 'meal/barcode-duplicate') {
                    showToast('Продукт сохранен, но такой штрихкод уже есть в общей базе');
                    return;
                }
                showToast('Продукт сохранен локально. Не удалось добавить в общую базу.');
            });

        if (backgroundGlobalMirror) {
            void publishPromise;
        } else {
            await publishPromise;
        }
    }

    return docRef.id;
}


async function updateFoodDefaultAmount(foodId, defaultAmount) {
    const foodRef = await getFoodDocumentRef(foodId);
    if (!foodRef) return;

    const patch = { defaultAmount: Number(defaultAmount || 0) };
    const cachedFood = foodsMapCache
        && foodsMapLibraryKey === getMealLibraryContextKey()
        && foodsMapCache[foodId]
        ? foodsMapCache[foodId]
        : null;
    const previousDefaultAmount = cachedFood?.defaultAmount;
    if (cachedFood) {
        cachedFood.defaultAmount = patch.defaultAmount;
    }

    foodsPreviewCache = null;
    foodsPreviewCacheKey = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;

    try {
        await updateMealLibraryFood(foodRef, patch);
    } catch (error) {
        if (cachedFood?.defaultAmount === patch.defaultAmount) {
            if (previousDefaultAmount === undefined) {
                delete cachedFood.defaultAmount;
            } else {
                cachedFood.defaultAmount = previousDefaultAmount;
            }
        }
        throw error;
    }
    void syncSharedFoodToGlobalCatalogIfNeeded(foodId, patch);
}

function patchSearchCardSubtitle(foodId) {
    if (!mealOverlayEl) return;
    const food = getCurrentMealLibraryCachedFood(foodId);
    if (!food) return;
    const amt = Number(food.defaultAmount || food.baseAmount || 100);
    const unit = food.baseUnit || 'г';
    const m = calcFoodMacrosByAmount(food, amt);
    const cards = mealOverlayEl.querySelectorAll(`.meal-search-item[data-food-id="${foodId}"]`);
    cards.forEach(card => {
        const macrosEl = card.querySelector('.meal-search-item-macros');
        if (macrosEl) macrosEl.innerHTML = `<span class="meal-search-item-weight">${amt}${escapeMealHtml(unit)}</span>Б ${formatMacro(m.protein, 1)} · Ж ${formatMacro(m.fat, 1)} · У ${formatMacro(m.carbs, 1)} · ${Math.round(m.calories)} ккал`;
    });
}

function patchRecipeSearchCard(recipeId) {
    if (!mealOverlayEl) return;
    const cached = recipesCache?.find(r => r && r.id === recipeId);
    if (!cached) return;
    const ds = Number(cached.defaultServings || cached.servings || 1);
    const sc = getScaledRecipeValues(cached, ds);
    mealOverlayEl.querySelectorAll(`.meal-search-item[data-recipe-id="${recipeId}"]`).forEach(card => {
        const macrosEl = card.querySelector('.meal-search-item-macros');
        if (macrosEl) macrosEl.innerHTML = `<span class="meal-search-item-weight">${ds} порц.</span>Б ${formatMacro(sc.protein, 1)} · Ж ${formatMacro(sc.fat, 1)} · У ${formatMacro(sc.carbs, 1)} · ${Math.round(sc.calories)} ккал`;
    });
}

function removeFoodCardFromSearchDOM(foodId) {
    if (!mealOverlayEl) return;
    mealOverlayEl.querySelectorAll(`.meal-search-item[data-food-id="${foodId}"]`).forEach(card => {
        card.style.transition = 'opacity .25s ease, max-height .3s ease';
        card.style.opacity = '0';
        card.style.maxHeight = card.offsetHeight + 'px';
        card.style.overflow = 'hidden';
        setTimeout(() => card.remove(), 300);
    });
}

function removeRecipeCardFromSearchDOM(recipeId) {
    if (!mealOverlayEl) return;
    mealOverlayEl.querySelectorAll(`.meal-search-item[data-recipe-id="${recipeId}"]`).forEach(card => {
        card.style.transition = 'opacity .25s ease, max-height .3s ease';
        card.style.opacity = '0';
        card.style.maxHeight = card.offsetHeight + 'px';
        card.style.overflow = 'hidden';
        setTimeout(() => card.remove(), 300);
    });
}

function prependFoodCardToSearchDOM(food) {
    if (!mealOverlayEl || !food) return;
    const searchScreen = mealOverlayEl.querySelector('.meal-search-screen') || mealOverlayEl;
    const panels = searchScreen.querySelectorAll('.meal-search-tab-panel');
    panels.forEach(panel => {
        const tab = panel.dataset.tab;
        if (tab !== 'products') return;
        const list = panel.querySelector('.meal-search-list');
        if (!list) return;
        const card = createFoodSearchSwipeItem(food, null);
        card.style.opacity = '0';
        card.style.transition = 'opacity .3s ease';
        list.prepend(card);
        requestAnimationFrame(() => { card.style.opacity = '1'; });
    });
    setTimeout(() => initMealSwipe(), 0);
}

function prependFoodCardToRecipeFoodSearchDOM(food) {
    if (!mealOverlayEl || !food) return;
    const screen = mealOverlayEl.querySelector('.recipe-food-search-screen');
    const list = screen?.querySelector('.recipe-food-search-list');
    if (!list) return;

    const card = createRecipeFoodSearchSwipeItem(food, null);
    card.style.opacity = '0';
    card.style.transition = 'opacity .3s ease';
    list.prepend(card);
    requestAnimationFrame(() => { card.style.opacity = '1'; });
    setTimeout(() => initMealSwipe(), 0);
}

function prependRecipeCardToSearchDOM(recipe) {
    if (!mealOverlayEl || !recipe) return;
    const searchScreen = mealOverlayEl.querySelector('.meal-search-screen') || mealOverlayEl;
    const panels = searchScreen.querySelectorAll('.meal-search-tab-panel');
    panels.forEach(panel => {
        const tab = panel.dataset.tab;
        if (tab !== 'recipes') return;
        const list = panel.querySelector('.meal-search-list');
        if (!list) return;
        const card = createRecipeSearchSwipeItem(recipe, null);
        card.style.opacity = '0';
        card.style.transition = 'opacity .3s ease';
        list.prepend(card);
        requestAnimationFrame(() => { card.style.opacity = '1'; });
    });
    setTimeout(() => initMealSwipe(), 0);
}

async function addFoodToMeal(foodOrId, options = {}) {
    const target = options.target || captureMealWriteTarget();
    const directFood = foodOrId && typeof foodOrId === 'object' ? foodOrId : null;
    const foodId = String(directFood?.id || foodOrId || '').trim();
    let food = directFood;

    if (!food) {
        if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey() && foodsMapCache[foodId]) {
            food = foodsMapCache[foodId];
        } else {
            const foodsMap = await getFoodsMap();
            food = foodsMap[foodId];
        }
    }

    if (!food) {
        showToast('Продукт не найден');
        return false;
    }

    if (!(await waitForMealWriteAccess())) return false;
    const saved = await appendItemToSelectedMeal(buildMealFoodItemSnapshot(food, {
        foodId
    }), target.mealId, {
        target,
        delayMs: 260,
        deferActionHistory: true,
        errorMessage: 'Не удалось сохранить продукт в приёме'
    });
    if (saved) recordMealLibraryFoodUsage(foodId, food);
    return saved;
}

async function deleteFood(foodId) {
    const id = String(foodId || '').trim();
    const libCol = getMealLibraryFoodsCollection();
    const foodRef = libCol && id
        ? doc(libCol, id)
        : await getFoodDocumentRef(id);
    if (!foodRef) return;

    await deleteMealLibraryFood(foodRef);

    if (foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()) {
        delete foodsMapCache[id];
    }

    foodsPreviewCache = null;
    foodsPreviewCacheKey = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;
}

async function deleteRecipe(recipeId) {
    const recipeRef = await getRecipeDocumentRef(recipeId);
    if (!recipeRef) return;

    await deleteMealLibraryRecipe(recipeRef);

    if (recipesCache && recipesCacheLibraryKey === getMealLibraryContextKey()) {
        recipesCache = recipesCache.filter(r => r && r.id !== recipeId);
    }

    recipesPreviewCache = null;
    recipesPreviewCacheKey = null;
    historyPreviewCache = null;
    historyPreviewCacheKey = null;
}

// =================================================================
// 📡 ПОДПИСКА
// =================================================================
async function subscribeMeals() {
    const selectedDateAtSubscribe = state.selectedDate;
    const cycleRef = getCycleDocRef();
    if (!cycleRef) return;

    const mealRef = doc(cycleRef, 'meals', selectedDateAtSubscribe);
    const cycleIdAtSubscribe = String(cycleRef.id || state.selectedCycleId || '').trim();
    const pendingLocalSnapshot = readMealDaySnapshotCache(
        selectedDateAtSubscribe,
        cycleIdAtSubscribe
    );
    if (pendingLocalSnapshot.hit && pendingLocalSnapshot.pendingWrite) {
        rememberOptimisticMealSnapshot(mealRef.path, pendingLocalSnapshot.data || {});
    }

    resetMealsListener();

    const applySubscribedSnapshot = async (incomingData) => {
        if (selectedDateAtSubscribe !== state.selectedDate) return;

        const optimistic = resolveIncomingMealSnapshot(mealRef.path, incomingData);
        const projected = await projectPendingDurableDocumentSnapshot(
            mealRef.path,
            optimistic.data || {},
            {
                ownerUid: getCurrentAuthUid(),
                exists: true
            }
        );
        if (selectedDateAtSubscribe !== state.selectedDate) return;
        const resolved = {
            data: projected.exists ? projected.data || {} : {},
            pending: optimistic.pending || projected.pendingCount > 0,
            acknowledged: optimistic.acknowledged && projected.pendingCount === 0
        };
        const data = normalizeMealsDataForMealUi(resolved.data, {
            preserveEmptyMealIds: getExtraMealKeysFromData(state.mealsData || {})
        });
        const keepExistingRender = (
            mealsDataLoadedDate === selectedDateAtSubscribe
            && (resolved.pending || resolved.acknowledged)
            && areMealSnapshotsEqual(state.mealsData || {}, data)
        );
        state.mealsData = data;
        mealsDataLoadedDate = selectedDateAtSubscribe;
        const hasFoodForSelectedDate = hasAnyFoodInDoc(data);
        updateMealLocalIndexesForDate(selectedDateAtSubscribe, data, {
            cycleId: cycleIdAtSubscribe,
            pendingWrite: resolved.pending
        });
        applyWeekRowPresence({ [selectedDateAtSubscribe]: hasFoodForSelectedDate });
        if (!keepExistingRender) {
            initOpenStateForCurrentDay(data);
            syncMealSectionStructure(data);
            await renderMeals(data);
        }
        setMealMainLoadingState(false);
        scheduleMealRootScrollAvailabilitySync();
    };

    try {
        const cachedSnap = await getDocFromCache(mealRef);
        if (cachedSnap.exists() && state.selectedDate === selectedDateAtSubscribe) {
            const cachedData = normalizeMealsDataForMealUi(cachedSnap.data() || {}, {
                preserveEmptyMealIds: getExtraMealKeysFromData(state.mealsData || {})
            });
            await applySubscribedSnapshot(cachedData);
        }
    } catch (_) { /* no cache hit */ }

    unsubscribeMeals = onSnapshot(mealRef, async (docSnap) => {
        if (selectedDateAtSubscribe !== state.selectedDate) return;

        const data = normalizeMealsDataForMealUi(docSnap.exists() ? docSnap.data() : {}, {
            preserveEmptyMealIds: getExtraMealKeysFromData(state.mealsData || {})
        });
        await applySubscribedSnapshot(data);
    });
}

async function getFoodsMap(force = false) {
    const libKey = getMealLibraryContextKey();

    if (!force && foodsMapCache && foodsMapLibraryKey === libKey) {
        return foodsMapCache;
    }
    if (foodsMapCachePromise && foodsMapCachePromiseKey === libKey) {
        return foodsMapCachePromise;
    }

    const cycleRef = getCycleDocRef();
    const libCol = getMealLibraryFoodsCollection();
    const loadGeneration = foodsMapCacheGeneration;

    if (!libCol && !cycleRef) {
        foodsMapCache = null;
        foodsMapLibraryKey = null;
        return {};
    }

    const loadPromise = (async () => {
        const map = {};
        const [libraryResult, legacyResult] = await Promise.allSettled([
            libCol
                ? getMealDocsCacheAware(libCol).then((libSnap) => (
                    projectPendingDurableCollectionSnapshot(
                        libCol.path,
                        libSnap.docs.map((foodDoc) => ({ id: foodDoc.id, ...foodDoc.data() })),
                        { ownerUid: getCurrentAuthUid() }
                    )
                ))
                : Promise.resolve([]),
            cycleRef
                ? getMealDocsCacheAware(collection(cycleRef, 'foods'))
                : Promise.resolve(null)
        ]);

        if (libraryResult.status === 'fulfilled') {
            libraryResult.value.forEach((food) => {
                map[food.id] = food;
            });
        } else {
            console.warn('getFoodsMap: library read failed', libraryResult.reason?.code);
        }

        if (legacyResult.status === 'fulfilled') {
            legacyResult.value?.forEach?.((foodDoc) => {
                if (!map[foodDoc.id]) map[foodDoc.id] = foodDoc.data();
            });
        } else {
            console.warn('getFoodsMap: cycle foods read skipped', legacyResult.reason?.code);
        }

        if (
            foodsMapCacheGeneration === loadGeneration
            && getMealLibraryContextKey() === libKey
        ) {
            foodsMapCache = map;
            foodsMapLibraryKey = libKey;
        }
        return map;
    })();

    foodsMapCachePromise = loadPromise;
    foodsMapCachePromiseKey = libKey;
    try {
        return await loadPromise;
    } finally {
        if (foodsMapCachePromise === loadPromise) {
            foodsMapCachePromise = null;
            foodsMapCachePromiseKey = null;
        }
    }
}

// =================================================================
// 🔎 MEAL SEARCH: lightweight previews (DB queries with limit)
// =================================================================
const MEAL_SEARCH_PREVIEW_LIMIT = 20;

async function applyMealLibraryIndexMigration(snapshot, db, buildPatch, context) {
    let batch = writeBatch(db);
    let batchOps = 0;
    let changed = 0;

    for (const documentSnapshot of snapshot.docs || []) {
        const patch = buildPatch(documentSnapshot.data() || {}, context);
        if (!Object.keys(patch).length) continue;

        batch.update(documentSnapshot.ref, patch);
        batchOps += 1;
        changed += 1;
        if (batchOps >= 400) {
            await batch.commit();
            batch = writeBatch(db);
            batchOps = 0;
        }
    }

    if (batchOps) await batch.commit();
    return changed;
}

async function runMealLibraryIndexMigration(libKey, foodsCol, recipesCol) {
    if (isOfflineModeActive()) return;

    const libraryParent = foodsCol?.parent || recipesCol?.parent;
    const db = foodsCol?.firestore || recipesCol?.firestore;
    if (!libraryParent || !db) return;

    const localMarkerKey = `mealLibraryIndexMigrationV${MEAL_LIBRARY_INDEX_MIGRATION_VERSION}:${libKey}`;
    if (localStorage.getItem(localMarkerKey) === '1') return;

    const migrationRef = doc(
        libraryParent,
        'private',
        `mealLibraryIndexV${MEAL_LIBRARY_INDEX_MIGRATION_VERSION}`
    );
    const markerSnapshot = await getDocFromServer(migrationRef);
    if (
        markerSnapshot.exists()
        && Number(markerSnapshot.data()?.version || 0) >= MEAL_LIBRARY_INDEX_MIGRATION_VERSION
    ) {
        localStorage.setItem(localMarkerKey, '1');
        return;
    }

    const ownerUid = String(getCurrentAuthUid() || '').trim();
    const context = { ownerUid, libraryContextKey: libKey };
    const [foodsSnapshot, recipesSnapshot] = await Promise.all([
        foodsCol ? getDocsFromServer(foodsCol) : Promise.resolve({ docs: [] }),
        recipesCol ? getDocsFromServer(recipesCol) : Promise.resolve({ docs: [] })
    ]);

    const foodsChanged = await applyMealLibraryIndexMigration(
        foodsSnapshot,
        db,
        buildLocalFoodIndexMigrationPatch,
        context
    );
    const recipesChanged = await applyMealLibraryIndexMigration(
        recipesSnapshot,
        db,
        buildLocalRecipeIndexMigrationPatch,
        context
    );

    const markerBatch = writeBatch(db);
    markerBatch.set(migrationRef, {
        version: MEAL_LIBRARY_INDEX_MIGRATION_VERSION,
        ownerUid,
        completedAt: Date.now(),
        foodsScanned: Number(foodsSnapshot.docs?.length || 0),
        foodsChanged,
        recipesScanned: Number(recipesSnapshot.docs?.length || 0),
        recipesChanged
    });
    await markerBatch.commit();
    localStorage.setItem(localMarkerKey, '1');

    if (foodsChanged || recipesChanged) {
        foodsMapCache = null;
        foodsMapLibraryKey = null;
        foodsMapCachePromise = null;
        foodsMapCachePromiseKey = null;
        foodsMapCacheGeneration += 1;
        recipesCache = null;
        recipesCacheLibraryKey = null;
        recipesCachePromise = null;
        foodsPreviewCache = null;
        foodsPreviewCacheKey = null;
        recipesPreviewCache = null;
        recipesPreviewCacheKey = null;
        requestActiveMealSearchRefresh({
            forceTabs: ['all', 'products', 'recipes']
        });
    }
}

async function ensureMealSearchIndexFieldsOnce() {
    const libKey = getMealLibraryContextKey();
    if (!libKey || libKey === 'none') return;

    const existing = mealLibraryIndexMigrationInFlight.get(libKey);
    if (existing) return existing;

    const foodsCol = getMealLibraryFoodsCollection();
    const recipesCol = getMealLibraryRecipesCollection();
    if (!foodsCol && !recipesCol) return;

    const run = runMealLibraryIndexMigration(libKey, foodsCol, recipesCol)
        .catch((error) => {
            // No marker is written on a partial/failed run, so the next online
            // opening safely retries the idempotent migration.
            console.warn('ensureMealSearchIndexFieldsOnce failed', error?.code || error);
        })
        .finally(() => {
            if (mealLibraryIndexMigrationInFlight.get(libKey) === run) {
                mealLibraryIndexMigrationInFlight.delete(libKey);
            }
        });

    mealLibraryIndexMigrationInFlight.set(libKey, run);
    return run;
}

// Note: cycleRef.firestore exists in modular SDK doc refs.

function getMealSearchCycleKey() {
    return String(state.selectedCycleId || '');
}

async function getFoodsPreview(sortId, take = MEAL_SEARCH_PREVIEW_LIMIT) {
    const foodsCol = getMealLibraryFoodsCollection();
    if (!foodsCol) return [];
    const libKey = getMealLibraryContextKey();
    const cacheKey = `${libKey}|foods|v8|${String(sortId || '')}|${take}`;
    if (foodsPreviewCache && foodsPreviewCacheKey === cacheKey) return foodsPreviewCache;

    let field = 'createdAt';
    let dir = 'desc';
    if (sortId === 'popular') field = 'usageCount';
    if (sortId === 'az') { field = 'name'; dir = 'asc'; }
    if (sortId === 'za') { field = 'name'; dir = 'desc'; }

    const lim = Math.max(40, take * 3);
    let items = [];
    try {
        const snap = await getMealDocsCacheAware(query(foodsCol, orderBy(field, dir), limit(lim)));
        items = await projectPendingDurableCollectionSnapshot(
            foodsCol.path,
            (snap.docs || []).map(d => ({ id: d.id, ...d.data() })),
            { ownerUid: getCurrentAuthUid() }
        );
    } catch (e) {
        console.warn('getFoodsPreview failed', e?.code);
        return [];
    }

    foodsPreviewCache = items;
    foodsPreviewCacheKey = cacheKey;
    return items;
}

async function getRecipesPreview(sortId, take = MEAL_SEARCH_PREVIEW_LIMIT) {
    const recipesCol = getMealLibraryRecipesCollection();
    if (!recipesCol) return [];
    const libKey = getMealLibraryContextKey();
    const cacheKey = `${libKey}|recipes|v8|${String(sortId || '')}|${take}`;
    if (recipesPreviewCache && recipesPreviewCacheKey === cacheKey) return recipesPreviewCache;

    let field = 'createdAt';
    let dir = 'desc';
    if (sortId === 'popular') field = 'usageCount';
    if (sortId === 'az') { field = 'title'; dir = 'asc'; }
    if (sortId === 'za') { field = 'title'; dir = 'desc'; }

    const lim = Math.max(40, take * 3);
    let items = [];
    try {
        const snap = await getMealDocsCacheAware(query(recipesCol, orderBy(field, dir), limit(lim)));
        items = await projectPendingDurableCollectionSnapshot(
            recipesCol.path,
            (snap.docs || []).map(d => ({ id: d.id, ...d.data() })),
            { ownerUid: getCurrentAuthUid() }
        );
    } catch (e) {
        console.warn('getRecipesPreview failed', e?.code);
        return [];
    }

    recipesPreviewCache = items;
    recipesPreviewCacheKey = cacheKey;
    return items;
}

function getMealHistorySourceSignature(mealDocs = []) {
    return (Array.isArray(mealDocs) ? mealDocs : [])
        .map((docSnap) => {
            const data = docSnap?.data?.() || {};
            return `${String(docSnap?.id || '')}:${JSON.stringify(data)}`;
        })
        .sort()
        .join('|');
}

function createMealHistoryDocSnapshot(id, data) {
    return {
        id: String(id || ''),
        data: () => data || {}
    };
}

function mergeSelectedDateMealsIntoHistoryDocs(mealDocs = []) {
    const dateStr = String(state.selectedDate || '').trim();
    if (!dateStr || mealsDataLoadedDate !== dateStr || !state.mealsData) {
        return Array.isArray(mealDocs) ? mealDocs : [];
    }

    const docs = (Array.isArray(mealDocs) ? mealDocs : [])
        .filter((docSnap) => String(docSnap?.id || '') !== dateStr);
    docs.push(createMealHistoryDocSnapshot(dateStr, state.mealsData));
    return docs;
}

async function reconcileMealHistoryIndex(foodLast, foodLastItem, recipeLast, recipeLastItem) {
    const prefix = getMealHistoryIndexPrefix();
    if (!prefix) return;
    const validKeys = new Set();
    const writes = [];

    for (const [id, lastUsedAt] of foodLast) {
        const key = `${prefix}food:${id}`;
        validKeys.add(key);
        writes.push(setMealIndexedCacheRecord(key, {
            type: 'food',
            id,
            item: { ...(foodLastItem.get(id) || {}) },
            lastUsedAt
        }));
    }
    for (const [id, lastUsedAt] of recipeLast) {
        const key = `${prefix}recipe:${id}`;
        validKeys.add(key);
        writes.push(setMealIndexedCacheRecord(key, {
            type: 'recipe',
            id,
            item: { ...(recipeLastItem.get(id) || {}) },
            lastUsedAt
        }));
    }
    for (const key of listMealIndexedCacheKeys(prefix)) {
        if (!validKeys.has(key)) writes.push(deleteMealIndexedCacheRecord(key));
    }
    await Promise.allSettled(writes);
}

async function buildHistoryPreviewFromMealDocs(mealDocs = [], take = 20, options = {}) {
    const {
        foodLast,
        foodLastItem,
        recipeLast,
        recipeLastItem
    } = collectMealHistoryEntries(mealDocs, getMealKeysFromData);

    if (options.reconcileIndex !== false) {
        await reconcileMealHistoryIndex(
            foodLast,
            foodLastItem,
            recipeLast,
            recipeLastItem
        );
    }

    const [foodsMap, recipesAll] = await Promise.all([
        getFoodsMap(),
        getRecipes('')
    ]);
    const recipeById = new Map((recipesAll || []).map(r => [String(r.id), r]));

    const allEntries = [];
    for (const [fid, lastSeq] of foodLast) {
        allEntries.push({ type: 'food', id: fid, lastSeq });
    }
    for (const [rid, lastSeq] of recipeLast) {
        allEntries.push({ type: 'recipe', id: rid, lastSeq });
    }
    allEntries.sort((a, b) => b.lastSeq - a.lastSeq);

    const foods = [];
    const recipes = [];
    let count = 0;

    for (const entry of allEntries) {
        if (count >= take) break;
        if (entry.type === 'food') {
            const meta = foodsMap[entry.id];
            const snap = foodLastItem.get(entry.id) || null;
            foods.push(buildMealHistoryFoodPreview(entry.id, meta, snap, entry.lastSeq));
        } else {
            const meta = recipeById.get(entry.id);
            const snap = recipeLastItem.get(entry.id) || null;
            const lastServings = Number(snap?.servings || snap?.grams || 0);
            const lastServingsPatch = Number.isFinite(lastServings) && lastServings > 0
                ? { defaultServings: lastServings }
                : {};
            if (meta) {
                recipes.push({
                    ...meta,
                    ...lastServingsPatch,
                    lastUsedAt: entry.lastSeq
                });
            } else {
                recipes.push({
                    id: entry.id,
                    title: String(snap?.name || snap?.title || 'Рецепт'),
                    description: String(snap?.description || ''),
                    servings: Number(snap?.servings || snap?.baseServings || 1),
                    ...lastServingsPatch,
                    ingredients: Array.isArray(snap?.ingredients) ? snap.ingredients : [],
                    lastUsedAt: entry.lastSeq
                });
            }
        }
        count++;
    }

    return { foods, recipes };
}

async function getHistoryPreviewFromIndexedCache(take = 20) {
    await hydrateMealIndexedCache();
    const prefix = getMealHistoryIndexPrefix();
    if (!prefix) return null;
    const records = listMealIndexedCacheKeys(prefix)
        .map((key) => getMealIndexedCacheRecordSync(key))
        .filter((record) => record?.id && record?.item)
        .sort((a, b) => Number(b.lastUsedAt || 0) - Number(a.lastUsedAt || 0));
    if (!records.length) return null;

    const historyItems = records.map((record) => ({
        ...record.item,
        addedAt: Number(record.lastUsedAt || record.item?.addedAt || 0)
    }));
    return buildHistoryPreviewFromMealDocs([
        createMealHistoryDocSnapshot('indexed-history', { meal1: historyItems })
    ], take, { reconcileIndex: false });
}

function scheduleMealHistoryLiveRefresh({ cycleRef, cycleKey, libKey, cacheKey, take, sourceSignature }) {
    if (!cycleRef || isOfflineModeActive()) return Promise.resolve(null);

    const refreshKey = `${cycleRef.path || cycleKey}|${libKey}|history|${take}`;
    if (mealHistoryLiveRefreshInFlight.has(refreshKey)) {
        return mealHistoryLiveRefreshInFlight.get(refreshKey);
    }

    const run = (async () => {
        const liveSnap = await getDocs(collection(cycleRef, 'meals'));
        const liveDocs = mergeSelectedDateMealsIntoHistoryDocs(
            Array.isArray(liveSnap?.docs) ? liveSnap.docs : []
        );
        const liveSignature = getMealHistorySourceSignature(liveDocs);
        if (liveSignature === sourceSignature) return null;

        const freshPreview = await buildHistoryPreviewFromMealDocs(liveDocs, take);
        if (
            state.selectedCycleId !== cycleKey ||
            getMealLibraryContextKey() !== libKey
        ) {
            return null;
        }

        historyPreviewCache = freshPreview;
        historyPreviewCacheKey = cacheKey;
        historyPreviewSourceSignature = liveSignature;
        void primeMealCycleLocalCacheFromDocs(liveDocs, { cycleId: cycleKey });
        return freshPreview;
    })().catch((error) => {
        console.warn('[meal-history] background refresh skipped:', error?.code || error);
        return null;
    });

    mealHistoryLiveRefreshInFlight.set(refreshKey, run);
    void run.finally(() => {
        if (mealHistoryLiveRefreshInFlight.get(refreshKey) === run) {
            mealHistoryLiveRefreshInFlight.delete(refreshKey);
        }
    });

    return run;
}

async function getHistoryPreview(sortId, take = 20, options = {}) {
    const cycleRef = getCycleDocRef();
    if (!cycleRef) return { foods: [], recipes: [] };
    const cycleKey = getMealSearchCycleKey();
    const libKey = getMealLibraryContextKey();
    const cacheKey = `${cycleKey}|${libKey}|history|v12|${take}`;
    const onLiveRefresh = typeof options.onLiveRefresh === 'function' ? options.onLiveRefresh : null;

    const refreshInBackground = (sourceSignature) => {
        const refreshPromise = scheduleMealHistoryLiveRefresh({
            cycleRef,
            cycleKey,
            libKey,
            cacheKey,
            take,
            sourceSignature
        });

        if (onLiveRefresh) {
            void refreshPromise.then((freshPreview) => {
                if (freshPreview) onLiveRefresh(freshPreview);
            });
        }
    };

    if (historyPreviewCache && historyPreviewCacheKey === cacheKey) {
        refreshInBackground(historyPreviewSourceSignature);
        return historyPreviewCache;
    }

    const indexedPreview = await getHistoryPreviewFromIndexedCache(take);
    if (indexedPreview) {
        historyPreviewCache = indexedPreview;
        historyPreviewCacheKey = cacheKey;
        historyPreviewSourceSignature = '';
        refreshInBackground('');
        return indexedPreview;
    }

    let mealDocsSnap;
    try {
        mealDocsSnap = await getMealDocsCacheAware(collection(cycleRef, 'meals'));
    } catch (e) {
        console.warn('getHistoryPreview: cannot read cycle meals', e?.code);
        historyPreviewCache = { foods: [], recipes: [] };
        historyPreviewCacheKey = cacheKey;
        historyPreviewSourceSignature = '';
        return historyPreviewCache;
    }

    const mealDocs = mergeSelectedDateMealsIntoHistoryDocs(
        Array.isArray(mealDocsSnap?.docs) ? mealDocsSnap.docs : []
    );
    const preview = await buildHistoryPreviewFromMealDocs(mealDocs, take);
    historyPreviewCache = preview;
    historyPreviewCacheKey = cacheKey;
    historyPreviewSourceSignature = getMealHistorySourceSignature(mealDocs);
    refreshInBackground(historyPreviewSourceSignature);
    return preview;
}

// =================================================================
// 🍽️ РЕНДЕР ПРИЕМОВ + ПОДСЧЕТ
// =================================================================
function mealItemsNeedFoodsMap(mealsData = {}) {
    return getMealKeysFromData(mealsData || {}).some((mealId) => {
        const items = Array.isArray(mealsData?.[mealId]) ? mealsData[mealId] : [];
        return items.some((item) => {
            if (isMealPhotoItem(item)) return false;

            return !getCompleteMealItemFoodSnapshot(item);
        });
    });
}

async function renderMeals(mealsData) {
    const renderRevision = ++mealListRenderRevision;
    const expectedDate = state.selectedDate;
    const expectedCycleId = state.selectedCycleId;
    const cachedFoodsMap = foodsMapCache && foodsMapLibraryKey === getMealLibraryContextKey()
        ? foodsMapCache
        : null;

    renderMealsFromData(mealsData, cachedFoodsMap);

    if (cachedFoodsMap || !mealItemsNeedFoodsMap(mealsData)) {
        return;
    }

    const foodsMap = await getFoodsMap();
    if (
        renderRevision !== mealListRenderRevision
        || state.selectedDate !== expectedDate
        || state.selectedCycleId !== expectedCycleId
    ) {
        return;
    }
    renderMealsFromData(mealsData, foodsMap);
}

function getMealListEntryKey(item, index) {
    const baseId = String(item?.id || '').trim();
    if (baseId) {
        return `${isMealPhotoItem(item) ? 'photo' : 'item'}:${baseId}`;
    }
    return `${isMealPhotoItem(item) ? 'photo' : 'item'}:idx:${index}`;
}

function getMealListEntrySignature({ item, index, mealId, food }) {
    return JSON.stringify({
        index,
        isPhoto: isMealPhotoItem(item),
        id: item?.id || '',
        foodId: item?.foodId || '',
        recipeId: item?.recipeId || '',
        grams: Number(item?.grams || 0),
        servings: Number(item?.servings || 0),
        planned: item?.planned === true,
        name: item?.name || '',
        description: item?.description || '',
        baseAmount: Number(item?.baseAmount || 0),
        baseUnit: item?.baseUnit || '',
        protein: Number(item?.protein || 0),
        fat: Number(item?.fat || 0),
        carbs: Number(item?.carbs || 0),
        calories: Number(item?.calories || 0),
        photoUrl: item?.photoUrl || '',
        isRecipe: item?.isRecipe === true,
        isQuickAdded: item?.isQuickAdded === true,
        hideWeightDisplay: item?.hideWeightDisplay === true,
        foodName: food?.name || '',
        foodDescription: food?.description || '',
        foodBaseAmount: Number(food?.baseAmount || 0),
        foodBaseUnit: food?.baseUnit || '',
        foodProtein: Number(food?.protein || 0),
        foodFat: Number(food?.fat || 0),
        foodCarbs: Number(food?.carbs || 0),
        foodCalories: Number(food?.calories || 0),
        syncReview: getMealSyncReviewSignature(item, index, mealId, food)
    });
}

function createMealListEntryNode({ item, index, mealId, food }) {
    const node = isMealPhotoItem(item)
        ? createMealPhotoSwipeItem({ item, index, mealId })
        : createMealFoodSwipeItem({ item, index, mealId, food });

    node.dataset.entryKey = getMealListEntryKey(item, index);
    node.dataset.entrySignature = getMealListEntrySignature({ item, index, mealId, food });
    return node;
}

function createMealListFooter(mealId) {
    const footer = createElement('div', 'meal-food-list-footer');
    footer.dataset.footer = '1';

    const fBtn1 = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--camera');
    fBtn1.type = 'button';
    fBtn1.setAttribute('aria-label', 'Сделать фото');
    fBtn1.innerHTML = getMealCameraIconMarkup();
    fBtn1.onclick = (event) => openMealPhotoCaptureFlow(mealId, event.currentTarget);

    const fBtn2 = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--quick-add');
    fBtn2.type = 'button';
    fBtn2.setAttribute('aria-label', 'Быстрое добавление');
    fBtn2.innerHTML = getMealQuickAddIconMarkup();
    fBtn2.onclick = () => openQuickAddForm('main', mealId);

    const fBtnBarcode = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--barcode');
    fBtnBarcode.type = 'button';
    fBtnBarcode.setAttribute('aria-label', 'Найти по штрихкоду');
    fBtnBarcode.innerHTML = getMealBarcodeIconMarkup();
    attachMealPressedClassEffect(fBtnBarcode, 'meal-surface-pressed');
    fBtnBarcode.onclick = () => openMealBarcodeScreen({
        purpose: 'search',
        mealId,
        baseMode: 'user'
    });

    const fBtn3 = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--add');
    fBtn3.type = 'button';
    fBtn3.setAttribute('aria-label', 'Добавить');
    attachMealPressedClassEffect(fBtn3, 'meal-surface-pressed');
    fBtn3.innerHTML = `
            <span class="meal-food-list-footer-btn-icon">${getMealAddIconMarkup()}</span>
            <span class="meal-food-list-footer-btn-text">Добавить продукт</span>
    `;
    fBtn3.onclick = () => openMealSearchForMeal(mealId);

    footer.append(fBtn1, fBtn2, fBtnBarcode, fBtn3);
    return footer;
}

function syncMealFoodListDom(list, { mealId, items, foodsMap }) {
    if (!list) return false;

    const existingEntryNodes = [...list.querySelectorAll(':scope > .food-swipe--meal-item')];
    const existingByKey = new Map(
        existingEntryNodes
            .map((node) => [String(node.dataset.entryKey || '').trim(), node])
            .filter(([key]) => key)
    );

    const desiredKeys = new Set();
    let footer = list.querySelector(':scope > .meal-food-list-footer');
    let structureChanged = false;

    items.forEach((item, index) => {
        let food = null;

        if (!isMealPhotoItem(item)) {
            food = getMealItemFoodForCalculation(item, foodsMap);
            if (!food) return;
        }

        const entryKey = getMealListEntryKey(item, index);
        desiredKeys.add(entryKey);

        const nextSignature = getMealListEntrySignature({ item, index, mealId, food });
        const existingNode = existingByKey.get(entryKey);
        let nextNode = existingNode;

        if (!existingNode || existingNode.dataset.entrySignature !== nextSignature) {
            nextNode = createMealListEntryNode({ item, index, mealId, food });
            structureChanged = true;

            if (existingNode) {
                existingNode.replaceWith(nextNode);
            }
            existingByKey.set(entryKey, nextNode);
        }

        list.insertBefore(nextNode, footer || null);
    });

    existingEntryNodes.forEach((node) => {
        const entryKey = String(node.dataset.entryKey || '').trim();
        if (entryKey && !desiredKeys.has(entryKey)) {
            node.remove();
            structureChanged = true;
        }
    });

    if (items.length > 0) {
        if (!footer) {
            footer = createMealListFooter(mealId);
            structureChanged = true;
        }
        list.append(footer);
    } else if (footer) {
        footer.remove();
        structureChanged = true;
    }

    return structureChanged;
}

function renderMealsFromData(mealsData, foodsMap) {
    const { total, mealTotals } = calcMealsTotalsFast(mealsData, foodsMap);
    mealTotalsCache[getMealTotalsCacheKey()] = total;
    renderMealMacrosRow(total);
    let shouldReinitSwipe = false;

    getMealKeysFromData(mealsData || {}).forEach(mealId => {
        const list = document.getElementById(`${mealId}-list`);
        const macrosWrap = document.getElementById(`${mealId}-macros`);
        const macrosContent = document.getElementById(`${mealId}-macros-content`);
        const arrow = document.getElementById(`${mealId}-arrow`);

        if (!list || !macrosWrap || !macrosContent) return;
        syncMealSectionNoteDom(mealId, getMealSectionNote(mealsData, mealId));

        const items = Array.isArray(mealsData[mealId]) ? mealsData[mealId] : [];
        const mealTotal = mealTotals[mealId] || { cal: 0, p: 0, f: 0, c: 0 };
        const hasItems = items.length > 0;

        if (!hasItems) {
            shouldReinitSwipe = syncMealFoodListDom(list, { mealId, items: [], foodsMap }) || shouldReinitSwipe;
            macrosWrap.style.display = 'none';
            list.style.display = 'none';
            macrosWrap.classList.remove('meal-card-macros--expanded');

            const headerKcalEl = document.getElementById(`${mealId}-header-kcal`);
            if (headerKcalEl) {
                headerKcalEl.innerHTML = '';
            }

            const photoIndicatorEl = document.getElementById(`${mealId}-photo-indicator`);
            if (photoIndicatorEl) {
                photoIndicatorEl.style.display = 'none';
            }

            if (arrow) {
                arrow.classList.remove('arrow-rotate-open', 'arrow-rotate-close');
                arrow.style.transform = 'rotate(270deg)';
            }

            const swipeEl = document.querySelector(`.meal-swipe[data-meal-id="${mealId}"]`);
            if (swipeEl) {
                setMealHeaderSwipeRadiusDuringSwipe(swipeEl, swipeEl.classList.contains('open'));
            }
            return;
        }

        macrosWrap.style.display = 'flex';
        macrosContent.innerHTML = `
            <div><span>б-</span> ${formatMacro(mealTotal.p, 1)},</div>
            <div><span>ж-</span> ${formatMacro(mealTotal.f, 1)},</div>
            <div><span>у-</span> ${formatMacro(mealTotal.c, 1)}</div>
        `;

        const photoCount = items.filter(isMealPhotoItem).length;
        const photoIndicatorEl = document.getElementById(`${mealId}-photo-indicator`);
        if (photoIndicatorEl) {
            const countEl = photoIndicatorEl.querySelector('.meal-photo-indicator-count');
            if (countEl) {
                countEl.textContent = String(photoCount);
            }
            photoIndicatorEl.style.display = photoCount > 0 ? 'inline-flex' : 'none';
        }

        const headerKcalEl = document.getElementById(`${mealId}-header-kcal`);
        if (headerKcalEl) {
            headerKcalEl.innerHTML = `<span>к-</span> ${Math.round(mealTotal.cal)}`;
        }

        shouldReinitSwipe = syncMealFoodListDom(list, { mealId, items, foodsMap }) || shouldReinitSwipe;

        let footer = list.querySelector(':scope > .meal-food-list-footer');
        if (false) {
        if (!footer) {
            footer = createElement('div', 'meal-food-list-footer');
        const fBtn1 = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--camera');
        fBtn1.type = 'button';
        fBtn1.setAttribute('aria-label', 'Сделать фото');
        fBtn1.innerHTML = getMealCameraIconMarkup();
        fBtn1.onclick = (event) => openMealPhotoCaptureFlow(mealId, event.currentTarget);
        const fBtn2 = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--quick-add');
        fBtn2.type = 'button';
        fBtn2.setAttribute('aria-label', 'Быстрое добавление');
        fBtn2.innerHTML = getMealQuickAddIconMarkup();
        fBtn2.onclick = () => openQuickAddForm('main', mealId);

        const fBtn3 = createElement('button', 'meal-food-list-footer-btn meal-food-list-footer-btn--add');
        fBtn3.type = 'button';
        fBtn3.setAttribute('aria-label', 'Добавить');
        fBtn3.innerHTML = `
            <span class="meal-food-list-footer-btn-icon">${getMealAddIconMarkup()}</span>
            <span class="meal-food-list-footer-btn-text">Добавить продукт</span>
        `;
        fBtn3.onclick = () => openMealSearchForMeal(mealId);

        footer.append(fBtn1, fBtn2, fBtn3);
        }
        }
        list.append(list.querySelector(':scope > .meal-food-list-footer') || createMealListFooter(mealId));

        const openKey = getMealOpenKey(state.selectedDate, mealId);
        const isOpen = !!mealOpenState[openKey];

        list.style.display = isOpen ? 'block' : 'none';
        macrosWrap.classList.toggle('meal-card-macros--expanded', isOpen);

        if (arrow) {
            arrow.classList.remove('arrow-rotate-open', 'arrow-rotate-close');
            arrow.style.transform = isOpen ? 'rotate(90deg)' : 'rotate(270deg)';
        }

        const swipeEl = document.querySelector(`.meal-swipe[data-meal-id="${mealId}"]`);
        if (swipeEl) {
            setMealHeaderSwipeRadiusDuringSwipe(swipeEl, swipeEl.classList.contains('open'));
        }
    });

    if (shouldReinitSwipe) {
        setTimeout(() => {
            initMealSwipe();
            scheduleMealRootScrollAvailabilitySync();
        }, 0);
    }

    if (mealScrollRestorePending) {
        requestAnimationFrame(() => {
            restoreMealPageScroll();
        });
    }
    focusPendingMealSyncReview();
}
// =================================================================
// 📅 КАЛЕНДАРЬ
// =================================================================
function openMealCalendarSheet() {
    const today = new Date();
    const todayStr = formatLocalDate(today);
    const selectedDate = state.selectedDate ? parseLocalDate(state.selectedDate) : today;
    let visibleMonth = getMonthStart(selectedDate);
    const rootScrollHost = document.getElementById('root');
    const hadRootScrollLock = rootScrollHost?.classList.contains('meal-calendar-root-locked');

    const overlay = document.createElement('div');
    overlay.className = 'meal-calendar-overlay';

    const panel = document.createElement('div');
    panel.className = 'meal-calendar-sheet';

    const header = document.createElement('div');
    header.className = 'meal-calendar-header';

    const title = document.createElement('div');
    title.className = 'meal-calendar-title';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'meal-calendar-close-btn';
    closeBtn.innerHTML = `
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M7 10h10M7 14h10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        </svg>
    `;

    header.append(title, closeBtn);

    const weekdays = document.createElement('div');
    weekdays.className = 'meal-calendar-weekdays';
    ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].forEach(day => {
        const el = document.createElement('div');
        el.className = 'meal-calendar-weekday';
        el.textContent = day;
        weekdays.append(el);
    });

    const monthsViewport = document.createElement('div');
    monthsViewport.className = 'meal-calendar-months-viewport';

    const monthsTrack = document.createElement('div');
    monthsTrack.className = 'meal-calendar-months-track';
    monthsViewport.append(monthsTrack);

    const bottomBar = document.createElement('div');
    bottomBar.className = 'meal-calendar-bottom';

    const todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'meal-calendar-today-btn';
    todayBtn.textContent = 'Сегодня';

    bottomBar.append(todayBtn);

    panel.append(header, weekdays, monthsViewport, bottomBar);
    overlay.append(panel);
    document.body.append(overlay);

    if (!hadRootScrollLock) {
        rootScrollHost?.classList.add('meal-calendar-root-locked');
    }

    let isClosing = false;
    const animationDuration = 220;
    const swipeThreshold = 40;

    function closeCalendar() {
        if (isClosing) return;
        isClosing = true;
        document.removeEventListener(MEAL_MONTH_INDEX_UPDATED_EVENT, handleMealMonthIndexUpdated);

        overlay.classList.remove('open');
        panel.classList.remove('open');

        setTimeout(() => {
            if (!hadRootScrollLock) {
                rootScrollHost?.classList.remove('meal-calendar-root-locked');
            }
            overlay.remove();
        }, 260);
    }

    function selectDate(dateObj) {
        const newDate = formatLocalDate(dateObj);
        closeCalendar();

        setTimeout(() => {
            switchMealDate(newDate);
        }, 160);
    }

    function hasEntryForDate(dateStr) {
        const monthKey = dateStr.slice(0, 7);
        const monthData = monthMealsPresenceCache[monthKey];
        return !!monthData?.[dateStr];
    }

    function syncTodayButtonVisibility() {
        const currentSelected = state.selectedDate ? parseLocalDate(state.selectedDate) : today;
        todayBtn.style.display = isSameDay(currentSelected, today) ? 'none' : 'inline-flex';
    }

    function buildMonthPage(monthDate) {
        const page = document.createElement('div');
        page.className = 'meal-calendar-month-page';
        page.dataset.monthKey = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;

        const grid = document.createElement('div');
        grid.className = 'meal-calendar-grid';

        const cells = getCalendarMonthMatrix(monthDate);
        const currentSelected = state.selectedDate ? parseLocalDate(state.selectedDate) : today;

        cells.forEach(cellDate => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'meal-calendar-day';

            const dateStr = formatLocalDate(cellDate);
            btn.dataset.date = dateStr;
            const inCurrentMonth = isSameMonth(cellDate, monthDate);
            const isTodayCell = isSameDay(cellDate, today);
            const isSelectedCell = isSameDay(cellDate, currentSelected);
            const hasEntry = inCurrentMonth && hasEntryForDate(dateStr);

            if (!inCurrentMonth) btn.classList.add('is-outside');
            if (isTodayCell) btn.classList.add('is-today');
            if (isSelectedCell) btn.classList.add('is-selected');
            if (hasEntry) btn.classList.add('has-entry');

            btn.innerHTML = `<span class="meal-calendar-day-num">${cellDate.getDate()}</span>`;

            btn.onclick = (event) => {
                if (shouldSuppressMealCalendarDayTap()) {
                    event?.preventDefault?.();
                    return;
                }
                selectDate(cellDate);
            };

            grid.append(btn);
        });

        page.append(grid);
        return page;
    }

    async function preloadMonthPresence(monthDate) {
        await getMonthMealsPresence(monthDate);
    }

    function syncMonthPagePresence(page) {
        if (!page) return;
        const monthKey = page.dataset.monthKey || '';
        const monthData = monthMealsPresenceCache[monthKey] || {};

        page.querySelectorAll('.meal-calendar-day').forEach((btn) => {
            if (btn.classList.contains('is-outside')) {
                btn.classList.remove('has-entry');
                return;
            }

            const dateStr = btn.dataset.date || '';
            btn.classList.toggle('has-entry', !!monthData[dateStr]);
        });
    }

    function syncRenderedMonthTripletPresence() {
        [...monthsTrack.children].forEach((page) => syncMonthPagePresence(page));
    }

    function handleMealMonthIndexUpdated(event) {
        const detail = event?.detail || {};
        if (String(detail.cycleId || '') !== String(state.selectedCycleId || '')) return;
        const monthDate = parseMealSummaryMonthKey(detail.monthKey);
        if (monthDate) {
            const presence = getMealMonthPresenceFromLocalIndex(monthDate, { cycleId: detail.cycleId });
            if (presence) {
                monthMealsPresenceCache[detail.monthKey] = presence;
            }
        }
        syncRenderedMonthTripletPresence();
    }

    function resetMonthTripletPages(baseMonth) {
        const prevMonth = addMonths(baseMonth, -1);
        const nextMonth = addMonths(baseMonth, 1);

        monthsTrack.replaceChildren(
            buildMonthPage(prevMonth),
            buildMonthPage(baseMonth),
            buildMonthPage(nextMonth)
        );
        monthsTrack.style.transition = 'none';
        monthsTrack.style.transform = 'translate3d(-100%, 0, 0)';

        requestAnimationFrame(() => {
            monthsTrack.style.transition = `transform ${animationDuration}ms ease`;
        });
    }

    function renderMonthTriplet() {
        title.textContent = getCalendarMonthTitle(visibleMonth);
        syncTodayButtonVisibility();
        resetMonthTripletPages(visibleMonth);

        const renderedMonthKey = `${visibleMonth.getFullYear()}-${visibleMonth.getMonth()}`;

        Promise.all([
            preloadMonthPresence(addMonths(visibleMonth, -1)),
            preloadMonthPresence(visibleMonth),
            preloadMonthPresence(addMonths(visibleMonth, 1))
        ]).then(() => {
            if (!document.body.contains(overlay) || isClosing) return;
            const activeMonthKey = `${visibleMonth.getFullYear()}-${visibleMonth.getMonth()}`;
            if (activeMonthKey !== renderedMonthKey) return;
            syncRenderedMonthTripletPresence();
        });
    }

    function changeMealCalendarMonth(direction) {
        visibleMonth = addMonths(visibleMonth, direction);
        renderMonthTriplet();
    }

    attachMonthCarouselSwipe(monthsViewport, monthsTrack, {
        animationDuration,
        swipeThreshold,
        onCommitNext: () => changeMealCalendarMonth(1),
        onCommitPrev: () => changeMealCalendarMonth(-1),
        onHorizontalSwipeEnd: suppressMealCalendarDayTap
    });

    closeBtn.onclick = closeCalendar;

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            closeCalendar();
        }
    });

    todayBtn.onclick = () => {
        selectDate(today);
    };

    document.addEventListener(MEAL_MONTH_INDEX_UPDATED_EVENT, handleMealMonthIndexUpdated);
    renderMonthTriplet();

    requestAnimationFrame(() => {
        overlay.classList.add('open');
        panel.classList.add('open');
    });
}

// =================================================================
// 📅 свап (поведение ближе к iOS: резина за пределами, порог по скорости и смещению, пружинный snap)
// =================================================================
/** Последний или единственный food-swipe в списке приёма — для нижнего border 2px при свайпе. */
function isFoodSwipeLastOrOnlyInMealList(foodSwipeRoot) {
    const list = foodSwipeRoot.closest('.meal-food-list');
    if (!list) return true;

    const rows = [...list.children].filter((el) => el.classList?.contains('food-swipe--meal-item'));
    if (rows.length <= 1) return true;

    const idx = rows.indexOf(foodSwipeRoot);
    return idx === rows.length - 1;
}

function setMealHeaderSwipeRadiusDuringSwipe(swipeItemEl, isSwiping) {
    if (!swipeItemEl || !swipeItemEl.classList) return;

    const isMealHeader = swipeItemEl.classList.contains('meal-swipe--inline-header');
    const isFoodHeader = swipeItemEl.classList.contains('food-swipe--meal-item');
    if (!isMealHeader && !isFoodHeader) return;

    const header = isMealHeader
        ? swipeItemEl.querySelector('.meal-card-header')
        : swipeItemEl.querySelector('.food-info-header');
    if (!header) return;

    const macrosWrap = isMealHeader ? swipeItemEl.querySelector('.meal-card-macros') : null;
    const macrosVisible = isMealHeader && !!macrosWrap && macrosWrap.style.display !== 'none';

    // Когда карточка отодвинута (свайп или open) — делаем полностью «плоско».
    // Когда на месте — радиус как в CSS, но если есть макросы под шапкой,
    // нижние углы у шапки должны быть 0.
    if (isSwiping) {
        header.style.borderRadius = '0px';
        header.style.borderBottomLeftRadius = '0px';
        header.style.borderBottomRightRadius = '0px';
        if (isFoodHeader) {
            header.style.borderBottom = isFoodSwipeLastOrOnlyInMealList(swipeItemEl)
                ? '1px solid #e0e0e0'
                : '1px solid #e0e0e0';
        } else {
            // meal: с видимым meal-card-macros — белая линия стыка; без — 2px #dedede.
            header.style.borderBottom = macrosVisible
                ? '1px solid rgb(255, 255, 255)'
                : '1px solid #e0e0e0';
        }

        return;

    }

    // Карточка на месте:
    // - meal: нижние углы 0 если есть макросы, иначе — как в CSS
    // - food: всё как в CSS
    header.style.borderRadius = '';
    header.style.borderBottomLeftRadius = macrosVisible ? '0px' : '';
    header.style.borderBottomRightRadius = macrosVisible ? '0px' : '';
    header.style.borderBottom = macrosVisible ? '1px solid #ffff' : '';
    header.style.boxShadow = macrosVisible ? 'none' : '';

}

function initMealSwipe() {
    const onSwipeClosedVisual = (r) => setMealHeaderSwipeRadiusDuringSwipe(r, false);
    const onSwipeActiveVisual = (r) => setMealHeaderSwipeRadiusDuringSwipe(r, true);

    function crossCloseOtherStrip(target) {
        if (target.classList.contains('meal-swipe')) {
            document.querySelectorAll('.food-swipe--meal-item.open, .food-swipe--meal-item.open-left').forEach((el) => {
                if (el !== target) closeSwipeRowVisual(el, onSwipeClosedVisual);
            });
        } else if (target.classList.contains('food-swipe')) {
            document.querySelectorAll('.meal-swipe.open').forEach((el) => {
                if (el !== target) closeSwipeRowVisual(el, onSwipeClosedVisual);
            });
        }
    }

    bindSwipeBlock({
        rootSelector: '.meal-swipe',
        contentSelector: '.meal-card-header-content',
        maxSwipe: 120,
        getMaxSwipe: (item) => Number(item?.dataset?.swipeRight || 120),
        onSwipeActiveVisual,
        onSwipeClosedVisual,
        onBeforeOpen: crossCloseOtherStrip,
        onPureTap: (e, item) => {
            item.dispatchEvent(new CustomEvent('meal-header-pure-tap', { bubbles: true }));
        },
        pureTapIf: (it) => it.classList.contains('meal-swipe')
    });

    bindSwipeBlock({
        rootSelector: '.food-swipe.food-swipe--meal-item',
        contentSelector: '.food-info-header-content',
        maxSwipe: 168,
        onSwipeActiveVisual,
        onSwipeClosedVisual,
        onBeforeOpen: crossCloseOtherStrip,
        edgeWidth: 40,
        edgeWidthLeft: 0,
        maxSwipeLeft: 0
    });

    if (!mealSwipeDocumentBound) {
        document.addEventListener('click', (e) => {
            const openedMeal = document.querySelector('.meal-swipe.open');
            if (openedMeal && !e.target.closest('.meal-swipe')) {
                closeSwipeRowVisual(openedMeal, onSwipeClosedVisual);
            }

            document.querySelectorAll('.food-swipe.food-swipe--meal-item.open, .food-swipe.food-swipe--meal-item.open-left').forEach((openedFood) => {
                if (!e.target.closest('.food-swipe')) {
                    closeSwipeRowVisual(openedFood, onSwipeClosedVisual);
                }
            });
        });

        mealSwipeDocumentBound = true;
    }
}
