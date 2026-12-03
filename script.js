import { initializeApp } from "firebase/app";
import { registerPlugin } from '@capacitor/core';
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import {
    cleanupSupplementTransientUi,
    isSupplementsTableViewActive,
    preservePendingSupplementTableChanges
} from './ui/supplement-page-bridge.js';

import { resolveSwipePanAxis } from './gestures.js';
import { deriveAppViewPolicy } from './ui/app-view-policy.js';
import {
    isTrainingReorderDomCurrent,
    TRAINING_REORDER_SAFETY_TIMEOUT_MS
} from './ui/training-reorder-lifecycle.js';
import { cancelTransientGestures } from './ui/transient-gesture-registry.js';
import {
    attachSwipeRow,
    closeSwipeRowVisual,
    SWIPE_SPRING_EASE,
    SWIPE_SPRING_MS
} from './swipe-engine.js';
import {
    escapeHtml,
    sanitizeMediaUrl,
    sanitizeNavigationUrl,
    toCssUrl
} from './utils/security.js';
import {
    configureProfilePage,
    renderProfilePage as renderProfilePageContent
} from './pages/profile.js';

let mealPageModule = null;
let mealPageModulePromise = null;
let reportsPageModule = null;
let reportsPageModulePromise = null;
let supplementPageModule = null;
let supplementPageModulePromise = null;
let syncHistoryPageModulePromise = null;
let actionHistoryPageModule = null;
let actionHistoryPageModulePromise = null;
let supportPageModulePromise = null;
let accountSecurityPageModulePromise = null;
const lazyPageRenderTokens = new Map();
const deferredFullRenderTokens = new Map();

function loadMealPageModule() {
    if (mealPageModule) return Promise.resolve(mealPageModule);
    if (!mealPageModulePromise) {
        mealPageModulePromise = import('./pages/meal.js')
            .then((module) => {
                mealPageModule = module;
                return module;
            })
            .catch((error) => {
                mealPageModulePromise = null;
                throw error;
            });
    }
    return mealPageModulePromise;
}

function loadReportsPageModule() {
    if (reportsPageModule) return Promise.resolve(reportsPageModule);
    if (!reportsPageModulePromise) {
        reportsPageModulePromise = import('./pages/reports.js')
            .then((module) => {
                reportsPageModule = module;
                return module;
            })
            .catch((error) => {
                reportsPageModulePromise = null;
                throw error;
            });
    }
    return reportsPageModulePromise;
}

function loadSupplementPageModule() {
    if (supplementPageModule) return Promise.resolve(supplementPageModule);
    if (!supplementPageModulePromise) {
        supplementPageModulePromise = import('./pages/supplement.js')
            .then((module) => {
                supplementPageModule = module;
                return module;
            })
            .catch((error) => {
                supplementPageModulePromise = null;
                throw error;
            });
    }
    return supplementPageModulePromise;
}

function prefetchAppPageModule(pageName) {
    if (pageName === 'meal') return loadMealPageModule();
    if (pageName === 'reports') return loadReportsPageModule();
    if (pageName === 'supplements') return loadSupplementPageModule();
    return Promise.resolve(null);
}

window.prefetchAppPageModule = (pageName) => {
    return prefetchAppPageModule(pageName).catch((error) => {
        console.warn(`[lazy-page] ${pageName} prefetch failed:`, error);
        throw error;
    });
};

function deferFullRenderUntilPageModuleReady(pageKey, loader) {
    const token = Symbol(pageKey);
    deferredFullRenderTokens.set(pageKey, token);
    void loader()
        .then(() => {
            if (
                deferredFullRenderTokens.get(pageKey) === token
                && state.currentPage === pageKey
            ) {
                render();
            }
        })
        .catch((error) => {
            console.error(`[lazy-page] ${pageKey} preload failed:`, error);
            if (state.currentPage === pageKey) {
                showToast('РќРµ СѓРґР°Р»РѕСЃСЊ РѕС‚РєСЂС‹С‚СЊ СЃС‚СЂР°РЅРёС†Сѓ. РџРѕРїСЂРѕР±СѓР№С‚Рµ РµС‰С‘ СЂР°Р·.');
            }
        });
}

function renderLazyPage(loader, exportName, expectedPage) {
    const renderToken = Symbol(expectedPage);
    lazyPageRenderTokens.set(expectedPage, renderToken);
    return loader()
        .then((module) => {
            if (
                state.currentPage !== expectedPage
                || lazyPageRenderTokens.get(expectedPage) !== renderToken
            ) {
                return;
            }
            const renderPage = module?.[exportName];
            if (typeof renderPage !== 'function') {
                throw new Error(`Page renderer "${exportName}" is unavailable`);
            }
            return renderPage();
        })
        .catch((error) => {
            console.error(`[lazy-page] ${expectedPage} failed:`, error);
            if (state.currentPage === expectedPage) {
                showToast('Не удалось открыть страницу. Попробуйте ещё раз.');
            }
        });
}

function renderMealPage() {
    return renderLazyPage(loadMealPageModule, 'renderMealPage', 'meal');
}

function renderReportsPage() {
    return renderLazyPage(loadReportsPageModule, 'renderReportsPage', 'reports');
}

function renderSupplementsPage() {
    return renderLazyPage(loadSupplementPageModule, 'renderSupplementsPage', 'supplements');
}

function renderCycleReportPage(htmlContent) {
    return loadSupplementPageModule()
        .then((module) => {
            if (state.currentPage === 'cycleReport') {
                return module.renderCycleReportPage?.(htmlContent);
            }
        })
        .catch((error) => {
            console.error('[supplements] render cycle report failed:', error);
            if (state.currentPage === 'cycleReport') {
                showToast('РќРµ СѓРґР°Р»РѕСЃСЊ РѕС‚РєСЂС‹С‚СЊ РѕС‚С‡С‘С‚.');
            }
        });
}

function openPdfDateModal(cycle) {
    void loadSupplementPageModule()
        .then((module) => module.openPdfDateModal?.(cycle))
        .catch((error) => {
            console.error('[supplements] open PDF modal failed:', error);
            showToast('РќРµ СѓРґР°Р»РѕСЃСЊ РѕС‚РєСЂС‹С‚СЊ С„РѕСЂРјРёСЂРѕРІР°РЅРёРµ РѕС‚С‡С‘С‚Р°.');
        });
}

function closeSupplementDayDetailsPage() {
    if (supplementPageModule?.closeSupplementDayDetailsPage) {
        return supplementPageModule.closeSupplementDayDetailsPage();
    }
    void loadSupplementPageModule()
        .then((module) => module.closeSupplementDayDetailsPage?.())
        .catch((error) => console.error('[supplements] close day details failed:', error));
}

function renderProfilePage() {
    configureProfilePage({
        createElement,
        showToast,
        render,
        openConfirmModal,
        isOfflineModeActive,
        getOfflineWorkSettings,
        changeOfflineWorkEnabled,
        openSynchronizationHistory: openAppSynchronizationHistory,
        createAppleHealthImportToken,
        getAppleHealthImportSettings,
        saveCabinetUserProfile,
        refreshUserProfileFromServer,
        buildPublicCodeVisualElement,
        copyTextToClipboard,
        fetchPendingTrainerInvites,
        acceptTrainerInviteClient,
        rejectTrainerInviteClient,
        fetchLinkedTrainersForClient,
        disconnectLinkedTrainerClient,
        fetchOwnCyclesForClientAccess,
        saveLinkedTrainerCycleAccess
    });
    return renderLazyPage(
        () => Promise.resolve({ renderProfilePage: renderProfilePageContent }),
        'renderProfilePage',
        'profile'
    );
}

function renderSyncHistoryPage() {
    if (!syncHistoryPageModulePromise) {
        syncHistoryPageModulePromise = import('./pages/sync-history.js');
    }
    return renderLazyPage(
        () => syncHistoryPageModulePromise,
        'renderSyncHistoryPage',
        'syncHistory'
    );
}

function loadActionHistoryPageModule() {
    if (actionHistoryPageModule) return Promise.resolve(actionHistoryPageModule);
    if (!actionHistoryPageModulePromise) {
        actionHistoryPageModulePromise = import('./pages/action-history.js')
            .then((module) => {
                actionHistoryPageModule = module;
                return module;
            })
            .catch((error) => {
                actionHistoryPageModulePromise = null;
                throw error;
            });
    }
    return actionHistoryPageModulePromise;
}

function getActionHistoryPageContext() {
    return {
        firestore: db,
        appId,
        ownerUid: getCurrentAuthUid()
    };
}

function updateActionHistoryTopBarControls(patch = {}) {
    if (typeof patch.canUndo === 'boolean') state.actionHistoryCanUndo = patch.canUndo;
    if (typeof patch.canRedo === 'boolean') state.actionHistoryCanRedo = patch.canRedo;
    if (typeof patch.busy === 'boolean') state.actionHistoryBusy = patch.busy;
    const undo = document.querySelector('.action-history-topbar__undo');
    const redo = document.querySelector('.action-history-topbar__redo');
    if (undo) undo.disabled = state.actionHistoryBusy || !state.actionHistoryCanUndo;
    if (redo) redo.disabled = state.actionHistoryBusy || !state.actionHistoryCanRedo;
}

function renderActionHistoryPage() {
    return renderLazyPage(
        () => loadActionHistoryPageModule().then((module) => {
            module.configureActionHistoryPage?.({
                createElement,
                showToast,
                getContext: getActionHistoryPageContext,
                updateControls: updateActionHistoryTopBarControls
            });
            return module;
        }),
        'renderActionHistoryPage',
        'actionHistory'
    );
}

function undoLatestAppAction() {
    return loadActionHistoryPageModule()
        .then((module) => module.undoLatestAction?.())
        .catch((error) => {
            console.error('[action-history] undo failed:', error);
            showToast('Не удалось отменить действие');
        });
}

function redoLatestAppAction() {
    return loadActionHistoryPageModule()
        .then((module) => module.redoLatestAction?.())
        .catch((error) => {
            console.error('[action-history] redo failed:', error);
            showToast('Не удалось вернуть действие');
        });
}

function renderSupportPage() {
    if (!supportPageModulePromise) {
        supportPageModulePromise = import('./pages/support.js');
    }
    return renderLazyPage(() => supportPageModulePromise, 'renderSupportPage', 'support');
}

function renderAccountSecurityPage() {
    if (!accountSecurityPageModulePromise) {
        accountSecurityPageModulePromise = import('./pages/account-security.js');
    }
    return renderLazyPage(() => accountSecurityPageModulePromise, 'renderAccountSecurityPage', 'accountSecurity');
}

function resetMealsState() {
    mealPageModule?.resetMealsState?.();
}

function destroyMealShellState() {
    mealPageModule?.destroyMealShellState?.();
}

function recoverMealPageAfterForeground() {
    mealPageModule?.recoverMealPageAfterForeground?.();
}

async function clearMealCycleIndexedCache(cycleId) {
    const module = await loadMealPageModule();
    return module.clearMealCycleIndexedCache?.(cycleId);
}

async function primeMealCycleLocalCacheFromDocs(mealDocs, options) {
    const module = await loadMealPageModule();
    return module.primeMealCycleLocalCacheFromDocs?.(mealDocs, options);
}

function openMealsPdfModal(cycle) {
    void loadMealPageModule()
        .then((module) => module.openMealsPdfModal?.(cycle))
        .catch((error) => {
            console.error('[meal] open PDF modal failed:', error);
            showToast('Не удалось открыть формирование отчёта.');
        });
}

function renderMealsReportPage(htmlContent) {
    void loadMealPageModule()
        .then((module) => {
            if (state.currentPage === 'mealsReport') {
                module.renderMealsReportPage?.(htmlContent);
            }
        })
        .catch((error) => {
            console.error('[meal] render report failed:', error);
            showToast('Не удалось открыть отчёт.');
        });
}
import { attachMonthCarouselSwipe } from './calendar-month-carousel.js';
import {
    initBottomNav,
    syncBottomNavAfterRender,
    syncBottomNavSyncDiagnostics,
    syncBottomNavTrialCountdown,
    setBottomNavLayoutFromAppVisibility,
    syncSupplementsBottomNavBadge,
    setMealBottomNavSuppressed
} from './nav/bottom-nav.js';
// Чтобы отключить нижнее меню: замените импорт выше на './nav/bottom-nav.stub.js'
import {
    initializeAuth,
    browserLocalPersistence,
    indexedDBLocalPersistence,
    browserSessionPersistence,
    beforeAuthStateChanged,
    connectAuthEmulator,
    onAuthStateChanged,
    createUserWithEmailAndPassword,
    EmailAuthProvider,
    reauthenticateWithCredential,
    sendPasswordResetEmail,
    signInWithEmailAndPassword,
    signInWithCustomToken,
    signOut,
    updatePassword
} from "firebase/auth";
import {
    clearIndexedDbPersistence,
    connectFirestoreEmulator,
    disableNetwork,
    enableNetwork,
    initializeFirestore,
    memoryLocalCache,
    persistentLocalCache,
    persistentMultipleTabManager,
    terminate
} from "firebase/firestore";
import {
    doc,
    addDoc,
    setDoc,
    updateDoc,
    deleteDoc,
    deleteField,
    onSnapshot,
    collection,
    getDocs,
    getDocsFromCache,
    getDoc,
    getDocFromCache,
    getDocFromServer,
    query,
    where,
    runTransaction,
    serverTimestamp,
    waitForPendingWrites,
    writeBatch,
    arrayUnion
} from "./offline/firestore-ops.js";

// 🔥 ДОБАВЛЯЕМ ИМПОРТЫ ДЛЯ FIREBASE STORAGE
import {
    connectStorageEmulator,
    getStorage,
    ref,
    uploadBytesResumable,
    getDownloadURL
} from "firebase/storage";
import {
    initNetworkMonitoring,
    getNetworkStatusSnapshot,
    refreshNetworkStatus,
    subscribeNetworkStatus,
    isNetworkOffline
} from './offline/network-status.js';
import {
    getProgramExercisesDraftSignature,
    isAppDataListenerContextCurrent,
    isProgramExercisesDraftSessionCurrent,
    isTransientAppShellSnapshot,
    readProgramExercisesDraft,
    reconcileAppShellSnapshotItems,
    reconcileTrainerClientsSnapshot,
    readAppShellSnapshot,
    removeProgramExercisesDraft,
    writeProgramExercisesDraft,
    writeAppShellSnapshot
} from './offline/app-shell-cache.js';
import {
    getOfflineWorkPolicySnapshot,
    isOfflineWorkEnabled,
    isOnlineOnlyWorkMode,
    purgeOfflineAppDataStorage,
    reconcileOfflineWorkPreference,
    setOfflineWorkPreference
} from './offline/offline-work-policy.js';
import { getSyncStatusSnapshot, subscribeSyncStatus } from './offline/sync-status.js';
import {
    cacheMediaBlobForUrl,
    cacheRemoteMediaUrl,
    deleteCachedMediaUrl,
    getCachedMediaObjectUrl,
    getCachedMediaObjectUrlSync,
    preloadMediaUrls as preloadOfflineMediaUrls,
    purgeAllCachedMediaStorage,
    scheduleMediaCacheMaintenance,
    warmCachedMediaUrls as warmOfflineMediaUrls
} from './offline/media-cache.js';
import {
    attachPendingMediaTarget,
    completePendingMediaUpload,
    deletePendingMediaUpload,
    getPendingMediaRecord,
    getPendingMediaObjectUrl,
    getPendingMediaObjectUrlSync,
    getPendingMediaResolvedUrlSync,
    getPendingMediaTargetRetryDelayMs,
    isPendingMediaUrl as isPendingMediaUrlFromQueue,
    listPendingMediaUploads,
    preparePendingMediaUploadsForVerifiedSession,
    pruneStalePendingMediaDrafts,
    quarantinePendingMediaUploads,
    queuePendingMediaFile,
    recoverInterruptedPendingMediaUploads,
    releasePendingMediaObjectUrls,
    removePendingMediaTarget,
    removePendingMediaTargetsForDocumentPath,
    subscribePendingMediaQueue,
    updatePendingMediaCacheState,
    updatePendingMediaState,
    updatePendingMediaTargetState
} from './offline/pending-media-queue.js';
import {
    cloneProgramExercisesSnapshot,
    createProgram,
    deleteProgram,
    queueProgramExercisesSave as queueProgramExercisesSaveViaRepository,
    updateProgramDocument,
    updateProgramOrder
} from './offline/repositories/programs-repository.js';
import { createClient, deleteClient, updateClient } from './offline/repositories/clients-repository.js';
import { createCycle, deleteCycle, updateCycle } from './offline/repositories/cycles-repository.js';
import { createSupportTicket } from './offline/repositories/support-repository.js';
import {
    clearDurableMutationQueueSession,
    configureDurableActionHistory,
    flushDurableFirestoreMutations,
    getDurableMutationDependencyForPath,
    getDurableMutationDependencyState,
    inspectDurableFirestoreMutation,
    listPendingDurableFirestoreMutations,
    projectPendingDurableCollectionSnapshot,
    projectPendingDurableDocumentSnapshot,
    quarantineDurableFirestoreMutations,
    replayDurableFirestoreMutations,
    resolveQuarantinedDurableMutation,
    retryDurableFirestoreMutation,
    scheduleDurableFirestoreBatch,
    scheduleDurableFirestoreMutation,
    subscribeDurableMutationQueue
} from './offline/durable-mutation-queue.js';
import {
    beginSessionWriteCheck,
    clearSessionWriteGate,
    evaluateSessionBoundRecord,
    getSessionWriteRecordContext,
    getSessionWriteGateSnapshot,
    isLegacySessionClaimPayload,
    isSessionWriteSyncAllowed,
    isVerifiedSessionApiPayload,
    markSessionWriteGateOffline,
    markSessionWriteGateRevoked,
    markSessionWriteGateVerified,
    subscribeSessionWriteGate
} from './offline/session-write-gate.js';
import { buildSyncDiagnosticsSnapshot } from './offline/sync-diagnostics.js';
import {
    createSyncJournalId,
    getMediaSyncTitle,
    upsertSyncJournalEntry
} from './offline/sync-journal.js';
import { openImageMediaPicker } from './media-picker.js';
import {
    applySupplementDoseEditsOverlay,
    applySupplementIntakeOverlay,
    queueSupplementStructureMigration,
    queueSupplementStructureCheckpoint,
    resolveSupplementStructurePlan
} from './offline/repositories/supplements-repository.js';
import {
    createJournalRecord,
    deleteJournalRecord,
    deleteJournalRecordsByIds,
    findMatchingPlannedJournalRecordIds,
    moveCompletedJournalRecordToDate,
    replacePlannedTrainingWithCompleted
} from './offline/repositories/journal-repository.js';

configureDurableActionHistory({ enabled: true });

const LocalBuildInfo = registerPlugin('LocalBuildInfo');

const TD_STARTUP_PERF_PREFIX = 'td-startup:';
const TD_STARTUP_PERF_STORAGE_KEY = 'trainingDiary:lastStartupPerf:v1';
const tdStartupPerfEvents = [];
let tdStartupPerfFinalized = false;
let tdStartupLoadingStatusText = '';
let tdStartupLoadingStatusTimer = 0;

function setStartupLoadingStatus(text, options = {}) {
    const nextText = String(text || '').trim();
    if (!nextText) return;

    const statusEl = document.getElementById('loading-status-text');
    if (!statusEl) return;
    if (!options.force && tdStartupLoadingStatusText === nextText) return;

    tdStartupLoadingStatusText = nextText;

    if (tdStartupLoadingStatusTimer) {
        window.clearTimeout(tdStartupLoadingStatusTimer);
        tdStartupLoadingStatusTimer = 0;
    }

    if (options.instant === true || !statusEl.textContent) {
        statusEl.textContent = nextText;
        statusEl.classList.remove('loader-status-text--updating');
        return;
    }

    statusEl.classList.add('loader-status-text--updating');
    tdStartupLoadingStatusTimer = window.setTimeout(() => {
        statusEl.textContent = nextText;
        statusEl.classList.remove('loader-status-text--updating');
        tdStartupLoadingStatusTimer = 0;
    }, 90);
}

function markStartup(label, meta = {}) {
    const normalizedLabel = String(label || '').trim();
    if (!normalizedLabel) return null;

    const at = Math.round(performance.now() * 10) / 10;
    const name = `${TD_STARTUP_PERF_PREFIX}${normalizedLabel}`;
    try {
        performance.mark(name);
    } catch (_) {}

    tdStartupPerfEvents.push({
        label: normalizedLabel,
        at,
        meta: meta && typeof meta === 'object' ? { ...meta } : {}
    });

    return name;
}

function getStartupEvent(label) {
    for (let i = tdStartupPerfEvents.length - 1; i >= 0; i -= 1) {
        if (tdStartupPerfEvents[i]?.label === label) return tdStartupPerfEvents[i];
    }
    return null;
}

function getStartupDuration(startLabel, endLabel) {
    const start = getStartupEvent(startLabel);
    const end = getStartupEvent(endLabel);
    if (!start || !end) return null;
    return Math.max(0, Math.round((end.at - start.at) * 10) / 10);
}

function measureStartup(label, startLabel, endLabel) {
    try {
        performance.measure(
            `${TD_STARTUP_PERF_PREFIX}${label}`,
            `${TD_STARTUP_PERF_PREFIX}${startLabel}`,
            `${TD_STARTUP_PERF_PREFIX}${endLabel}`
        );
    } catch (_) {}
    return getStartupDuration(startLabel, endLabel);
}

function buildStartupPerfReport(reason = 'loader-hide') {
    const durations = {
        indexToModuleStartMs: measureStartup('index-to-module-start', 'index-before-module', 'script-module-start'),
        firebaseInitMs: measureStartup('firebase-init', 'firebase-init-start', 'firebase-init-end'),
        authRestoreWaitMs: measureStartup('auth-restore-wait', 'auth-listener-registered', 'auth-restored'),
        authBootstrapMs: measureStartup('auth-bootstrap', 'auth-state-changed-start', 'loader-hide-called'),
        sessionMetaMs: measureStartup('session-meta', 'session-meta-start', 'session-meta-end'),
        sessionClaimMs: measureStartup('session-claim', 'session-claim-start', 'session-claim-end'),
        profileCacheMs: measureStartup('profile-cache', 'profile-cache-start', 'profile-cache-end'),
        dynamicListenersMs: measureStartup('dynamic-listeners', 'dynamic-listeners-start', 'dynamic-listeners-end'),
        firstRenderMs: measureStartup('first-render', 'first-render-start', 'first-render-end'),
        firstFrameAfterRenderMs: measureStartup('first-frame-after-render', 'first-render-start', 'first-frame-after-render'),
        renderToFrameMs: measureStartup('render-to-frame', 'first-render-end', 'first-frame-after-render'),
        loaderDelayMs: measureStartup('loader-delay', 'loader-hide-scheduled', 'loader-hide-called'),
        totalVisibleLoaderMs: measureStartup('total-visible-loader', 'index-before-module', 'loader-hide-called')
    };

    return {
        reason,
        createdAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        online: navigator.onLine,
        currentPage: state?.currentPage || null,
        currentMode: state?.currentMode || null,
        selectedCycleId: state?.selectedCycleId || null,
        eventCount: tdStartupPerfEvents.length,
        events: tdStartupPerfEvents.map((event) => ({ ...event })),
        durations
    };
}

function saveStartupPerfReport(reason = 'startup-update') {
    const report = buildStartupPerfReport(reason);
    window.__TD_LAST_STARTUP_PERF__ = report;
    try {
        localStorage.setItem(TD_STARTUP_PERF_STORAGE_KEY, JSON.stringify(report));
    } catch (_) {}
    return report;
}

function finishStartupPerf(reason = 'loader-hide') {
    if (tdStartupPerfFinalized) return;
    tdStartupPerfFinalized = true;

    const report = saveStartupPerfReport(reason);

    const eventsTable = report.events.map((event) => ({
        step: event.label,
        atMs: event.at,
        ...event.meta
    }));
    const durationsTable = Object.entries(report.durations)
        .filter(([, value]) => value != null)
        .map(([step, ms]) => ({ step, ms }));

    console.groupCollapsed('[startup-perf] Training Diary startup timings');
    console.table(durationsTable);
    console.table(eventsTable);
    console.info('[startup-perf] Full report is available via window.getStartupPerf() or localStorage key:', TD_STARTUP_PERF_STORAGE_KEY);
    console.groupEnd();
}

function updateStartupPerfReport(reason = 'startup-update') {
    const report = saveStartupPerfReport(reason);
    if (!tdStartupPerfFinalized) return report;
    console.info('[startup-perf] Updated report:', reason, report.durations);
    return report;
}

window.getStartupPerf = function getStartupPerf() {
    try {
        return JSON.parse(localStorage.getItem(TD_STARTUP_PERF_STORAGE_KEY) || 'null');
    } catch (_) {
        return window.__TD_LAST_STARTUP_PERF__ || null;
    }
};

if (Number.isFinite(window.__TD_STARTUP_BOOT_TS__)) {
    tdStartupPerfEvents.push({
        label: 'index-before-module',
        at: Math.round(window.__TD_STARTUP_BOOT_TS__ * 10) / 10,
        meta: { source: 'index.html' }
    });
}

markStartup('script-module-start', {
    sinceIndexMs: Number.isFinite(window.__TD_STARTUP_BOOT_TS__)
        ? Math.round((performance.now() - window.__TD_STARTUP_BOOT_TS__) * 10) / 10
        : null
});
setStartupLoadingStatus('Запускаем приложение...', { instant: true });

document.addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true });

// =================================================================
// ✅ ВАША РЕАЛЬНАЯ КОНФИГУРАЦИЯ FIREBASE
// =================================================================
const TD_E2E_MODE = import.meta.env.VITE_TD_E2E === '1';
const TD_E2E_PROJECT_ID = 'demo-training-diary-e2e';
const TD_E2E_FUNCTION_REGION = 'us-central1';
const TD_E2E_SESSION_FUNCTIONS = Object.freeze({
    '/api/session/claim': 'claimExclusiveSession',
    '/api/session/validate': 'validateExclusiveSession',
    '/api/session/release': 'releaseExclusiveSession'
});
const firebaseConfig = TD_E2E_MODE ? {
    apiKey: 'demo-api-key',
    authDomain: `${TD_E2E_PROJECT_ID}.firebaseapp.com`,
    projectId: TD_E2E_PROJECT_ID,
    storageBucket: `${TD_E2E_PROJECT_ID}.appspot.com`,
    messagingSenderId: '000000000000',
    appId: '1:000000000000:web:e2e000000000000000000'
} : {
    // ВСТАВЛЕНЫ ВАШИ КЛЮЧИ:
    apiKey: "AIzaSyBRh4hOexYttvkts5AcOxi4bg3Yp7-2d90",
    authDomain: "training-diary-51f0f.firebaseapp.com",
    projectId: "training-diary-51f0f",
    storageBucket: "training-diary-51f0f.firebasestorage.app",
    messagingSenderId: "332026731208",
    appId: "1:332026731208:web:3fa953b94700d00349e3fd"
};

// 🔥 ВСТАВЬТЕ СКОПИРОВАННОЕ ИМЯ ЗДЕСЬ (например, 'oqsxplh6x')

const CLOUDINARY_CLOUD_NAME = 'dck5p8h6x';
const CLOUDINARY_UPLOAD_PRESET = 'training_diary';
const LAST_SELECTED_CYCLE_STORAGE_PREFIX = 'trainingDiary:lastSelectedCycle:v1';
const LOCAL_BUILD_TRIAL_STARTED_AT_KEY = 'trainingDiary:localBuildTrialStartedAt:v1';
const LOCAL_BUILD_TRIAL_BUILD_STAMP_KEY = 'trainingDiary:localBuildTrialBuildStamp:v1';
const LOCAL_BUILD_TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const FIRESTORE_PERSISTENT_CACHE_BYTES = 100 * 1024 * 1024;


// Используем projectId в качестве уникального ID приложения для структуры базы
const appId = firebaseConfig.projectId;
const EXCLUSIVE_SESSION_DOC_ID = 'authSession';
const EXCLUSIVE_SESSION_DEVICE_ID_KEY = `trainingDiary:exclusiveSessionDeviceId:${appId}`;
const EXCLUSIVE_SESSION_NOTICE_KEY = `trainingDiary:exclusiveSessionNotice:${appId}`;
const initialAuthToken = null;
const APPLE_HEALTH_CAPACITOR_CALLBACK_SCHEME = 'App';
const APPLE_HEALTH_ACTIVE_SYNC_REQUEST_KEY = `trainingDiary:appleHealthActiveSync:${appId}`;
const APPLE_HEALTH_LAST_SYNC_RETURN_KEY = `trainingDiary:appleHealthLastSyncReturn:${appId}`;
const APPLE_HEALTH_SYNC_REQUEST_TTL_MS = 30 * 60 * 1000;

function createAppleHealthSyncRequestId() {
    try {
        if (typeof crypto?.randomUUID === 'function') {
            return crypto.randomUUID();
        }
    } catch (_) {}

    return `apple-health-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readStoredAppleHealthSyncRequest() {
    try {
        const raw = localStorage.getItem(APPLE_HEALTH_ACTIVE_SYNC_REQUEST_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;

        const request = {
            requestId: String(parsed.requestId || '').trim(),
            date: String(parsed.date || '').trim(),
            target: String(parsed.target || '').trim(),
            startedAt: Number(parsed.startedAt || 0),
            baselineSignature: String(parsed.baselineSignature || ''),
            launchAttempts: Math.max(1, Number(parsed.launchAttempts || 1) || 1),
            lastLaunchedAt: Number(parsed.lastLaunchedAt || parsed.startedAt || 0)
        };
        if (!request.requestId || !request.date || !request.target || !request.startedAt) {
            localStorage.removeItem(APPLE_HEALTH_ACTIVE_SYNC_REQUEST_KEY);
            return null;
        }
        if (Date.now() - request.startedAt > APPLE_HEALTH_SYNC_REQUEST_TTL_MS) {
            localStorage.removeItem(APPLE_HEALTH_ACTIVE_SYNC_REQUEST_KEY);
            return null;
        }
        return request;
    } catch (_) {
        return null;
    }
}

function storeAppleHealthSyncRequest(request) {
    try {
        localStorage.setItem(APPLE_HEALTH_ACTIVE_SYNC_REQUEST_KEY, JSON.stringify(request));
        return true;
    } catch (_) {
        return false;
    }
}

function clearAppleHealthSyncRequest(requestId = '') {
    const active = readStoredAppleHealthSyncRequest();
    if (requestId && active?.requestId && active.requestId !== requestId) return;
    try {
        localStorage.removeItem(APPLE_HEALTH_ACTIVE_SYNC_REQUEST_KEY);
    } catch (_) {}
}

export function supersedeAppleHealthSyncForManualEntry(date = '') {
    const targetDate = String(date || '').trim();
    const active = readStoredAppleHealthSyncRequest();
    const pending = state?.appleHealthSyncReturn || null;
    const activeMatches = Boolean(active && (!targetDate || active.date === targetDate));
    const pendingMatches = Boolean(pending && (!targetDate || pending.date === targetDate));
    const superseded = activeMatches ? active : pendingMatches ? pending : null;

    if (activeMatches) clearAppleHealthSyncRequest(active.requestId);
    if (pendingMatches) {
        pending._superseded = true;
        state.appleHealthSyncReturn = null;
        state.appleHealthSyncToastShown = false;
    }

    return superseded ? {
        requestId: String(superseded.requestId || '').trim(),
        date: String(superseded.date || '').trim(),
        target: String(superseded.target || '').trim(),
        startedAt: Math.max(0, Number(superseded.startedAt) || 0)
    } : null;
}

function consumeAppleHealthSyncReturn(payload) {
    if (!payload?.requestId) return null;

    try {
        const lastProcessed = JSON.parse(localStorage.getItem(APPLE_HEALTH_LAST_SYNC_RETURN_KEY) || 'null');
        if (lastProcessed?.requestId === payload.requestId) return null;
    } catch (_) {}

    const active = readStoredAppleHealthSyncRequest();
    if (!active) return null;
    if (
        active.requestId !== payload.requestId
        || active.date !== payload.date
        || active.target !== payload.target
    ) {
        return null;
    }

    const resolved = {
        ...payload,
        startedAt: active.startedAt,
        baselineSignature: active.baselineSignature
    };

    clearAppleHealthSyncRequest(active.requestId);
    try {
        localStorage.setItem(APPLE_HEALTH_LAST_SYNC_RETURN_KEY, JSON.stringify({
            requestId: active.requestId,
            handledAt: Date.now()
        }));
    } catch (_) {}

    return resolved;
}

function retryAppleHealthSyncAfterStaleReturn(payload) {
    if (!isCapacitorNativePlatform()) return false;

    const active = readStoredAppleHealthSyncRequest();
    if (!active || active.launchAttempts >= 2) return false;
    if (active.requestId === String(payload?.requestId || '').trim()) return false;
    if (Date.now() - active.startedAt > 2 * 60 * 1000) return false;

    const shortcutUrl = sanitizeNavigationUrl(
        buildAppleHealthShortcutUrl(active),
        {
            allowedProtocols: ['shortcuts:'],
            allowedHosts: ['x-callback-url']
        }
    );
    if (!shortcutUrl) return false;

    const retriedRequest = {
        ...active,
        launchAttempts: active.launchAttempts + 1,
        lastLaunchedAt: Date.now()
    };
    if (!storeAppleHealthSyncRequest(retriedRequest)) return false;

    window.setTimeout(() => {
        const current = readStoredAppleHealthSyncRequest();
        if (current?.requestId !== retriedRequest.requestId) return;
        window.location.href = shortcutUrl;
    }, 250);
    return true;
}

function parseAppleHealthSyncReturnUrl(rawUrl) {
    try {
        if (!rawUrl) return null;
        const url = new URL(String(rawUrl));
        if (!url.searchParams.has('appleHealthSync')) return null;

        return {
            status: String(url.searchParams.get('status') || 'done'),
            date: String(url.searchParams.get('appleHealthDate') || '').trim(),
            target: String(url.searchParams.get('appleHealthTarget') || '').trim(),
            requestId: String(url.searchParams.get('appleHealthRequestId') || '').trim(),
            startedAt: Number(url.searchParams.get('appleHealthStartedAt') || 0)
        };
    } catch (_) {
        return null;
    }
}

function readAppleHealthSyncReturnParams() {
    const payload = parseAppleHealthSyncReturnUrl(window.location.href);
    if (!payload) return null;
    const resolvedPayload = consumeAppleHealthSyncReturn(payload);
    if (!resolvedPayload) retryAppleHealthSyncAfterStaleReturn(payload);

    try {
        const url = new URL(window.location.href);
        url.searchParams.delete('appleHealthSync');
        url.searchParams.delete('appleHealthDate');
        url.searchParams.delete('appleHealthTarget');
        url.searchParams.delete('appleHealthRequestId');
        url.searchParams.delete('appleHealthStartedAt');
        url.searchParams.delete('status');
        const cleanSearch = url.searchParams.toString();
        const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash || ''}`;
        window.history.replaceState({}, '', cleanUrl);

        return resolvedPayload;
    } catch (_) {
        return null;
    }
}

const initialAppleHealthSyncReturn = readAppleHealthSyncReturnParams();
// =================================================================

if (!firebaseConfig || Object.keys(firebaseConfig).length === 0) {
    console.error("Firebase config is missing. Please provide it for the app to work correctly.");
}

// ==========================================================
// 🚀 ИНИЦИАЛИЗАЦИЯ FIREBASE
// ==========================================================

setStartupLoadingStatus('Инициализируем Firebase...');
markStartup('firebase-init-start');
const app = initializeApp(firebaseConfig);
const offlineStoragePreparationPromise = isOnlineOnlyWorkMode()
    ? Promise.all([
        purgeOfflineAppDataStorage(),
        purgeAllCachedMediaStorage()
    ]).catch((error) => {
        console.warn('[offline-policy] app cache cleanup failed:', error);
        return null;
    })
    : Promise.resolve(null);

const db = (() => {
    const useMemoryCache = TD_E2E_MODE || isOnlineOnlyWorkMode();
    const firestoreOptions = useMemoryCache
        ? {
            localCache: memoryLocalCache(),
            ...(TD_E2E_MODE
                ? {
                    // WebKit can leave emulator streaming Listen requests pending indefinitely.
                    experimentalForceLongPolling: true
                }
                : {})
        }
        : {
            localCache: persistentLocalCache({
                cacheSizeBytes: FIRESTORE_PERSISTENT_CACHE_BYTES,
                tabManager: persistentMultipleTabManager()
            })
        };
    try {
        return initializeFirestore(app, firestoreOptions);
    } catch (error) {
        console.warn('[firestore] Falling back to memory cache:', error);
        return initializeFirestore(app, {
            localCache: memoryLocalCache(),
            ...(TD_E2E_MODE ? { experimentalForceLongPolling: true } : {})
        });
    }
})();
const tdE2eEmulatorHost = TD_E2E_MODE
    ? (window.location.hostname || '127.0.0.1')
    : '';
if (TD_E2E_MODE) {
    connectFirestoreEmulator(db, tdE2eEmulatorHost, 8080);
}
const keepOnlineOnlyFirestoreReadsEnabled = isOnlineOnlyWorkMode();
let firestoreNetworkGatePromise = offlineStoragePreparationPromise
    .then(async () => {
        if (isOnlineOnlyWorkMode()) {
            await clearIndexedDbPersistence(db).catch((error) => {
                if (String(error?.code || '') !== 'failed-precondition') {
                    console.warn('[offline-policy] Firestore cache cleanup failed:', error);
                }
            });
        }
        // Online-only mode has no durable queue or persistent Firestore cache.
        // Keep reads available while the exclusive session is checked; the
        // write guard still blocks every mutation until verification succeeds.
        return keepOnlineOnlyFirestoreReadsEnabled ? undefined : disableNetwork(db);
    })
    .catch((error) => {
        console.warn('[session] initial Firestore network pause failed:', error);
    });
let firestoreNetworkEnabledForSession = keepOnlineOnlyFirestoreReadsEnabled;

async function pauseFirestoreNetworkForSessionCheck(options = {}) {
    const keepOnlineOnlyReads = (
        options.keepOnlineOnlyReads === true
        && isOnlineOnlyWorkMode()
        && getAppNetworkStatus().online !== false
    );
    if (keepOnlineOnlyReads) {
        await firestoreNetworkGatePromise.catch(() => {});
        if (!firestoreNetworkEnabledForSession) {
            firestoreNetworkGatePromise = enableNetwork(db).then(() => {
                firestoreNetworkEnabledForSession = true;
            }).catch((error) => {
                firestoreNetworkEnabledForSession = false;
                console.warn('[session] online-only read channel resume failed:', error);
                throw error;
            });
            await firestoreNetworkGatePromise;
        }
        return;
    }
    if (!firestoreNetworkEnabledForSession) {
        await firestoreNetworkGatePromise.catch(() => {});
        return;
    }
    firestoreNetworkEnabledForSession = false;
    firestoreNetworkGatePromise = disableNetwork(db).catch((error) => {
        console.warn('[session] Firestore network pause failed:', error);
    });
    await firestoreNetworkGatePromise;
}

async function resumeFirestoreNetworkForVerifiedSession(ownerUid = '') {
    const uid = String(ownerUid || '').trim();
    if (!uid || !isSessionWriteSyncAllowed(uid)) {
        return false;
    }
    if (firestoreNetworkEnabledForSession) return true;
    await firestoreNetworkGatePromise.catch(() => {});
    if (!isSessionWriteSyncAllowed(uid)) return false;

    firestoreNetworkGatePromise = enableNetwork(db).then(() => {
        firestoreNetworkEnabledForSession = true;
    }).catch((error) => {
        firestoreNetworkEnabledForSession = false;
        console.warn('[session] Firestore network resume failed:', error);
        throw error;
    });
    await firestoreNetworkGatePromise;
    return true;
}

const auth = initializeAuth(app, {
    persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence
    ],
    popupRedirectResolver: undefined
});
const storage = getStorage(app);
if (TD_E2E_MODE) {
    connectAuthEmulator(auth, `http://${tdE2eEmulatorHost}:9099`, {
        disableWarnings: true
    });
    connectStorageEmulator(storage, tdE2eEmulatorHost, 9199);
    window.__TD_E2E__ = {
        enabled: true,
        projectId: TD_E2E_PROJECT_ID
    };
}
markStartup('firebase-init-end');
setStartupLoadingStatus('Проверяем вход...');

// ==========================================================
// 🧩 Глобальные переменные
// ==========================================================
    let userId = null;


// 🔥 НОВОЕ: Переменные для хранения функций отписки от слушателей Firebase
let programsUnsubscribe = () => {};
let journalUnsubscribe = () => {};
let clientsUnsubscribe = () => {};
let cyclesUnsubscribe = () => {};
let cyclesUnsubscribeTrainer = () => {};
let cyclesUnsubscribeClient = () => {};
let linkedTrainerAccessUnsubscribe = () => {};
let ownLinkedTrainersUnsubscribe = () => {};
let cyclesTrainerBuffer = [];
let cyclesClientBuffer = [];
let cyclesLinkKey = '';
let activeCyclesShellCacheScope = '';
let activeClientsShellCacheOwner = '';
let activeProgramsShellCacheScope = '';

const CODE_LOOKUP_WINDOW_MS = 60_000;
const CODE_LOOKUP_MAX = 20;
let codeLookupTimestamps = [];
// 🔥 ДОБАВЛЕНО: Слушатели для БАДОВ и ОТЧЕТОВ
let supplementsUnsubscribe = () => {};
let reportsUnsubscribe = () => {};
let supplementListenerGeneration = 0;
let dynamicListenerGeneration = 0;
let cycleDataListenerGeneration = 0;
let networkMonitoringCleanup = () => {};
let syncStatusUnsubscribe = () => {};
let networkStatusUnsubscribe = () => {};
let durableMutationQueueUnsubscribe = () => {};
let pendingMediaQueueUnsubscribe = () => {};
let sessionWriteGateUnsubscribe = () => {};
let syncDiagnosticsRefreshTimer = 0;
let authSessionUnsubscribe = () => {};
let exclusiveSessionMeta = null;
let exclusiveSessionClaimPromise = null;
let exclusiveSessionClaimFingerprint = '';
let exclusiveSessionInFlightFingerprint = '';
let exclusiveSessionValidationPromise = null;
let exclusiveSessionValidationRetryTimer = 0;
let exclusiveSessionSignOutPromise = null;
let exclusiveSessionReauthPromise = null;
let exclusiveSessionReauthEventUid = '';
let exclusiveSessionReauthEventTimer = 0;
let exclusiveSessionWasOnline = getNetworkStatusSnapshot().online !== false;
let exclusiveSessionWriteLockState = null;
let exclusiveSessionReadOnlyOverlay = null;
let pendingExclusiveSessionLoginAttempt = null;
let exclusiveSessionTakeoverConfirmedUid = '';
let appBackgroundedAt = 0;
let foregroundRecoveryPromise = null;
let pendingMediaUploadFlushPromise = null;
let pendingMediaRetryWakeTimer = 0;
let activeDirectMediaUploads = 0;
const cyclePreloadInFlight = new Map();
const cyclePreloadCompletedAt = new Map();
const localMediaWarmInFlight = new Set();
const localMediaWarmCompletedAt = new Map();
const LOCAL_MEDIA_WARM_TTL_MS = 30_000;
const OFFLINE_MEDIA_DECODE_CACHE_LIMIT = 240;
const offlineMediaDecodedImageCache = new Map();
const offlineMediaDecodeInFlight = new Set();
let suppressProgramDetailsTapUntil = 0;

const EXCLUSIVE_SESSION_TAKEOVER_TITLE = 'Аккаунт уже открыт на другом устройстве';
const EXCLUSIVE_SESSION_SIGNED_OUT_MESSAGE = 'Вход выполнен на другом устройстве. Это устройство вышло из аккаунта, чтобы уменьшить риск перезаписи данных.';
const EXCLUSIVE_SESSION_READ_ONLY_MESSAGE = 'Аккаунт открыт на другом устройстве. Это устройство переведено в режим только чтения, чтобы уменьшить риск перезаписи данных.';



// --- УПРАВЛЕНИЕ СОСТОЯНИЕМ ---
let state = {
    currentMode: null,
    currentPage: 'modeSelect',
    previousPage: 'programs',
    lastProgramsPage: 'programs', // or 'programsInCycle' or 'programDetails'

    cycles: [],
    selectedCycleId: null,
    programs: [],
    journal: [],
    clients: [],
    isClientsLoading: false,
    isCyclesLoading: false,
    selectedClientId: null,
    selectedProgramIdForDetails: null,
    programDetailsOrigin: null,
    expandedExerciseId: null,
    editingSetId: null,
    lastClickedExerciseId: null,
    openSwipedExerciseId: null, // ID упражнения, у которого открыт свайп
    openSide: null, // 'left' или 'right'



    // Журнал
    selectedJournalCategory: '',
    selectedJournalProgram: '',

    // БАДы (План приема)
    supplementPlan: null, // Будет содержать текущий план для selectedCycleId
    supplementPlanBase: null,
    supplementDoseEdits: {},
    supplementStructureDocs: [],
    supplementStructureConflicts: [],
    supplementStructureCheckpointSignature: '',
    supplementStructureMigrationCycleId: '',
    supplementIntake: {},
    isSupplementPlanLoading: false,
    supplementPlanLoadError: '',

    // Отчеты
    reports: [],
    selectedReportId: null, // Для редактирования
    reportsSummaryRange: null,

    // 🍽️ ПИТАНИЕ 👇
    selectedFoods: new Set(),
    mealView: 'main',
    mealBarcodeScannerOpen: false,
    currentMealId: null,
    mealSearchTab: 'all',
    /** Вкладка «база»: английская (FatSecret) или заглушка «база пользователей». */
    mealSearchBaseMode: 'english',
    mealSearchSortByTab: {
    all: 'recentlyUsed',
    products: 'new',
    recipes: 'new'
    },
    mealSearchScrollByTab: { all: 0, products: 0, recipes: 0 },

    recipeFoodSearchQuery: '',
    recipeFoodSearchScrollTop: 0,
    createFoodBackTarget: null,
    recipeSelectedFoodId: null,

    // чтобы запомнить, какую программу мы хотим открыть после загрузки данных.
    openProgramAfterLoad: null,

    mealGoal: {
        calories: '',
        protein: 0,
        fat: 0,
        carbs: 0,
        mode: 'grams' // для sheet по умолчанию
    },
    mealGoalField: null,

    mealsData: {},
    selectedDate: null,
    reportHtmlCache: null,
    selectedJournalRecord: null,
    selectedClientTrainerAccess: null,
    ownLinkedTrainersAccess: [],
    isProgramsLoading: false,

    userProfile: null,
    localBuildTrial: null,
    profileCabinetEditing: false,
    profileOriginPage: null,
    supportOriginPage: null,
    accountSecurityOriginPage: null,
    networkStatus: getNetworkStatusSnapshot(),
    syncStatus: getSyncStatusSnapshot(),
    syncDiagnostics: buildSyncDiagnosticsSnapshot(),
    pendingMealSyncReview: null,
    pendingSyncHistoryQueueKey: '',
    pendingSyncHistoryFilter: '',
    actionHistoryCanUndo: false,
    actionHistoryCanRedo: false,
    actionHistoryBusy: false,
    appleHealthSyncReturn: initialAppleHealthSyncReturn,
    appleHealthSyncToastShown: false,

    /** Снимок getBoundingClientRect карточек циклов до render() — для FLIP-анимации */
    cycleFlipPrevRects: null,

};
window.state = state;

const pendingProgramExercisesByPath = new Map();
const confirmedProgramExercisesByPath = new Map();
const restoredProgramExerciseDraftSaves = new Set();

function getProgramExercisesSignature(exercises) {
    return getProgramExercisesDraftSignature(exercises);
}

function getProgramExercisesDocumentPath(programsCollection, programId) {
    const collectionPath = String(programsCollection?.path || '').trim();
    const normalizedProgramId = String(programId || '').trim();
    return collectionPath && normalizedProgramId
        ? `${collectionPath}/${normalizedProgramId}`
        : '';
}

function getProgramExercisesPendingKey(programsCollection, programId) {
    return getProgramExercisesDocumentPath(programsCollection, programId)
        || `${String(getCurrentAuthUid() || '')}:${String(programId || '')}`;
}

function getCurrentProgramDraftSessionContext() {
    const ownerUid = getCurrentAuthUid();
    return {
        ownerUid,
        ...getSessionWriteRecordContext(ownerUid)
    };
}

function restoreProgramExercisesDraft(programsCollection, program) {
    const documentPath = getProgramExercisesDocumentPath(programsCollection, program?.id);
    const context = getCurrentProgramDraftSessionContext();
    if (!documentPath || !context.ownerUid) return null;

    const draft = readProgramExercisesDraft(context.ownerUid, documentPath);
    if (!isProgramExercisesDraftSessionCurrent(draft, context)) return null;

    const pendingKey = getProgramExercisesPendingKey(programsCollection, program.id);
    const pending = {
        documentPath,
        exercises: cloneProgramExercisesSnapshot(draft.exercises),
        signature: draft.signature || getProgramExercisesSignature(draft.exercises)
    };
    pendingProgramExercisesByPath.set(pendingKey, pending);

    const restoreKey = `${documentPath}:${pending.signature}`;
    if (!restoredProgramExerciseDraftSaves.has(restoreKey)) {
        restoredProgramExerciseDraftSaves.add(restoreKey);
        void queueProgramExercisesSaveViaRepository(
            programsCollection,
            program.id,
            pending.exercises,
            {
                delayMs: 0,
                errorMessage: 'Не удалось восстановить изменения тренировки',
                onError: (_error, errorMessage) => showToast(errorMessage)
            }
        );
    }

    return pending;
}

function confirmProgramExercisesDrafts(snapshot, programsCollection) {
    if (!snapshot || snapshot.metadata?.fromCache === true) return;
    const ownerUid = getCurrentAuthUid();
    if (!ownerUid) return;

    snapshot.docs.forEach((programSnapshot) => {
        if (programSnapshot.metadata?.hasPendingWrites === true) return;
        const documentPath = getProgramExercisesDocumentPath(programsCollection, programSnapshot.id);
        const pendingKey = getProgramExercisesPendingKey(programsCollection, programSnapshot.id);
        const draft = readProgramExercisesDraft(ownerUid, documentPath);
        const pending = pendingProgramExercisesByPath.get(pendingKey);
        const expectedSignature = String(draft?.signature || pending?.signature || '');
        if (!expectedSignature) return;

        const serverSignature = getProgramExercisesSignature(programSnapshot.data()?.exercises);
        if (serverSignature !== expectedSignature) return;

        pendingProgramExercisesByPath.delete(pendingKey);
        removeProgramExercisesDraft(ownerUid, documentPath);
        restoredProgramExerciseDraftSaves.delete(`${documentPath}:${expectedSignature}`);
    });
}

function rememberConfirmedProgramExercises(snapshot, programsCollection) {
    if (!snapshot || snapshot.metadata?.fromCache === true || !programsCollection?.path) return;
    snapshot.docs.forEach((programSnapshot) => {
        if (programSnapshot.metadata?.hasPendingWrites === true) return;
        const documentPath = getProgramExercisesDocumentPath(programsCollection, programSnapshot.id);
        if (!documentPath) return;
        confirmedProgramExercisesByPath.set(
            documentPath,
            cloneProgramExercisesSnapshot(programSnapshot.data()?.exercises)
        );
    });
}

function clearProgramExercisesDraft(programsCollection, programId) {
    const documentPath = getProgramExercisesDocumentPath(programsCollection, programId);
    const pendingKey = getProgramExercisesPendingKey(programsCollection, programId);
    const ownerUid = getCurrentAuthUid();
    const pending = pendingProgramExercisesByPath.get(pendingKey);
    pendingProgramExercisesByPath.delete(pendingKey);
    if (ownerUid && documentPath) {
        removeProgramExercisesDraft(ownerUid, documentPath);
    }
    if (pending?.signature && documentPath) {
        restoredProgramExerciseDraftSaves.delete(`${documentPath}:${pending.signature}`);
    }
}

function mergePendingProgramExercises(nextPrograms, programsCollection) {
    const incomingPrograms = Array.isArray(nextPrograms) ? nextPrograms : [];
    return incomingPrograms.map((program) => {
        const pendingKey = getProgramExercisesPendingKey(programsCollection, program.id);
        const pending = pendingProgramExercisesByPath.get(pendingKey)
            || restoreProgramExercisesDraft(programsCollection, program);
        if (!pending) return program;

        if (getProgramExercisesSignature(program.exercises) === pending.signature) {
            return program;
        }

        return {
            ...program,
            exercises: cloneProgramExercisesSnapshot(pending.exercises)
        };
    });
}

function getProgramsRenderSignature(programs) {
    return JSON.stringify(Array.isArray(programs) ? programs : [], (key, value) => (
        String(key).startsWith('__td') ? undefined : value
    ));
}

function reconcileProgramStateObjects(currentPrograms, nextPrograms) {
    const currentById = new Map(
        (Array.isArray(currentPrograms) ? currentPrograms : [])
            .map((program) => [String(program?.id || ''), program])
    );

    return (Array.isArray(nextPrograms) ? nextPrograms : []).map((nextProgram) => {
        const currentProgram = currentById.get(String(nextProgram?.id || ''));
        if (!currentProgram) return nextProgram;

        const currentExercisesById = new Map(
            (Array.isArray(currentProgram.exercises) ? currentProgram.exercises : [])
                .map((exercise) => [String(exercise?.id || ''), exercise])
        );
        const reconciledExercises = (Array.isArray(nextProgram.exercises) ? nextProgram.exercises : [])
            .map((nextExercise) => {
                const currentExercise = currentExercisesById.get(String(nextExercise?.id || ''));
                if (!currentExercise) return nextExercise;
                Object.keys(currentExercise).forEach((key) => {
                    if (!Object.prototype.hasOwnProperty.call(nextExercise, key)) delete currentExercise[key];
                });
                Object.assign(currentExercise, nextExercise);
                return currentExercise;
            });

        Object.keys(currentProgram).forEach((key) => {
            if (!Object.prototype.hasOwnProperty.call(nextProgram, key)) delete currentProgram[key];
        });
        Object.assign(currentProgram, nextProgram, { exercises: reconciledExercises });
        return currentProgram;
    });
}

async function restoreConfirmedProgramExercises(programsCollection, programId, failedExercises) {
    if (!programsCollection?.path || !programId) return false;
    const activeProgramsCollection = getUserProgramsCollection();
    if (activeProgramsCollection?.path !== programsCollection.path) return false;

    const documentPath = getProgramExercisesDocumentPath(programsCollection, programId);
    let confirmedExercises = confirmedProgramExercisesByPath.get(documentPath) || null;
    if (!confirmedExercises) {
        try {
            const snapshot = await getDocFromServer(doc(programsCollection, programId));
            if (snapshot.exists()) {
                confirmedExercises = cloneProgramExercisesSnapshot(snapshot.data()?.exercises);
                confirmedProgramExercisesByPath.set(documentPath, confirmedExercises);
            }
        } catch (error) {
            console.warn('[program-save] server rollback snapshot unavailable:', error);
        }
    }

    let rollbackExercises = confirmedExercises;
    if (isOfflineWorkEnabled()) {
        try {
            const projected = await projectPendingDurableDocumentSnapshot(
                documentPath,
                confirmedExercises ? { exercises: confirmedExercises } : null,
                {
                    ownerUid: getCurrentAuthUid(),
                    exists: Boolean(confirmedExercises)
                }
            );
            if (projected.exists && Array.isArray(projected.data?.exercises)) {
                rollbackExercises = projected.data.exercises;
            }
        } catch (error) {
            console.warn('[program-save] pending rollback projection unavailable:', error);
        }
    }
    if (!rollbackExercises) return false;

    const currentProgram = state.programs.find((program) => program.id === programId);
    if (!currentProgram) return false;
    if (
        failedExercises
        && getProgramExercisesSignature(currentProgram.exercises)
            !== getProgramExercisesSignature(failedExercises)
    ) {
        return false;
    }

    currentProgram.exercises = cloneProgramExercisesSnapshot(rollbackExercises);
    clearProgramExercisesDraft(programsCollection, programId);
    if (['programsInCycle', 'programDetails', 'journal', 'reports'].includes(state.currentPage)) {
        render();
    }
    return true;
}

function queueProgramExercisesSave(programId, exercises, options = {}) {
    const snapshot = cloneProgramExercisesSnapshot(exercises);
    const programsCollection = getUserProgramsCollection();
    const documentPath = getProgramExercisesDocumentPath(programsCollection, programId);
    const pendingKey = getProgramExercisesPendingKey(programsCollection, programId);
    const context = getCurrentProgramDraftSessionContext();
    const signature = getProgramExercisesSignature(snapshot);
    if (isOfflineWorkEnabled()) {
        pendingProgramExercisesByPath.set(pendingKey, {
            documentPath,
            exercises: snapshot,
            signature
        });
        if (context.ownerUid && documentPath) {
            const persisted = writeProgramExercisesDraft(
                context.ownerUid,
                documentPath,
                snapshot,
                context
            );
            if (!persisted) {
                console.warn('[program-exercises-draft] local snapshot could not be persisted:', documentPath);
            }
        }
        persistProgramsShellCache(state.programs, programsCollection);
    }

    return queueProgramExercisesSaveViaRepository(programsCollection, programId, snapshot, {
        ...options,
        onError: (error, errorMessage) => {
            if (isOnlineOnlyWorkMode()) {
                clearProgramExercisesDraft(programsCollection, programId);
            }
            options.onError?.(error, errorMessage);
            showToast(
                isOnlineOnlyWorkMode()
                    ? (error?.message || 'Не удалось сохранить тренировку. Проверьте интернет.')
                    : errorMessage
            );
        }
    }).then((result) => {
        if (isOnlineOnlyWorkMode() && documentPath) {
            confirmedProgramExercisesByPath.set(documentPath, cloneProgramExercisesSnapshot(snapshot));
        }
        return result;
    }).catch(async (error) => {
        await restoreConfirmedProgramExercises(programsCollection, programId, snapshot);
        throw error;
    });
}

export function getAppNetworkStatus() {
    return state.networkStatus || getNetworkStatusSnapshot();
}

export function getAppSyncStatus() {
    return state.syncStatus || getSyncStatusSnapshot();
}

export function isOfflineModeActive() {
    return getAppNetworkStatus().online === false;
}

export function getOfflineWorkSettings() {
    const policy = getOfflineWorkPolicySnapshot();
    return {
        enabled: policy.enabled !== false,
        onlineOnly: policy.enabled === false,
        ownerUid: policy.ownerUid || ''
    };
}

function waitForOperationWithTimeout(operation, timeoutMs, errorMessage) {
    let timeoutId = 0;
    const timeout = new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => {
            const error = new Error(errorMessage);
            error.code = 'offline-work/flush-timeout';
            reject(error);
        }, Math.max(1_000, Number(timeoutMs) || 15_000));
    });
    return Promise.race([operation, timeout]).finally(() => {
        if (timeoutId) window.clearTimeout(timeoutId);
    });
}

function createOfflineWorkSyncAttentionError(message, syncFilter = 'error', count = 0) {
    const error = new Error(message);
    error.code = 'offline-work/pending-attention';
    error.syncFilter = ['pending', 'error', 'review'].includes(syncFilter)
        ? syncFilter
        : 'error';
    error.pendingCount = Math.max(0, Number(count) || 0);
    return error;
}

async function waitForDirectMediaUploads(timeoutMs = 20_000) {
    const startedAt = Date.now();
    while (activeDirectMediaUploads > 0) {
        if (Date.now() - startedAt >= timeoutMs) {
            throw new Error('Дождитесь завершения загрузки фото и повторите отключение офлайн-работы.');
        }
        await new Promise((resolve) => window.setTimeout(resolve, 120));
    }
}

async function flushOfflineWorkBeforeDisable(ownerUid) {
    if (isOfflineModeActive()) {
        throw new Error('Для отключения офлайн-работы нужен интернет.');
    }
    if (!isSessionWriteSyncAllowed(ownerUid)) {
        throw new Error('Дождитесь проверки сессии и повторите попытку.');
    }

    await resumeFirestoreNetworkForVerifiedSession(ownerUid);
    const firstDataFlush = await flushDurableFirestoreMutations({
        firestore: db,
        ownerUid,
        timeoutMs: 15_000
    });
    if (firstDataFlush.timedOut || Number(firstDataFlush.failed || 0) > 0) {
        throw createOfflineWorkSyncAttentionError(
            'Не все изменения удалось отправить. Открываю раздел «Синхронизация».',
            firstDataFlush.timedOut ? 'pending' : 'error',
            Number(firstDataFlush.failed || 0)
        );
    }

    const mediaFlush = await waitForOperationWithTimeout(
        flushPendingMediaUploadQueue({ force: true }),
        30_000,
        'Не удалось дождаться загрузки фото. Повторите попытку позже.'
    );
    if (mediaFlush?.ok === false && mediaFlush?.skipped !== 'missing-user') {
        throw createOfflineWorkSyncAttentionError(
            'Не все фото удалось отправить. Открываю раздел «Синхронизация».',
            'error'
        );
    }

    await waitForDirectMediaUploads();
    const finalDataFlush = await flushDurableFirestoreMutations({
        firestore: db,
        ownerUid,
        timeoutMs: 15_000
    });
    if (finalDataFlush.timedOut || Number(finalDataFlush.failed || 0) > 0) {
        throw createOfflineWorkSyncAttentionError(
            'Не все изменения удалось отправить. Открываю раздел «Синхронизация».',
            finalDataFlush.timedOut ? 'pending' : 'error',
            Number(finalDataFlush.failed || 0)
        );
    }

    await waitForOperationWithTimeout(
        waitForPendingWrites(db),
        20_000,
        'Сервер ещё принимает изменения. Повторите попытку через несколько секунд.'
    );

    const [pendingData, pendingMedia] = await Promise.all([
        listPendingDurableFirestoreMutations({ ownerUid }),
        listPendingMediaUploads({ ownerUid })
    ]);
    if (pendingData.length > 0 || pendingMedia.length > 0) {
        const attention = buildSyncDiagnosticsSnapshot({
            online: true,
            dataRecords: pendingData,
            mediaRecords: pendingMedia
        });
        const syncFilter = attention.quarantinedCount > 0
            ? 'review'
            : attention.hasError
                ? 'error'
                : 'pending';
        const pendingCount = pendingData.length + pendingMedia.length;
        const message = syncFilter === 'review'
            ? `В синхронизации осталось записей для проверки: ${pendingCount}. Сначала выберите для них версию.`
            : syncFilter === 'error'
                ? `Не удалось выгрузить все записи (${pendingCount}). Проверьте ошибки синхронизации.`
                : `В очереди ещё осталось записей: ${pendingCount}. Дождитесь их отправки.`;
        throw createOfflineWorkSyncAttentionError(message, syncFilter, pendingCount);
    }
}

export async function changeOfflineWorkEnabled(enabled) {
    const nextEnabled = enabled !== false;
    const ownerUid = String(getCurrentAuthUid() || '').trim();
    if (!ownerUid) throw new Error('Не авторизован');
    if (nextEnabled === isOfflineWorkEnabled()) {
        return { enabled: nextEnabled, reloadRequired: false };
    }
    if (isOfflineModeActive()) {
        throw new Error('Для изменения режима нужен интернет.');
    }
    if (!isSessionWriteSyncAllowed(ownerUid)) {
        throw new Error('Дождитесь проверки сессии и повторите попытку.');
    }

    if (!nextEnabled) {
        await flushOfflineWorkBeforeDisable(ownerUid);
    }

    const profileRef = getUserAccountSettingsRef(ownerUid);
    await commitOnlineFeatureDurableBatch({
        key: 'profile:offline-work-mode',
        ownerUid,
        skipActionHistory: true,
        actions: [{
            operation: 'update',
            path: profileRef.path,
            data: {
                offlineWorkEnabled: nextEnabled,
                offlineWorkModeUpdatedAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            }
        }]
    });

    state.userProfile = {
        ...(state.userProfile || {}),
        offlineWorkEnabled: nextEnabled
    };
    setOfflineWorkPreference(nextEnabled, { ownerUid });
    return { enabled: nextEnabled, reloadRequired: true };
}

export function isOfflineMediaUploadUnsupportedError(error) {
    return String(error?.message || error || '').trim() === 'offline_media_upload_not_supported';
}

export function getOfflineMediaUploadUnavailableMessage() {
    return 'Офлайн-режим: фото и видео пока можно добавлять только при наличии интернета';
}

export function getOnlineOnlyFeatureMessage(featureLabel = 'Эта функция') {
    return `${featureLabel} доступна только онлайн`;
}

function throwIfOnlineOnlyFeatureOffline(featureLabel) {
    if (isOfflineModeActive()) {
        throw new Error(getOnlineOnlyFeatureMessage(featureLabel));
    }
}

function isPendingMediaUrl(url) {
    return isPendingMediaUrlFromQueue(url);
}

function getOfflineMediaQueuedMessage() {
    return 'Фото сохранено на устройстве и будет загружено, когда появится интернет.';
}

function syncTopBarSyncStatusIndicator() {
    document.querySelector('.top-bar-sync-status')?.remove();
}

async function refreshAppSyncDiagnostics() {
    const ownerUid = String(getCurrentAuthUid() || '').trim();
    const [dataRecords, mediaRecords] = ownerUid
        ? await Promise.all([
            listPendingDurableFirestoreMutations({ ownerUid }),
            listPendingMediaUploads({ ownerUid })
        ])
        : [[], []];

    state.syncDiagnostics = buildSyncDiagnosticsSnapshot({
        online: getAppNetworkStatus().online !== false,
        firestore: getAppSyncStatus(),
        directMediaUploadCount: activeDirectMediaUploads,
        dataRecords,
        mediaRecords
    });
    syncBottomNavSyncDiagnostics(state.syncDiagnostics);
    window.dispatchEvent(new CustomEvent('training-diary:sync-diagnostics', {
        detail: state.syncDiagnostics
    }));
    return state.syncDiagnostics;
}

function scheduleAppSyncDiagnosticsRefresh(delayMs = 20) {
    if (syncDiagnosticsRefreshTimer) {
        window.clearTimeout(syncDiagnosticsRefreshTimer);
    }
    syncDiagnosticsRefreshTimer = window.setTimeout(() => {
        syncDiagnosticsRefreshTimer = 0;
        void refreshAppSyncDiagnostics().catch((error) => {
            console.warn('[sync-diagnostics] refresh failed:', error);
        });
    }, Math.max(0, Number(delayMs) || 0));
}

function applyAppConnectivityState({ rerender = false } = {}) {
    state.networkStatus = getNetworkStatusSnapshot();
    state.syncStatus = getSyncStatusSnapshot();
    syncTopBarSyncStatusIndicator();
    scheduleAppSyncDiagnosticsRefresh();
    if (rerender) render();
}

function enqueueAppleHealthSyncReturn(payload, { rerender = false } = {}) {
    if (!payload || typeof payload !== 'object') return false;

    state.appleHealthSyncReturn = {
        status: String(payload.status || 'done'),
        date: String(payload.date || '').trim(),
        target: String(payload.target || '').trim(),
        requestId: String(payload.requestId || '').trim(),
        startedAt: Number(payload.startedAt || 0),
        baselineSignature: String(payload.baselineSignature || ''),
        _handled: false
    };
    state.appleHealthSyncToastShown = false;

    if (rerender) {
        try {
            render();
        } catch (_) {}
    }

    return true;
}

async function installCapacitorAppleHealthReturnListener() {
    if (!isCapacitorNativePlatform()) return;

    const appPlugin = window.Capacitor?.Plugins?.App;
    if (!appPlugin) {
        console.warn('[AppleHealth] Capacitor App plugin is not available. Native x-success return is disabled.');
        return;
    }

    const handleUrl = (rawUrl) => {
        const payload = parseAppleHealthSyncReturnUrl(rawUrl);
        if (!payload) return false;
        const resolvedPayload = consumeAppleHealthSyncReturn(payload);
        if (!resolvedPayload) {
            retryAppleHealthSyncAfterStaleReturn(payload);
            return false;
        }
        return enqueueAppleHealthSyncReturn(resolvedPayload, { rerender: true });
    };

    try {
        if (typeof appPlugin.addListener === 'function') {
            await appPlugin.addListener('appUrlOpen', (event) => {
                handleUrl(event?.url);
            });
        }
    } catch (error) {
        console.warn('[AppleHealth] Failed to subscribe to appUrlOpen.', error);
    }

    try {
        if (typeof appPlugin.getLaunchUrl === 'function') {
            const launch = await appPlugin.getLaunchUrl();
            handleUrl(launch?.url);
        }
    } catch (error) {
        console.warn('[AppleHealth] Failed to read launch URL.', error);
    }
}

async function installCapacitorAppLifecycleListener() {
    if (!isCapacitorNativePlatform()) return;

    const appPlugin = window.Capacitor?.Plugins?.App;
    if (typeof appPlugin?.addListener !== 'function') return;

    try {
        await appPlugin.addListener('appStateChange', ({ isActive } = {}) => {
            if (isActive === false) {
                handleAppBackgrounded('native');
                return;
            }
            if (isActive === true) {
                void recoverAppAfterForeground('native');
            }
        });
    } catch (error) {
        console.warn('[lifecycle] Failed to subscribe to native app state.', error);
    }
}

// =================================================================
// Scroll memory (in-memory, resets on reload)
// Один скролл-контейнер (#root) используется для разных страниц,
// поэтому храним scrollTop раздельно по "ключу экрана".
// =================================================================
const __scrollTopByViewKey = new Map();
let __lastViewKeyForScrollMemory = null;

function getScrollMemoryViewKey() {
    // journal имеет два состояния: список (завершённые/план) и детали записи.
    if (state.currentPage === 'journal') {
        return state.selectedJournalRecord ? `journal:record:${state.selectedJournalRecord}` : 'journal:list';
    }
    if (state.currentPage === 'reports') {
        if (state.reportsView === 'form') return 'reports:form';
        if (state.reportsView === 'details') return `reports:details:${state.selectedReportId || ''}`;
        if (state.reportsView === 'summary') {
            const range = state.reportsSummaryRange || {};
            return `reports:summary:${range.startDate || ''}:${range.endDate || ''}`;
        }
        return 'reports:list';
    }
    return String(state.currentPage || 'unknown');
}

// =================================================================
// Контекст: свой / персональный, клиент, цикл (цепочка без смешивания)
// =================================================================
function isOwnMode() {
    return state.currentMode === 'own';
}

function isPersonalMode() {
    return state.currentMode === 'personal';
}

function hasSelectedClient() {
    return !!state.selectedClientId;
}

function hasSelectedCycle() {
    return !!state.selectedCycleId;
}

function getLastSelectedCycleStorageKey() {
    if (!userId || !state.currentMode) return null;
    if (state.currentMode === 'own') {
        return `${LAST_SELECTED_CYCLE_STORAGE_PREFIX}:${userId}:own`;
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        return `${LAST_SELECTED_CYCLE_STORAGE_PREFIX}:${userId}:personal:${state.selectedClientId}`;
    }
    return null;
}

function persistLastSelectedCycleId(cycleId) {
    const storageKey = getLastSelectedCycleStorageKey();
    if (!storageKey) return;
    try {
        if (cycleId) {
            localStorage.setItem(storageKey, String(cycleId));
        } else {
            localStorage.removeItem(storageKey);
        }
    } catch (_) {
        // ignore storage failures
    }
}

function readLastSelectedCycleId() {
    const storageKey = getLastSelectedCycleStorageKey();
    if (!storageKey) return '';
    try {
        return String(localStorage.getItem(storageKey) || '').trim();
    } catch (_) {
        return '';
    }
}

function restoreLastSelectedCycleFromState() {
    const savedCycleId = readLastSelectedCycleId();
    if (!savedCycleId) return false;

    const savedCycle = (state.cycles || []).find((cycle) => cycle.id === savedCycleId);
    if (!savedCycle) {
        persistLastSelectedCycleId('');
        return false;
    }

    applyCycleSelection(savedCycle, { preserveJournalSelection: true });
    return true;
}

function isClientContextReady() {
    if (!isPersonalMode()) return true;
    return hasSelectedClient();
}

function isCycleContextReady() {
    return hasSelectedCycle() && (isOwnMode() || hasSelectedClient());
}

function resetCycleScopedState() {
    resetMealsState();
    destroyMealShellState();

    state.selectedCycleId = null;

    state.selectedProgramIdForDetails = null;
    state.programDetailsOrigin = null;
    state.expandedExerciseId = null;
    state.editingSetId = null;
    state.lastClickedExerciseId = null;
    state.openSwipedExerciseId = null;
    state.openSide = null;

    state.supplementPlan = null;
    state.supplementPlanBase = null;
    state.supplementDoseEdits = {};
    state.supplementStructureDocs = [];
    state.supplementStructureConflicts = [];
    state.supplementStructureCheckpointSignature = '';
    state.supplementStructureMigrationCycleId = '';
    state.supplementIntake = {};
    state.isSupplementPlanLoading = false;
    state.supplementPlanLoadError = '';
    state._supplementSubscribed = false;
    syncSupplementsBottomNavBadge(null);

    state.reports = [];
    state.selectedReportId = null;
    state.programs = [];
    state.openProgramAfterLoad = null;
    state.reportHtmlCache = null;

    state.selectedFoods = new Set();
    state.mealView = 'main';
    state.currentMealId = null;
    state.mealSearchTab = 'all';
    state.mealSearchBaseMode = 'english';
    state.mealSearchSortByTab = { all: 'recentlyUsed', products: 'new', recipes: 'new' };
    state.mealSearchScrollByTab = { all: 0, products: 0, recipes: 0 };
    state.recipeFoodSearchQuery = '';
    state.recipeFoodSearchScrollTop = 0;
    state.createFoodBackTarget = null;
    state.recipeSelectedFoodId = null;
    state.mealGoal = { calories: '', protein: 0, fat: 0, carbs: 0, mode: 'grams' };
    state.mealGoalField = null;
    state.mealsData = {};
    state.selectedDate = null;
    state.mealSummaryMonth = null;
    state.mealSummarySelectedDate = null;
    state.mealBurnedSummaryDate = null;
}

function resetClientScopedState() {
    resetCycleScopedState();
    state.selectedClientId = null;
    state.cycles = [];
    state.selectedClientTrainerAccess = null;
    state.journal = [];
    state.selectedJournalCategory = '';
    state.selectedJournalProgram = '';
    state.selectedJournalRecord = null;
}

function resetModeScopedState() {
    resetClientScopedState();
    state.previousPage = 'programs';
    state.lastProgramsPage = 'programs';
}


if (state.calendarYear === undefined) {
    const today = new Date();
    state.calendarYear = today.getFullYear();
    state.calendarMonth = today.getMonth();
}

// Запрещаем двойной тап увеличения
// Запрещаем щипок (pinch zoom)
document.addEventListener('gesturestart', function (e) {
    e.preventDefault();
}, { passive: false });




// === Таймер: ключ и хелперы хранения ===
    const TIMER_FLOAT_KEY = 'restTimerFloatingEnabled';

    function isFloatingEnabled() {
      return localStorage.getItem(TIMER_FLOAT_KEY) === '1';
    }
    function setFloatingEnabled(v) {
      localStorage.setItem(TIMER_FLOAT_KEY, v ? '1' : '0');
    }
let activeToastElement = null;
let activeToastHideTimer = 0;
let activeToastRemoveTimer = 0;

export function showToast(message) {
    const normalizedMessage = String(message || '').trim();
    if (!normalizedMessage) return;

    let toast = activeToastElement;
    if (!toast?.isConnected) {
        toast = document.createElement('div');
        toast.className = 'toast-message';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        document.body.append(toast);
        activeToastElement = toast;
    }

    clearTimeout(activeToastHideTimer);
    clearTimeout(activeToastRemoveTimer);
    toast.textContent = normalizedMessage;
    requestAnimationFrame(() => toast.classList.add('show'));

    activeToastHideTimer = setTimeout(() => {
        toast.classList.remove('show');
        activeToastRemoveTimer = setTimeout(() => {
            toast.remove();
            if (activeToastElement === toast) {
                activeToastElement = null;
            }
        }, 500);
    }, 3000);
}
window.showToast = showToast;

const TOPBAR_BACK_ARROW_MARKUP = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m3.55 12l7.35 7.35q.375.375.363.875t-.388.875t-.875.375t-.875-.375l-7.7-7.675q-.3-.3-.45-.675T.825 12t.15-.75t.45-.675l7.7-7.7q.375-.375.888-.363t.887.388t.375.875t-.375.875z"></path></svg>`;

let localBuildTrialTickTimer = 0;
let localBuildProvisioningProfileInfo = null;
let localBuildProvisioningProfilePromise = null;
let localBuildProvisioningProfileChecked = false;

function pluralizeRussianUnit(value, one, few, many) {
    const abs = Math.abs(Number(value) || 0);
    const mod100 = abs % 100;
    const mod10 = abs % 10;
    if (mod100 >= 11 && mod100 <= 14) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
}

function readLocalBuildTrialStartedAt() {
    try {
        const raw = window.localStorage?.getItem?.(LOCAL_BUILD_TRIAL_STARTED_AT_KEY);
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed <= 0) return null;
        return parsed;
    } catch (_) {
        return null;
    }
}

function persistLocalBuildTrialStartedAt(value) {
    try {
        window.localStorage?.setItem?.(LOCAL_BUILD_TRIAL_STARTED_AT_KEY, String(value));
    } catch (_) {}
}

function readLocalBuildTrialBuildStamp() {
    try {
        return String(window.localStorage?.getItem?.(LOCAL_BUILD_TRIAL_BUILD_STAMP_KEY) || '').trim();
    } catch (_) {
        return '';
    }
}

function persistLocalBuildTrialBuildStamp(value) {
    try {
        const normalized = String(value || '').trim();
        if (!normalized) {
            window.localStorage?.removeItem?.(LOCAL_BUILD_TRIAL_BUILD_STAMP_KEY);
            return;
        }
        window.localStorage?.setItem?.(LOCAL_BUILD_TRIAL_BUILD_STAMP_KEY, normalized);
    } catch (_) {}
}

function getCurrentLocalBuildTrialBuildStamp() {
    try {
        return String(
            document
                .querySelector('meta[name="td-build-stamp"]')
                ?.getAttribute('content')
            || ''
        ).trim();
    } catch (_) {
        return '';
    }
}

function getCyclesShellCacheScope() {
    if (!userId || !state.currentMode) return '';
    if (state.currentMode === 'own') return 'own';
    if (state.currentMode !== 'personal' || !state.selectedClientId) return '';
    const linkedUid = getActiveLinkedClientUid();
    return `personal:${state.selectedClientId}:${linkedUid || 'trainer-card'}`;
}

function hydrateClientsFromShellCache() {
    const ownerUid = String(userId || '').trim();
    if (!ownerUid || activeClientsShellCacheOwner === ownerUid) return false;
    activeClientsShellCacheOwner = ownerUid;
    const cached = readAppShellSnapshot('clients', ownerUid, 'personal');
    state.clients = Array.isArray(cached) ? cached : [];
    return state.clients.length > 0;
}

function persistClientsShellCache(clients = state.clients) {
    const ownerUid = String(userId || '').trim();
    if (!ownerUid || !Array.isArray(clients)) return false;
    return writeAppShellSnapshot('clients', ownerUid, 'personal', clients);
}

function hydrateCyclesFromShellCache() {
    const ownerUid = String(userId || '').trim();
    const scope = getCyclesShellCacheScope();
    if (!ownerUid || !scope) return false;
    const scopeKey = `${ownerUid}:${scope}`;
    if (activeCyclesShellCacheScope === scopeKey && state.cycles.length > 0) return false;
    activeCyclesShellCacheScope = scopeKey;
    const cached = readAppShellSnapshot('cycles', ownerUid, scope);
    state.cycles = Array.isArray(cached) ? sortCyclesForAccessUi(cached) : [];
    if (state.cycles.length > 0) {
        restoreLastSelectedCycleFromState();
    }
    return state.cycles.length > 0;
}

function persistCyclesShellCache(cycles = state.cycles) {
    const ownerUid = String(userId || '').trim();
    const scope = getCyclesShellCacheScope();
    if (!ownerUid || !scope || !Array.isArray(cycles)) return false;
    return writeAppShellSnapshot('cycles', ownerUid, scope, cycles);
}

function hydrateProgramsFromShellCache(programsCollection) {
    const ownerUid = String(userId || '').trim();
    const scope = String(programsCollection?.path || '').trim();
    if (!ownerUid || !scope) return false;
    const scopeKey = `${ownerUid}:${scope}`;
    if (activeProgramsShellCacheScope === scopeKey && state.programs.length > 0) return false;
    activeProgramsShellCacheScope = scopeKey;
    const cached = readAppShellSnapshot('programs', ownerUid, scope);
    if (!Array.isArray(cached)) return false;
    state.programs = cached;
    return state.programs.length > 0;
}

function persistProgramsShellCache(
    programs = state.programs,
    programsCollection = getUserProgramsCollection()
) {
    const ownerUid = String(userId || '').trim();
    const scope = String(programsCollection?.path || '').trim();
    if (!ownerUid || !scope || !Array.isArray(programs)) return false;
    return writeAppShellSnapshot('programs', ownerUid, scope, programs);
}

function shouldKeepAppShellListWhileCacheWarms(snapshot, nextItems, currentItems) {
    return Boolean(
        snapshot?.metadata?.fromCache
        && Array.isArray(nextItems)
        && nextItems.length === 0
        && Array.isArray(currentItems)
        && currentItems.length > 0
    );
}

function areAppShellListsEqual(left, right) {
    if (left === right) return true;
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    try {
        return JSON.stringify(left) === JSON.stringify(right);
    } catch (_) {
        return false;
    }
}

function ensureLocalBuildTrialStartedAt() {
    if (!isCapacitorIosPlatform()) return null;

    const currentBuildStamp = getCurrentLocalBuildTrialBuildStamp();
    const savedBuildStamp = readLocalBuildTrialBuildStamp();
    const existing = readLocalBuildTrialStartedAt();
    if (existing && (!currentBuildStamp || currentBuildStamp === savedBuildStamp)) {
        return existing;
    }

    const startedAt = Date.now();
    persistLocalBuildTrialStartedAt(startedAt);
    persistLocalBuildTrialBuildStamp(currentBuildStamp);
    return startedAt;
}

function buildLocalBuildTrialUiStateLegacy(startedAt) {
    if (!Number.isFinite(startedAt) || startedAt <= 0) return null;

    const expiresAt = startedAt + LOCAL_BUILD_TRIAL_DURATION_MS;
    const remainingMs = Math.max(0, expiresAt - Date.now());
    const totalSeconds = Math.floor(remainingMs / 1000);
    const days = Math.floor(totalSeconds / (24 * 60 * 60));
    const hours = Math.floor((totalSeconds % (24 * 60 * 60)) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return {
        startedAt,
        expiresAt,
        remainingMs,
        days,
        hours,
        minutes,
        seconds,
        navText: `До окончания подписки ${days} ${pluralizeRussianUnit(days, 'день', 'дня', 'дней')} ${hours} ${pluralizeRussianUnit(hours, 'час', 'часа', 'часов')} ${minutes} ${pluralizeRussianUnit(minutes, 'минута', 'минуты', 'минут')} ${seconds} ${pluralizeRussianUnit(seconds, 'секунда', 'секунды', 'секунд')}`
    };
}

function syncLocalBuildTrialCountdownLegacy() {
    if (!isCapacitorIosPlatform()) {
        state.localBuildTrial = null;
        syncBottomNavTrialCountdown('');
        return null;
    }

    const startedAt = ensureLocalBuildTrialStartedAt();
    state.localBuildTrial = buildLocalBuildTrialUiStateLegacy(startedAt);
    syncBottomNavTrialCountdown(state.localBuildTrial?.navText || '');
    return state.localBuildTrial;
}

function normalizeLocalBuildProvisioningProfileInfo(info) {
    if (!info || info.available !== true) return null;

    const expiresAtMs = Number(info.expiresAtMs || Date.parse(info.expiresAt || ''));
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) return null;

    return {
        available: true,
        expiresAtMs,
        expiresAt: String(info.expiresAt || new Date(expiresAtMs).toISOString()),
        createdAtMs: Number(info.createdAtMs || Date.parse(info.createdAt || '')) || null,
        createdAt: info.createdAt || '',
        uuid: info.uuid || '',
        name: info.name || '',
        teamIdentifier: info.teamIdentifier || '',
        provisionedDevicesCount: Number(info.provisionedDevicesCount || 0) || 0
    };
}

async function refreshLocalBuildProvisioningProfileInfo(options = {}) {
    if (!isCapacitorIosPlatform()) return null;
    if (localBuildProvisioningProfilePromise) return localBuildProvisioningProfilePromise;
    if (localBuildProvisioningProfileChecked && options.force !== true) {
        return localBuildProvisioningProfileInfo;
    }

    localBuildProvisioningProfilePromise = (async () => {
        try {
            const info = await LocalBuildInfo.getProvisioningProfile();
            localBuildProvisioningProfileInfo = normalizeLocalBuildProvisioningProfileInfo(info);
        } catch (error) {
            localBuildProvisioningProfileInfo = null;
            console.warn('[LocalBuildInfo] provisioning profile read failed:', error?.message || error);
        } finally {
            localBuildProvisioningProfileChecked = true;
            localBuildProvisioningProfilePromise = null;
        }

        syncLocalBuildTrialCountdown({ requestNativeRefresh: false });
        return localBuildProvisioningProfileInfo;
    })();

    return localBuildProvisioningProfilePromise;
}

function buildLocalBuildTrialUiStateFromExpiresAt(expiresAt, details = {}) {
    if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;

    const remainingMs = Math.max(0, expiresAt - Date.now());
    const totalSeconds = Math.floor(remainingMs / 1000);
    const days = Math.floor(totalSeconds / (24 * 60 * 60));
    const hours = Math.floor((totalSeconds % (24 * 60 * 60)) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return {
        startedAt: details.startedAt || null,
        expiresAt,
        remainingMs,
        days,
        hours,
        minutes,
        seconds,
        source: details.source || 'fallback',
        profile: details.profile || null,
        navText: `До окончания подписки ${days} ${pluralizeRussianUnit(days, 'день', 'дня', 'дней')} ${hours} ${pluralizeRussianUnit(hours, 'час', 'часа', 'часов')} ${minutes} ${pluralizeRussianUnit(minutes, 'минута', 'минуты', 'минут')} ${seconds} ${pluralizeRussianUnit(seconds, 'секунда', 'секунды', 'секунд')}`
    };
}

function buildLocalBuildTrialUiStateFromFallback(startedAt) {
    if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
    return buildLocalBuildTrialUiStateFromExpiresAt(startedAt + LOCAL_BUILD_TRIAL_DURATION_MS, {
        startedAt,
        source: 'local-started-at'
    });
}

function syncLocalBuildTrialCountdown(options = {}) {
    if (!isCapacitorIosPlatform()) {
        state.localBuildTrial = null;
        syncBottomNavTrialCountdown('');
        return null;
    }

    const nativeExpiresAt = Number(localBuildProvisioningProfileInfo?.expiresAtMs || 0);
    if (Number.isFinite(nativeExpiresAt) && nativeExpiresAt > 0) {
        state.localBuildTrial = buildLocalBuildTrialUiStateFromExpiresAt(nativeExpiresAt, {
            source: 'ios-provisioning-profile',
            profile: localBuildProvisioningProfileInfo
        });
    } else {
        const startedAt = ensureLocalBuildTrialStartedAt();
        state.localBuildTrial = buildLocalBuildTrialUiStateFromFallback(startedAt);
    }

    syncBottomNavTrialCountdown(state.localBuildTrial?.navText || '');

    if (options.requestNativeRefresh !== false && !localBuildProvisioningProfileChecked) {
        void refreshLocalBuildProvisioningProfileInfo();
    }

    return state.localBuildTrial;
}

function scheduleLocalBuildTrialCountdownTick() {
    if (localBuildTrialTickTimer) {
        window.clearTimeout(localBuildTrialTickTimer);
        localBuildTrialTickTimer = 0;
    }

    syncLocalBuildTrialCountdown();

    if (!isCapacitorIosPlatform()) return;

    const nextDelay = Math.max(250, 1000 - (Date.now() % 1000) + 25);
    localBuildTrialTickTimer = window.setTimeout(() => {
        scheduleLocalBuildTrialCountdownTick();
    }, nextDelay);
}



// 🔥 Управление видимостью трех основных экранов
function toggleAppVisibility(isAuthenticated) {
    const authScreen = document.getElementById('auth-screen');
    const modeSelectScreen = document.getElementById('mode-select-screen');
    const container = document.querySelector('.container');


    // Сброс всех экранов
    if (authScreen) authScreen.style.display = 'none';
    if (modeSelectScreen) modeSelectScreen.style.display = 'none';
    if (container) container.style.display = 'none';
    if (!isAuthenticated) {
        // 1. Не авторизован -> Показываем Auth
        if (authScreen) authScreen.style.display = 'flex';
        state.currentPage = 'auth';
        setBottomNavLayoutFromAppVisibility(false, false);
    } else if (isAuthenticated && state.currentMode === null) {
        // 2. Авторизован, но режим не выбран -> Показываем Mode Select
        if (modeSelectScreen) modeSelectScreen.style.display = 'flex';
        state.currentPage = 'modeSelect';
        setBottomNavLayoutFromAppVisibility(true, false);
    } else {
        // 3. Авторизован и режим выбран -> Показываем App Container
        if (container) container.style.display = 'block';
        setBottomNavLayoutFromAppVisibility(true, true);
    }

    syncLocalBuildTrialCountdown();

}


// --- ФУНКЦИИ FIREBASE ДЛЯ КОЛЛЕКЦИЙ ---

function getSelectedTrainerClientDoc() {
    if (state.currentMode !== 'personal' || !state.selectedClientId) return null;
    return state.clients?.find((c) => c.id === state.selectedClientId) || null;
}

function getActiveLinkedClientUid() {
    const c = getSelectedTrainerClientDoc();
    if (c?.linkedUserUid && c.linkStatus === 'active') return c.linkedUserUid;
    return null;
}

function selectedCycleUsesClientCanonical() {
    const cy = state.cycles?.find((x) => x.id === state.selectedCycleId);
    return !!cy?._firesAtClient;
}

// ✅ ЦИКЛЫ (при активной связи новые циклы создаются в каноне клиента)
function getUserCyclesCollection() {
    if (state.currentMode === 'own') {
        return collection(db, `artifacts/${appId}/users/${userId}/cycles`);
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        const linked = getActiveLinkedClientUid();
        if (linked) {
            return collection(db, `artifacts/${appId}/users/${linked}/cycles`);
        }
        return collection(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles`);
    }
    return null;
}

// ✅ ПРОГРАММЫ
function getUserProgramsCollection() {
    if (!state.selectedCycleId) return null;

    if (state.currentMode === 'own') {
        return collection(db, `artifacts/${appId}/users/${userId}/cycles/${state.selectedCycleId}/programs`);
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        const linked = getActiveLinkedClientUid();
        if (linked && selectedCycleUsesClientCanonical()) {
            return collection(db, `artifacts/${appId}/users/${linked}/cycles/${state.selectedCycleId}/programs`);
        }
        return collection(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles/${state.selectedCycleId}/programs`);
    }
    return null;
}

// ✅ ДНЕВНИК
function getProgramsCollectionForCycle(cycleId) {
    const normalizedCycleId = String(cycleId || '').trim();
    if (!normalizedCycleId) return null;

    if (state.currentMode === 'own') {
        return collection(db, `artifacts/${appId}/users/${userId}/cycles/${normalizedCycleId}/programs`);
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        const linked = getActiveLinkedClientUid();
        const cycle = state.cycles?.find((item) => item.id === normalizedCycleId);
        if (linked && cycle?._firesAtClient) {
            return collection(db, `artifacts/${appId}/users/${linked}/cycles/${normalizedCycleId}/programs`);
        }
        return collection(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles/${normalizedCycleId}/programs`);
    }
    return null;
}

function getUserJournalCollection() {
    if (state.currentMode === 'own') {
        return collection(db, `artifacts/${appId}/users/${userId}/journal`);
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        const linked = getActiveLinkedClientUid();
        if (linked) {
            return collection(db, `artifacts/${appId}/users/${linked}/journal`);
        }
        return collection(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/journal`);
    }
    return null;
}

// ✅ КЛИЕНТЫ
function getClientsCollection() {
    return collection(db, `artifacts/${appId}/users/${userId}/clients`);
}




// 🔥 ДОБАВЛЕНО: Коллекция для планов БАДов
export function getCycleDocRef() {
    return getCycleDocRefForCycleId(state.selectedCycleId);
}

export function getCycleDocRefForCycleId(cycleId) {
    const normalizedCycleId = String(cycleId || '').trim();
    if (!normalizedCycleId) return null;

    if (state.currentMode === 'own') {
        return doc(db, `artifacts/${appId}/users/${userId}/cycles/${normalizedCycleId}`);
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        const linked = getActiveLinkedClientUid();
        const cycle = state.cycles?.find((item) => item.id === normalizedCycleId);
        if (linked && cycle?._firesAtClient) {
            return doc(db, `artifacts/${appId}/users/${linked}/cycles/${normalizedCycleId}`);
        }
        return doc(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles/${normalizedCycleId}`);
    }

    return null;
}

/**
 * UID владельца библиотеки еды в Firestore.
 * Только auth.currentUser — путь должен совпадать с request.auth.uid в правилах (без фолбэка на userId).
 */
function getMealLibraryOwnerUid() {
    try {
        return auth.currentUser?.uid || null;
    } catch (_) {
        return null;
    }
}

/**
 * Ключ кэша библиотеки продуктов/рецептов.
 * Библиотека всегда у вошедшего пользователя (не к циклу и не к карточке клиента).
 */
export function getMealLibraryContextKey() {
    const uid = getMealLibraryOwnerUid();
    return uid ? `userLib:${uid}` : 'none';
}

/** Продукты текущего пользователя (вне цикла): artifacts/.../users/{uid}/mealLibraryFoods */
export function getMealLibraryFoodsCollection() {
    const uid = getMealLibraryOwnerUid();
    if (!uid) return null;
    return collection(doc(db, `artifacts/${appId}/users/${uid}`), 'mealLibraryFoods');
}

/** Рецепты текущего пользователя: artifacts/.../users/{uid}/mealLibraryRecipes */
export function getMealLibraryRecipesCollection() {
    const uid = getMealLibraryOwnerUid();
    if (!uid) return null;
    return collection(doc(db, `artifacts/${appId}/users/${uid}`), 'mealLibraryRecipes');
}

/** Общая база продуктов для всех авторизованных пользователей (копии из библиотек). */
export function getGlobalFoodCatalogCollection() {
    return collection(doc(db, `artifacts/${appId}`), 'globalFoodCatalog');
}

export function getCurrentAuthUid() {
    return auth.currentUser?.uid || null;
}

export function getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function bytesToHex(bytes) {
    return Array.from(bytes)
        .map((value) => value.toString(16).padStart(2, '0'))
        .join('');
}

async function sha256HexBrowser(value) {
    const payload = new TextEncoder().encode(String(value || ''));
    const digest = await crypto.subtle.digest('SHA-256', payload);
    return bytesToHex(new Uint8Array(digest));
}

function generateAppleHealthTokenValue() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return `ah_${bytesToHex(bytes)}`;
}

export async function createAppleHealthImportToken() {
    const uid = getCurrentAuthUid();
    if (!uid) throw new Error('Не удалось определить пользователя.');

    const tokenRef = getCurrentUserPrivateDocRef('appleHealthImport', uid);
    const previousSnap = await getDoc(tokenRef);
    const previousHash = String(previousSnap.data()?.tokenHash || '').trim();
    const token = generateAppleHealthTokenValue();
    const tokenHash = await sha256HexBrowser(token);
    await setDoc(tokenRef, {
        tokenHash,
        updatedAt: serverTimestamp(),
        source: 'pwa'
    }, { merge: true });

    await setDoc(getAppleHealthImportTokenMapRef(tokenHash), {
        uid,
        source: 'pwa',
        updatedAt: serverTimestamp()
    }, { merge: true });

    if (previousHash && previousHash !== tokenHash) {
        try {
            await deleteDoc(getAppleHealthImportTokenMapRef(previousHash));
        } catch (_) {
            // ignore stale cleanup failure; the new token is already active
        }
    }

    return {
        token,
        updatedAt: new Date().toISOString()
    };
}

export async function getAppleHealthImportSettings() {
    const uid = getCurrentAuthUid();
    if (!uid) return null;
    const settingsRef = getCurrentUserPrivateDocRef('appleHealthImport', uid);
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) return null;
    const data = snap.data() || {};
    const tokenHash = String(data.tokenHash || '').trim();

    if (tokenHash) {
        try {
            await setDoc(getAppleHealthImportTokenMapRef(tokenHash), {
                uid,
                source: 'pwa_repair',
                updatedAt: serverTimestamp()
            }, { merge: true });
        } catch (error) {
            console.warn('apple health token map repair failed', error);
        }
    }

    return {
        tokenHash,
        source: data.source || '',
        updatedAt: data.updatedAt || null
    };
}

export function isAppleShortcutsLaunchSupported() {
    const userAgent = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(userAgent);
}

export function isCapacitorNativePlatform() {
    return (
        window.Capacitor?.isNativePlatform?.() === true ||
        /Capacitor/i.test(window.navigator?.userAgent || '')
    );
}

function isLocalDevelopmentHost() {
    const hostname = String(window.location?.hostname || '').trim().toLowerCase();
    return hostname === '127.0.0.1' || hostname === 'localhost';
}

export function resolveServerApiUrl(path = '') {
    const normalizedPath = String(path || '').startsWith('/')
        ? String(path || '')
        : `/${String(path || '')}`;

    if (TD_E2E_MODE) {
        const functionName = TD_E2E_SESSION_FUNCTIONS[normalizedPath];
        if (functionName) {
            return (
                `http://${tdE2eEmulatorHost}:5001/`
                + `${TD_E2E_PROJECT_ID}/${TD_E2E_FUNCTION_REGION}/${functionName}`
            );
        }
        return normalizedPath;
    }

    if (!isCapacitorNativePlatform() && !isLocalDevelopmentHost()) {
        return normalizedPath;
    }

    const authDomain = String(firebaseConfig?.authDomain || '').trim();
    const projectId = String(firebaseConfig?.projectId || '').trim();
    const hostingOrigin = authDomain
        ? `https://${authDomain}`
        : (projectId ? `https://${projectId}.web.app` : '');

    if (!hostingOrigin) {
        return normalizedPath;
    }

    return new URL(normalizedPath, hostingOrigin).toString();
}

async function fetchExclusiveSessionApi(path, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 10000));
    try {
        return await fetch(resolveServerApiUrl(path), {
            ...options,
            signal: controller.signal
        });
    } finally {
        window.clearTimeout(timer);
    }
}

export async function getAuthenticatedApiHeaders(extraHeaders = {}) {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('authenticated_api_user_required');
    return {
        ...extraHeaders,
        authorization: `Bearer ${token}`
    };
}

export function isStandalonePwaDisplayMode() {
    try {
        return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    } catch (_) {
        return window.navigator?.standalone === true;
    }
}

function buildAppleHealthShortcutCallbackUrl({
    date,
    target,
    requestId,
    startedAt,
    status = 'done'
}) {
    if (isCapacitorNativePlatform()) {
        const nativeUrl = new URL(`${APPLE_HEALTH_CAPACITOR_CALLBACK_SCHEME}://apple-health-sync`);
        nativeUrl.searchParams.set('appleHealthSync', 'done');
        nativeUrl.searchParams.set('appleHealthDate', date);
        nativeUrl.searchParams.set('appleHealthTarget', target);
        nativeUrl.searchParams.set('appleHealthRequestId', requestId);
        nativeUrl.searchParams.set('appleHealthStartedAt', String(startedAt));
        if (status && status !== 'done') {
            nativeUrl.searchParams.set('status', status);
        }
        return nativeUrl.toString();
    }

    const returnUrl = new URL(window.location.origin + window.location.pathname);
    returnUrl.searchParams.set('appleHealthSync', 'done');
    returnUrl.searchParams.set('appleHealthDate', date);
    returnUrl.searchParams.set('appleHealthTarget', target);
    returnUrl.searchParams.set('appleHealthRequestId', requestId);
    returnUrl.searchParams.set('appleHealthStartedAt', String(startedAt));
    if (status && status !== 'done') {
        returnUrl.searchParams.set('status', status);
    }
    return returnUrl.toString();
}

export function buildAppleHealthShortcutUrl({
    uid,
    date,
    target = 'mealBurned',
    requestId,
    startedAt
}) {
    const shortcutName = 'Sync Training Diary';
    const payload = {
        uid,
        date,
        source: 'manual_button',
        requestId,
        startedAt
    };
    const baseUrl =
        'shortcuts://x-callback-url/run-shortcut' +
        '?name=' + encodeURIComponent(shortcutName) +
        '&input=text' +
        '&text=' + encodeURIComponent(JSON.stringify(payload));

    if (!isCapacitorNativePlatform() && isStandalonePwaDisplayMode()) {
        return baseUrl;
    }

    const callbackOptions = { date, target, requestId, startedAt };
    const successUrl = buildAppleHealthShortcutCallbackUrl({ ...callbackOptions, status: 'done' });
    const cancelUrl = buildAppleHealthShortcutCallbackUrl({ ...callbackOptions, status: 'cancel' });
    const errorUrl = buildAppleHealthShortcutCallbackUrl({ ...callbackOptions, status: 'error' });

    return (
        baseUrl +
        '&x-success=' + encodeURIComponent(successUrl) +
        '&x-cancel=' + encodeURIComponent(cancelUrl) +
        '&x-error=' + encodeURIComponent(errorUrl)
    );
}

export function launchAppleHealthShortcut(options = {}) {
    const uid = options.uid || getCurrentAuthUid();
    const date = options.date || getLocalDateString(new Date());
    const target = options.target || 'mealBurned';
    const requestId = createAppleHealthSyncRequestId();
    const startedAt = Date.now();
    const baselineSignature = String(options.baselineSignature || '');

    if (!uid) {
        return { ok: false, reason: 'missing_uid' };
    }
    if (!isAppleShortcutsLaunchSupported()) {
        return { ok: false, reason: 'unsupported_platform' };
    }

    const shortcutUrl = sanitizeNavigationUrl(
        buildAppleHealthShortcutUrl({ uid, date, target, requestId, startedAt }),
        {
            allowedProtocols: ['shortcuts:'],
            allowedHosts: ['x-callback-url']
        }
    );
    if (!shortcutUrl) {
        return { ok: false, reason: 'invalid_shortcut_url' };
    }

    const request = {
        requestId,
        date,
        target,
        startedAt,
        baselineSignature,
        launchAttempts: 1,
        lastLaunchedAt: startedAt
    };
    if (!storeAppleHealthSyncRequest(request)) {
        return { ok: false, reason: 'request_state_unavailable' };
    }

    if (state.appleHealthSyncReturn) {
        state.appleHealthSyncReturn._superseded = true;
    }
    state.appleHealthSyncReturn = null;
    state.appleHealthSyncToastShown = false;

    try {
        window.location.href = shortcutUrl;
        return { ok: true, requestId };
    } catch (error) {
        clearAppleHealthSyncRequest(requestId);
        console.warn('[AppleHealth] Failed to open Shortcut.', error);
        return { ok: false, reason: 'launch_failed' };
    }
}



// 🔥 Коллекция для Отчетов, привязанная к циклу
export function getReportsCollection() {
    if (!state.selectedCycleId) return null;

    if (state.currentMode === 'own') {
        return collection(db, `artifacts/${appId}/users/${userId}/cycles/${state.selectedCycleId}/reports`);
    }
    if (state.currentMode === 'personal' && state.selectedClientId) {
        const linked = getActiveLinkedClientUid();
        if (linked && selectedCycleUsesClientCanonical()) {
            return collection(db, `artifacts/${appId}/users/${linked}/cycles/${state.selectedCycleId}/reports`);
        }
        return collection(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles/${state.selectedCycleId}/reports`);
    }
    return null;
}

export function getSupportTicketsCollection() {
    if (!userId) return null;
    return collection(db, `artifacts/${appId}/users/${userId}/supportTickets`);
}

function getSupportModeLabel(mode = state.currentMode) {
    if (mode === 'own') return 'Свой дневник';
    if (mode === 'personal') return 'Тренер';
    return 'Не выбран';
}

function getSupportPageLabel(page = state.currentPage) {
    const labels = {
        programs: 'Циклы',
        programsInCycle: 'Программы',
        programDetails: 'Тренировка',
        journal: 'Журнал',
        supplements: 'БАДы',
        meal: 'Питание',
        reports: 'Отчеты',
        profile: 'Личный кабинет',
        support: 'Поддержка'
    };
    return labels[page] || page || 'Не выбрана';
}

function getSupportSelectedClientName() {
    const client = (state.clients || []).find((item) => item.id === state.selectedClientId);
    if (!client) return '';
    return client.name
        || client.fullName
        || [client.lastName, client.firstName, client.patronymic].filter(Boolean).join(' ')
        || client.publicCode
        || client.id
        || '';
}

export function getSupportContextSnapshot() {
    const originPage = state.supportOriginPage || state.currentPage;
    const selectedCycle = (state.cycles || []).find((item) => item.id === state.selectedCycleId);
    const selectedProgram = (state.programs || []).find((item) => item.id === state.selectedProgramIdForDetails);
    const profile = state.userProfile || {};
    const network = getAppNetworkStatus();
    const sync = getAppSyncStatus();

    return {
        user: {
            uid: userId || getCurrentAuthUid() || '',
            email: auth.currentUser?.email || '',
            publicCode: profile.publicCode || '',
            name: [profile.lastName, profile.firstName, profile.patronymic].filter(Boolean).join(' ')
        },
        app: {
            appId,
            mode: state.currentMode || '',
            modeLabel: getSupportModeLabel(),
            page: originPage || '',
            pageLabel: getSupportPageLabel(originPage),
            currentPage: state.currentPage || '',
            platform: window.Capacitor?.getPlatform?.() || 'web',
            userAgent: navigator.userAgent || ''
        },
        selection: {
            selectedClientId: state.selectedClientId || '',
            clientName: getSupportSelectedClientName(),
            selectedCycleId: state.selectedCycleId || '',
            cycleName: selectedCycle?.name || '',
            selectedProgramId: state.selectedProgramIdForDetails || '',
            programName: selectedProgram?.name || ''
        },
        diagnostics: {
            online: network.online !== false,
            offlineMode: isOfflineModeActive(),
            syncStatus: sync.status || '',
            hasPendingWrites: Boolean(sync.hasPendingWrites),
            pendingWritesCount: Number(sync.pendingWritesCount || 0),
            localBuildTrial: state.localBuildTrial || null,
            timestampMs: Date.now()
        }
    };
}

export function submitSupportTicket(data) {
    return createSupportTicket(getSupportTicketsCollection(), data);
}

let supportPageBeforeCloseHandler = null;

export function setSupportPageBeforeCloseHandler(handler) {
    supportPageBeforeCloseHandler = typeof handler === 'function' ? handler : null;
}

export function closeSupportPage() {
    const beforeClose = supportPageBeforeCloseHandler;
    supportPageBeforeCloseHandler = null;
    if (beforeClose) {
        void Promise.resolve(beforeClose()).catch((error) => {
            console.warn('[support] before close cleanup failed:', error);
        });
    }
    state.currentPage = state.supportOriginPage || 'profile';
    state.supportOriginPage = null;
    render();
}

function normalizeAuthEmail(email) {
    return String(email || '').trim().toLowerCase();
}

export function getCurrentUserEmail() {
    return auth.currentUser?.email || '';
}

export function getAuthActionErrorMessage(error, fallback = 'Не удалось выполнить действие') {
    const code = String(error?.code || '').trim();
    if (code === 'auth/invalid-email') return 'Проверьте email';
    if (code === 'auth/missing-email') return 'Укажите email';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'Текущий пароль указан неверно';
    if (code === 'auth/weak-password') return 'Новый пароль слишком простой';
    if (code === 'auth/requires-recent-login') return 'Нужно войти заново и повторить действие';
    if (code === 'auth/too-many-requests') return 'Слишком много попыток. Попробуйте позже';
    if (code === 'auth/network-request-failed' || isOfflineModeActive()) return 'Нужен интернет';
    return fallback;
}

export async function sendPasswordResetLink(email) {
    const normalizedEmail = normalizeAuthEmail(email);
    if (!normalizedEmail) {
        const error = new Error('missing_email');
        error.code = 'auth/missing-email';
        throw error;
    }
    if (isOfflineModeActive()) {
        const error = new Error('network_required');
        error.code = 'auth/network-request-failed';
        throw error;
    }
    await sendPasswordResetEmail(auth, normalizedEmail);
}

export async function changeCurrentUserPassword(currentPassword, nextPassword) {
    const user = auth.currentUser;
    if (!user?.email) {
        const error = new Error('auth_user_missing');
        error.code = 'auth/user-missing';
        throw error;
    }
    if (isOfflineModeActive()) {
        const error = new Error('network_required');
        error.code = 'auth/network-request-failed';
        throw error;
    }

    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, nextPassword);
}

export function closeAccountSecurityPage() {
    state.currentPage = state.accountSecurityOriginPage || 'profile';
    state.accountSecurityOriginPage = null;
    render();
}






// --- БАЗОВЫЕ ФУНКЦИИ РЕНДЕРИНГА ---
export function createElement(tag, classes, text = '') {
    const el = document.createElement(tag);
    if (classes) {
        el.className = classes;
    }
    el.textContent = text;
    return el;
}
window.createElement = createElement;

const MODAL_BUTTON_PRESS_CLASS_BY_VARIANT = Object.freeze({
    neutral: 'modal-button-pressed-neutral',
    primary: 'modal-button-pressed-primary',
    danger: 'modal-button-pressed-danger'
});
const PRESS_EFFECT_CLASSES = Object.freeze([
    ...Object.values(MODAL_BUTTON_PRESS_CLASS_BY_VARIANT),
    'comment-trigger-pressed',
    'edit-note-btn-pressed',
    'exercise-action-edit-pressed',
    'exercise-action-delete-pressed',
    'icon-tile-pressed',
    'list-card-pressed',
    'set-add-btn-pressed',
    'set-row-pressed'
]);

function clearModalButtonPressedState(button) {
    if (!(button instanceof HTMLElement)) return;
    PRESS_EFFECT_CLASSES.forEach((className) => {
        button.classList.remove(className);
    });
    const currentPressEffectClass = button.dataset.pressEffectClass;
    if (currentPressEffectClass) {
        button.classList.remove(currentPressEffectClass);
    }
}

function attachPressedClassEffect(element, pressedClass, options = {}) {
    if (!(element instanceof HTMLElement) || !pressedClass) return;
    element.classList.add('modal-button-press-ready');
    element.dataset.pressEffectClass = pressedClass;

    if (element.dataset.pressEffectBound === '1') {
        clearModalButtonPressedState(element);
        return;
    }

    const activationDelayMs = Math.max(0, Number(options.activationDelayMs) || 0);
    const cancelOnMove = Boolean(options.cancelOnMove);
    const moveThreshold = Math.max(1, Number(options.moveThreshold) || 8);
    let pressTimer = 0;
    let startX = 0;
    let startY = 0;

    const clearPressTimer = () => {
        if (!pressTimer) return;
        window.clearTimeout(pressTimer);
        pressTimer = 0;
    };

    const activate = () => {
        pressTimer = 0;
        clearModalButtonPressedState(element);
        element.classList.add(pressedClass);
    };

    const deactivate = () => {
        clearPressTimer();
        clearModalButtonPressedState(element);
    };

    const beginPress = (event) => {
        startX = event.clientX;
        startY = event.clientY;
        clearPressTimer();
        if (activationDelayMs > 0) {
            pressTimer = window.setTimeout(activate, activationDelayMs);
            return;
        }
        activate();
    };

    const cancelPressOnMove = (event) => {
        if (!cancelOnMove) return;
        if (Math.abs(event.clientX - startX) <= moveThreshold && Math.abs(event.clientY - startY) <= moveThreshold) {
            return;
        }
        deactivate();
    };

    element.addEventListener('pointerdown', beginPress);
    element.addEventListener('pointermove', cancelPressOnMove);
    element.addEventListener('pointerup', deactivate);
    element.addEventListener('pointercancel', deactivate);
    element.addEventListener('pointerleave', deactivate);
    element.addEventListener('blur', deactivate);
    element.addEventListener('dragstart', deactivate);
    element.addEventListener('click', () => {
        requestAnimationFrame(() => {
            deactivate();
        });
    });

    element.dataset.pressEffectBound = '1';
}

function attachModalButtonPressEffect(button, variant = 'primary') {
    if (!(button instanceof HTMLElement)) return;
    button.dataset.modalPressVariant = variant;
    attachPressedClassEffect(button, MODAL_BUTTON_PRESS_CLASS_BY_VARIANT[button.dataset.modalPressVariant]);
}

function attachModalButtonPressEffects(config = {}) {
    Object.entries(config).forEach(([variant, buttons]) => {
        const list = Array.isArray(buttons) ? buttons : [buttons];
        list.forEach((button) => attachModalButtonPressEffect(button, variant));
    });
}

// =================================================================
// 👤 Профиль пользователя (ФИО, дата рождения, публичный номер)
// =================================================================

function getUserAccountSettingsRef(uid) {
    return doc(db, 'artifacts', appId, 'users', uid, 'account', 'settings');
}

function getUserPrivateDocRef(uid, docId) {
    return doc(db, 'artifacts', appId, 'users', uid, 'private', docId);
}

function getAppleHealthImportTokenMapRef(tokenHash) {
    return doc(db, 'artifacts', appId, 'appleHealthImportTokens', tokenHash);
}

function getUserHealthDailyDocRef(uid, dateStr) {
    return doc(db, 'artifacts', appId, 'users', uid, 'healthDaily', dateStr);
}

export function getCurrentUserPrivateDocRef(docId, uid = getCurrentAuthUid()) {
    if (!uid || !docId) return null;
    return getUserPrivateDocRef(uid, docId);
}

let exclusiveSessionDeviceIdMemory = '';

function readExclusiveSessionDeviceId() {
    let stored = '';
    try {
        stored = String(window.localStorage?.getItem?.(EXCLUSIVE_SESSION_DEVICE_ID_KEY) || '').trim();
    } catch (_) {}
    if (!stored) {
        try {
            stored = String(window.sessionStorage?.getItem?.(EXCLUSIVE_SESSION_DEVICE_ID_KEY) || '').trim();
        } catch (_) {}
    }
    exclusiveSessionDeviceIdMemory = stored || exclusiveSessionDeviceIdMemory;
    return exclusiveSessionDeviceIdMemory;
}

function createExclusiveSessionDeviceId() {
    try {
        if (window.crypto?.randomUUID) {
            return `td-${window.crypto.randomUUID()}`;
        }
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        return `td-${bytesToHex(bytes)}`;
    } catch (_) {
        return `td-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
}

function getOrCreateExclusiveSessionDeviceId() {
    const existing = readExclusiveSessionDeviceId();
    if (existing) return existing;
    const next = createExclusiveSessionDeviceId();
    exclusiveSessionDeviceIdMemory = next;
    try { window.localStorage?.setItem?.(EXCLUSIVE_SESSION_DEVICE_ID_KEY, next); } catch (_) {}
    try { window.sessionStorage?.setItem?.(EXCLUSIVE_SESSION_DEVICE_ID_KEY, next); } catch (_) {}
    return next;
}

function persistExclusiveSessionNotice(message) {
    const normalized = String(message || '').trim();
    if (!normalized) return;
    try {
        window.localStorage?.setItem?.(EXCLUSIVE_SESSION_NOTICE_KEY, normalized);
    } catch (_) {}
}

function consumeExclusiveSessionNotice() {
    try {
        const message = String(window.localStorage?.getItem?.(EXCLUSIVE_SESSION_NOTICE_KEY) || '').trim();
        if (message) {
            window.localStorage?.removeItem?.(EXCLUSIVE_SESSION_NOTICE_KEY);
        }
        return message;
    } catch (_) {
        return '';
    }
}

function showPendingExclusiveSessionNotice() {
    const message = consumeExclusiveSessionNotice();
    if (!message) return;
    window.setTimeout(() => showToast(message), 120);
}

function syncExclusiveSessionWriteGuard() {
    const gate = getSessionWriteGateSnapshot();
    const gateBlocksDirectWrites = !['verified', 'unmanaged'].includes(gate.status);
    if (exclusiveSessionWriteLockState?.blocked || gateBlocksDirectWrites) {
        const gateMessage = gate.status === 'revoked'
            ? EXCLUSIVE_SESSION_READ_ONLY_MESSAGE
            : gate.status === 'offline-held'
                ? 'Изменения сохраняются локально. Отправка начнётся после проверки сессии при подключении к интернету.'
                : 'Проверяем активную сессию. Попробуйте ещё раз через несколько секунд.';
        window.__TRAINING_DIARY_WRITE_GUARD__ = () => ({
            blocked: true,
            reason: exclusiveSessionWriteLockState?.blocked ? 'revoked' : gate.status,
            message: exclusiveSessionWriteLockState?.message || gateMessage
        });
        return;
    }
    try {
        delete window.__TRAINING_DIARY_WRITE_GUARD__;
    } catch (_) {
        window.__TRAINING_DIARY_WRITE_GUARD__ = undefined;
    }
}

function ensureExclusiveSessionReadOnlyOverlay(message) {
    const normalized = String(message || '').trim()
        || 'Аккаунт открыт на другом телефоне. Это устройство переведено в режим только чтения.';

    let overlay = exclusiveSessionReadOnlyOverlay;
    if (!overlay || !overlay.isConnected) {
        overlay = document.createElement('div');
        overlay.className = 'exclusive-session-overlay';
        overlay.style.cssText = [
            'position:fixed',
            'inset:0',
            'z-index:1000001',
            'display:flex',
            'align-items:center',
            'justify-content:center',
            'padding:24px',
            'background:rgba(10,16,28,0.52)',
            'backdrop-filter:blur(10px)',
            '-webkit-backdrop-filter:blur(10px)'
        ].join(';');

        const card = document.createElement('div');
        card.style.cssText = [
            'width:min(92vw,380px)',
            'padding:20px 18px',
            'border-radius:18px',
            'background:#ffffff',
            'box-shadow:0 20px 44px rgba(15,23,42,0.22)',
            'text-align:left',
            'color:#111827'
        ].join(';');

        const title = document.createElement('div');
        title.textContent = 'Сессия перенесена';
        title.style.cssText = 'font-size:18px;font-weight:700;line-height:1.2;margin-bottom:10px;';

        const body = document.createElement('div');
        body.className = 'exclusive-session-overlay__body';
        body.style.cssText = 'font-size:14px;line-height:1.45;color:#4b5563;white-space:pre-wrap;';

        card.append(title, body);
        overlay.append(card);
        document.body.append(overlay);
        exclusiveSessionReadOnlyOverlay = overlay;
    }

    const body = overlay.querySelector('.exclusive-session-overlay__body');
    if (body) {
        body.textContent = `${normalized}\n\nИзменения уже заблокированы. Выполняем выход из аккаунта...`;
    }

    return overlay;
}

function activateExclusiveSessionReadOnly(message) {
    exclusiveSessionWriteLockState = {
        blocked: true,
        message: String(message || '').trim()
            || 'Аккаунт открыт на другом телефоне. Изменения на этом устройстве заблокированы.'
    };
    syncExclusiveSessionWriteGuard();
    ensureExclusiveSessionReadOnlyOverlay(exclusiveSessionWriteLockState.message);
}

function clearExclusiveSessionReadOnly() {
    exclusiveSessionWriteLockState = null;
    syncExclusiveSessionWriteGuard();
    try {
        exclusiveSessionReadOnlyOverlay?.remove();
    } catch (_) {}
    exclusiveSessionReadOnlyOverlay = null;
}

function completeExclusiveSessionForcedSignOutUi(message) {
    teardownExclusiveSessionListener();
    unsubscribeAll();
    clearExclusiveSessionRuntime();
    clearExclusiveSessionReadOnly();

    userId = null;
    clearDurableMutationQueueSession();
    clearSessionWriteGate({ removeLease: true });
    pendingExclusiveSessionLoginAttempt = null;
    state.currentMode = null;
    state.selectedClientId = null;
    state.currentPage = 'auth';
    state.userProfile = null;

    setAuthSubmitPendingState(false);
    toggleAppVisibility(false);
    render();
    hideInitialLoadingScreen();
    scheduleRootScrollLockState();

    const normalizedMessage = String(message || '').trim();
    if (normalizedMessage) {
        consumeExclusiveSessionNotice();
        window.setTimeout(() => showToast(normalizedMessage), 120);
    } else {
        showPendingExclusiveSessionNotice();
    }
}

async function waitForPendingFirestoreWritesWithTimeout(timeoutMs = 1800) {
    await flushDurableFirestoreMutations({
        firestore: db,
        ownerUid: getCurrentAuthUid(),
        timeoutMs: Math.min(700, Math.max(250, Number(timeoutMs) || 1800))
    }).catch((error) => {
        console.warn('[durable-mutations] pre-sign-out flush failed:', error);
    });

    if (getAppNetworkStatus().online === false || !getAppSyncStatus().hasPendingWrites) {
        return true;
    }

    let timedOut = false;
    const timeout = new Promise((resolve) => {
        window.setTimeout(() => {
            timedOut = true;
            resolve(null);
        }, Math.max(250, Number(timeoutMs) || 1800));
    });
    const pendingWritesTask = waitForPendingWrites(db).catch((error) => {
        console.warn('[session] pending writes flush before signOut failed:', error);
        return null;
    });
    await Promise.race([pendingWritesTask, timeout]);
    if (timedOut) {
        console.warn('[session] pending writes flush timed out before signOut');
    }
    return !timedOut;
}

async function quarantineExclusiveSessionLocalQueues(ownerUid, reason = 'session-revoked') {
    const uid = String(ownerUid || '').trim();
    if (!uid) return;
    await Promise.all([
        quarantineDurableFirestoreMutations({
            ownerUid: uid,
            reason
        }),
        quarantinePendingMediaUploads({
            ownerUid: uid,
            reason
        })
    ]).catch((error) => {
        console.warn('[session] local quarantine failed:', error);
    });
}

async function signOutForExclusiveSessionWithTimeout(timeoutMs = 1600) {
    const ownerUid = getCurrentAuthUid();
    if (ownerUid) {
        if (getSessionWriteGateSnapshot().status !== 'revoked') {
            markSessionWriteGateRevoked({
                ownerUid,
                deviceId: getOrCreateExclusiveSessionDeviceId(),
                reason: 'forced-sign-out'
            });
        }
        syncExclusiveSessionWriteGuard();
        await quarantineExclusiveSessionLocalQueues(ownerUid);
    }

    let timedOut = false;
    const timeout = new Promise((resolve) => {
        window.setTimeout(() => {
            timedOut = true;
            resolve(null);
        }, Math.max(250, Number(timeoutMs) || 1600));
    });

    const signOutTask = signOut(auth).catch((error) => {
        console.warn('[session] forced signOut failed:', error);
        return null;
    });

    await Promise.race([signOutTask, timeout]);
    if (timedOut) {
        console.warn('[session] forced signOut timed out; showing auth screen locally');
    }
}

async function clearRevokedSessionFirestorePersistence() {
    let terminated = false;
    try {
        await terminate(db);
        terminated = true;
    } catch (error) {
        console.warn('[session] Firestore terminate before revoked cache reset failed:', error);
    }

    if (!terminated) {
        return { cleared: false, reloadRequired: false };
    }

    try {
        await clearIndexedDbPersistence(db);
        return { cleared: true, reloadRequired: true };
    } catch (error) {
        console.warn('[session] revoked Firestore persistence reset failed:', error);
        return { cleared: false, reloadRequired: true };
    }
}

function getExclusiveSessionPlatform() {
    return isCapacitorNativePlatform() ? 'capacitor' : 'web';
}

function parseExclusiveSessionDeviceLabel(value) {
    const normalized = String(value || '').trim();
    if (!normalized) return '';

    const source = normalized.includes(':')
        ? normalized.split(':').slice(1).join(':').trim()
        : normalized;

    if (/iPhone/i.test(source)) return 'iPhone';
    if (/iPad/i.test(source)) return 'iPad';
    if (/Android/i.test(source)) return 'Android';
    if (/Windows/i.test(source)) return 'Windows PC';
    if (/Macintosh|Mac OS|MacIntel|MacPPC|Mac68K|Mac/i.test(source)) return 'Mac';
    if (/Linux/i.test(source)) return 'Linux';
    return normalized;
}

function getExclusiveSessionDeviceLabel() {
    const platform = String(window.Capacitor?.getPlatform?.() || '').trim().toLowerCase();
    const userAgent = String(window.navigator?.userAgent || '').trim();

    if (platform === 'ios' || /iPhone/i.test(userAgent)) return 'iPhone';
    if (/iPad/i.test(userAgent)) return 'iPad';
    if (platform === 'android' || /Android/i.test(userAgent)) return 'Android';
    if (/Windows/i.test(userAgent)) return 'Windows PC';
    if (/Macintosh|Mac OS|MacIntel|MacPPC|Mac68K|Mac/i.test(userAgent)) return 'Mac';
    if (/Linux/i.test(userAgent)) return 'Linux';
    return isCapacitorNativePlatform() ? 'Мобильное устройство' : 'Устройство';
}

function buildExclusiveSessionTakeoverMessage(deviceLabel) {
    const normalizedLabel = parseExclusiveSessionDeviceLabel(deviceLabel);
    const deviceSentence = normalizedLabel
        ? `Ранее вход в этот аккаунт был выполнен на устройстве ${normalizedLabel}.`
        : 'Ранее вход в этот аккаунт был выполнен на другом устройстве.';
    return `${deviceSentence} Если на том устройстве были внесены изменения и они ещё не синхронизировались, при продолжении входа на этом устройстве может произойти перезапись части данных.`;
}

function clearAuthCredentialInputs() {
    const emailInput = document.getElementById('auth-email');
    const passwordInput = document.getElementById('auth-password');
    if (emailInput) {
        emailInput.value = '';
    }
    if (passwordInput) {
        passwordInput.value = '';
    }
    emailInput?.focus?.();
}

function openExclusiveSessionTakeoverModal(deviceLabel) {
    return new Promise((resolve) => {
        const overlay = createElement('div', 'modal-overlay');
        overlay.style.zIndex = '10001';
        const modal = createElement('div', 'modal-content modal-compact');
        modal.style.zIndex = '10002';
        const title = createElement('h3', 'modal-title', EXCLUSIVE_SESSION_TAKEOVER_TITLE);
        const text = createElement('p', 'duplicate-text', buildExclusiveSessionTakeoverMessage(deviceLabel));
        const followup = createElement('p', 'duplicate-text', 'Продолжить вход на этом устройстве?');
        const controls = createElement('div', 'duplicate-controls');
        const confirmBtn = createElement('button', 'btn btn-primary', 'Войти здесь');
        const cancelBtn = createElement('button', 'btn btn-secondary cancel-btn', 'Отмена');

        const close = (result) => {
            try {
                overlay.remove();
            } catch (_) {}
            resolve(result);
        };

        confirmBtn.addEventListener('click', () => close(true));
        cancelBtn.addEventListener('click', () => close(false));
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) {
                close(false);
            }
        });
        controls.append(confirmBtn, cancelBtn);
        modal.append(title, text, followup, controls);
        overlay.append(modal);
        document.body.appendChild(overlay);
    });
}

async function previewExclusiveSessionClaim(user) {
    if (!user) return null;
    if (getAppNetworkStatus().online === false) {
        return { ok: false, skipped: 'offline' };
    }

    const token = String(await user.getIdToken() || '').trim();
    if (!token) {
        throw new Error('exclusive_session_missing_token');
    }

    const response = await fetchExclusiveSessionApi('/api/session/claim', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
            deviceId: getOrCreateExclusiveSessionDeviceId(),
            platform: getExclusiveSessionPlatform(),
            deviceLabel: getExclusiveSessionDeviceLabel(),
            previewOnly: true
        })
    });

    let payload = null;
    try {
        payload = await response.json();
    } catch (_) {
        payload = null;
    }

    if (!response.ok) {
        const error = new Error(payload?.error || `exclusive_session_preview_${response.status}`);
        error.payload = payload;
        throw error;
    }

    return payload;
}

async function releaseExclusiveSessionClaim(user = auth.currentUser) {
    if (!user?.uid || getAppNetworkStatus().online === false) return;
    const meta = await readExclusiveSessionTokenMeta(user, { forceRefresh: true });
    if (!meta?.token || !meta?.deviceId) return;

    const response = await fetchExclusiveSessionApi('/api/session/release', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${meta.token}`
        },
        body: JSON.stringify({ deviceId: meta.deviceId })
    });
    if (!response.ok) {
        throw new Error(`exclusive_session_release_${response.status}`);
    }
}

async function performExplicitSignOut(successMessage = 'Вы вышли из системы.') {
    await waitForPendingFirestoreWritesWithTimeout();
    try {
        await releaseExclusiveSessionClaim(auth.currentUser);
    } catch (error) {
        console.warn('[session] release on signOut failed:', error);
    }

    await pauseFirestoreNetworkForSessionCheck();
    clearSessionWriteGate({
        ownerUid: getCurrentAuthUid(),
        removeLease: true
    });
    await signOut(auth);
    showToast(successMessage);
}

beforeAuthStateChanged(auth, async (user) => {
    if (isExclusiveSessionReauthEvent(user)) {
        return;
    }

    const pendingAttempt = pendingExclusiveSessionLoginAttempt;
    if (!user || !pendingAttempt || pendingAttempt.mode !== 'email-password-login') {
        return;
    }

    const preview = await previewExclusiveSessionClaim(user);
    if (!preview?.wouldTakeOver) {
        return;
    }

    const confirmed = await openExclusiveSessionTakeoverModal(preview.activeDeviceLabel);
    if (confirmed) {
        exclusiveSessionTakeoverConfirmedUid = user.uid;
        return;
    }

    clearAuthCredentialInputs();
    const error = new Error('exclusive_session_takeover_cancelled');
    error.code = 'exclusive_session_takeover_cancelled';
    throw error;
});

function clearExclusiveSessionRuntime() {
    if (exclusiveSessionValidationRetryTimer) {
        window.clearTimeout(exclusiveSessionValidationRetryTimer);
        exclusiveSessionValidationRetryTimer = 0;
    }
    exclusiveSessionMeta = null;
    exclusiveSessionClaimPromise = null;
    exclusiveSessionValidationPromise = null;
    exclusiveSessionClaimFingerprint = '';
    exclusiveSessionInFlightFingerprint = '';
    exclusiveSessionReauthPromise = null;
    clearExclusiveSessionReauthEventMarker();
}

function clearExclusiveSessionReauthEventMarker(uid = '') {
    if (uid && exclusiveSessionReauthEventUid !== uid) return;
    if (exclusiveSessionReauthEventTimer) {
        window.clearTimeout(exclusiveSessionReauthEventTimer);
        exclusiveSessionReauthEventTimer = 0;
    }
    exclusiveSessionReauthEventUid = '';
}

function isExclusiveSessionReauthEvent(user) {
    const uid = String(user?.uid || '').trim();
    return Boolean(uid && exclusiveSessionReauthEventUid === uid);
}

function markExclusiveSessionReauthEvent(uid) {
    clearExclusiveSessionReauthEventMarker();
    exclusiveSessionReauthEventUid = String(uid || '').trim();
    if (!exclusiveSessionReauthEventUid) return;
    const markedUid = exclusiveSessionReauthEventUid;
    exclusiveSessionReauthEventTimer = window.setTimeout(() => {
        clearExclusiveSessionReauthEventMarker(markedUid);
    }, 10_000);
}

function teardownExclusiveSessionListener() {
    try {
        authSessionUnsubscribe();
    } catch (_) {}
    authSessionUnsubscribe = () => {};
}

async function readExclusiveSessionTokenMeta(user = auth.currentUser, { forceRefresh = false } = {}) {
    if (!user) return null;
    const tokenResult = await user.getIdTokenResult(forceRefresh);
    const claimAuthTime = Number(tokenResult?.claims?.auth_time || 0);
    const parsedAuthTime = Number.isFinite(claimAuthTime) && claimAuthTime > 0
        ? Math.floor(claimAuthTime)
        : Math.floor(new Date(tokenResult?.authTime || Date.now()).getTime() / 1000);
    const token = String(tokenResult?.token || await user.getIdToken(forceRefresh) || '').trim();

    return {
        uid: user.uid,
        token,
        authTime: parsedAuthTime,
        deviceId: getOrCreateExclusiveSessionDeviceId()
    };
}

async function ensureExclusiveSessionMeta(user = auth.currentUser, options = {}) {
    const meta = await readExclusiveSessionTokenMeta(user, options);
    exclusiveSessionMeta = meta;
    return meta;
}

async function reauthenticateExclusiveSessionWithCustomToken(customToken) {
    const normalized = String(customToken || '').trim();
    if (!normalized) return null;
    if (exclusiveSessionReauthPromise) {
        return exclusiveSessionReauthPromise;
    }

    const reauthUid = String(auth.currentUser?.uid || '').trim();
    markExclusiveSessionReauthEvent(reauthUid);
    exclusiveSessionReauthPromise = (async () => {
        exclusiveSessionMeta = null;
        exclusiveSessionClaimPromise = null;
        exclusiveSessionClaimFingerprint = '';
        exclusiveSessionInFlightFingerprint = '';
        return signInWithCustomToken(auth, normalized);
    })();

    try {
        return await exclusiveSessionReauthPromise;
    } catch (error) {
        clearExclusiveSessionReauthEventMarker(reauthUid);
        throw error;
    } finally {
        if (exclusiveSessionReauthPromise) {
            exclusiveSessionReauthPromise = null;
        }
    }
}

async function finalizeVerifiedExclusiveSession(user, payload = {}) {
    let activeUser = user;
    let reauthenticated = false;
    let legacyBackend = false;
    const customToken = String(payload?.reauthCustomToken || '').trim();
    if (customToken) {
        const credential = await reauthenticateExclusiveSessionWithCustomToken(customToken);
        activeUser = credential?.user || auth.currentUser || user;
        reauthenticated = true;
    }

    if (!activeUser?.uid || auth.currentUser?.uid !== activeUser.uid) {
        throw new Error('exclusive_session_user_changed');
    }

    const tokenResult = await activeUser.getIdTokenResult(false);
    const sessionVersion = Number(
        payload?.version || tokenResult?.claims?.tdSessionVersion || 0
    );
    let deviceHash = String(
        payload?.deviceHash || tokenResult?.claims?.tdSessionDeviceHash || ''
    ).trim();
    const deviceId = getOrCreateExclusiveSessionDeviceId();
    if (
        !deviceHash
        && !customToken
        && isLegacySessionClaimPayload(payload, deviceId)
    ) {
        // During a staged deploy the published claim function can still use the
        // previous response shape. The server has already claimed this exact
        // device, so derive the same SHA-256 identity locally until the new
        // validate function issues a session-bound custom token.
        deviceHash = await sha256HexBrowser(deviceId);
        legacyBackend = true;
    }

    markSessionWriteGateVerified({
        ownerUid: activeUser.uid,
        deviceId,
        deviceHash,
        sessionVersion,
        serverNowMs: Number(payload.serverNowMs) || 0
    });
    syncExclusiveSessionWriteGuard();
    const networkReady = await resumeFirestoreNetworkForVerifiedSession(activeUser.uid)
        .catch((error) => {
            markSessionWriteGateOffline({
                ownerUid: activeUser.uid,
                deviceId
            });
            syncExclusiveSessionWriteGuard();
            console.warn('[session] verified session remains locally held:', error);
            if (exclusiveSessionValidationRetryTimer) {
                window.clearTimeout(exclusiveSessionValidationRetryTimer);
            }
            exclusiveSessionValidationRetryTimer = window.setTimeout(() => {
                exclusiveSessionValidationRetryTimer = 0;
                if (auth.currentUser?.uid !== activeUser.uid) return;
                void ensureExclusiveSessionValidation(auth.currentUser, {
                    reason: 'firestore-network-retry',
                    force: true,
                    claimIfMissing: true,
                    adoptLegacy: true
                }).catch((retryError) => {
                    console.warn('[session] Firestore network validation retry failed:', retryError);
                });
            }, 8000);
            return false;
        });
    attachExclusiveSessionListener(activeUser);

    if (networkReady && userId === activeUser.uid) {
        void refreshUserProfileFromServer().then(() => {
            if (userId === activeUser.uid && state.currentPage === 'profile') {
                render();
            }
        }).catch((error) => {
            console.warn('[profile] refresh after session verification failed:', error);
        });
    }

    return {
        ...payload,
        deviceId,
        deviceHash,
        version: sessionVersion,
        networkReady,
        reauthenticated,
        legacyBackend
    };
}

async function releaseVerifiedSessionQueues(user = auth.currentUser, options = {}) {
    const uid = String(user?.uid || '').trim();
    if (!uid || auth.currentUser?.uid !== uid || !isSessionWriteSyncAllowed(uid)) {
        return { ok: false, skipped: 'session-unverified' };
    }

    const adoptLegacy = options.adoptLegacy === true;
    await recoverInterruptedPendingMediaUploads({ ownerUid: uid });
    const staleMediaDrafts = await pruneStalePendingMediaDrafts({ ownerUid: uid });
    const [durableResult, mediaResult] = await Promise.all([
        replayDurableFirestoreMutations({
            firestore: db,
            ownerUid: uid,
            adoptLegacy,
            retryNow: options.retryNow === true
        }),
        preparePendingMediaUploadsForVerifiedSession({
            ownerUid: uid,
            adoptLegacy
        })
    ]);

    void schedulePendingMediaUploadFlush({ force: true });
    scheduleAppSyncDiagnosticsRefresh();
    return { ok: true, durableResult, mediaResult, staleMediaDrafts };
}

async function ensureExclusiveSessionValidation(user = auth.currentUser, options = {}) {
    if (!user?.uid || exclusiveSessionSignOutPromise) return null;

    const deviceId = getOrCreateExclusiveSessionDeviceId();
    if (getAppNetworkStatus().online === false) {
        markSessionWriteGateOffline({ ownerUid: user.uid, deviceId });
        syncExclusiveSessionWriteGuard();
        return { ok: false, skipped: 'offline' };
    }
    if (
        !options.force
        && isSessionWriteSyncAllowed(user.uid)
        && getSessionWriteGateSnapshot().deviceId === deviceId
    ) {
        return { ok: true, cached: true };
    }
    if (!options.force && exclusiveSessionValidationPromise) {
        return exclusiveSessionValidationPromise;
    }

    const inFlight = (async () => {
        const meta = await ensureExclusiveSessionMeta(user, {
            forceRefresh: options.forceTokenRefresh === true
        });
        if (!meta?.token) {
            throw new Error('exclusive_session_missing_token');
        }

        let response;
        try {
            response = await fetchExclusiveSessionApi('/api/session/validate', {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${meta.token}`
                },
                body: JSON.stringify({ deviceId: meta.deviceId })
            });
        } catch (error) {
            // Before /api/session/validate is deployed, Firebase Hosting serves
            // index.html for this route. From localhost that fallback response
            // is blocked by CORS, so fetch rejects before its content type can
            // be inspected. The existing /claim endpoint still provides a real
            // transactional device claim and is safe to use as a deployment
            // bridge. If it is unreachable too, handle the state as offline.
            try {
                console.warn(
                    '[session] validate request unavailable; trying the verified legacy claim bridge',
                    error
                );
                return await ensureExclusiveSessionClaim(user, {
                    reason: 'legacy-validation-fetch-fallback',
                    force: true,
                    forceTokenRefresh: true,
                    ignoreOfflineGuard: true,
                    adoptLegacy: options.adoptLegacy === true
                });
            } catch (claimError) {
                console.warn('[session] legacy claim bridge is unavailable:', claimError);
            }

            markSessionWriteGateOffline({
                ownerUid: user.uid,
                deviceId: meta.deviceId
            });
            syncExclusiveSessionWriteGuard();
            if (exclusiveSessionValidationRetryTimer) {
                window.clearTimeout(exclusiveSessionValidationRetryTimer);
            }
            exclusiveSessionValidationRetryTimer = window.setTimeout(() => {
                exclusiveSessionValidationRetryTimer = 0;
                if (auth.currentUser?.uid !== user.uid || getAppNetworkStatus().online === false) return;
                void ensureExclusiveSessionValidation(auth.currentUser, {
                    reason: 'validation-retry',
                    force: true,
                    claimIfMissing: options.claimIfMissing === true,
                    adoptLegacy: options.adoptLegacy === true
                }).catch((retryError) => {
                    console.warn('[session] delayed validation retry failed:', retryError);
                });
            }, 8000);
            return {
                ok: false,
                skipped: 'network-unavailable',
                error: String(error?.message || error || '').trim()
            };
        }

        let payload = null;
        try {
            payload = await response.json();
        } catch (_) {
            payload = null;
        }

        const responseContentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
        const validationEndpointUnavailable = (
            response.ok
            && (
                !responseContentType.includes('application/json')
                || payload == null
            )
        );
        if (validationEndpointUnavailable) {
            console.warn(
                '[session] validate endpoint is not deployed yet; using the verified legacy claim bridge'
            );
            return ensureExclusiveSessionClaim(user, {
                reason: 'legacy-validation-fallback',
                force: true,
                forceTokenRefresh: true,
                ignoreOfflineGuard: true,
                adoptLegacy: options.adoptLegacy === true
            });
        }

        if (
            response.status === 409
            && options.claimIfMissing === true
            && (payload?.error === 'session_unclaimed' || payload?.error === 'session_unversioned')
        ) {
            return ensureExclusiveSessionClaim(user, {
                reason: 'initialize-session',
                forceTokenRefresh: true,
                ignoreOfflineGuard: true
            });
        }

        if (response.status === 409 && payload?.error === 'stale_session') {
            markSessionWriteGateRevoked({
                ownerUid: user.uid,
                deviceId: meta.deviceId,
                reason: 'stale-session'
            });
            syncExclusiveSessionWriteGuard();
            await forceSignOutForExclusiveSession(EXCLUSIVE_SESSION_SIGNED_OUT_MESSAGE);
            return payload;
        }
        if (!response.ok) {
            throw new Error(payload?.error || `exclusive_session_validate_${response.status}`);
        }
        if (!isVerifiedSessionApiPayload(payload)) {
            throw new Error('exclusive_session_invalid_validation_payload');
        }

        if (exclusiveSessionValidationRetryTimer) {
            window.clearTimeout(exclusiveSessionValidationRetryTimer);
            exclusiveSessionValidationRetryTimer = 0;
        }
        const verified = await finalizeVerifiedExclusiveSession(user, payload || {});
        await releaseVerifiedSessionQueues(auth.currentUser || user, {
            adoptLegacy: options.adoptLegacy === true,
            retryNow: [
                'reconnect',
                'foreground',
                'firestore-network-retry',
                'validation-retry',
                'validation-error-retry'
            ].includes(String(options.reason || ''))
        });
        return verified;
    })();

    exclusiveSessionValidationPromise = inFlight;
    try {
        return await inFlight;
    } catch (error) {
        if (
            auth.currentUser?.uid === user.uid
            && getSessionWriteGateSnapshot().status !== 'revoked'
        ) {
            markSessionWriteGateOffline({
                ownerUid: user.uid,
                deviceId
            });
            syncExclusiveSessionWriteGuard();
            if (exclusiveSessionValidationRetryTimer) {
                window.clearTimeout(exclusiveSessionValidationRetryTimer);
            }
            exclusiveSessionValidationRetryTimer = window.setTimeout(() => {
                exclusiveSessionValidationRetryTimer = 0;
                if (auth.currentUser?.uid !== user.uid || getAppNetworkStatus().online === false) return;
                void ensureExclusiveSessionValidation(auth.currentUser, {
                    reason: 'validation-error-retry',
                    force: true,
                    forceTokenRefresh: true,
                    claimIfMissing: options.claimIfMissing === true,
                    adoptLegacy: options.adoptLegacy === true
                }).catch((retryError) => {
                    console.warn('[session] validation error retry failed:', retryError);
                });
            }, 8000);
        }
        console.warn('[session] validation remains locally held:', error);
        return {
            ok: false,
            skipped: 'validation-unavailable',
            error: String(error?.message || error || '').trim()
        };
    } finally {
        if (exclusiveSessionValidationPromise === inFlight) {
            exclusiveSessionValidationPromise = null;
        }
    }
}

function isExclusiveSessionSnapshotStale(snapshotData, meta = exclusiveSessionMeta) {
    if (!snapshotData || !meta) return false;
    const remoteMinAuthTime = Number(snapshotData.minAuthTime || 0);
    const remoteDeviceId = String(snapshotData.activeDeviceId || '').trim();
    if (remoteMinAuthTime > meta.authTime) return true;
    return remoteMinAuthTime === meta.authTime && Boolean(remoteDeviceId) && remoteDeviceId !== meta.deviceId;
}

async function forceSignOutForExclusiveSession(message) {
    if (exclusiveSessionSignOutPromise) {
        return exclusiveSessionSignOutPromise;
    }

    const ownerUid = getCurrentAuthUid();
    const normalizedMessage = String(message || '').trim()
        || 'Аккаунт открыт на другом телефоне. Это устройство вышло из системы, чтобы не перезаписать данные.';
    persistExclusiveSessionNotice(normalizedMessage);

    exclusiveSessionSignOutPromise = (async () => {
        if (ownerUid && getSessionWriteGateSnapshot().status !== 'revoked') {
            markSessionWriteGateRevoked({
                ownerUid,
                deviceId: getOrCreateExclusiveSessionDeviceId(),
                reason: 'session-revoked'
            });
        }
        syncExclusiveSessionWriteGuard();
        teardownExclusiveSessionListener();
        clearExclusiveSessionRuntime();
        activateExclusiveSessionReadOnly(normalizedMessage);
        await pauseFirestoreNetworkForSessionCheck();
        await quarantineExclusiveSessionLocalQueues(ownerUid);
        try {
            showToast(normalizedMessage);
        } catch (_) {}
        await new Promise((resolve) => window.setTimeout(resolve, 900));
        try {
            await signOutForExclusiveSessionWithTimeout();
            unsubscribeAll();
            const resetResult = await clearRevokedSessionFirestorePersistence();
            completeExclusiveSessionForcedSignOutUi(normalizedMessage);
            if (resetResult.reloadRequired) {
                window.setTimeout(() => {
                    try {
                        window.location.reload();
                    } catch (_) {}
                }, 80);
            }
        } finally {
            exclusiveSessionSignOutPromise = null;
        }
    })();

    return exclusiveSessionSignOutPromise;
}

async function ensureExclusiveSessionClaim(user = auth.currentUser, options = {}) {
    if (!user) return null;
    if (exclusiveSessionSignOutPromise) return null;
    if (!options.ignoreOfflineGuard && getAppNetworkStatus().online === false) {
        return { ok: false, skipped: 'offline' };
    }

    const meta = await ensureExclusiveSessionMeta(user, { forceRefresh: options.forceTokenRefresh === true });
    if (!meta?.token || !meta?.uid || !Number.isFinite(meta.authTime) || meta.authTime <= 0) {
        throw new Error('exclusive_session_missing_token');
    }

    const fingerprint = `${meta.uid}:${meta.authTime}:${meta.deviceId}`;
    if (!options.force && exclusiveSessionClaimFingerprint === fingerprint) {
        return { ok: true, cached: true, deviceId: meta.deviceId, authTime: meta.authTime };
    }
    if (!options.force && exclusiveSessionClaimPromise && exclusiveSessionInFlightFingerprint === fingerprint) {
        return exclusiveSessionClaimPromise;
    }

    exclusiveSessionInFlightFingerprint = fingerprint;
    const inFlight = (async () => {
        const response = await fetchExclusiveSessionApi('/api/session/claim', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${meta.token}`
            },
            body: JSON.stringify({
                deviceId: meta.deviceId,
                platform: getExclusiveSessionPlatform(),
                deviceLabel: getExclusiveSessionDeviceLabel(),
                takeoverConfirmed: (
                    options.takeoverConfirmed === true
                    || exclusiveSessionTakeoverConfirmedUid === meta.uid
                )
            })
        });

        let payload = null;
        try {
            payload = await response.json();
        } catch (_) {
            payload = null;
        }

        if (response.status === 409 && payload?.error === 'stale_session') {
            markSessionWriteGateRevoked({
                ownerUid: meta.uid,
                deviceId: meta.deviceId,
                reason: 'stale-session'
            });
            syncExclusiveSessionWriteGuard();
            await forceSignOutForExclusiveSession(
                'Аккаунт открыт на другом телефоне. Это устройство вышло из системы, чтобы не перезаписать данные.'
            );
            return payload;
        }
        if (response.status === 409 && payload?.error === 'takeover_confirmation_required') {
            markSessionWriteGateRevoked({
                ownerUid: meta.uid,
                deviceId: meta.deviceId,
                reason: 'takeover-confirmation-required'
            });
            syncExclusiveSessionWriteGuard();
            await forceSignOutForExclusiveSession(
                'Аккаунт открыт на другом устройстве. Войдите ещё раз и подтвердите перенос сессии.'
            );
            return payload;
        }

        if (!response.ok) {
            throw new Error(payload?.error || `exclusive_session_claim_${response.status}`);
        }

        const verified = await finalizeVerifiedExclusiveSession(user, payload || {});
        exclusiveSessionClaimFingerprint = fingerprint;
        exclusiveSessionTakeoverConfirmedUid = '';
        await releaseVerifiedSessionQueues(auth.currentUser || user, {
            adoptLegacy: options.adoptLegacy === true,
            retryNow: options.reason === 'reconnect-confirmed-takeover'
        });
        return verified;
    })();

    exclusiveSessionClaimPromise = inFlight;
    try {
        return await inFlight;
    } finally {
        if (exclusiveSessionClaimPromise === inFlight) {
            exclusiveSessionClaimPromise = null;
            exclusiveSessionInFlightFingerprint = '';
        }
        if (auth.currentUser?.uid !== user.uid) {
            exclusiveSessionTakeoverConfirmedUid = '';
        }
    }
}

async function handleExclusiveSessionSnapshot(user, snapshot) {
    if (!user?.uid || auth.currentUser?.uid !== user.uid || exclusiveSessionSignOutPromise) {
        return;
    }

    const meta = exclusiveSessionMeta?.uid === user.uid
        ? exclusiveSessionMeta
        : await ensureExclusiveSessionMeta(user).catch((error) => {
            console.warn('[session] meta bootstrap failed:', error);
            return null;
        });

    if (!meta) return;

    if (!snapshot.exists()) {
        if (getAppNetworkStatus().online !== false) {
            void ensureExclusiveSessionValidation(user, {
                reason: 'missing-snapshot',
                claimIfMissing: true,
                adoptLegacy: true
            }).catch((error) => {
                console.warn('[session] validation after missing snapshot failed:', error);
            });
        }
        return;
    }

    const data = snapshot.data() || {};
    if (isExclusiveSessionSnapshotStale(data, meta)) {
        markSessionWriteGateRevoked({
            ownerUid: user.uid,
            deviceId: meta.deviceId,
            reason: 'stale-session-snapshot'
        });
        syncExclusiveSessionWriteGuard();
        await forceSignOutForExclusiveSession(
            'Аккаунт открыт на другом телефоне. Это устройство вышло из системы, чтобы не перезаписать данные.'
        );
        return;
    }

    const remoteMinAuthTime = Number(data.minAuthTime || 0);
    const remoteDeviceId = String(data.activeDeviceId || '').trim();
    if (getAppNetworkStatus().online !== false && (!remoteDeviceId || remoteMinAuthTime < meta.authTime)) {
        void ensureExclusiveSessionValidation(user, {
            reason: 'stale-snapshot',
            claimIfMissing: true,
            adoptLegacy: true
        }).catch((error) => {
            console.warn('[session] validation after stale snapshot failed:', error);
        });
    }
}

function attachExclusiveSessionListener(user = auth.currentUser) {
    teardownExclusiveSessionListener();
    if (!user?.uid) return;

    const ref = getCurrentUserPrivateDocRef(EXCLUSIVE_SESSION_DOC_ID, user.uid);
    if (!ref) return;

    authSessionUnsubscribe = onSnapshot(ref, (snapshot) => {
        void handleExclusiveSessionSnapshot(user, snapshot);
    }, (error) => {
        console.warn('[session] authSession listener failed:', error);
    });
}

function maybeValidateExclusiveSessionAfterReconnect() {
    if (!auth.currentUser || getAppNetworkStatus().online === false) return;
    if (exclusiveSessionTakeoverConfirmedUid === auth.currentUser.uid) {
        void ensureExclusiveSessionClaim(auth.currentUser, {
            reason: 'reconnect-confirmed-takeover',
            force: true,
            forceTokenRefresh: true,
            ignoreOfflineGuard: true,
            takeoverConfirmed: true,
            adoptLegacy: true
        }).catch((error) => {
            console.warn('[session] reconnect takeover claim failed:', error);
        });
        return;
    }
    void ensureExclusiveSessionValidation(auth.currentUser, {
        reason: 'reconnect',
        force: true,
        claimIfMissing: true,
        adoptLegacy: true
    }).catch((error) => {
        console.warn('[session] reconnect validation failed:', error);
    });
}

function startBootstrapExclusiveSessionValidationInBackground(user, bootstrapRunId) {
    if (!user?.uid || pendingExclusiveSessionLoginAttempt) return;
    const uid = user.uid;

    markStartup('session-claim-start', {
        runId: bootstrapRunId,
        background: true
    });

    void ensureExclusiveSessionValidation(user, {
        reason: 'bootstrap',
        claimIfMissing: true,
        adoptLegacy: true
    }).then((sessionClaim) => {
        markStartup('session-claim-end', {
            runId: bootstrapRunId,
            background: true,
            skipped: sessionClaim?.skipped || '',
            cached: Boolean(sessionClaim?.cached),
            reauthenticated: Boolean(sessionClaim?.reauthenticated),
            error: sessionClaim?.error || ''
        });
        updateStartupPerfReport('session-claim-background-end');

        if (bootstrapRunId !== authBootstrapRunId || auth.currentUser?.uid !== uid) {
            return;
        }
    }).catch((error) => {
        markStartup('session-claim-end', {
            runId: bootstrapRunId,
            background: true,
            error: error?.code || error?.message || String(error || 'unknown')
        });
        updateStartupPerfReport('session-claim-background-error');
        console.warn('[session] bootstrap background validation failed:', error);
    });
}

function maybePreloadSelectedCycleAfterReconnect() {
    if (!state.selectedCycleId || getAppNetworkStatus().online === false) return;
    const selectedCycle = state.cycles?.find((cycle) => cycle.id === state.selectedCycleId);
    if (!selectedCycle) return;
    void preloadSelectedCycleOfflineBundle(selectedCycle).catch((error) => {
        console.warn('[cycle-preload] reconnect preload failed:', error);
    });
}

export function getCurrentUserHealthDailyDocRef(dateStr, uid = getCurrentAuthUid()) {
    if (!uid || !dateStr) return null;
    return getUserHealthDailyDocRef(uid, dateStr);
}

export function getCurrentUserHealthDailyCollection(uid = getCurrentAuthUid()) {
    if (!uid) return null;
    return collection(db, 'artifacts', appId, 'users', uid, 'healthDaily');
}

function getPublicUserCodeRef(code) {
    return doc(db, 'artifacts', appId, 'publicUserCodes', code);
}

export function generatePublicUserCode() {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let p1 = '';
    for (let i = 0; i < 6; i++) {
        const c = letters[Math.floor(Math.random() * 26)];
        p1 += Math.random() < 0.5 ? c.toUpperCase() : c;
    }
    const mid = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    let suf = '';
    for (let i = 0; i < 6; i++) {
        const c = alnum[Math.floor(Math.random() * alnum.length)];
        suf += Math.random() < 0.5 ? c.toUpperCase() : c;
    }
    return `${p1}-${mid}-${suf}`;
}

export function normalizePublicCodeInput(raw) {
    return String(raw || '').trim().replace(/\s+/g, '');
}

function assertPublicCodeLookupAllowed() {
    const now = Date.now();
    codeLookupTimestamps = codeLookupTimestamps.filter((t) => now - t < CODE_LOOKUP_WINDOW_MS);
    if (codeLookupTimestamps.length >= CODE_LOOKUP_MAX) {
        throw new Error('Слишком много проверок номера. Подождите минуту.');
    }
    codeLookupTimestamps.push(now);
}

export async function resolvePublicCodeToUid(codeNormalized) {
    assertPublicCodeLookupAllowed();
    const ref = getPublicUserCodeRef(codeNormalized);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const uid = snap.data()?.uid;
    return typeof uid === 'string' && uid.length > 0 ? uid : null;
}

function getTrainerInvitesCollection(clientUid) {
    return collection(db, 'artifacts', appId, 'users', clientUid, 'trainerInvites');
}

function getLinkedTrainerDocRef(clientUid, trainerUid) {
    return doc(db, 'artifacts', appId, 'users', clientUid, 'linkedTrainers', trainerUid);
}

function normalizeTrainerCycleAccessSettings(data = {}) {
    return {
        active: data?.active !== false,
        fullCycleAccess: data?.fullCycleAccess === true,
        allowedCycleIds: Array.isArray(data?.allowedCycleIds)
            ? data.allowedCycleIds.map((id) => String(id || '').trim()).filter(Boolean)
            : []
    };
}

function getCycleTrainerAccessMap(cycle = {}) {
    const raw = cycle?.trainerAccess;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function cycleHasTrainerDirectAccess(cycle, trainerUid = userId) {
    if (!cycle || !trainerUid) return false;
    return getCycleTrainerAccessMap(cycle)[trainerUid] === true;
}

function trainerAccessAllowsCycle(access, cycleId) {
    if (!access || !cycleId) return false;
    if (access.fullCycleAccess) return true;
    return Array.isArray(access.allowedCycleIds) && access.allowedCycleIds.includes(String(cycleId));
}

function ownCycleIsSharedWithTrainer(cycleId) {
    if (!cycleId) return false;
    return (state.ownLinkedTrainersAccess || []).some((access) => trainerAccessAllowsCycle(access, cycleId));
}

async function fetchOwnCyclesForClientAccessRaw() {
    if (!userId) return [];
    const cyclesRef = collection(db, 'artifacts', appId, 'users', userId, 'cycles');
    const snap = await getDocs(cyclesRef);
    return snap.docs.map((item) => ({ id: item.id, ...item.data() }));
}

function sortCyclesForAccessUi(cycles = []) {
    return [...cycles].sort((a, b) => {
        const aTime = Number(a?.startDate || 0);
        const bTime = Number(b?.startDate || 0);
        if (aTime !== bTime) return bTime - aTime;
        return String(a?.name || '').localeCompare(String(b?.name || ''), 'ru');
    });
}

export async function fetchOwnCyclesForClientAccess() {
    const cycles = await fetchOwnCyclesForClientAccessRaw();
    return sortCyclesForAccessUi(cycles).map((cycle) => ({
        id: cycle.id,
        name: String(cycle.name || '').trim() || 'Без названия'
    }));
}

function buildTrainerCycleAccessSummary(trainerUid, cycles = [], accessSettings = {}) {
    const sortedCycles = sortCyclesForAccessUi(cycles);
    const normalized = normalizeTrainerCycleAccessSettings(accessSettings);
    const fullCycleAccess = normalized.fullCycleAccess;
    if (fullCycleAccess) {
        return {
            accessMode: 'full',
            allowedCycleIds: sortedCycles.map((cycle) => cycle.id),
            allowedCycleNames: sortedCycles.map((cycle) => String(cycle.name || '').trim()).filter(Boolean)
        };
    }

    // Только явный список из linkedTrainers; пустой список при частичном доступе = нет циклов
    const allowed = normalized.allowedCycleIds.length
        ? sortedCycles.filter((cycle) => normalized.allowedCycleIds.includes(cycle.id))
        : [];
    return {
        accessMode: allowed.length ? 'partial' : 'none',
        allowedCycleIds: allowed.map((cycle) => cycle.id),
        allowedCycleNames: allowed.map((cycle) => String(cycle.name || '').trim()).filter(Boolean)
    };
}

function getSelectedTrainerCycleAccessSettings() {
    return normalizeTrainerCycleAccessSettings(state.selectedClientTrainerAccess || {});
}

function canTrainerAccessCanonicalClientCycle(cycle) {
    if (!cycle?.id) return false;
    if (state.currentMode !== 'personal' || !state.selectedClientId) return true;
    // Сырой буфер клиента из onSnapshot ещё без _firesAtClient — раньше из‑за этого
    // все циклы проходили фильтр. При активной связи проверяем только linkedTrainers.
    if (!getActiveLinkedClientUid()) return true;

    const access = getSelectedTrainerCycleAccessSettings();
    return trainerAccessAllowsCycle(access, cycle.id);
}

function filterTrainerVisibleClientCycles(cycles = []) {
    return cycles.filter((cycle) => canTrainerAccessCanonicalClientCycle(cycle));
}

function filterJournalRecordsForVisibleCycles(records = []) {
    if (state.currentMode !== 'personal' || !state.selectedClientId) return records;
    if (!getActiveLinkedClientUid()) return records;

    const visibleCycleIds = new Set((state.cycles || []).map((cycle) => cycle.id).filter(Boolean));
    const visibleCycleNames = new Set((state.cycles || []).map((cycle) => cycle.name).filter(Boolean));

    if (!visibleCycleIds.size && !visibleCycleNames.size) return [];

    return records.filter((record) => {
        if (record?.cycleId && visibleCycleIds.has(record.cycleId)) return true;
        if (record?.cycleName && visibleCycleNames.has(record.cycleName)) return true;
        return false;
    });
}

function syncSelectedCycleAfterVisibilityChange() {
    if (
        state.selectedJournalCategory &&
        !state.cycles.some((cycle) => cycle.name === state.selectedJournalCategory)
    ) {
        state.selectedJournalCategory = '';
        state.selectedJournalProgram = '';
        state.selectedJournalRecord = null;
    }

    if (!state.selectedCycleId) return;
    const currentCycle = state.cycles.find((cycle) => cycle.id === state.selectedCycleId);
    if (currentCycle) return;

    persistLastSelectedCycleId('');
    resetCycleScopedState();
    state.selectedJournalCategory = '';
    state.selectedJournalProgram = '';
    state.selectedJournalRecord = null;

    const cycleRequiredPages = ['programsInCycle', 'programDetails', 'meal', 'reports', 'supplements', 'cycleReport', 'mealsReport'];
    if (cycleRequiredPages.includes(state.currentPage)) {
        state.currentPage = 'programs';
    }
}

function resetCycleDerivedStateForSwitch() {
    resetMealsState();
    destroyMealShellState();

    state.selectedProgramIdForDetails = null;
    state.programDetailsOrigin = null;
    state.expandedExerciseId = null;
    state.editingSetId = null;
    state.lastClickedExerciseId = null;
    state.openSwipedExerciseId = null;
    state.openSide = null;

    state.supplementPlan = null;
    state.supplementPlanBase = null;
    state.supplementDoseEdits = {};
    state.supplementStructureDocs = [];
    state.supplementStructureConflicts = [];
    state.supplementStructureCheckpointSignature = '';
    state.supplementStructureMigrationCycleId = '';
    state.supplementIntake = {};
    state.isSupplementPlanLoading = true;
    state.supplementPlanLoadError = '';
    state._supplementSubscribed = false;
    syncSupplementsBottomNavBadge(null);

    state.reports = [];
    state.selectedReportId = null;
    state.programs = [];
    state.openProgramAfterLoad = null;
    state.reportHtmlCache = null;
    state.isProgramsLoading = true;

    state.selectedFoods = new Set();
    state.mealView = 'main';
    state.currentMealId = null;
    state.mealSearchTab = 'all';
    state.mealSearchBaseMode = 'english';
    state.mealSearchSortByTab = { all: 'recentlyUsed', products: 'new', recipes: 'new' };
    state.mealSearchScrollByTab = { all: 0, products: 0, recipes: 0 };
    state.recipeFoodSearchQuery = '';
    state.recipeFoodSearchScrollTop = 0;
    state.createFoodBackTarget = null;
    state.recipeSelectedFoodId = null;
    state.mealGoal = { calories: '', protein: 0, fat: 0, carbs: 0, mode: 'grams' };
    state.mealGoalField = null;
    state.mealsData = {};
    state.selectedDate = null;
    state.mealSummaryMonth = null;
    state.mealSummarySelectedDate = null;
    state.mealBurnedSummaryDate = null;
}

function getCyclePreloadKey(cycleRef = getCycleDocRef()) {
    if (!cycleRef?.path) return '';
    return String(cycleRef.path).trim();
}

function isLikelyVideoMediaUrl(url) {
    return /\.(mp4|mov|m4v|webm)(?:[?#].*)?$/i.test(String(url || '').trim());
}

function rememberDecodedOfflineMediaImage(url, sourceUrl, image) {
    const normalized = normalizeRemoteMediaCacheUrl(url);
    const source = String(sourceUrl || '').trim();
    if (!normalized || !source || !(image instanceof HTMLImageElement)) return;

    offlineMediaDecodedImageCache.delete(normalized);
    offlineMediaDecodedImageCache.set(normalized, {
        sourceUrl: source,
        image,
        at: Date.now()
    });

    while (offlineMediaDecodedImageCache.size > OFFLINE_MEDIA_DECODE_CACHE_LIMIT) {
        const firstKey = offlineMediaDecodedImageCache.keys().next().value;
        if (!firstKey) break;
        offlineMediaDecodedImageCache.delete(firstKey);
    }
}

function predecodeOfflineMediaUrl(url) {
    const normalized = normalizeRemoteMediaCacheUrl(url);
    if (!normalized || isLikelyVideoMediaUrl(normalized)) return;

    const sourceUrl = getSynchronousOfflineMediaDisplayUrl(normalized);
    if (!sourceUrl) return;

    const existing = offlineMediaDecodedImageCache.get(normalized);
    if (existing?.sourceUrl === sourceUrl) return;
    if (offlineMediaDecodeInFlight.has(normalized)) return;

    offlineMediaDecodeInFlight.add(normalized);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
        offlineMediaDecodeInFlight.delete(normalized);
        rememberDecodedOfflineMediaImage(normalized, sourceUrl, image);
    };
    image.onerror = () => {
        offlineMediaDecodeInFlight.delete(normalized);
    };
    const safeSourceUrl = sanitizeMediaUrl(sourceUrl, { allowPending: false });
    if (!safeSourceUrl) {
        offlineMediaDecodeInFlight.delete(normalized);
        return;
    }
    image.src = safeSourceUrl;

    if (typeof image.decode === 'function') {
        void image.decode()
            .then(() => {
                offlineMediaDecodeInFlight.delete(normalized);
                rememberDecodedOfflineMediaImage(normalized, sourceUrl, image);
            })
            .catch(() => {
                offlineMediaDecodeInFlight.delete(normalized);
            });
    }
}

function predecodeOfflineMediaUrls(urls = []) {
    const normalizedUrls = Array.from(new Set(
        (Array.isArray(urls) ? urls : [])
            .map((url) => normalizeRemoteMediaCacheUrl(url))
            .filter(Boolean)
    ));
    if (!normalizedUrls.length) return;

    const run = () => {
        normalizedUrls.forEach(predecodeOfflineMediaUrl);
    };

    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 500 });
    } else {
        window.setTimeout(run, 0);
    }
}

function warmMediaUrlsFromLocalCache(urls = [], reason = 'media') {
    const normalizedUrls = Array.from(new Set(
        (Array.isArray(urls) ? urls : [])
            .map((url) => String(url || '').trim())
            .filter((url) => /^https?:\/\//i.test(url))
    ));
    if (!normalizedUrls.length) return;

    predecodeOfflineMediaUrls(normalizedUrls);

    const key = `${reason}|${normalizedUrls.length}|${normalizedUrls.join('|')}`;
    const now = Date.now();
    if (localMediaWarmInFlight.has(key)) return;
    if (now - Number(localMediaWarmCompletedAt.get(key) || 0) < LOCAL_MEDIA_WARM_TTL_MS) return;

    localMediaWarmInFlight.add(key);
    void warmOfflineMediaUrls(normalizedUrls, { concurrency: 4 })
        .then(() => {
            localMediaWarmCompletedAt.set(key, Date.now());
            predecodeOfflineMediaUrls(normalizedUrls);
        })
        .catch((error) => {
            console.warn(`[media-cache] ${reason} local warm failed:`, error);
        })
        .finally(() => {
            localMediaWarmInFlight.delete(key);
        });
}

function collectProgramMediaUrls(programs = []) {
    const urls = [];
    (Array.isArray(programs) ? programs : []).forEach((program) => {
        (Array.isArray(program?.trainingMedia) ? program.trainingMedia : []).forEach((item) => {
            const url = getTrainingMediaItemUrl(item);
            if (url) urls.push(url);
        });
        (Array.isArray(program?.exercises) ? program.exercises : []).forEach((exercise) => {
            const exercisePhoto = normalizeExercisePhoto(exercise?.photo || exercise?.photoUrl);
            if (exercisePhoto?.url) urls.push(exercisePhoto.url);
            (Array.isArray(exercise?.media) ? exercise.media : []).forEach((item) => {
                const url = getTrainingMediaItemUrl(item);
                if (url) urls.push(url);
            });
        });
    });
    return urls;
}

function warmProgramMediaFromLocalCache(programs = [], reason = 'programs') {
    const urls = collectProgramMediaUrls(programs);
    warmMediaUrlsFromLocalCache(urls, reason);
}

function collectReportMediaUrls(reports = []) {
    const urls = [];
    (Array.isArray(reports) ? reports : []).forEach((report) => {
        (Array.isArray(report?.photos) ? report.photos : []).forEach((photo) => {
            const url = String(photo?.url || '').trim();
            if (url) urls.push(url);
        });
    });
    return urls;
}

function collectMealMediaUrls(mealDocs = []) {
    const urls = [];
    (Array.isArray(mealDocs) ? mealDocs : []).forEach((entry) => {
        const data = entry?.data || entry;
        Object.keys(data || {}).forEach((key) => {
            if (!/^meal\d+$/.test(key)) return;
            const items = Array.isArray(data[key]) ? data[key] : [];
            items.forEach((item) => {
                if (item?.isMealPhoto !== true) return;
                const url = String(item?.photoUrl || '').trim();
                if (url) urls.push(url);
            });
        });
    });
    return urls;
}

function warmReportMediaFromLocalCache(reports = [], reason = 'reports') {
    const urls = collectReportMediaUrls(reports);
    warmMediaUrlsFromLocalCache(urls, reason);
}

function journalRecordBelongsToCycle(record = {}, cycle = {}) {
    const cycleId = String(cycle?.id || '').trim();
    const recordCycleId = String(record?.cycleId || '').trim();
    if (cycleId && recordCycleId && recordCycleId === cycleId) return true;

    const cycleName = String(cycle?.name || '').trim();
    if (!cycleName) return false;

    return [record?.cycleName, record?.category]
        .map((value) => String(value || '').trim())
        .some((value) => value && value === cycleName);
}

function collectJournalMediaUrls(records = []) {
    const urls = [];
    (Array.isArray(records) ? records : []).forEach((record) => {
        (Array.isArray(record?.media) ? record.media : []).forEach((item) => {
            const url = getTrainingMediaItemUrl(item);
            if (url) urls.push(url);
        });
        (Array.isArray(record?.trainingMedia) ? record.trainingMedia : []).forEach((item) => {
            const url = getTrainingMediaItemUrl(item);
            if (url) urls.push(url);
        });
        (Array.isArray(record?.exercises) ? record.exercises : []).forEach((exercise) => {
            const exercisePhoto = normalizeExercisePhoto(exercise?.photo || exercise?.photoUrl);
            if (exercisePhoto?.url) urls.push(exercisePhoto.url);
            (Array.isArray(exercise?.media) ? exercise.media : []).forEach((item) => {
                const url = getTrainingMediaItemUrl(item);
                if (url) urls.push(url);
            });
        });
    });
    return urls;
}

function warmJournalMediaFromLocalCache(records = [], reason = 'journal') {
    const urls = collectJournalMediaUrls(records);
    warmMediaUrlsFromLocalCache(urls, reason);
}

async function preloadSelectedCycleOfflineBundle(cycle = state.cycles?.find((item) => item.id === state.selectedCycleId), options = {}) {
    if (!cycle?.id || getAppNetworkStatus().online === false) {
        return { ok: false, skipped: 'offline-or-missing-cycle' };
    }

    const cycleRef = getCycleDocRef();
    const preloadKey = getCyclePreloadKey(cycleRef);
    if (!cycleRef || !preloadKey) {
        return { ok: false, skipped: 'missing-cycle-ref' };
    }

    if (cyclePreloadInFlight.has(preloadKey)) {
        return cyclePreloadInFlight.get(preloadKey);
    }

    if (options.force !== true && cyclePreloadCompletedAt.has(preloadKey)) {
        return {
            ok: true,
            skipped: 'already-preloaded',
            at: cyclePreloadCompletedAt.get(preloadKey)
        };
    }

    const run = (async () => {
        const programsRef = getUserProgramsCollection();
        const reportsRef = getReportsCollection();
        const mealsRef = collection(cycleRef, 'meals');
        const mealLibraryFoodsRef = getMealLibraryFoodsCollection();
        const mealLibraryRecipesRef = getMealLibraryRecipesCollection();
        const journalRef = getUserJournalCollection();
        const tasks = [
            getDoc(cycleRef),
            programsRef ? getDocs(programsRef) : Promise.resolve(null),
            reportsRef ? getDocs(reportsRef) : Promise.resolve(null),
            mealsRef ? getDocs(mealsRef) : Promise.resolve(null),
            mealLibraryFoodsRef ? getDocs(mealLibraryFoodsRef) : Promise.resolve(null),
            mealLibraryRecipesRef ? getDocs(mealLibraryRecipesRef) : Promise.resolve(null),
            journalRef ? getDocs(journalRef) : Promise.resolve(null)
        ];

        const settled = await Promise.allSettled(tasks);
        const rejected = settled.filter((item) => item.status === 'rejected');

        if (rejected.length > 0) {
            console.warn('[cycle-preload] partial preload failures:', rejected.map((item) => item.reason));
        }

        const programs = settled[1]?.status === 'fulfilled'
            ? settled[1].value.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
            : [];
        const reports = settled[2]?.status === 'fulfilled'
            ? settled[2].value.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
            : [];
        const mealDocs = settled[3]?.status === 'fulfilled'
            ? settled[3].value.docs.map((docSnap) => ({ id: docSnap.id, data: docSnap.data() }))
            : [];
        const journalRecords = settled[6]?.status === 'fulfilled'
            ? settled[6].value.docs
                .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
                .filter((record) => journalRecordBelongsToCycle(record, cycle))
            : [];

        if (mealDocs.length > 0) {
            try {
                await primeMealCycleLocalCacheFromDocs(mealDocs, { cycleId: cycle.id });
            } catch (error) {
                console.warn('[cycle-preload] meal local cache prime failed:', error);
            }
        }

        const mediaUrls = Array.from(new Set([
            ...collectProgramMediaUrls(programs),
            ...collectReportMediaUrls(reports),
            ...collectMealMediaUrls(mealDocs),
            ...collectJournalMediaUrls(journalRecords)
        ]));

        let mediaPreloadResult = { ok: true, total: 0, cached: 0, failed: 0 };
        if (mediaUrls.length > 0) {
            mediaPreloadResult = await preloadOfflineMediaUrls(mediaUrls, {
                concurrency: 3,
                warmObjectUrl: true,
                ownerUid: getCurrentAuthUid(),
                cycleId: cycle.id
            });
            predecodeOfflineMediaUrls(mediaUrls);
        }

        if (rejected.length === 0 && mediaPreloadResult.failed === 0) {
            cyclePreloadCompletedAt.set(preloadKey, Date.now());
        }

        return {
            ok: rejected.length === 0 && mediaPreloadResult.failed === 0,
            partial: rejected.length > 0,
            cycleId: cycle.id,
            failedTasks: rejected.length,
            mediaCached: mediaPreloadResult.cached,
            mediaFailed: mediaPreloadResult.failed
        };
    })();

    cyclePreloadInFlight.set(preloadKey, run);

    try {
        return await run;
    } finally {
        if (cyclePreloadInFlight.get(preloadKey) === run) {
            cyclePreloadInFlight.delete(preloadKey);
        }
    }
}

function applyCycleSelection(cycle, options = {}) {
    if (!cycle?.id) return false;
    void scheduleMediaCacheMaintenance({
        ownerUid: getCurrentAuthUid(),
        activeCycleId: cycle.id,
        validCycleIds: (state.cycles || []).map((item) => item?.id).filter(Boolean)
    });

    const shouldReload = options.reloadData === true || state.selectedCycleId !== cycle.id;
    persistLastSelectedCycleId(cycle.id);

    if (options.captureFlip === true) {
        state.cycleFlipPrevRects = captureCycleCardRectsForFlip();
    }

    if (shouldReload) {
        resetCycleDerivedStateForSwitch();
        state.selectedCycleId = cycle.id;
        state.selectedJournalCategory = cycle.name || '';
        if (!options.preserveJournalSelection) {
            state.selectedJournalProgram = '';
            state.selectedJournalRecord = null;
        }
        setupDynamicListeners();
        if (options.preload !== false) {
            void preloadSelectedCycleOfflineBundle(cycle, { force: options.forcePreload === true }).catch((error) => {
                console.warn('[cycle-preload] failed:', error);
            });
        }
    }

    if (options.openPrograms === true) {
        state.currentPage = 'programsInCycle';
        state.lastProgramsPage = 'programsInCycle';
    }

    return shouldReload;
}

function normalizePersonNameFields(data = {}) {
    const firstName = String(data?.firstName || '').trim();
    const lastName = String(data?.lastName || '').trim();
    return {
        firstName,
        lastName,
        fullName: [firstName, lastName].filter(Boolean).join(' ').trim()
    };
}

async function getOwnProfileNameFields() {
    const cached = state.userProfile && typeof state.userProfile === 'object'
        ? normalizePersonNameFields(state.userProfile)
        : { firstName: '', lastName: '', fullName: '' };

    if (cached.firstName || cached.lastName) {
        return cached;
    }

    if (!userId) return cached;

    try {
        const snap = await getDoc(getUserAccountSettingsRef(userId));
        if (!snap.exists()) return cached;
        return normalizePersonNameFields(snap.data());
    } catch (_) {
        return cached;
    }
}

function mergeCyclesTrainerClientBuffers() {
    const map = new Map();
    for (const c of cyclesTrainerBuffer) {
        map.set(c.id, { ...c, _firesAtClient: false });
    }
    for (const c of filterTrainerVisibleClientCycles(cyclesClientBuffer)) {
        map.set(c.id, { ...c, _firesAtClient: true });
    }
    const nextCycles = sortCyclesForAccessUi(Array.from(map.values()));
    const wasLoading = state.isCyclesLoading;
    const cyclesChanged = !areAppShellListsEqual(state.cycles, nextCycles);
    state.cycles = nextCycles;
    state.isCyclesLoading = false;
    persistCyclesShellCache(state.cycles);
    syncSelectedCycleAfterVisibilityChange();
    if (!state.selectedCycleId && state.cycles.length > 0) {
        restoreLastSelectedCycleFromState();
    }
    return cyclesChanged || wasLoading;
}

async function syncTrainerClientCardsFromAcceptedInvites(options = {}) {
    const isContextCurrent = typeof options.isContextCurrent === 'function'
        ? options.isContextCurrent
        : () => state.currentMode === 'personal' && Boolean(userId);
    if (!isContextCurrent() || state.currentMode !== 'personal' || !userId) return;
    const clientsSnapshot = Array.isArray(state.clients) ? [...state.clients] : [];
    for (const c of clientsSnapshot) {
        if (!isContextCurrent()) return;
        if (!c.inviteId || !c.linkedUserUid) continue;
        try {
            if (c.linkStatus === 'pending') {
                const invRef = doc(db, 'artifacts', appId, 'users', c.linkedUserUid, 'trainerInvites', c.inviteId);
                const inv = await getDoc(invRef);
                if (!isContextCurrent()) return;
                if (!inv.exists()) continue;
                const st = inv.data()?.status;
                if (st === 'accepted') {
                    await updateClient(
                        getClientsCollection(),
                        c.id,
                        { linkStatus: 'active' },
                        { skipActionHistory: true }
                    );
                } else if (st === 'rejected') {
                    await deleteClient(getClientsCollection(), c.id, {
                        skipActionHistory: true
                    });
                }
                continue;
            }

            if (c.linkStatus === 'active') {
                const linkedRef = getLinkedTrainerDocRef(c.linkedUserUid, userId);
                const linkedSnap = await getDoc(linkedRef);
                if (!isContextCurrent()) return;
                const isLinked = linkedSnap.exists() && linkedSnap.data()?.active === true;
                if (!isLinked) {
                    await deleteClient(getClientsCollection(), c.id, {
                        skipActionHistory: true
                    });
                }
            }
        } catch (e) {
            console.warn('sync invite', e);
        }
    }
}

function getDurableBaseSnapshot(snapshot) {
    const exists = snapshot?.exists?.() === true;
    return {
        captured: true,
        exists,
        data: exists ? snapshot.data() || {} : null,
        capturedAt: Date.now()
    };
}

async function commitOnlineFeatureDurableBatch(options = {}) {
    const ownerUid = String(options.ownerUid || userId || '').trim();
    const result = await scheduleDurableFirestoreBatch({
        key: options.key,
        firestore: db,
        ownerUid,
        actions: options.actions,
        changeContext: options.changeContext,
        actionHistoryUndoable: options.actionHistoryUndoable !== false,
        skipActionHistory: options.skipActionHistory === true,
        delayMs: 0
    });
    if (result?.committed === true) return result;

    await flushDurableFirestoreMutations({
        firestore: db,
        ownerUid,
        timeoutMs: 15_000
    });
    const pending = await listPendingDurableFirestoreMutations({ ownerUid });
    const ownRecord = pending.find((record) => record.key === result?.key);
    if (ownRecord) {
        const error = new Error(
            ownRecord.lastError
            || 'Изменение сохранено в очереди, но сервер пока его не подтвердил.'
        );
        error.code = ownRecord.lastErrorCode || 'durable-mutation/pending';
        throw error;
    }
    return result;
}

async function createTrainerInviteByPublicCode(codeRaw) {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    const trainerUid = userId;
    if (!trainerUid) throw new Error('Не авторизован');
    const code = normalizePublicCodeInput(codeRaw);
    if (!code) throw new Error('Введите личный номер клиента');
    const clientUid = await resolvePublicCodeToUid(code);
    if (!clientUid) throw new Error('Номер не найден');
    if (clientUid === trainerUid) throw new Error('Нельзя добавить свой номер');

    let displayName = `Клиент ${code.replace(/-/g, '').slice(0, 10)}…`;
    try {
        const prof = await getDoc(getUserAccountSettingsRef(clientUid));
        if (prof.exists()) {
            const d = prof.data();
            const fn = [d.firstName, d.lastName].filter(Boolean).join(' ').trim();
            if (fn) displayName = fn;
        }
    } catch (_) {
        /* нет доступа к профилю до привязки — оставляем имя по номеру */
    }

    const trainerName = await getOwnProfileNameFields();

    const clientsCol = getClientsCollection();
    const newCardRef = doc(clientsCol);
    const inviteRef = doc(getTrainerInvitesCollection(clientUid));
    await commitOnlineFeatureDurableBatch({
        key: `trainer-invite:create:${inviteRef.id}`,
        ownerUid: trainerUid,
        actionHistoryUndoable: false,
        actions: [
            {
                operation: 'set',
                path: newCardRef.path,
                data: {
                    name: displayName,
                    linkedUserUid: clientUid,
                    linkStatus: 'pending',
                    inviteId: inviteRef.id,
                    invitedPublicCode: code,
                    createdAt: serverTimestamp()
                },
                baseSnapshot: { captured: true, exists: false, data: null }
            },
            {
                operation: 'set',
                path: inviteRef.path,
                data: {
                    trainerUid,
                    trainerClientCardId: newCardRef.id,
                    trainerFirstName: trainerName.firstName,
                    trainerLastName: trainerName.lastName,
                    trainerName: trainerName.fullName,
                    status: 'pending',
                    createdAt: serverTimestamp()
                },
                baseSnapshot: { captured: true, exists: false, data: null }
            }
        ],
        changeContext: {
            category: 'trainer-access',
            events: [{
                key: inviteRef.id,
                type: 'invite-created',
                trainerName: trainerName.fullName,
                clientName: displayName
            }]
        }
    });
}

export async function fetchPendingTrainerInvites() {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    if (!userId) return [];
    const invitesCol = collection(db, 'artifacts', appId, 'users', userId, 'trainerInvites');
    const q = query(invitesCol, where('status', '==', 'pending'));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function acceptTrainerInviteClient(inviteId) {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    if (!userId) throw new Error('Не авторизован');
    const invRef = doc(db, 'artifacts', appId, 'users', userId, 'trainerInvites', inviteId);
    const snap = await getDoc(invRef);
    if (!snap.exists()) throw new Error('Приглашение не найдено');
    const data = snap.data();
    if (data.status !== 'pending') throw new Error('Приглашение уже обработано');
    const trainerUid = data.trainerUid;
    if (typeof trainerUid !== 'string' || !trainerUid) throw new Error('Некорректные данные приглашения');

    const linkedRef = getLinkedTrainerDocRef(userId, trainerUid);
    const linkedSnap = await getDoc(linkedRef);
    const trainerDisplayName = String(data.trainerName || '').trim()
        || [data.trainerFirstName, data.trainerLastName].filter(Boolean).join(' ').trim()
        || 'Тренер';
    await commitOnlineFeatureDurableBatch({
        key: `trainer-invite:accept:${inviteId}`,
        ownerUid: userId,
        actions: [
            {
                operation: 'update',
                path: invRef.path,
                data: { status: 'accepted', acceptedAt: serverTimestamp() },
                baseSnapshot: getDurableBaseSnapshot(snap)
            },
            {
                operation: 'set',
                path: linkedRef.path,
                data: {
                    active: true,
                    trainerClientCardId: data.trainerClientCardId || '',
                    inviteId,
                    trainerFirstName: String(data.trainerFirstName || '').trim(),
                    trainerLastName: String(data.trainerLastName || '').trim(),
                    trainerName: String(data.trainerName || '').trim(),
                    fullCycleAccess: false,
                    allowedCycleIds: [],
                    linkedAt: serverTimestamp()
                },
                baseSnapshot: getDurableBaseSnapshot(linkedSnap)
            }
        ],
        changeContext: {
            category: 'trainer-access',
            events: [{
                key: inviteId,
                type: 'invite-accepted',
                trainerName: trainerDisplayName
            }]
        }
    });
}

export async function rejectTrainerInviteClient(inviteId) {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    if (!userId) throw new Error('Не авторизован');
    const invRef = doc(db, 'artifacts', appId, 'users', userId, 'trainerInvites', inviteId);
    const snap = await getDoc(invRef);
    if (!snap.exists()) return;
    if (snap.data()?.status !== 'pending') return;
    const data = snap.data() || {};
    const trainerDisplayName = String(data.trainerName || '').trim()
        || [data.trainerFirstName, data.trainerLastName].filter(Boolean).join(' ').trim()
        || 'Тренер';
    await commitOnlineFeatureDurableBatch({
        key: `trainer-invite:reject:${inviteId}`,
        ownerUid: userId,
        actionHistoryUndoable: false,
        actions: [{
            operation: 'update',
            path: invRef.path,
            data: { status: 'rejected', rejectedAt: serverTimestamp() },
            baseSnapshot: getDurableBaseSnapshot(snap)
        }],
        changeContext: {
            category: 'trainer-access',
            events: [{
                key: inviteId,
                type: 'invite-rejected',
                trainerName: trainerDisplayName
            }]
        }
    });
}

export async function fetchLinkedTrainersForClient() {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    if (!userId) return [];

    const linkedCol = collection(db, 'artifacts', appId, 'users', userId, 'linkedTrainers');
    const [snap, ownCycles] = await Promise.all([
        getDocs(linkedCol),
        fetchOwnCyclesForClientAccessRaw()
    ]);

    const trainers = await Promise.all(snap.docs.map(async (item) => {
            const data = item.data() || {};
            let firstName = String(data.trainerFirstName || '').trim();
            let lastName = String(data.trainerLastName || '').trim();
            let trainerName = String(data.trainerName || '').trim();
            const inviteId = String(data.inviteId || '').trim();

            if ((!firstName || !lastName) && inviteId) {
                try {
                    const inviteSnap = await getDoc(
                        doc(db, 'artifacts', appId, 'users', userId, 'trainerInvites', inviteId)
                    );
                    if (inviteSnap.exists()) {
                        const inviteData = inviteSnap.data() || {};
                        firstName = firstName || String(inviteData.trainerFirstName || '').trim();
                        lastName = lastName || String(inviteData.trainerLastName || '').trim();
                        trainerName = trainerName || String(inviteData.trainerName || '').trim();
                    }
                } catch (_) {
                    /* keep fallback below */
                }
            }

            if ((!firstName || !lastName) && trainerName) {
                const parts = trainerName.split(/\s+/).filter(Boolean);
                if (!firstName && parts.length) firstName = parts[0];
                if (!lastName && parts.length > 1) lastName = parts.slice(1).join(' ');
            }

            const accessSummary = buildTrainerCycleAccessSummary(item.id, ownCycles, data);

            return {
                id: item.id,
                trainerUid: item.id,
                active: data.active !== false,
                trainerClientCardId: String(data.trainerClientCardId || '').trim(),
                inviteId,
                firstName,
                lastName,
                fullCycleAccess: data.fullCycleAccess === true,
                accessMode: accessSummary.accessMode,
                allowedCycleIds: accessSummary.allowedCycleIds,
                allowedCycleNames: accessSummary.allowedCycleNames,
                fullName: [firstName, lastName].filter(Boolean).join(' ').trim() || trainerName || 'Тренер'
            };
        }));

    return trainers.filter((trainer) => trainer.active);
}

export async function saveLinkedTrainerCycleAccess(trainerUid, options = {}) {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    if (!userId) throw new Error('Не авторизован');

    const normalizedTrainerUid = String(trainerUid || '').trim();
    if (!normalizedTrainerUid) throw new Error('Не найден тренер');

    const linkedRef = getLinkedTrainerDocRef(userId, normalizedTrainerUid);
    const linkedSnap = await getDoc(linkedRef);
    if (!linkedSnap.exists()) throw new Error('Связь с тренером не найдена');

    const fullCycleAccess = options?.fullCycleAccess === true;
    const allowedCycleIds = new Set(
        Array.isArray(options?.allowedCycleIds)
            ? options.allowedCycleIds.map((id) => String(id || '').trim()).filter(Boolean)
            : []
    );

    const ownCycles = await fetchOwnCyclesForClientAccessRaw();
    const actions = [{
        operation: 'update',
        path: linkedRef.path,
        data: {
            fullCycleAccess,
            allowedCycleIds: [...allowedCycleIds],
            accessUpdatedAt: serverTimestamp()
        },
        baseSnapshot: getDurableBaseSnapshot(linkedSnap)
    }];

    for (const cycle of ownCycles) {
        const fieldName = `trainerAccess.${normalizedTrainerUid}`;
        const shouldGrant = allowedCycleIds.has(cycle.id);
        const alreadyGranted = cycleHasTrainerDirectAccess(cycle, normalizedTrainerUid);

        if (shouldGrant) {
            actions.push({
                operation: 'update',
                path: doc(db, 'artifacts', appId, 'users', userId, 'cycles', cycle.id).path,
                data: { [fieldName]: true },
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: cycle,
                    capturedAt: Date.now()
                }
            });
        } else if (alreadyGranted) {
            actions.push({
                operation: 'update',
                path: doc(db, 'artifacts', appId, 'users', userId, 'cycles', cycle.id).path,
                data: { [fieldName]: deleteField() },
                baseSnapshot: {
                    captured: true,
                    exists: true,
                    data: cycle,
                    capturedAt: Date.now()
                }
            });
        }
    }

    const linkedData = linkedSnap.data() || {};
    const trainerDisplayName = String(linkedData.trainerName || '').trim()
        || [linkedData.trainerFirstName, linkedData.trainerLastName]
            .filter(Boolean)
            .join(' ')
            .trim()
        || 'Тренер';
    await commitOnlineFeatureDurableBatch({
        key: `trainer-access:update:${normalizedTrainerUid}`,
        ownerUid: userId,
        actions,
        changeContext: {
            category: 'trainer-access',
            events: [{
                key: normalizedTrainerUid,
                type: 'access-updated',
                trainerName: trainerDisplayName,
                fullCycleAccess,
                cycleNames: ownCycles
                    .filter((cycle) => allowedCycleIds.has(cycle.id))
                    .map((cycle) => String(cycle.name || '').trim())
                    .filter(Boolean)
            }]
        }
    });

    const nextCycles = ownCycles.map((cycle) => {
        const nextAccessMap = { ...getCycleTrainerAccessMap(cycle) };
        if (allowedCycleIds.has(cycle.id)) {
            nextAccessMap[normalizedTrainerUid] = true;
        } else {
            delete nextAccessMap[normalizedTrainerUid];
        }
        return { ...cycle, trainerAccess: nextAccessMap };
    });

    return buildTrainerCycleAccessSummary(normalizedTrainerUid, nextCycles, {
        fullCycleAccess,
        allowedCycleIds: [...allowedCycleIds]
    });
}

export async function disconnectLinkedTrainerClient(trainerUid) {
    throwIfOnlineOnlyFeatureOffline('Связь клиент-тренер');
    if (!userId) throw new Error('Не авторизован');

    const normalizedTrainerUid = String(trainerUid || '').trim();
    if (!normalizedTrainerUid) throw new Error('Не найден тренер для разрыва связи');

    const linkedRef = getLinkedTrainerDocRef(userId, normalizedTrainerUid);
    const linkedSnap = await getDoc(linkedRef);
    if (!linkedSnap.exists()) return;

    const linkedData = linkedSnap.data() || {};
    const trainerClientCardId = String(linkedData.trainerClientCardId || '').trim();
    const inviteId = String(linkedData.inviteId || '').trim();
    const ownCycles = await fetchOwnCyclesForClientAccessRaw();
    const actions = [{
        operation: 'delete',
        path: linkedRef.path,
        baseSnapshot: getDurableBaseSnapshot(linkedSnap)
    }];

    if (inviteId) {
        const inviteRef = doc(
            db,
            'artifacts',
            appId,
            'users',
            userId,
            'trainerInvites',
            inviteId
        );
        const inviteSnap = await getDoc(inviteRef);
        if (inviteSnap.exists()) {
            actions.push({
                operation: 'delete',
                path: inviteRef.path,
                baseSnapshot: getDurableBaseSnapshot(inviteSnap)
            });
        }
    }

    for (const cycle of ownCycles) {
        if (!cycleHasTrainerDirectAccess(cycle, normalizedTrainerUid)) continue;
        actions.push({
            operation: 'update',
            path: doc(db, 'artifacts', appId, 'users', userId, 'cycles', cycle.id).path,
            data: { [`trainerAccess.${normalizedTrainerUid}`]: deleteField() },
            baseSnapshot: {
                captured: true,
                exists: true,
                data: cycle,
                capturedAt: Date.now()
            }
        });
    }

    const trainerDisplayName = String(linkedData.trainerName || '').trim()
        || [linkedData.trainerFirstName, linkedData.trainerLastName]
            .filter(Boolean)
            .join(' ')
            .trim()
        || 'Тренер';
    await commitOnlineFeatureDurableBatch({
        key: `trainer-access:disconnect:${normalizedTrainerUid}`,
        ownerUid: userId,
        actionHistoryUndoable: false,
        actions,
        changeContext: {
            category: 'trainer-access',
            events: [{
                key: normalizedTrainerUid,
                type: 'trainer-disconnected',
                trainerName: trainerDisplayName
            }]
        }
    });

    if (trainerClientCardId) {
        try {
            await deleteDoc(
                doc(
                    db,
                    'artifacts',
                    appId,
                    'users',
                    normalizedTrainerUid,
                    'clients',
                    trainerClientCardId
                )
            );
        } catch (e) {
            console.warn('disconnectLinkedTrainerClient: trainer card cleanup skipped', e?.code || e);
        }
    }
}

function openAddClientChoiceModal() {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-cicle modal-overlay-cicle--sheet';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-cicle modal-cicle--add-client';

    const title = createElement('h3', 'modal-cicle__title', 'Добавить клиента');
    const hint = createElement('div', 'modal-cicle__hint modal-hint--rich muted');
    hint.innerHTML =
        '<p><span class="modal-hint__badge">По номеру</span> Ученик в приложении — циклы и дневник общие после принятия приглашения.</p>' +
        '<p><span class="modal-hint__badge modal-hint__badge--soft">Только имя</span> Без приложения — карточка только у вас.</p>';

    const actions = document.createElement('div');
    actions.className = 'modal-cicle__actions modal-cicle__actions--stack';
    const byCode = createElement('button', 'btn btn-primary modal-cicle__action-btn', 'По личному номеру');
    const byName = createElement('button', 'btn btn-secondary modal-cicle__action-btn', 'Только имя (без приложения)');
    const cancel = createElement('button', 'btn cancel-btn modal-cicle__action-btn modal-cicle__action-btn--ghost', 'Отмена');
    actions.append(byCode, byName, cancel);

    const close = () => {
        if (modal.parentNode) document.body.removeChild(modal);
    };

    byCode.addEventListener('click', () => {
        if (isOfflineModeActive()) {
            showToast(getOnlineOnlyFeatureMessage('Связь клиент-тренер'));
            return;
        }
        close();
        openAddClientByPublicCodeModal();
    });
    byName.addEventListener('click', () => {
        close();
        openAddClientByNameModal();
    });
    cancel.addEventListener('click', close);

    modalContent.append(title, hint, actions);
    modal.append(modalContent);
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });
}

function openAddClientByNameModal() {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-cicle modal-overlay-cicle--sheet';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-cicle modal-cicle--add-client';

    const title = createElement('h3', 'modal-cicle__title', 'Клиент только у вас');
    const hint = createElement('p', 'modal-cicle__hint muted');
    hint.textContent = 'Введите имя — карточка появится в списке без привязки к аккаунту ученика.';

    const field = document.createElement('div');
    field.className = 'modal-field';
    const fieldLabel = createElement('label', 'modal-field__label', 'Имя клиента');
    fieldLabel.htmlFor = 'add-client-by-name-input';
    const input = document.createElement('input');
    input.id = 'add-client-by-name-input';
    input.type = 'text';
    input.placeholder = 'Например: Мария';
    input.className = 'modal-input';
    field.append(fieldLabel, input);

    const btnRow = document.createElement('div');
    btnRow.className = 'modal-buttons modal-cicle__footer-actions';

    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const saveBtn = createElement('button', 'btn btn-primary', 'Добавить');

    const close = () => {
        if (modal.parentNode) document.body.removeChild(modal);
    };

    cancelBtn.addEventListener('click', close);
    saveBtn.addEventListener('click', async () => {
        const name = input.value.trim();
        if (!name) {
            showToast('Введите имя клиента');
            return;
        }
        saveBtn.disabled = true;
        try {
            const createdAt = Date.now();
            const clientRef = await createClient(getClientsCollection(), { name, createdAt });
            state.clients = [
                ...(Array.isArray(state.clients) ? state.clients : []),
                { id: clientRef.id, name, createdAt }
            ];
            persistClientsShellCache(state.clients);
            showToast('Клиент добавлен');
            close();
            render();
        } catch (error) {
            console.error('add client', error);
            showToast('Ошибка сохранения. Проверьте правила Firebase.');
            saveBtn.disabled = false;
        }
    });

    btnRow.append(cancelBtn, saveBtn);
    modalContent.append(title, hint, field, btnRow);
    modal.append(modalContent);
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });
    input.focus();
}

function openAddClientByPublicCodeModal() {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-cicle modal-overlay-cicle--sheet';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-cicle modal-cicle--add-client';

    const title = createElement('h3', 'modal-cicle__title', 'Добавить по личному номеру');

    const hint = createElement('p', 'modal-cicle__hint muted');
    hint.textContent =
        'Номер из профиля клиента в приложении. Он получит запрос в личном кабинете и сможет принять или отклонить связь.';

    const field = document.createElement('div');
    field.className = 'modal-field';
    const fieldLabel = createElement('label', 'modal-field__label', 'Личный номер');
    fieldLabel.htmlFor = 'add-client-by-code-input';
    const input = document.createElement('input');
    input.id = 'add-client-by-code-input';
    input.type = 'text';
    input.placeholder = 'AbCdEf-123456-a1B2c3';
    input.className = 'modal-input';
    input.autocomplete = 'off';
    field.append(fieldLabel, input);

    const btnGroup = document.createElement('div');
    btnGroup.className = 'modal-buttons modal-cicle__footer-actions';

    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const confirmBtn = createElement('button', 'btn btn-primary', 'Отправить приглашение');

    const close = () => {
        if (modal.parentNode) document.body.removeChild(modal);
    };

    cancelBtn.addEventListener('click', close);
    confirmBtn.addEventListener('click', async () => {
        const raw = input.value;
        confirmBtn.disabled = true;
        try {
            await createTrainerInviteByPublicCode(raw);
            showToast('Приглашение отправлено');
            close();
            render();
        } catch (e) {
            console.error(e);
            showToast(e?.message || 'Не удалось отправить приглашение');
        } finally {
            confirmBtn.disabled = false;
        }
    });

    btnGroup.append(cancelBtn, confirmBtn);
    modalContent.append(title, hint, field, btnGroup);
    modal.append(modalContent);
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });

    input.focus();
}

export function buildPublicCodeVisualElement(code) {
    const wrap = document.createElement('span');
    wrap.className = 'public-user-code-visual';
    if (!code || typeof code !== 'string') return wrap;

    let i = 0;
    for (const ch of code) {
        const span = document.createElement('span');
        span.className = 'public-user-code-char';
        span.textContent = ch;
        if (ch !== '-') {
            const h = (code.charCodeAt(i) * 13 + i * 7) % 1000;
            const scale = 0.88 + (h / 1000) * 0.32;
            span.style.fontSize = `${Math.round(24 * scale)}px`;
            span.style.fontWeight = h % 2 === 0 ? '600' : '800';
        } else {
            span.style.fontSize = '22px';
            span.style.opacity = '0.75';
            span.style.padding = '0 2px';
        }
        wrap.appendChild(span);
        i++;
    }
    return wrap;
}

export async function copyTextToClipboard(value) {
    const text = String(value ?? '');
    if (!text || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard API is unavailable');
    }
    await navigator.clipboard.writeText(text);
}

export async function createUserProfileAndAssignCode(uid, profileFields, mergeBase = null) {
    const profileRef = getUserAccountSettingsRef(uid);
    const base = mergeBase && typeof mergeBase === 'object' ? { ...mergeBase } : {};
    delete base.publicCode;

    for (let attempt = 0; attempt < 50; attempt++) {
        const code = generatePublicUserCode();
        const codeRef = getPublicUserCodeRef(code);
        try {
            await runTransaction(db, async (transaction) => {
                const cSnap = await transaction.get(codeRef);
                if (cSnap.exists()) {
                    throw Object.assign(new Error('collision'), { _collision: true });
                }
                transaction.set(codeRef, {
                    uid,
                    assignedAt: serverTimestamp()
                });
                transaction.set(profileRef, {
                    ...base,
                    firstName: profileFields.firstName || '',
                    lastName: profileFields.lastName || '',
                    patronymic: profileFields.patronymic || '',
                    birthDate: profileFields.birthDate || '',
                    offlineWorkEnabled: isOfflineWorkEnabled(),
                    publicCode: code,
                    createdAt: base.createdAt || serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            });
            return code;
        } catch (e) {
            if (e && e._collision) continue;
            throw e;
        }
    }
    throw new Error('Не удалось создать уникальный номер. Попробуйте позже.');
}

let offlineWorkPolicyReloadScheduled = false;

function reconcileOfflineWorkPolicyFromServerProfile(profile, ownerUid) {
    const result = reconcileOfflineWorkPreference(profile, ownerUid);
    if (!result.changed || offlineWorkPolicyReloadScheduled) return result;

    offlineWorkPolicyReloadScheduled = true;
    window.setTimeout(() => window.location.reload(), 0);
    return result;
}

export async function refreshUserProfileFromServer() {
    if (!userId) {
        state.userProfile = null;
        return null;
    }
    const profileUid = userId;
    const ref = getUserAccountSettingsRef(profileUid);
    const snap = await getDocFromServer(ref);
    if (userId !== profileUid || auth.currentUser?.uid !== profileUid) {
        return state.userProfile || null;
    }
    const projected = await projectPendingDurableDocumentSnapshot(
        ref.path,
        snap.exists() ? snap.data() : null,
        { ownerUid: profileUid, exists: snap.exists() }
    );
    if (userId !== profileUid || auth.currentUser?.uid !== profileUid) {
        return state.userProfile || null;
    }
    if (projected.exists) {
        state.userProfile = projected.pendingCount > 0 && state.userProfile
            ? { ...state.userProfile, ...(projected.data || {}) }
            : projected.data;
        if (projected.pendingCount === 0) {
            reconcileOfflineWorkPolicyFromServerProfile(state.userProfile, profileUid);
        }
        writeAppShellSnapshot('profile', profileUid, 'account', state.userProfile);
    } else if (snap.metadata?.fromCache !== true) {
        state.userProfile = null;
        reconcileOfflineWorkPolicyFromServerProfile(null, profileUid);
        writeAppShellSnapshot('profile', profileUid, 'account', null);
    }
    return state.userProfile;
}

async function loadUserProfileFromCache(uid = userId) {
    if (!uid) {
        state.userProfile = null;
        return null;
    }

    const shellProfile = readAppShellSnapshot('profile', uid, 'account');
    if (shellProfile && typeof shellProfile === 'object') {
        state.userProfile = shellProfile;
    }

    try {
        const ref = getUserAccountSettingsRef(uid);
        const snap = await getDocFromCache(ref);
        const projected = await projectPendingDurableDocumentSnapshot(
            ref.path,
            snap.exists() ? snap.data() : null,
            { ownerUid: uid, exists: snap.exists() }
        );
        if (projected.exists) {
            state.userProfile = projected.pendingCount > 0 && state.userProfile
                ? { ...state.userProfile, ...(projected.data || {}) }
                : projected.data;
            writeAppShellSnapshot('profile', uid, 'account', state.userProfile);
        }
        return state.userProfile;
    } catch (error) {
        console.warn('[profile-cache] cached profile is not available yet:', error);
        return state.userProfile || null;
    }
}

export async function saveCabinetUserProfile(fields) {
    if (!userId) throw new Error('Не авторизован');
    const profileRef = getUserAccountSettingsRef(userId);
    const normalizedFields = {
        firstName: fields.firstName.trim(),
        lastName: fields.lastName.trim(),
        patronymic: (fields.patronymic || '').trim(),
        birthDate: fields.birthDate
    };
    const cachedProfile = state.userProfile && typeof state.userProfile === 'object'
        ? state.userProfile
        : null;

    if (cachedProfile?.publicCode) {
        const previousProfile = cachedProfile;
        state.userProfile = {
            ...previousProfile,
            ...normalizedFields
        };
        writeAppShellSnapshot('profile', userId, 'account', state.userProfile);

        try {
            await scheduleDurableFirestoreMutation({
                key: `firestore:${profileRef.path}`,
                firestore: db,
                operation: 'update',
                path: profileRef.path,
                data: {
                    ...normalizedFields,
                    updatedAt: serverTimestamp()
                },
                onError: (error) => {
                    console.error('[profile-save] background update failed:', error);
                }
            });
        } catch (error) {
            state.userProfile = previousProfile;
            writeAppShellSnapshot('profile', userId, 'account', previousProfile);
            throw error;
        }

        return { publicCode: cachedProfile.publicCode, wasNewCode: false };
    }

    if (isOfflineModeActive()) {
        throw new Error(getOnlineOnlyFeatureMessage('Первичное создание профиля и личного номера'));
    }

    const snap = await getDoc(profileRef);
    const existing = snap.exists() ? snap.data() : {};

    if (existing.publicCode) {
        state.userProfile = {
            ...existing,
            ...normalizedFields
        };
        writeAppShellSnapshot('profile', userId, 'account', state.userProfile);

        await scheduleDurableFirestoreMutation({
            key: `firestore:${profileRef.path}`,
            firestore: db,
            operation: 'update',
            path: profileRef.path,
            data: {
                ...normalizedFields,
                updatedAt: serverTimestamp()
            },
            onError: (error) => {
                console.error('[profile-save] background update failed:', error);
            }
        });

        return { publicCode: existing.publicCode, wasNewCode: false };
    }

    const code = await createUserProfileAndAssignCode(userId, normalizedFields, existing);
    await refreshUserProfileFromServer();
    return { publicCode: code, wasNewCode: true };
}

function showPostRegistrationModal(publicCode) {
    const backdrop = createElement('div', 'modal-overlay post-registration-overlay');
    const box = createElement('div', 'modal-content post-registration-modal');

    const title = createElement('h3', 'post-registration-modal__title', 'Регистрация завершена');
    const text = createElement('p', 'muted post-registration-modal__text');
    text.innerHTML =
        'Аккаунт создан. Сохраните ваш <strong>личный номер</strong> — по нему тренер сможет пригласить вас в персональный режим.';

    const label = createElement('div', 'post-registration-modal__code-label', 'Ваш уникальный номер');

    const codeHost = document.createElement('div');
    codeHost.className = 'public-user-code-host post-registration-modal__code';
    codeHost.replaceChildren(buildPublicCodeVisualElement(publicCode));

    const copyBtn = createElement('button', 'btn btn-secondary post-registration-modal__btn', 'Скопировать номер');
    copyBtn.onclick = async () => {
        try {
            await copyTextToClipboard(publicCode);
            showToast('Номер скопирован');
        } catch (_) {
            showToast('Не удалось скопировать');
        }
    };

    const ok = createElement('button', 'btn btn-primary post-registration-modal__btn post-registration-modal__btn--primary', 'Продолжить');
    ok.onclick = () => backdrop.remove();

    box.append(title, text, label, codeHost, copyBtn, ok);
    backdrop.append(box);
    document.body.append(backdrop);
    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.remove();
    });
}

export function syncAuthRegisterFieldsVisibility(isLoginMode) {
    const extra = document.getElementById('auth-register-extra');
    if (!extra) return;
    extra.hidden = !!isLoginMode;
    const screen = document.getElementById('auth-screen');
    const lede = document.getElementById('auth-lede');
    const forgotBtn = document.getElementById('auth-forgot-password-btn');
    if (screen) screen.classList.toggle('auth-screen--register', !isLoginMode);
    if (forgotBtn) forgotBtn.hidden = !isLoginMode;
    if (lede) {
        lede.textContent = isLoginMode
            ? 'Войдите под своей учётной записью.'
            : 'Заполните данные — получите личный номер для связи с тренером.';
    }
}



// =================================================================
// 🔥 НОВЫЕ/ИЗМЕНЕННЫЕ ФУНКЦИИ: УТИЛИТЫ ДЛЯ ДАТ
// =================================================================

// Функция для получения дня недели на русском языке
function getDayOfWeek(dateString) {
    const [day, month, year] = dateString.split('.');
    // Создаем дату в формате ГГГГ-ММ-ДД для корректной работы new Date
    const date = new Date(`${year}-${month}-${day}`);
    const days = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    return days[date.getDay()];
}

// 🔧 Преобразование "ДД.ММ.ГГГГ" → Date
function parseDate(dateStr) {
  const [d, m, y] = dateStr.split('.').map(Number);
  return new Date(y, m - 1, d);
}


// Функция для генерации массива дат (например, на 7 или 14 дней)
export function generateDates(startDateString, numberOfDays) {
    const [startDay, startMonth, startYear] = startDateString.split('.');
    const startDate = new Date(`${startYear}-${startMonth}-${startDay}`);
    const dates = [];

    for (let i = 0; i < numberOfDays; i++) {
        const currentDate = new Date(startDate);
        currentDate.setDate(startDate.getDate() + i);

        const day = String(currentDate.getDate()).padStart(2, '0');
        const month = String(currentDate.getMonth() + 1).padStart(2, '0');
        const year = currentDate.getFullYear();
        const dateString = `${day}.${month}.${year}`;

        dates.push({
            date: dateString,
            dayOfWeek: getDayOfWeek(dateString)
        });
    }
    return dates;
}

// Функция для форматирования даты (ДД.ММ)
export function formatDayAndMonth(dateString) {
    const [day, month] = dateString.split('.');
    // Возвращаем ДД.ММ
    return `${day}.${month}`;
}


// Функция для получения сегодняшней даты в формате ДД.ММ.ГГГГ
export function getTodayDateString() {
    const today = new Date();
    const day = String(today.getDate()).padStart(2, '0');
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const year = today.getFullYear();
    return `${day}.${month}.${year}`;
}


// 🔥 НОВАЯ ФУНКЦИЯ: Преобразование ДД.ММ.ГГГГ в ГГГГ-ММ-ДД (для input type="date")
export function dateToInputFormat(dateString) {
    if (!dateString) return '';
    // Проверка, что формат уже не ГГГГ-ММ-ДД
    if (dateString.includes('-')) return dateString;

    const parts = dateString.split('.');
    if (parts.length === 3) {
        const [d, m, y] = parts;
        return `${y}-${m}-${d}`;
    }
    return '';
}

// =================================================================
// 🌟 РЕНДЕР: КНОПКА СМЕНЫ РЕЖИМА
// =================================================================
function renderModeChangeButton(contentContainer) {
    const logoutWrapper = createElement('div', 'logout-wrapper');

    const changeModeBtn = createElement('button', 'btn change-mode-btn', 'Сменить режим');
    changeModeBtn.addEventListener('click', () => {
        resetModeScopedState();
        state.currentMode = null;
        setupDynamicListeners(); // Отключаем старые слушатели
        toggleAppVisibility(true); // Переключаем на экран выбора режима
    });

    const logoutBtn = createElement('button', 'btn back-btn logout-btn', 'Выход');
    logoutBtn.addEventListener('click', async () => {
        try {
            await performExplicitSignOut(); state.currentMode = null; return;
            state.currentMode = null; // Сброс режима при выходе
            showToast('Вы вышли из системы.');
        } catch (error) {
            console.error("Ошибка при выходе:", error);
            showToast('Ошибка при выходе.');
        }
    });

    logoutWrapper.append(changeModeBtn, logoutBtn);
    contentContainer.append(logoutWrapper);
}

// =================================================================
// 🌟 ЛОГИКА СТРАНИЦЫ КЛИЕНТОВ (ClientList)
// =================================================================
function renderClientsPage() {
    const contentContainer = document.createElement('div');
    contentContainer.id = 'clients-content';
    contentContainer.className = 'clients-list-page';



    const header = createElement('h3', null, 'список клиентов');
    contentContainer.append(header);

    // -----------------------------------------------------------
    // СПИСОК КЛИЕНТОВ
    // -----------------------------------------------------------
    const clientsList = createElement('div', 'clients-list list-section');

    if (state.clients.length === 0) {
        clientsList.append(createElement(
            'div',
            'muted',
            state.isClientsLoading ? 'Загружаем клиентов…' : 'Нет клиентов. Добавьте первого!'
        ));
    } else {
        state.clients.forEach(client => {
            const clientItem = createElement('div', 'list-item client-item');
            attachPressedClassEffect(clientItem, 'list-card-pressed');
            clientItem.dataset.id = client.id;

            const nameRow = createElement('div');
            nameRow.append(document.createTextNode(String(client.name || '')));
            if (client.linkStatus === 'pending') {
                const pendingBadge = createElement('span', 'muted', 'ожидает ответа');
                pendingBadge.style.fontSize = '12px';
                pendingBadge.style.marginLeft = '6px';
                nameRow.append(pendingBadge);
            }

            const actions = createElement('div');
            const menuBtn = createElement('button', 'btn menu-btn');
            menuBtn.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="2"/>
                    <circle cx="12" cy="12" r="2"/>
                    <circle cx="19" cy="12" r="2"/>
                </svg>`;
            actions.append(menuBtn);
            clientItem.append(nameRow, actions);

            // Кнопка ⋯ (меню)
            menuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openClientMenuModal(client);
            });

            // Клик по карточке → переход к циклам клиента
            clientItem.addEventListener('click', (e) => {
                if (!e.target.closest('.menu-btn')) {
                    resetClientScopedState();
                    state.selectedClientId = client.id;
                    state.currentPage = 'programs';

                    setupDynamicListeners();
                    render();
                }
            });

            clientsList.append(clientItem);
        });
    }

    // -----------------------------------------------------------
    // Кнопка "Добавить клиента"
    // -----------------------------------------------------------
    const addClientBtn = createElement('button', 'btn btn-primary add-client-btn');
    attachPressedClassEffect(addClientBtn, 'list-card-pressed');
    addClientBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Plus SVG Icon</title><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M12 20v-8m0 0V4m0 8h8m-8 0H4"/></svg>';

    addClientBtn.addEventListener('click', () => {
        openAddClientChoiceModal();
    });
    clientsList.append(addClientBtn);

    contentContainer.append(clientsList);
    root.append(contentContainer);
}

// =================================================================
// 🔥 МОДАЛКА МЕНЮ КЛИЕНТА (Редактировать / Удалить)
// =================================================================
function openClientMenuModal(client) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-remove-edit';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-remove-edit';

    // Редактировать
    const editBtn = createElement('button', 'btn btn-primary');
    attachPressedClassEffect(editBtn, 'icon-tile-pressed');
    editBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><title>Pen-to-square SVG Icon</title><path fill="currentColor" d="M471.6 21.7c-21.9-21.9-57.3-21.9-79.2 0l-30.1 30l97.9 97.9l30.1-30.1c21.9-21.9 21.9-57.3 0-79.2zm-299.2 220c-6.1 6.1-10.8 13.6-13.5 21.9l-29.6 88.8c-2.9 8.6-.6 18.1 5.8 24.6s15.9 8.7 24.6 5.8l88.8-29.6c8.2-2.7 15.7-7.4 21.9-13.5l167.3-167.4l-98-98zM96 64c-53 0-96 43-96 96v256c0 53 43 96 96 96h256c53 0 96-43 96-96v-96c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7-14.3 32-32 32H96c-17.7 0-32-14.3-32-32V160c0-17.7 14.3-32 32-32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32z"/></svg>';
    editBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openEditClientModal(client);
    });

    // Удалить
    const deleteBtn = createElement('button', 'btn cancel-btn');
    attachPressedClassEffect(deleteBtn, 'icon-tile-pressed');
    deleteBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><title>Trash3-fill SVG Icon</title><path fill="currentColor" d="M11 1.5v1h3.5a.5.5 0 0 1 0 1h-.538l-.853 10.66A2 2 0 0 1 11.115 16h-6.23a2 2 0 0 1-1.994-1.84L2.038 3.5H1.5a.5.5 0 0 1 0-1H5v-1A1.5 1.5 0 0 1 6.5 0h3A1.5 1.5 0 0 1 11 1.5m-5 0v1h4v-1a.5.5 0 0 0-.5-.5h-3a.5.5 0 0 0-.5.5M4.5 5.029l.5 8.5a.5.5 0 1 0 .998-.06l-.5-8.5a.5.5 0 1 0-.998.06m6.53-.528a.5.5 0 0 0-.528.47l-.5 8.5a.5.5 0 0 0 .998.058l.5-8.5a.5.5 0 0 0-.47-.528M8 4.5a.5.5 0 0 0-.5.5v8.5a.5.5 0 0 0 1 0V5a.5.5 0 0 0-.5-.5"></path></svg>';
    deleteBtn.addEventListener('click', async () => {
        document.body.removeChild(modal);
        openConfirmModal("Удалить этого клиента?", async () => {
            try {
                await deleteClient(getClientsCollection(), client.id);
                state.clients = (Array.isArray(state.clients) ? state.clients : [])
                    .filter((item) => item.id !== client.id);
                persistClientsShellCache(state.clients);
                if (state.selectedClientId === client.id) {
                    resetClientScopedState();
                    setupDynamicListeners();
                }
                render();
            } catch (error) {
                console.error('[client-delete] failed:', error);
                showToast('Не удалось удалить клиента');
            }
        });
    });

    modalContent.append(editBtn, deleteBtn);
    modal.append(modalContent);
    document.body.appendChild(modal);

    // Закрыть при клике мимо
    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });
}

// =================================================================
// 🔥 МОДАЛКА РЕДАКТИРОВАНИЯ КЛИЕНТА
// =================================================================
function openEditClientModal(client) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-edit';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-edit';

    const title = document.createElement('h3');
    title.textContent = 'Редактировать клиента';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = client.name;
    input.className = 'modal-input';

    const btnGroup = document.createElement('div');
    btnGroup.className = 'modal-buttons';

    const saveBtn = createElement('button', 'btn btn-primary', 'изменить');

    saveBtn.addEventListener('click', async () => {
        const newName = input.value.trim();
        if (!newName) {
            showToast('Введите имя клиента!');
            return;
        }
        try {
            await updateClient(getClientsCollection(), client.id, { name: newName });
            client.name = newName;
            state.clients = (Array.isArray(state.clients) ? state.clients : [])
                .map((item) => item.id === client.id ? { ...item, name: newName } : item);
            persistClientsShellCache(state.clients);
            document.body.removeChild(modal);
            render();
        } catch (error) {
            console.error("Ошибка при обновлении клиента:", error);
            showToast('Ошибка сохранения');
        }
    });

    btnGroup.append(saveBtn);
    modalContent.append( input, btnGroup);
    modal.append(modalContent);
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });

    input.focus();
}

// =================================================================
// FLIP-анимация сетки циклов (перестановка без «рывка» и вылезания за экран)
// =================================================================
function captureCycleCardRectsForFlip() {
    const board = document.querySelector('#cycles-content .programs-list--cycles-board');
    if (!board) return null;
    const nodes = board.querySelectorAll('.cycle-card');
    if (!nodes.length) return null;
    const map = new Map();
    nodes.forEach((el) => {
        const r = el.getBoundingClientRect();
        map.set(el.dataset.id, { left: r.left, top: r.top, width: r.width, height: r.height });
    });
    return map;
}

function runCycleGridFlipAnimation(prevRects) {
    if (!prevRects || !prevRects.size) return;
    const board = document.querySelector('#cycles-content .programs-list--cycles-board');
    if (!board) return;
    const cards = [...board.querySelectorAll('.cycle-card')];
    if (!cards.length) return;

    board.classList.add('programs-list--cycles-board--flipping');

    let cleaned = false;
    const finishCleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (board.isConnected) board.classList.remove('programs-list--cycles-board--flipping');
        cards.forEach((el) => {
            if (!el.isConnected) return;
            el.style.transition = '';
            el.style.transform = '';
            el.style.opacity = '';
        });
    };

    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            const nextRects = new Map();
            cards.forEach((el) => {
                const r = el.getBoundingClientRect();
                nextRects.set(el.dataset.id, r);
            });

            cards.forEach((el) => {
                const id = el.dataset.id;
                const prev = prevRects.get(id);
                const next = nextRects.get(id);
                el.style.transition = 'none';
                if (prev && next) {
                    const dx = prev.left - next.left;
                    const dy = prev.top - next.top;
                    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
                        el.style.transform = `translate(${dx}px, ${dy}px)`;
                    }
                } else {
                    el.style.opacity = '0';
                    el.style.transform = 'translateY(14px)';
                }
            });

            requestAnimationFrame(() => {
                cards.forEach((el) => {
                    const id = el.dataset.id;
                    const hadPrev = prevRects.has(id);
                    el.style.transition = hadPrev
                        ? 'transform 0.48s cubic-bezier(0.22, 1, 0.32, 1), opacity 0.32s ease'
                        : 'transform 0.42s cubic-bezier(0.22, 1, 0.32, 1), opacity 0.42s ease';
                    el.style.transform = '';
                    el.style.opacity = '';
                });

                setTimeout(finishCleanup, 520);
            });
        });
    });
}

// =================================================================
// 🔥 ФУНКЦИЯ: Отображение списка Тренировочных ЦИКЛОВ
// =================================================================
function renderCyclesPage() {

    state.lastProgramsPage = 'programs';

    if (state.currentMode === 'personal' && state.selectedClientId === null) {
        renderClientsPage();
        return;
    }

    const contentContainer = document.createElement('div');
    contentContainer.id = 'cycles-content';
    contentContainer.className = 'programs-list-page';



    const headerText = state.currentMode === 'own' ? 'Личные циклы' :
        `Циклы клиента: ${state.clients.find(c => c.id === state.selectedClientId)?.name || 'Неизвестно'}`;
    const header = createElement('h3', null, headerText);
    contentContainer.append(header);

    // -----------------------------------------------------------
    // СПИСОК ЦИКЛОВ: 1-й клик — активация и раскрытие; 2-й по той же карточке (или заголовок
    // когда активна, или «Перейти к тренировкам») — список программ цикла.
    // -----------------------------------------------------------
    const cyclesList = createElement('div', 'programs-list programs-list--cycles-board list-section');

    if (state.cycles.length === 0) {
        cyclesList.append(createElement(
            'div',
            'muted',
            state.isCyclesLoading ? 'Загружаем циклы…' : 'Нет циклов. Создайте первый!'
        ));
    } else {
        state.cycles.forEach((cycle) => {
            const cycleItem = createElement('div', 'list-item program-item cycle-card');
            attachPressedClassEffect(cycleItem, 'list-card-pressed');
            cycleItem.dataset.id = cycle.id;
            const isActive = state.selectedCycleId === cycle.id;
            if (isActive) cycleItem.classList.add('cycle-card--active');

            const headerRow = createElement('div', 'cycle-card-header');
            const titleEl = createElement('div', 'cycle-card-title');
            if (state.currentMode === 'own' && ownCycleIsSharedWithTrainer(cycle.id)) {
                const accessMark = createElement('span', 'cycle-card-access-mark');
                accessMark.title = 'Этот цикл доступен тренеру';
                accessMark.innerHTML = `
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                        <path fill="currentColor" d="m10 15.172l-3.95-3.95l-1.414 1.414L10 18L20.364 7.636l-1.414-1.414z"></path>
                    </svg>`;
                titleEl.append(accessMark);
            }
            const dateStr = cycle.startDateString || '—';
            const cycleName = createElement('span', null, cycle.name || '');
            const cycleDate = createElement('span');
            cycleDate.append(createElement('small', 'muted', `(${dateStr})`));
            titleEl.append(cycleName, document.createTextNode(' '), cycleDate);
            titleEl.addEventListener('click', (e) => {
                if (state.selectedCycleId === cycle.id) {
                    e.stopPropagation();
                    state.currentPage = 'programsInCycle';
                    state.lastProgramsPage = 'programsInCycle';
                    render();
                }
            });

            const menuBtn = createElement('button', 'btn menu-btn');
            menuBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`;
            menuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openCycleMenuModal(cycle);
            });
            headerRow.append(titleEl, menuBtn);
            cycleItem.append(headerRow);

            if (isActive) {
                const expand = createElement('div', 'cycle-card-expand');
                const goBtn = createElement('button', 'btn btn-primary cycle-goto-programs-btn', 'Перейти к тренировкам');
                goBtn.innerHTML = `<span>Перейти к тренировкам</span>
                                    <span>
                                       <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Arrow-drop-right-line SVG Icon</title><path fill="currentColor" d="M12.172 12L9.343 9.173l1.415-1.414L15 12l-4.242 4.242l-1.415-1.414z"></path></svg>
                                    </span>
                                    `;
                goBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    state.currentPage = 'programsInCycle';
                    state.lastProgramsPage = 'programsInCycle';
                    render();
                });
                expand.appendChild(goBtn);
                cycleItem.appendChild(expand);
            }

            cycleItem.addEventListener('click', (e) => {
                if (e.target.closest('.menu-btn')) return;
                if (e.target.closest('.cycle-goto-programs-btn')) return;
                if (state.selectedCycleId === cycle.id) {
                    state.currentPage = 'programsInCycle';
                    state.lastProgramsPage = 'programsInCycle';
                    render();
                    return;
                }
                applyCycleSelection(cycle, { captureFlip: true });
                render();
            });

            cyclesList.append(cycleItem);
        });
    }

    // -----------------------------------------------------------
    // Кнопка "Добавить цикл"
    // -----------------------------------------------------------
    const addCycleBtn = createElement('button', 'btn btn-primary add-cycle-btn add-cycle-btn--fullrow');
    attachPressedClassEffect(addCycleBtn, 'list-card-pressed');
    addCycleBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14"><title>Add-1-solid SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 1 0 0-2H8z" clip-rule="evenodd"></path></svg>';

    addCycleBtn.addEventListener('click', () => {
        openAddCycleModal(async (name) => {
            const newCycle = {
                name: name,
                startDate: Date.now(),
                startDateString: new Date().toLocaleDateString('ru-RU'),
                supplementPlan: { supplements: [], data: [] }
            };
            const linkedUid = getActiveLinkedClientUid();
            if (state.currentMode === 'personal' && linkedUid) {
                newCycle.createdByTrainerUid = userId;
                newCycle.trainerAccess = { [userId]: true };
            }
            try {
                let cycleRef = null;
                if (state.currentMode === 'personal' && linkedUid) {
                    if (isOfflineModeActive()) {
                        showToast(getOnlineOnlyFeatureMessage('Создание цикла у привязанного клиента'));
                        return false;
                    }
                    cycleRef = await createCycle(db, getUserCyclesCollection(), newCycle, {
                        linkedTrainerAccessRef: getLinkedTrainerDocRef(linkedUid, userId)
                    });
                } else {
                    cycleRef = await createCycle(db, getUserCyclesCollection(), newCycle);
                }
                const createdCycle = {
                    id: cycleRef.id,
                    ...newCycle,
                    ...(linkedUid ? { _firesAtClient: true } : {})
                };
                state.cycles = sortCyclesForAccessUi([
                    ...(Array.isArray(state.cycles) ? state.cycles : [])
                        .filter((cycle) => cycle.id !== cycleRef.id),
                    createdCycle
                ]);
                persistCyclesShellCache(state.cycles);
                render();
                return true;
            } catch (error) {
                console.error("Ошибка при добавлении цикла:", error);
                showToast('Ошибка сохранения. Проверьте правила Firebase!');
                return false;
            }
        });
    });
    cyclesList.append(addCycleBtn);

    contentContainer.append(cyclesList);
    const rootEl = document.getElementById('root');
    rootEl.append(contentContainer);

    const flipPrev = state.cycleFlipPrevRects;
    state.cycleFlipPrevRects = null;
    if (flipPrev && flipPrev.size) {
        runCycleGridFlipAnimation(flipPrev);
    }
}

// =================================================================
// 🔥 МОДАЛКА МЕНЮ ЦИКЛА (Редактировать / Удалить)
// =================================================================
function openCycleMenuModal(cycle) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-remove-edit';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-remove-edit';



    // Кнопка "Редактировать"
    const editBtn = createElement('button', 'btn btn-primary');
    attachPressedClassEffect(editBtn, 'icon-tile-pressed');
    editBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><title>Редактировать</title><path fill="currentColor" d="M 14.96 1.812 C 14.01 1.875 13.23 2.479 12.62 3.165 C 9.636 6.167 6.628 9.151 3.651 12.16 C 2.981 12.89 2.991 13.94 2.731 14.85 C 2.558 15.67 2.348 16.49 2.197 17.32 C 2.22 17.74 2.708 17.9 3.055 17.74 C 4.394 17.42 5.752 17.18 7.078 16.81 C 7.617 16.62 8.021 16.2 8.41 15.8 C 8.307 15.4 8.24 15 8.211 14.59 C 7.701 15.02 7.32 15.65 6.678 15.89 C 5.577 16.16 4.465 16.39 3.359 16.64 C 3.627 15.5 3.846 14.35 4.144 13.22 C 4.449 12.6 5.062 12.2 5.511 11.69 C 7.823 9.38 10.14 7.07 12.45 4.76 C 13.38 5.69 14.31 6.62 15.24 7.551 C 14.82 7.971 14.41 8.391 13.99 8.811 C 14.4 8.842 14.8 8.907 15.2 9.01 C 16 8.179 16.87 7.41 17.62 6.537 C 18.58 5.306 18.3 3.354 17.05 2.432 C 16.46 1.971 15.7 1.747 14.96 1.812 z M 15.6 2.848 C 16.69 3.048 17.46 4.279 17.1 5.346 C 16.93 5.981 16.38 6.384 15.95 6.84 C 15.02 5.91 14.08 4.98 13.15 4.051 C 13.7 3.495 14.29 2.812 15.14 2.818 C 15.29 2.801 15.45 2.84 15.6 2.848 z "/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10" d="M12.07,13.39L13.71,12.47L15.35,13.39L15.35,15.22L13.71,16.15L12.07,15.22z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10" d="M16.98,13.5L17.8,12.6L17.18,11.55L15.97,11.84L14.59,11.1L14.32,10.22L13.1,10.22L12.82,11.1L11.45,11.84L10.24,11.55L9.62,12.6L10.44,13.5L10.44,15.12L9.62,16.01L10.24,17.07L11.45,16.78L12.82,17.52L13.1,18.4L14.32,18.4L14.59,17.52L15.97,16.78L17.18,17.07L17.8,16.01L16.98,15.12z"/></svg>';
    editBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openEditCycleModal(cycle);
    });

    // Кнопка "Удалить"
    const deleteBtn = createElement('button', 'btn cancel-btn');
    attachPressedClassEffect(deleteBtn, 'icon-tile-pressed');
    deleteBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Trash-24 SVG Icon</title><path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path><path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path></svg>';
    deleteBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openConfirmModal("Удалить этот цикл?", async () => {
            try {
                const cycleDocPath = getCycleDocRefForCycleId(cycle.id)?.path || '';
                await deleteCycle(getUserCyclesCollection(), cycle.id);
                if (cycleDocPath) {
                    void removePendingMediaTargetsForDocumentPath(cycleDocPath, {
                        ownerUid: getCurrentAuthUid(),
                        prefix: true
                    });
                }
                state.cycles = (Array.isArray(state.cycles) ? state.cycles : [])
                    .filter((item) => item.id !== cycle.id);
                persistCyclesShellCache(state.cycles);
                void clearMealCycleIndexedCache(cycle.id);

                if (state.selectedCycleId === cycle.id) {
                    persistLastSelectedCycleId('');
                    resetCycleScopedState();
                    state.selectedJournalCategory = '';
                    state.selectedJournalProgram = '';
                    state.selectedJournalRecord = null;
                    const cycleRequiredPages = ['programsInCycle', 'programDetails', 'meal', 'reports', 'supplements', 'cycleReport', 'mealsReport'];
                    if (cycleRequiredPages.includes(state.currentPage)) {
                        state.currentPage = 'programs';
                        state.lastProgramsPage = 'programs';
                    }
                    setupDynamicListeners();
                }

                render();
            } catch (error) {
                console.error('[cycle-delete] failed:', error);
                showToast('Не удалось удалить цикл');
            }
        });
    });

    modalContent.append( editBtn, deleteBtn);
    modal.append(modalContent);
    document.body.appendChild(modal);

    // Закрытие при клике вне модалки
    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });
}

// =================================================================
// 🔥 МОДАЛКА РЕДАКТИРОВАНИЯ НАЗВАНИЯ ЦИКЛА
// =================================================================
function openEditCycleModal(cycle) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-edit';

    const modalContent = document.createElement('div');
    modalContent.className = `modal-edit modal-simple-form ${MODAL_TEXT_INPUT_CLASS}`;
    prepareKeyboardDockedModal(modal, modalContent);

    const title = createElement('h3', 'modal-simple-form__title', 'Редактировать название цикла');

    const input = document.createElement('input');
    input.type = 'text';
    input.value = cycle.name;
    input.className = 'modal-input';

    const btnGroup = document.createElement('div');
    btnGroup.className = 'modal-buttons';

    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const saveBtn = createElement('button', 'btn btn-primary', 'Изменить');
    attachModalButtonPressEffects({
        neutral: cancelBtn,
        primary: saveBtn
    });

    cancelBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
    });

    saveBtn.addEventListener('click', async () => {
        const newName = input.value.trim();
        if (!newName) {
            showToast('Введите название!');
            return;
        }
        try {
            await updateCycle(getUserCyclesCollection(), cycle.id, { name: newName });
            const previousName = cycle.name;
            cycle.name = newName;
            state.cycles = (Array.isArray(state.cycles) ? state.cycles : [])
                .map((item) => item.id === cycle.id ? { ...item, name: newName } : item);
            persistCyclesShellCache(state.cycles);
            if (state.selectedCycleId === cycle.id && state.selectedJournalCategory === previousName) {
                state.selectedJournalCategory = newName;
            }
            document.body.removeChild(modal);
            render();
        } catch (error) {
            console.error("Ошибка при обновлении цикла:", error);
            showToast('Ошибка сохранения');
        }
    });

    btnGroup.append(cancelBtn, saveBtn);
    modalContent.append(title, input, btnGroup);
    modal.append(modalContent);
    presentKeyboardDockedModal(modal, modalContent);

    // Закрытие при клике вне модалки
    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });
}


// =================================================================
// 🌟 МОДАЛКА: ДОБАВЛЕНИЕ ЦИКЛА
// =================================================================
function openAddCycleModal(onConfirm) {
    console.log('Модалка должна открыться'); // проверка
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-cicle';

    const modalContent = document.createElement('div');
    modalContent.className = `modal-cicle modal-simple-form ${MODAL_TEXT_INPUT_CLASS}`;
    prepareKeyboardDockedModal(modal, modalContent);

    const title = createElement('h3', 'modal-simple-form__title', 'Добавить новый цикл');

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Введите название цикла...';
    input.className = 'modal-input';

    const btnGroup = document.createElement('div');
    btnGroup.className = 'modal-buttons';

    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const confirmBtn = createElement('button', 'btn btn-primary', 'Добавить');
    attachModalButtonPressEffects({
        neutral: cancelBtn,
        primary: confirmBtn
    });

    cancelBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
    });


    confirmBtn.addEventListener('click', async () => {
        const name = input.value.trim();
        if (!name) {
            showToast('Введите название цикла!');
            return;
        }
        const result = await onConfirm(name);
        if (result === false) return;
        document.body.removeChild(modal);
    });

    btnGroup.append(cancelBtn, confirmBtn);
    modalContent.append(title, input, btnGroup);
    modal.append(modalContent);
    presentKeyboardDockedModal(modal, modalContent);


    // Закрытие при клике вне модалки
    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });
}





// =================================================================
// 🔥 ФУНКЦИЯ: Отображение программ внутри выбранного цикла
// =================================================================
function bindProgramsListStuckBorder(programsList) {
    if (!programsList) return;

    let ticking = false;
    let isBorderVisible = false;
    const className = 'programs-list-stuck-border';

    const updateBorderState = () => {
        ticking = false;
        const shouldShowBorder = programsList.scrollTop > 0.5;
        if (shouldShowBorder === isBorderVisible) return;
        isBorderVisible = shouldShowBorder;
        programsList.classList.toggle(className, shouldShowBorder);
    };

    const scheduleUpdate = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(updateBorderState);
    };

    updateBorderState();
    requestAnimationFrame(updateBorderState);
    programsList.addEventListener('scroll', scheduleUpdate, { passive: true });
    programsList.addEventListener('touchend', scheduleUpdate, { passive: true });
}

function renderProgramsInCyclePage() {
    state.lastProgramsPage = 'programsInCycle';

    const currentCycle = state.cycles.find(c => c.id === state.selectedCycleId);

    if (!currentCycle) {
        state.currentPage = 'programs';
        state.selectedCycleId = null;
        render();
        return;
    }

    const contentContainer = document.createElement('div');
    contentContainer.id = 'programs-content';
    contentContainer.className = 'programs-list-page';



    // Заголовок
    const header = createElement('h3', null, `${currentCycle.name} - программы`);
    contentContainer.append(header);

    // -----------------------------------------------------------
    // СПИСОК ПРОГРАММ
    // -----------------------------------------------------------
    const programsList = createElement('div', 'programs-list list-section');

    if (state.isProgramsLoading && state.programs.length === 0) {
        programsList.append(createElement('div', 'muted', 'Нет программ. Создайте новую!'));
    } else {
        state.programs.forEach(program => {
            const programItem = createElement('div', 'list-item program-item');
            attachPressedClassEffect(programItem, 'list-card-pressed');
            programItem.dataset.id = program.id;

            const programName = createElement('div', null, program.name || '');
            const programActions = createElement('div');
            const menuBtn = createElement('button', 'btn menu-btn');
            menuBtn.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="2"/>
                    <circle cx="12" cy="12" r="2"/>
                    <circle cx="19" cy="12" r="2"/>
                </svg>`;
            programActions.append(menuBtn);
            programItem.append(programName, programActions);

            // Кнопка ⋯ (меню)
            menuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openProgramMenuModal(program);
            });

            // Клик по карточке → открыть детали
            programItem.addEventListener('click', (e) => {
                if (programItem.dataset.suppressClick === '1') {
                    programItem.dataset.suppressClick = '0';
                    return;
                }
                if (!e.target.closest('.menu-btn')) {
                    state.selectedProgramIdForDetails = program.id;
                    state.programDetailsOrigin = 'programsInCycle';
                    state.currentPage = 'programDetails';
                    state.expandedExerciseId = null;
                    state.editingSetId = null;
                    render();
                }
            });

            attachProgramReorderLongPress({ itemEl: programItem, parentEl: programsList });
            programsList.append(programItem);
        });
    }

    // -----------------------------------------------------------
    // Кнопка "Добавить программу"
    // -----------------------------------------------------------
    const addProgramBtn = createElement('button', 'btn btn-primary add-program-btn');
    attachPressedClassEffect(addProgramBtn, 'list-card-pressed');
    addProgramBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14"><title>Add-1-solid SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 1 0 0-2H8z" clip-rule="evenodd"></path></svg>';
    addProgramBtn.addEventListener('click', () => {
        openAddProgramModal(
            async (name) => {
                const newProgram = {
                    name: name,
                    exercises: [],
                    trainingNote: ''
                };
                try {
                    const programsCollection = getUserProgramsCollection();
                    const programRef = await createProgram(programsCollection, newProgram);
                    state.programs = [
                        ...(Array.isArray(state.programs) ? state.programs : [])
                            .filter((program) => program.id !== programRef.id),
                        { id: programRef.id, ...newProgram }
                    ];
                    persistProgramsShellCache(state.programs, programsCollection);
                    render();
                } catch (error) {
                    console.error("Ошибка при добавлении программы:", error);
                    showToast('Ошибка сохранения. Проверьте правила Firebase!');
                }
            },
            async (programCopy) => {
                try {
                    const programsCollection = getUserProgramsCollection();
                    const programRef = await createProgram(programsCollection, programCopy);
                    state.programs = [
                        ...(Array.isArray(state.programs) ? state.programs : [])
                            .filter((program) => program.id !== programRef.id),
                        { id: programRef.id, ...programCopy }
                    ];
                    persistProgramsShellCache(state.programs, programsCollection);
                    render();
                    showToast('Программа скопирована');
                } catch (error) {
                    console.error("Ошибка при копировании программы:", error);
                    showToast('Ошибка копирования. Проверьте правила Firebase!');
                }
            }
        );
    });
    programsList.append(addProgramBtn);

    contentContainer.append(programsList);
    root.append(contentContainer);
    bindProgramsListStuckBorder(programsList);
}

// =================================================================
// 🔥 МОДАЛКА МЕНЮ ПРОГРАММЫ (Редактировать / Удалить)
// =================================================================
function openProgramMenuModal(program) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-remove-edit';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-remove-edit';

    // Редактировать
    const editBtn = createElement('button', 'btn btn-primary');
    attachPressedClassEffect(editBtn, 'icon-tile-pressed');
    editBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><title>Редактировать</title><path fill="currentColor" d="M 14.96 1.812 C 14.01 1.875 13.23 2.479 12.62 3.165 C 9.636 6.167 6.628 9.151 3.651 12.16 C 2.981 12.89 2.991 13.94 2.731 14.85 C 2.558 15.67 2.348 16.49 2.197 17.32 C 2.22 17.74 2.708 17.9 3.055 17.74 C 4.394 17.42 5.752 17.18 7.078 16.81 C 7.617 16.62 8.021 16.2 8.41 15.8 C 8.307 15.4 8.24 15 8.211 14.59 C 7.701 15.02 7.32 15.65 6.678 15.89 C 5.577 16.16 4.465 16.39 3.359 16.64 C 3.627 15.5 3.846 14.35 4.144 13.22 C 4.449 12.6 5.062 12.2 5.511 11.69 C 7.823 9.38 10.14 7.07 12.45 4.76 C 13.38 5.69 14.31 6.62 15.24 7.551 C 14.82 7.971 14.41 8.391 13.99 8.811 C 14.4 8.842 14.8 8.907 15.2 9.01 C 16 8.179 16.87 7.41 17.62 6.537 C 18.58 5.306 18.3 3.354 17.05 2.432 C 16.46 1.971 15.7 1.747 14.96 1.812 z M 15.6 2.848 C 16.69 3.048 17.46 4.279 17.1 5.346 C 16.93 5.981 16.38 6.384 15.95 6.84 C 15.02 5.91 14.08 4.98 13.15 4.051 C 13.7 3.495 14.29 2.812 15.14 2.818 C 15.29 2.801 15.45 2.84 15.6 2.848 z "/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10" d="M12.07,13.39L13.71,12.47L15.35,13.39L15.35,15.22L13.71,16.15L12.07,15.22z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10" d="M16.98,13.5L17.8,12.6L17.18,11.55L15.97,11.84L14.59,11.1L14.32,10.22L13.1,10.22L12.82,11.1L11.45,11.84L10.24,11.55L9.62,12.6L10.44,13.5L10.44,15.12L9.62,16.01L10.24,17.07L11.45,16.78L12.82,17.52L13.1,18.4L14.32,18.4L14.59,17.52L15.97,16.78L17.18,17.07L17.8,16.01L16.98,15.12z"/></svg>';
    editBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openEditProgramModal(program);
    });

    // Удалить
    const deleteBtn = createElement('button', 'btn cancel-btn');
    attachPressedClassEffect(deleteBtn, 'icon-tile-pressed');
    deleteBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Trash-24 SVG Icon</title><path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path><path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path></svg>';
    deleteBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openConfirmModal("Удалить эту программу?", async () => {
            const programsCollection = getUserProgramsCollection();
            try {
                await deleteProgram(programsCollection, program.id);
            } catch (error) {
                console.error('[program-delete] failed:', error);
                showToast('Не удалось удалить программу');
                return;
            }
            if (programsCollection?.path) {
                void removePendingMediaTargetsForDocumentPath(
                    `${programsCollection.path}/${program.id}`,
                    { ownerUid: getCurrentAuthUid() }
                );
            }
            clearProgramExercisesDraft(programsCollection, program.id);
            state.programs = (state.programs || []).filter((item) => item.id !== program.id);
            persistProgramsShellCache(state.programs, programsCollection);
            if (state.selectedProgramIdForDetails === program.id) {
                state.selectedProgramIdForDetails = null;
            }
            render();
        });
    });

    modalContent.append(editBtn, deleteBtn);
    modal.append(modalContent);
    document.body.appendChild(modal);

    // Закрыть при клике мимо
    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });
}

// =================================================================
// 🔥 МОДАЛКА РЕДАКТИРОВАНИЯ ПРОГРАММЫ
// =================================================================
function openEditProgramModal(program) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-edit';

    const modalContent = document.createElement('div');
    modalContent.className = `modal-edit modal-simple-form ${MODAL_TEXT_INPUT_CLASS}`;
    prepareKeyboardDockedModal(modal, modalContent);

    const title = createElement('h3', 'modal-simple-form__title', 'Редактировать название программы');

    const input = document.createElement('input');
    input.type = 'text';
    input.value = program.name;
    input.className = 'modal-input';

    const btnGroup = document.createElement('div');
    btnGroup.className = 'modal-buttons';

    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const saveBtn = createElement('button', 'btn btn-primary', 'Изменить');
    attachModalButtonPressEffects({
        neutral: cancelBtn,
        primary: saveBtn
    });

    cancelBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
    });

    saveBtn.addEventListener('click', async () => {
        const newName = input.value.trim();
        if (!newName) {
            showToast('Введите название!');
            return;
        }
        try {
            await updateProgramDocument(getUserProgramsCollection(), program.id, { name: newName });
            program.name = newName;
            state.programs = (Array.isArray(state.programs) ? state.programs : [])
                .map((item) => item.id === program.id ? { ...item, name: newName } : item);
            persistProgramsShellCache(state.programs);
            document.body.removeChild(modal);
            render();
        } catch (error) {
            console.error("Ошибка при обновлении программы:", error);
            showToast('Ошибка сохранения');
        }
    });

    btnGroup.append(cancelBtn, saveBtn);
    modalContent.append(title, input, btnGroup);
    modal.append(modalContent);
    presentKeyboardDockedModal(modal, modalContent);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) document.body.removeChild(modal);
    });
}

// =================================================================
// 🌟 МОДАЛКА: ДОБАВЛЕНИЕ ПРОГРАММЫ
// =================================================================
function createCycleLabelArrow() {
    const arrow = createElement('span', 'cycle-label-arrow');
    arrow.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="m12.37 15.835l6.43-6.63C19.201 8.79 18.958 8 18.43 8H5.57c-.528 0-.771.79-.37 1.205l6.43 6.63c.213.22.527.22.74 0"/>
        </svg>
    `;
    return arrow;
}

function openAddProgramModal(onConfirmNew, onConfirmCopy) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-cicle modal-overlay-cicle--sheet';

    const modalContent = document.createElement('div');
    modalContent.className = `modal-cicle modal-cicle--add-program ${MODAL_TEXT_INPUT_CLASS}`;
    prepareKeyboardDockedModal(modal, modalContent);

    const title = createElement('h3', 'modal-cicle__title', 'Добавить новую программу');

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Введите название программы...';
    nameInput.className = 'modal-input';

    const divider = createElement('div', 'add-program-section-label', 'Перенос программы из другого цикла');

    let selectedCycleId = '';
    let selectedProgramId = '';
    let loadedPrograms = [];

    // --- Custom cycle dropdown ---
    const cycleRow = createElement('div', 'add-program-dropdown-row');
    const cycleText = createElement('span', 'add-program-dropdown-text', 'Выберите цикл');
    const cycleArrow = createCycleLabelArrow();
    cycleRow.append(cycleText, cycleArrow);

    const cycleDropdown = createElement('div', 'add-program-dropdown-list');
    (state.cycles || []).forEach(cycle => {
        if (cycle.id === state.selectedCycleId) return;
        const item = createElement('div', 'add-program-dropdown-item', cycle.name);
        item.dataset.id = cycle.id;
        cycleDropdown.append(item);
    });

    const cycleWrap = createElement('div', 'add-program-dropdown-wrap');
    cycleWrap.append(cycleRow, cycleDropdown);

    // --- Custom program dropdown ---
    const programRow = createElement('div', 'add-program-dropdown-row add-program-dropdown-row--disabled');
    const programText = createElement('span', 'add-program-dropdown-text', 'Выберите программу');
    const programArrow = createCycleLabelArrow();
    programRow.append(programText, programArrow);

    const programDropdown = createElement('div', 'add-program-dropdown-list');
    const programWrap = createElement('div', 'add-program-dropdown-wrap');
    programWrap.append(programRow, programDropdown);

    const confirmBtn = createElement('button', 'btn btn-primary add-program-confirm-btn', 'Добавить');
    confirmBtn.disabled = true;
    const cancelBtn = createElement('button', 'btn add-program-cancel-btn', 'Отмена');
    attachModalButtonPressEffects({
        neutral: cancelBtn,
        primary: confirmBtn
    });

    function closeAllDropdowns() {
        cycleDropdown.classList.remove('open');
        cycleArrow.classList.remove('open');
        programDropdown.classList.remove('open');
        programArrow.classList.remove('open');
    }

    function updateConfirmState() {
        const hasName = nameInput.value.trim().length > 0;
        const hasCopy = selectedCycleId && selectedProgramId;
        confirmBtn.disabled = !hasName && !hasCopy;
        confirmBtn.classList.toggle('disabled', confirmBtn.disabled);
    }

    function resetCopySelection() {
        selectedCycleId = '';
        selectedProgramId = '';
        loadedPrograms = [];
        cycleText.textContent = 'Выберите цикл';
        cycleText.classList.remove('add-program-dropdown-text--active');
        cycleDropdown.querySelectorAll('.add-program-dropdown-item').forEach(i => i.classList.remove('active'));
        programText.textContent = 'Выберите программу';
        programText.classList.remove('add-program-dropdown-text--active');
        programRow.classList.add('add-program-dropdown-row--disabled');
        programDropdown.innerHTML = '';
        closeAllDropdowns();
    }

    nameInput.addEventListener('input', () => {
        if (nameInput.value.trim().length > 0) {
            resetCopySelection();
        }
        updateConfirmState();
    });

    cycleRow.addEventListener('click', (e) => {
        e.stopPropagation();
        if (nameInput.value.trim().length > 0) {
            nameInput.value = '';
            updateConfirmState();
        }
        programDropdown.classList.remove('open');
        programArrow.classList.remove('open');
        cycleDropdown.classList.toggle('open');
        cycleArrow.classList.toggle('open');
    });

    cycleDropdown.addEventListener('click', async (e) => {
        e.stopPropagation();
        const item = e.target.closest('.add-program-dropdown-item');
        if (!item) return;

        selectedCycleId = item.dataset.id;
        cycleText.textContent = item.textContent;
        cycleText.classList.add('add-program-dropdown-text--active');
        cycleDropdown.querySelectorAll('.add-program-dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        closeAllDropdowns();

        nameInput.value = '';
        selectedProgramId = '';
        programText.textContent = 'Загрузка…';
        programText.classList.remove('add-program-dropdown-text--active');
        programRow.classList.add('add-program-dropdown-row--disabled');
        programDropdown.innerHTML = '';
        loadedPrograms = [];

        try {
            let programsRef;
            if (state.currentMode === 'own') {
                programsRef = collection(db, `artifacts/${appId}/users/${userId}/cycles/${selectedCycleId}/programs`);
            } else if (state.currentMode === 'personal' && state.selectedClientId) {
                const linked = getActiveLinkedClientUid();
                const cy = state.cycles?.find(c => c.id === selectedCycleId);
                if (linked && cy?._firesAtClient) {
                    programsRef = collection(db, `artifacts/${appId}/users/${linked}/cycles/${selectedCycleId}/programs`);
                } else {
                    programsRef = collection(db, `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles/${selectedCycleId}/programs`);
                }
            }

            if (!programsRef) {
                programText.textContent = 'Выберите программу';
                updateConfirmState();
                return;
            }

            const snap = isOfflineModeActive()
                ? await getDocsFromCache(programsRef)
                : await getDocs(programsRef);
            loadedPrograms = snap.docs.map(d => ({ id: d.id, ...d.data() }));

            if (loadedPrograms.length === 0) {
                programText.textContent = 'Нет программ';
                updateConfirmState();
                return;
            }

            programDropdown.innerHTML = '';
            loadedPrograms.forEach(prog => {
                const pi = createElement('div', 'add-program-dropdown-item', prog.name || 'Без названия');
                pi.dataset.id = prog.id;
                programDropdown.append(pi);
            });
            programText.textContent = 'Выберите программу';
            programRow.classList.remove('add-program-dropdown-row--disabled');
        } catch (err) {
            console.error('Ошибка загрузки программ цикла:', err);
            showToast('Не удалось загрузить программы');
            programText.textContent = 'Ошибка загрузки';
        }
        updateConfirmState();
    });

    programRow.addEventListener('click', (e) => {
        e.stopPropagation();
        if (programRow.classList.contains('add-program-dropdown-row--disabled')) return;
        cycleDropdown.classList.remove('open');
        cycleArrow.classList.remove('open');
        programDropdown.classList.toggle('open');
        programArrow.classList.toggle('open');
    });

    programDropdown.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = e.target.closest('.add-program-dropdown-item');
        if (!item) return;

        selectedProgramId = item.dataset.id;
        programText.textContent = item.textContent;
        programText.classList.add('add-program-dropdown-text--active');
        programDropdown.querySelectorAll('.add-program-dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        closeAllDropdowns();
        updateConfirmState();
    });

    confirmBtn.addEventListener('click', async () => {
        if (confirmBtn.disabled) return;
        confirmBtn.disabled = true;

        const name = nameInput.value.trim();
        if (name) {
            await onConfirmNew(name);
            modal.remove();
            return;
        }

        const program = loadedPrograms.find(p => p.id === selectedProgramId);
        if (!program) {
            showToast('Программа не найдена');
            confirmBtn.disabled = false;
            return;
        }

        const programCopy = {
            name: program.name || 'Без названия',
            exercises: Array.isArray(program.exercises)
                ? program.exercises.map(ex => ({
                    ...ex,
                    sets: Array.isArray(ex.sets) ? ex.sets.map(s => ({ ...s })) : []
                }))
                : [],
            trainingNote: program.trainingNote || ''
        };

        await onConfirmCopy(programCopy);
        modal.remove();
    });

    cancelBtn.addEventListener('click', () => {
        modal.remove();
    });

    const btnGroup = createElement('div', 'add-program-actions');
    btnGroup.append(cancelBtn, confirmBtn);

    modalContent.append(title, nameInput, divider, cycleWrap, programWrap, btnGroup);
    modal.append(modalContent);
    presentKeyboardDockedModal(modal, modalContent);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.remove();
        else if (!e.target.closest('.add-program-dropdown-wrap')) closeAllDropdowns();
    });
}


// =================================================================
// 🌟 Модалка для редактирования подхода
// =================================================================
const __DROP_SET_MAX_PARTS = 5;

function __getDropSetGroupBounds(exercise, idx) {
    const sets = exercise?.sets || [];
    if (idx < 0 || idx >= sets.length) return [idx, idx];
    let start = idx;
    while (start > 0 && sets[start]?.continuation) start -= 1;
    let end = idx;
    while (end < sets.length - 1 && sets[end + 1]?.continuation) end += 1;
    return [start, end];
}

function __getApproachOrdinalForSet(sets, setIndex) {
    if (!Array.isArray(sets) || setIndex < 0 || setIndex >= sets.length) return 0;
    let n = 0;
    for (let i = 0; i <= setIndex; i++) {
        if (!sets[i]?.continuation) n++;
    }
    return n;
}

/** Журнал: один фрагмент «вес×повторы» с символом умножения в отдельном span */
function __appendJournalTrainingCompact(parent, weight, reps) {
    const compact = createElement('span', 'set-item__compact');
    compact.append(
        document.createTextNode(String(weight ?? 0)),
        createElement('span', 'set-item__times', 'x'),
        document.createTextNode(String(reps ?? 0))
    );
    parent.append(compact);
}

function __dropSetTreeSvg(isLastInGroup) {
    if (isLastInGroup) {
        return `<svg class="set-row__tree-svg set-row__tree-svg--last" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 34" width="22" height="34" aria-hidden="true"><path class="set-row__tree-path" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M11 0v15h9"/></svg>`;
    }
    return `<svg class="set-row__tree-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 34" width="22" height="34" aria-hidden="true"><path class="set-row__tree-path" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M11 0v34M11 14h9"/></svg>`;
}

const __DROP_SET_TREE_ROOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" id="Шконка 8" viewBox="0 0 22 34">
  <path class="set-row__tree-path" fill="none" stroke="currentColor" stroke-width="1.32" stroke-linecap="round" stroke-linejoin="round" d="M12.7,15.1 L12.7,31.3 M12.8,15.1 L15.6,15.1 L21.6,15.1"></path>
</svg>`;

function __formatSetDisplayKgReps(displayWeight, displayReps) {
    return `${escapeHtml(displayWeight)} <small>кг</small> <small>x</small> ${escapeHtml(displayReps)} <small>пов</small>`;
}

/** Модалки с вводом текста: циклы, программы, упражнения, подход, комментарии. */
export const MODAL_TEXT_INPUT_CLASS = 'modal-text-input';

export function prepareKeyboardDockedModal(overlay, host) {
    if (!overlay || !host) return;
    host.classList.add('keyboard-docked-modal-host');
}

export function presentKeyboardDockedModal(overlay, host, options = {}) {
    if (!overlay || !host) return;

    // A modal and a drag preview must never coexist. On iOS a delayed click can
    // otherwise open the editor before the long-press cleanup receives touchend.
    cancelActiveTrainingReorders();

    const focusTarget = options.focusTarget || null;
    const focusDelayMs = Math.max(0, Number(options.focusDelayMs) || 0);
    const selectText = Boolean(options.selectText);

    if (!overlay.isConnected) {
        document.body.appendChild(overlay);
    }
    if (focusTarget) {
        window.setTimeout(() => {
            if (!focusTarget.isConnected) return;
            try {
                focusTarget.focus();
                if (selectText && typeof focusTarget.select === 'function') {
                    focusTarget.select();
                }
            } catch (_) {}
        }, focusDelayMs);
    }
}

function openEditSetModal(programId, exerciseId, setIndex, currentSet) {
    cancelActiveTrainingReorders();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const modal = document.createElement('div');
    modal.className = `modal-set ${MODAL_TEXT_INPUT_CLASS}`;
    prepareKeyboardDockedModal(overlay, modal);

    const program = state.programs.find(p => p.id === programId);
    const exercise = program?.exercises?.find(ex => ex.id === exerciseId);
    if (!program || !exercise || !Array.isArray(exercise.sets) || !exercise.sets[setIndex]) {
        document.body.appendChild(overlay);
        overlay.remove();
        return;
    }

    const [gStart, gEnd] = __getDropSetGroupBounds(exercise, setIndex);
    const groupSets = exercise.sets.slice(gStart, gEnd + 1).slice(0, __DROP_SET_MAX_PARTS);
    const approachOrdinal = __getApproachOrdinalForSet(exercise.sets, gStart);

    const headerRow = createElement('div', 'modal-set-header');
    const title = createElement('h3', null, `${approachOrdinal}. подход`);

    const checkboxWrapper = createElement('label', 'checkbox-wrapper checkbox-wrapper--modal-header');
    const isMainCheckbox = createElement('input', 'checkbox-input');
    isMainCheckbox.type = 'checkbox';
    isMainCheckbox.checked = !!groupSets[0]?.isMain;
    const customCheckbox = createElement('span', 'checkbox-custom');
    customCheckbox.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 512 512" aria-hidden="true">
            <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="44" d="M416 128L192 384l-96-96"></path>
        </svg>
    `;
    const checkboxLabel = createElement('span', 'checkbox-text', 'рабочий');
    checkboxWrapper.append(isMainCheckbox, customCheckbox, checkboxLabel);
    headerRow.append(title, checkboxWrapper);

    const fieldsWrap = createElement('div', 'modal-set-fields');
    const rowMetas = [];

    const addPartBtn = createElement('button', 'btn btn-secondary modal-set-add-part-btn');
    attachPressedClassEffect(addPartBtn, 'set-add-btn-pressed');
    addPartBtn.type = 'button';
    addPartBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14"><title>Add-1-solid SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 0 0 0-2H8z" clip-rule="evenodd"></path></svg><span>добавить сет</span>';

    const deleteBtnSvg = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24">
                          <path fill="currentColor" d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59L7.11 5.7A1 1 0 1 0 5.7 7.11L10.59 12L5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4z"/>
                        </svg>`;

    const btnOk = createElement('button', 'btn btn-primary modal-set-ok-btn', 'ОК');
    attachModalButtonPressEffects({
        primary: btnOk
    });

    const syncAddBtnState = () => {
        addPartBtn.disabled = rowMetas.length >= __DROP_SET_MAX_PARTS;
        rowMetas.forEach((m) => {
            if (m.delBtn) m.delBtn.disabled = rowMetas.length <= 1;
        });
    };

    const removeRow = (meta) => {
        const ix = rowMetas.indexOf(meta);
        if (ix < 1 || rowMetas.length <= 1) return;
        meta.row.remove();
        rowMetas.splice(ix, 1);
        syncAddBtnState();
    };

    const addFirstRow = (w = '', r = '') => {
        const row = createElement('div', 'modal-set-row modal-set-row--first');
        const wIn = createElement('input');
        wIn.type = 'number';
        wIn.placeholder = 'Вес';
        wIn.value = w || '';
        const spanX = createElement('span', 'SpanX', ' x');
        const rIn = createElement('input');
        rIn.type = 'number';
        rIn.placeholder = 'Повт';
        rIn.value = r || '';
        row.append(wIn, spanX, rIn, btnOk);
        fieldsWrap.append(row);
        rowMetas.push({ row, wIn, rIn, delBtn: null });
    };

    const addExtraRow = (w = '', r = '') => {
        if (rowMetas.length >= __DROP_SET_MAX_PARTS) return;

        const row = createElement('div', 'modal-set-row');
        const wIn = createElement('input');
        wIn.type = 'number';
        wIn.placeholder = 'Вес';
        wIn.value = w || '';
        const spanX = createElement('span', 'SpanX', ' x');
        const rIn = createElement('input');
        rIn.type = 'number';
        rIn.placeholder = 'Повт';
        rIn.value = r || '';
        const delBtn = createElement('button', 'btn delete-set-btn modal-set-row-delete');
        delBtn.type = 'button';
        delBtn.innerHTML = deleteBtnSvg;
        const meta = { row, wIn, rIn, delBtn };
        delBtn.addEventListener('click', () => removeRow(meta));
        row.append(wIn, spanX, rIn, delBtn);
        fieldsWrap.append(row);
        rowMetas.push(meta);
        syncAddBtnState();
    };

    if (groupSets.length) {
        addFirstRow(groupSets[0].weight || '', groupSets[0].reps || '');
        for (let i = 1; i < groupSets.length; i++) {
            addExtraRow(groupSets[i].weight || '', groupSets[i].reps || '');
        }
    } else {
        addFirstRow('', '');
    }

    addPartBtn.addEventListener('click', () => addExtraRow('', ''));
    syncAddBtnState();

    btnOk.addEventListener('click', async () => {
        const parts = rowMetas.map((m) => ({
            weight: m.wIn.value.trim(),
            reps: m.rIn.value.trim()
        })).filter((p) => p.weight !== '' || p.reps !== '');

        if (!parts.length) {
            showToast('Укажите вес или повторения');
            return;
        }

        const isMain = !!isMainCheckbox.checked;
        const newSets = parts.map((p, j) => {
            const prev = groupSets[j];
            return {
                weight: p.weight,
                reps: p.reps,
                isMain,
                done: prev && typeof prev.done === 'boolean' ? prev.done : false,
                continuation: j > 0
            };
        });

        const fresh = state.programs.find(p => p.id === programId);
        const ex = fresh?.exercises?.find(ex => ex.id === exerciseId);
        if (!fresh || !ex || !Array.isArray(ex.sets)) {
            document.body.removeChild(overlay);
            return;
        }

        const anchor = Math.min(gStart, Math.max(0, ex.sets.length - 1));
        const [s0, s1] = __getDropSetGroupBounds(ex, anchor);
        ex.sets.splice(s0, s1 - s0 + 1, ...newSets);

        try {
            void queueProgramExercisesSave(fresh.id, fresh.exercises, {
                delayMs: 280,
                errorMessage: 'Не удалось сохранить подходы'
            }).catch(() => {});
            refreshProgramDetailsExerciseSets(fresh.id, exerciseId);
        } catch (err) {
            console.error(err);
            showToast('Ошибка сохранения');
        }
        document.body.removeChild(overlay);
    });

    modal.append(headerRow, fieldsWrap, addPartBtn);
    overlay.append(modal);
    presentKeyboardDockedModal(overlay, modal);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            document.body.removeChild(overlay);
        }
    });
}


// =================================================================
// 🌟 МОДАЛКА: Комментарий с поддержкой фото/видео (новые файлы → Firebase Storage)
// =================================================================
function openCommentModal(exerciseId, currentNote, titleText, onSave) {
    const overlay = createElement('div', 'modal-overlay');
    const modal = createElement('div', `modal-content modal-compact comExer ${MODAL_TEXT_INPUT_CLASS}`);
    prepareKeyboardDockedModal(overlay, modal);

    // Заголовок
    const title = createElement('h3');
    if (titleText && typeof titleText === 'object') {
        title.append(document.createTextNode(String(titleText.prefix || 'Комментарий')));
        if (titleText.name) {
            title.append(
                document.createTextNode(' '),
                createElement('span', 'exercise-name-span', `- ${titleText.name}`)
            );
        }
    } else {
        title.textContent = String(titleText || 'Комментарий');
    }

    // Поле ввода текста
    const textarea = createElement('textarea', 'comment-input');
    textarea.placeholder = 'Введите комментарий...';
    textarea.value = currentNote || '';

    // Контейнер медиа
    const mediaContainer = createElement('div', 'media-container');

    // Загружаем существующие медиа (учитываем тренировку ИЛИ упражнение)
    let media = [];
    const program = state.programs?.find(p => p.id === state.selectedProgramIdForDetails);
    if (program) {
        if (exerciseId === program.id) {
            // это комментарий к тренировке
            media = program.trainingMedia ? [...program.trainingMedia] : [];
        } else {
            // это комментарий к упражнению
            const exercise = program.exercises.find(ex => ex.id === exerciseId);
            if (exercise && exercise.media) {
                media = [...exercise.media];
            }
        }
    }
    const programsCollection = getUserProgramsCollection();
    const programDocPath = programsCollection?.path && program?.id
        ? `${programsCollection.path}/${program.id}`
        : '';
    const commentMediaTarget = programDocPath
        ? exerciseId === program.id
            ? {
                type: 'program-training-media',
                docPath: programDocPath
            }
            : {
                type: 'program-exercise-media',
                docPath: programDocPath,
                exerciseId
            }
        : null;
    const addedCommentPendingUrls = new Set();
    const removedCommentMediaUrls = new Set();
    let commentMediaUploadsInFlight = 0;
    let syncCommentSaveButton = () => {};
    const removeCommentMedia = async (targetFile, targetIndex = -1) => {
        const index = media.indexOf(targetFile) !== -1
            ? media.indexOf(targetFile)
            : targetIndex;
        if (index < 0 || index >= media.length) return;

        const [removed] = media.splice(index, 1);
        const removedUrl = String(removed?.url || '').trim();
        if (removedUrl) removedCommentMediaUrls.add(removedUrl);
        syncCommentMediaContainer();
    };



    // Скрытое file-input поле
    const fileInput = createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';

   // Кнопка "Медиа" с SVG вместо текста 📎
   const addMediaBtn = createElement('button', 'btn btn-secondary');
   attachModalButtonPressEffect(addMediaBtn, 'neutral');
   addMediaBtn.innerHTML = `

       <svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56"><title>Camera-on-rectangle SVG Icon</title><path fill="currentColor" d="M6.155 41.944h3.763V47c0 4.038 2.078 6.076 6.155 6.076h33.772C53.922 53.076 56 51.038 56 47V26.479c0-4.038-2.078-6.077-6.155-6.077H45.26c-1.53 0-2-.294-2.882-1.293l-.313-.334v-4.312c0-4.038-2.059-6.076-6.135-6.076H6.155C2.058 8.387 0 10.425 0 14.463v21.424c0 4.038 2.058 6.057 6.155 6.057m.058-3.156c-1.96 0-3.057-1.039-3.057-3.077V14.64c0-2.039 1.097-3.097 3.057-3.097H35.87c1.94 0 3.038 1.058 3.038 3.097v1.372c-.568-.216-1.235-.314-2.098-.314h-7.82c-2.019 0-3.019.588-3.999 1.666l-1.587 1.745c-.863.98-1.353 1.293-2.882 1.293h-4.45c-4.076 0-6.154 2.039-6.154 6.077v12.309Zm9.919 11.133c-1.94 0-3.058-1.058-3.058-3.096v-20.19c0-2.019 1.117-3.077 3.058-3.077h5.174c1.764 0 2.725-.333 3.685-1.43l1.549-1.706c1.117-1.255 1.685-1.568 3.43-1.568h5.86c1.726 0 2.294.314 3.43 1.568l1.53 1.705c.98 1.098 1.92 1.431 3.685 1.431h5.312c1.94 0 3.057 1.058 3.057 3.077v20.19c0 2.038-1.117 3.096-3.057 3.096Zm16.837-3.136c5.92 0 10.682-4.743 10.682-10.721c0-5.96-4.743-10.703-10.682-10.703a10.654 10.654 0 0 0-10.702 10.702c0 5.979 4.763 10.722 10.702 10.722m14.073-15.504c1.333 0 2.43-1.078 2.43-2.411a2.43 2.43 0 1 0-4.86 0c0 1.333 1.097 2.41 2.43 2.41M32.97 43.806a7.734 7.734 0 0 1-7.742-7.742c0-4.293 3.469-7.723 7.742-7.723a7.7 7.7 0 0 1 7.722 7.722a7.704 7.704 0 0 1-7.722 7.743"/></svg>
    <span class="add-media-text">Добавить медиа</span>
   `;
   addMediaBtn.addEventListener('click', async (event) => {
     const [file] = await openImageMediaPicker({
       anchorElement: event.currentTarget,
       title: 'Добавить фото',
       subtitle: 'Сделайте снимок или выберите изображение из галереи.'
     });
     await handleCommentMediaFile(file);
   });
   addMediaBtn.querySelector('.add-media-text')?.replaceChildren(document.createTextNode('Добавить фото'));


    // Обработка выбора файла
   mediaContainer.__afterRender = () => {
     mediaContainer.prepend(addMediaBtn);
   };
   const syncCommentMediaContainer = () => {
     renderMediaPreview(mediaContainer, media, {
       canDelete: true,
       deleteMessage: 'Удалить фото?',
       onDelete: removeCommentMedia
     });
   };
   syncCommentMediaContainer();
const handleCommentMediaFile = async (file) => {
  if (!file) return;
  if (!isSupportedUploadImageFile(file)) {
    showToast('В комментарии можно добавлять только фото');
    fileInput.value = '';
    return;
  }

  // === Создаём временную рамку загрузки ===
  const uploadPlaceholder = createMediaUploadPlaceholder('comment-media-upload-placeholder');
  mediaContainer.append(uploadPlaceholder);
  commentMediaUploadsInFlight += 1;
  syncCommentSaveButton();

  try {
    const url = await uploadUserMediaFileOrQueueWithProgress(file, 'training-media');
    media.push({ url, type: 'photo' });
    if (isPendingMediaUrl(url)) addedCommentPendingUrls.add(url);
    syncCommentMediaContainer();

    // === Показываем уведомление ===
    showToast(
      url.startsWith('local-media://')
        ? 'Фото сохранено на устройстве и будет загружено, когда появится интернет.'
        : 'Фото загружено'
    );

    // === Убираем временную рамку после успешной загрузки ===
    uploadPlaceholder.remove();
  } catch (err) {
    console.error('❌ Ошибка загрузки:', err);
    showToast('Не удалось сохранить фото', 'error');
    uploadPlaceholder.remove();
  } finally {
    commentMediaUploadsInFlight = Math.max(0, commentMediaUploadsInFlight - 1);
    syncCommentSaveButton();
  }
};
fileInput.addEventListener('change', async (e) => {
  await handleCommentMediaFile(e.target.files?.[0]);
  fileInput.value = '';
});






// ✅ Только кнопка "Сохранить"
const controls = createElement('div', 'modal-controls');
const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
const saveBtn = createElement('button', 'btn btn-primary', 'Сохранить');
attachModalButtonPressEffects({
    neutral: cancelBtn,
    primary: saveBtn
});
syncCommentSaveButton = () => {
    saveBtn.disabled = commentMediaUploadsInFlight > 0;
    saveBtn.classList.toggle('disabled', saveBtn.disabled);
};
syncCommentSaveButton();
controls.append(cancelBtn, saveBtn);

// ✅ Закрытие модалки по клику на фон (overlay)
let commentModalSaved = false;
const closeCommentModal = async () => {
    if (!commentModalSaved) {
        await purgePendingMediaUrls(Array.from(addedCommentPendingUrls));
    }
    overlay.remove();
};
overlay.addEventListener('click', () => {
    void closeCommentModal();
});

// ❗ Чтобы клик по модалке не закрывал её
modal.addEventListener('click', (e) => e.stopPropagation());
cancelBtn.addEventListener('click', () => {
    void closeCommentModal();
});

// ✅ Сохранение данных
saveBtn.addEventListener('click', () => {
    if (saveBtn.disabled || commentMediaUploadsInFlight > 0) return;
    commentModalSaved = true;
    const normalizedComment = textarea.value.replace(/\r\n?/g, '\n');
    const saveResult = onSave(normalizedComment.trim() ? normalizedComment : '', media);
    void Promise.resolve(saveResult)
        .then(() => Promise.allSettled(
            Array.from(removedCommentMediaUrls)
                .filter((url) => !media.some((item) => item?.url === url))
                .map((url) => releaseTrainingMediaReference(url, {
                    target: commentMediaTarget
                }))
        ))
        .catch((error) => {
            console.warn('[comment-media] cleanup removed media failed:', error);
        });
    overlay.remove();
});
    modal.append(title, textarea, mediaContainer, fileInput, controls);
    overlay.append(modal);
    presentKeyboardDockedModal(overlay, modal);
}


// -----------------------------------------------------------------------------
// Новые загрузки медиа: Firebase Storage (users/{uid}/...).
// Старые записи с URL Cloudinary продолжают открываться по сохранённой ссылке.
// -----------------------------------------------------------------------------
const MEDIA_UPLOAD_MAX_IMAGE_EDGE = 2048;
const MEDIA_UPLOAD_IMAGE_QUALITY = 0.82;
const MEDIA_UPLOAD_REENCODE_BYTES_THRESHOLD = 1_400_000;
const MEDIA_UPLOAD_SKIP_IMAGE_TYPES = new Set(['image/gif', 'image/svg+xml']);
const MEDIA_UPLOAD_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i;

function isSupportedUploadImageFile(file) {
    if (!file) return false;
    const mimeType = String(file.type || '').trim().toLowerCase();
    if (mimeType.startsWith('image/')) return true;
    if (mimeType) return false;

    const fileName = String(file.name || '').trim();
    return !fileName || MEDIA_UPLOAD_IMAGE_EXTENSIONS.test(fileName);
}

function isCompressibleUploadImage(file) {
    if (!file) return false;
    const mimeType = String(file.type || '').trim().toLowerCase();
    return mimeType.startsWith('image/') && !MEDIA_UPLOAD_SKIP_IMAGE_TYPES.has(mimeType);
}

function replaceFileExtension(filename, nextExtension) {
    const safeName = String(filename || '').trim() || 'image';
    const baseName = safeName.replace(/\.[^.]+$/, '') || 'image';
    const normalizedExtension = String(nextExtension || 'jpg').replace(/^\.+/, '').trim() || 'jpg';
    return `${baseName}.${normalizedExtension}`;
}

function loadImageElementFromFile(file) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();

        const cleanup = () => {
            try {
                URL.revokeObjectURL(objectUrl);
            } catch (_) {}
        };

        image.onload = () => {
            cleanup();
            resolve(image);
        };

        image.onerror = () => {
            cleanup();
            reject(new Error('image_load_failed'));
        };

        image.src = objectUrl;
    });
}

function canvasToJpegBlob(canvas, quality) {
    return new Promise((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', quality);
    });
}

async function compressImageFileForUpload(file) {
    if (!isCompressibleUploadImage(file)) return file;

    const mimeType = String(file.type || '').trim().toLowerCase();
    const originalSize = Number(file.size || 0);
    const forceReencode = /image\/hei(c|f)/i.test(mimeType);
    const image = await loadImageElementFromFile(file).catch(() => null);
    if (!image) return file;

    const sourceWidth = Number(image.naturalWidth || image.width || 0);
    const sourceHeight = Number(image.naturalHeight || image.height || 0);
    if (!sourceWidth || !sourceHeight) return file;

    const largestSide = Math.max(sourceWidth, sourceHeight);
    const shouldResize = largestSide > MEDIA_UPLOAD_MAX_IMAGE_EDGE;
    const shouldReencode = forceReencode || shouldResize || originalSize >= MEDIA_UPLOAD_REENCODE_BYTES_THRESHOLD;
    if (!shouldReencode) return file;

    const scale = shouldResize ? (MEDIA_UPLOAD_MAX_IMAGE_EDGE / largestSide) : 1;
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return file;

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(image, 0, 0, targetWidth, targetHeight);

    const compressedBlob = await canvasToJpegBlob(canvas, MEDIA_UPLOAD_IMAGE_QUALITY);
    if (!compressedBlob) return file;

    const shouldUseCompressed =
        forceReencode
        || shouldResize
        || originalSize === 0
        || compressedBlob.size < (originalSize * 0.97);

    if (!shouldUseCompressed) return file;

    return new File(
        [compressedBlob],
        replaceFileExtension(file.name || 'image.jpg', 'jpg'),
        {
            type: 'image/jpeg',
            lastModified: Date.now()
        }
    );
}

async function prepareUserMediaFileForUpload(file) {
    if (!file) throw new Error('media_file_missing');
    if (!isCompressibleUploadImage(file)) return file;

    try {
        return await compressImageFileForUpload(file);
    } catch (error) {
        console.warn('[media-upload] image compression skipped:', error);
        return file;
    }
}

const offlineMediaSourceBindings = new WeakMap();
const offlineMediaCacheInFlight = new Set();
const offlineMediaDisplayUrlMemoryCache = new Map();
const PROGRAM_DETAILS_DETACHED_MEDIA_LIMIT = 220;
const programDetailsDetachedMediaNodes = new Map();
let isProgramDetailsMediaPreserveRender = false;
const REPORTS_DETACHED_MEDIA_LIMIT = 120;
const reportsDetachedMediaNodes = new Map();
const JOURNAL_RECORD_DETACHED_MEDIA_LIMIT = 220;
const journalRecordDetachedMediaNodes = new Map();

function normalizeRemoteMediaCacheUrl(url) {
    const normalized = sanitizeMediaUrl(url, { allowPending: false });
    if (!/^https?:\/\//i.test(normalized)) return '';
    return normalized;
}

function scheduleRemoteMediaCache(url, reason = 'view') {
    const normalized = normalizeRemoteMediaCacheUrl(url);
    if (!normalized || getAppNetworkStatus().online === false) return;
    if (offlineMediaCacheInFlight.has(normalized)) return;

    offlineMediaCacheInFlight.add(normalized);
    void cacheRemoteMediaUrl(normalized, {
        warmObjectUrl: true,
        ownerUid: getCurrentAuthUid(),
        cycleId: state.selectedCycleId
    })
        .catch((error) => {
            console.warn(`[media-cache] background ${reason} cache failed:`, normalized, error);
        })
        .finally(() => {
            offlineMediaCacheInFlight.delete(normalized);
        });
}

export async function resolveOfflineMediaDisplayUrl(url) {
    const normalized = sanitizeMediaUrl(url);
    if (!normalized) return '';
    if (/^(blob:|data:)/i.test(normalized)) return normalized;

    if (isPendingMediaUrl(normalized)) {
        try {
            const pendingObjectUrl = await getPendingMediaObjectUrl(normalized);
            if (pendingObjectUrl) return pendingObjectUrl;
            const resolvedUrl = getPendingMediaResolvedUrlSync(normalized)
                || String((await getPendingMediaRecord(normalized))?.remoteUrl || '').trim();
            if (resolvedUrl) {
                return await getCachedMediaObjectUrl(resolvedUrl) || resolvedUrl;
            }
            return normalized;
        } catch (error) {
            console.warn('[pending-media-queue] resolve display url failed:', error);
            return normalized;
        }
    }

    try {
        const cachedUrl = await getCachedMediaObjectUrl(normalized);
        if (cachedUrl) return cachedUrl;
        scheduleRemoteMediaCache(normalized, 'display');
        return normalized;
    } catch (error) {
        console.warn('[media-cache] resolve display url failed:', error);
        scheduleRemoteMediaCache(normalized, 'display-after-error');
        return normalized;
    }
}

function getSynchronousOfflineMediaDisplayUrl(url) {
    const normalized = sanitizeMediaUrl(url);
    if (!normalized) return '';
    if (/^(blob:|data:)/i.test(normalized)) return normalized;
    if (isPendingMediaUrl(normalized)) {
        const pendingObjectUrl = getPendingMediaObjectUrlSync(normalized);
        if (pendingObjectUrl) return pendingObjectUrl;
        const resolvedUrl = getPendingMediaResolvedUrlSync(normalized);
        return resolvedUrl
            ? getCachedMediaObjectUrlSync(resolvedUrl) || resolvedUrl
            : '';
    }
    const decoded = offlineMediaDecodedImageCache.get(normalizeRemoteMediaCacheUrl(normalized));
    if (decoded?.sourceUrl) return decoded.sourceUrl;
    return getCachedMediaObjectUrlSync(normalized) || offlineMediaDisplayUrlMemoryCache.get(normalized) || '';
}

function forgetOfflineMediaDisplayUrl(url, sourceUrl = '') {
    const normalized = normalizeRemoteMediaCacheUrl(url);
    if (!normalized) return;

    offlineMediaDisplayUrlMemoryCache.delete(normalized);

    const source = String(sourceUrl || '').trim();
    const decoded = offlineMediaDecodedImageCache.get(normalized);
    if (!source || decoded?.sourceUrl === source) {
        offlineMediaDecodedImageCache.delete(normalized);
    }
}

export function applyOfflineMediaSource(element, url, type = 'photo') {
    if (!element) return;
    const normalized = sanitizeMediaUrl(url);
    if (!normalized) return;
    element.dataset.offlineMediaUrl = normalized;
    element.dataset.offlineMediaType = type || 'photo';
    if (isPendingMediaUrl(normalized)) {
        window.setTimeout(() => {
            void syncPendingMediaRetryUiForElement(element, normalized);
        }, 0);
    }

    const token = {};
    offlineMediaSourceBindings.set(element, token);
    let remoteFallbackTried = false;

    const rememberLoadedImage = () => {
        if (!(element instanceof HTMLImageElement)) return;
        const loadedSource = String(element.currentSrc || element.src || '').trim();
        if (!loadedSource) return;
        rememberDecodedOfflineMediaImage(normalized, loadedSource, element);
    };

    const handleImageError = () => {
        if (offlineMediaSourceBindings.get(element) !== token) return;
        const failedSource = String(element.currentSrc || element.src || '').trim();
        forgetOfflineMediaDisplayUrl(normalized, failedSource);

        if (!remoteFallbackTried && /^https?:\/\//i.test(normalized) && failedSource !== normalized) {
            remoteFallbackTried = true;
            scheduleRemoteMediaCache(normalized, 'image-error-fallback');
            window.setTimeout(() => {
                if (offlineMediaSourceBindings.get(element) !== token) return;
                assignSource(normalized);
            }, 0);
        }
    };

    const assignSource = (sourceUrl) => {
        const safeSourceUrl = sanitizeMediaUrl(sourceUrl, { allowPending: false });
        if (offlineMediaSourceBindings.get(element) !== token || !safeSourceUrl) return;
        offlineMediaDisplayUrlMemoryCache.set(normalized, safeSourceUrl);
        if (element.src !== safeSourceUrl) {
            if (element instanceof HTMLImageElement) {
                element.decoding = 'async';
                element.removeEventListener('load', rememberLoadedImage);
                element.removeEventListener('error', handleImageError);
                element.addEventListener('load', rememberLoadedImage, { once: true });
                element.addEventListener('error', handleImageError, { once: true });
            }
            element.src = safeSourceUrl;
            if (type === 'video' && typeof element.load === 'function') {
                element.load();
            }
        } else if (element instanceof HTMLImageElement && element.complete) {
            rememberLoadedImage();
        }
    };

    const synchronousSource = getSynchronousOfflineMediaDisplayUrl(normalized);
    if (synchronousSource) {
        assignSource(synchronousSource);
    }

    void resolveOfflineMediaDisplayUrl(normalized).then(assignSource).catch(() => {});
}

const pendingMediaRetryUiTimers = new Map();

function removePendingMediaRetryUi(host, pendingUrl = '') {
    if (!(host instanceof HTMLElement)) return;
    const currentUrl = String(host.dataset.pendingMediaRetryUrl || '').trim();
    if (pendingUrl && currentUrl && currentUrl !== pendingUrl) return;
    host.querySelector(':scope > .pending-media-retry-btn')?.remove();
    host.classList.remove('pending-media-retry-host');
    delete host.dataset.pendingMediaRetryUrl;
}

function ensurePendingMediaRetryButton(host, pendingUrl) {
    if (!(host instanceof HTMLElement)) return null;
    host.classList.add('pending-media-retry-host');
    host.dataset.pendingMediaRetryUrl = pendingUrl;

    let button = host.querySelector(':scope > .pending-media-retry-btn');
    if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'pending-media-retry-btn';
        button.setAttribute('aria-label', 'Повторить загрузку фото');
        button.innerHTML = `
            <svg class="pending-media-retry-btn__icon" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M12 4a8 8 0 0 1 7.45 5.08l-1.86.74A6 6 0 0 0 6.3 8H9v2H3V4h2v2.35A7.96 7.96 0 0 1 12 4m9 10v6h-2v-2.35A7.96 7.96 0 0 1 12 20a8 8 0 0 1-7.45-5.08l1.86-.74A6 6 0 0 0 17.7 16H15v-2z"/>
            </svg>
            <span class="media-upload-loader pending-media-retry-btn__loader" aria-hidden="true"></span>
        `;
        button.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            const url = String(host.dataset.pendingMediaRetryUrl || '').trim();
            if (!url || button.classList.contains('is-uploading')) return;
            button.classList.add('is-uploading');
            try {
                await retryPendingMediaUploadByUrl(url);
            } finally {
                schedulePendingMediaRetryUiRefresh(url);
            }
        });
        host.appendChild(button);
    }
    return button;
}

function getPendingMediaRetryHost(element) {
    const parent = element?.parentElement;
    if (!(parent instanceof HTMLElement)) return null;
    if (
        parent.classList.contains('pending-media-retry-element-host')
        || parent.matches('button, .media-item, .photo-preview-item, .exercise-title-photo')
    ) {
        return parent;
    }

    const wrapper = document.createElement('span');
    wrapper.className = 'pending-media-retry-element-host';
    parent.insertBefore(wrapper, element);
    wrapper.appendChild(element);
    return wrapper;
}

async function syncPendingMediaRetryUiForElement(element, pendingUrl) {
    if (!(element instanceof HTMLElement) || !element.isConnected) return;
    const host = getPendingMediaRetryHost(element);
    if (!(host instanceof HTMLElement)) return;

    const record = await getPendingMediaRecord(pendingUrl).catch(() => null);
    if (!record) {
        removePendingMediaRetryUi(host, pendingUrl);
        return;
    }

    const isUploading = record.status === 'uploading';
    const hasError = Boolean(String(record.lastError || '').trim());
    if (!isUploading && !hasError) {
        removePendingMediaRetryUi(host, pendingUrl);
        return;
    }

    const button = ensurePendingMediaRetryButton(host, pendingUrl);
    button?.classList.toggle('is-uploading', isUploading);
    if (button) {
        button.disabled = isUploading;
        button.setAttribute(
            'aria-label',
            isUploading ? 'Фото загружается' : 'Повторить загрузку фото'
        );
    }
}

function refreshPendingMediaRetryUi(pendingUrl) {
    const normalized = String(pendingUrl || '').trim();
    if (!normalized) return;
    document.querySelectorAll('[data-offline-media-url]').forEach((element) => {
        if (String(element.dataset.offlineMediaUrl || '').trim() !== normalized) return;
        void syncPendingMediaRetryUiForElement(element, normalized);
    });
}

function schedulePendingMediaRetryUiRefresh(pendingUrl, delayMs = 20) {
    const normalized = String(pendingUrl || '').trim();
    if (!normalized) return;
    const currentTimer = pendingMediaRetryUiTimers.get(normalized);
    if (currentTimer) window.clearTimeout(currentTimer);
    const timer = window.setTimeout(() => {
        pendingMediaRetryUiTimers.delete(normalized);
        refreshPendingMediaRetryUi(normalized);
    }, Math.max(0, Number(delayMs) || 0));
    pendingMediaRetryUiTimers.set(normalized, timer);
}

export function applyOfflineMediaBackground(element, url) {
    if (!element) return;
    const normalized = sanitizeMediaUrl(url);
    if (!normalized) return;

    const token = {};
    offlineMediaSourceBindings.set(element, token);

    const assignBackground = (sourceUrl) => {
        const safeBackground = toCssUrl(sourceUrl);
        if (offlineMediaSourceBindings.get(element) !== token || !safeBackground) return;
        const safeSourceUrl = sanitizeMediaUrl(sourceUrl, { allowPending: false });
        offlineMediaDisplayUrlMemoryCache.set(normalized, safeSourceUrl);
        element.style.backgroundImage = safeBackground;
    };

    const synchronousSource = getSynchronousOfflineMediaDisplayUrl(normalized);
    if (synchronousSource) {
        assignBackground(synchronousSource);
    }

    void resolveOfflineMediaDisplayUrl(normalized).then(assignBackground).catch(() => {});
}

function getReportsMediaPreserveKey(element) {
    if (!(element instanceof HTMLElement)) return '';
    const url = String(element.dataset.offlineMediaUrl || '').trim();
    if (!url) return '';

    const reportScope = element.closest('.reports-details-page')
        ? 'details'
        : element.closest('.reports-page')
            ? 'list'
            : '';
    if (!reportScope) return '';

    return [
        'reports',
        reportScope,
        String(element.dataset.reportMediaKey || ''),
        element.tagName,
        String(element.dataset.offlineMediaType || ''),
        url,
        String(element.className || '')
    ].join('|');
}

function collectReportsMediaNodesForPreserve() {
    const root = document.getElementById('root');
    const mediaMap = new Map();
    if (!root) return mediaMap;

    root.querySelectorAll('.reports-page img[data-offline-media-url], .reports-page video[data-offline-media-url], .reports-details-page img[data-offline-media-url], .reports-details-page video[data-offline-media-url]').forEach((element) => {
        const key = getReportsMediaPreserveKey(element);
        if (!key) return;
        const list = mediaMap.get(key) || [];
        list.push(element);
        mediaMap.set(key, list);
    });

    return mediaMap;
}

function rememberReportsDetachedMediaNodes(mediaMap) {
    if (!(mediaMap instanceof Map) || mediaMap.size === 0) return;

    mediaMap.forEach((list, key) => {
        if (!Array.isArray(list) || !key) return;
        list.forEach((node) => {
            if (!(node instanceof HTMLElement) || node.isConnected) return;
            const stored = reportsDetachedMediaNodes.get(key) || [];
            stored.push(node);
            reportsDetachedMediaNodes.set(key, stored);
        });
    });

    while (reportsDetachedMediaNodes.size > REPORTS_DETACHED_MEDIA_LIMIT) {
        const firstKey = reportsDetachedMediaNodes.keys().next().value;
        if (!firstKey) break;
        reportsDetachedMediaNodes.delete(firstKey);
    }
}

function takeReportsPreservedMediaNode(key) {
    const detachedList = key ? reportsDetachedMediaNodes.get(key) : null;
    if (Array.isArray(detachedList) && detachedList.length) {
        const node = detachedList.shift();
        if (detachedList.length === 0) {
            reportsDetachedMediaNodes.delete(key);
        }
        return node;
    }
    return null;
}

function restoreReportsMediaNodes() {
    const root = document.getElementById('root');
    if (!root) return;

    root.querySelectorAll('.reports-page img[data-offline-media-url], .reports-page video[data-offline-media-url], .reports-details-page img[data-offline-media-url], .reports-details-page video[data-offline-media-url]').forEach((element) => {
        const key = getReportsMediaPreserveKey(element);
        const preserved = takeReportsPreservedMediaNode(key);
        if (!preserved || preserved === element || preserved.tagName !== element.tagName) return;

        preserved.className = element.className;
        preserved.style.cssText = element.style.cssText;
        preserved.dataset.offlineMediaUrl = element.dataset.offlineMediaUrl || '';
        preserved.dataset.offlineMediaType = element.dataset.offlineMediaType || '';
        preserved.dataset.reportMediaKey = element.dataset.reportMediaKey || '';
        if (element instanceof HTMLImageElement && preserved instanceof HTMLImageElement) {
            preserved.alt = element.alt || preserved.alt || '';
        }
        element.replaceWith(preserved);
    });
}

function getJournalRecordMediaPreserveKey(element) {
    if (!(element instanceof HTMLElement)) return '';
    const url = String(element.dataset.offlineMediaUrl || '').trim();
    if (!url) return '';
    if (!element.closest('.journal-record-details')) return '';

    const recordId = element.closest('.journal-record-details')?.dataset?.journalRecordId || state.selectedJournalRecord || '';

    return [
        'journal-record',
        String(recordId),
        String(element.dataset.journalMediaKey || ''),
        element.tagName,
        String(element.dataset.offlineMediaType || ''),
        url,
        String(element.className || '')
    ].join('|');
}

function collectJournalRecordMediaNodesForPreserve() {
    const root = document.getElementById('root');
    const mediaMap = new Map();
    if (!root) return mediaMap;

    root.querySelectorAll('.journal-record-details img[data-offline-media-url], .journal-record-details video[data-offline-media-url]').forEach((element) => {
        const key = getJournalRecordMediaPreserveKey(element);
        if (!key) return;
        const list = mediaMap.get(key) || [];
        list.push(element);
        mediaMap.set(key, list);
    });

    return mediaMap;
}

function rememberJournalRecordDetachedMediaNodes(mediaMap) {
    if (!(mediaMap instanceof Map) || mediaMap.size === 0) return;

    mediaMap.forEach((list, key) => {
        if (!Array.isArray(list) || !key) return;
        list.forEach((node) => {
            if (!(node instanceof HTMLElement) || node.isConnected) return;
            const stored = journalRecordDetachedMediaNodes.get(key) || [];
            stored.push(node);
            journalRecordDetachedMediaNodes.set(key, stored);
        });
    });

    while (journalRecordDetachedMediaNodes.size > JOURNAL_RECORD_DETACHED_MEDIA_LIMIT) {
        const firstKey = journalRecordDetachedMediaNodes.keys().next().value;
        if (!firstKey) break;
        journalRecordDetachedMediaNodes.delete(firstKey);
    }
}

function takeJournalRecordPreservedMediaNode(key) {
    const detachedList = key ? journalRecordDetachedMediaNodes.get(key) : null;
    if (Array.isArray(detachedList) && detachedList.length) {
        const node = detachedList.shift();
        if (detachedList.length === 0) {
            journalRecordDetachedMediaNodes.delete(key);
        }
        return node;
    }
    return null;
}

function restoreJournalRecordMediaNodes() {
    const root = document.getElementById('root');
    if (!root) return;

    root.querySelectorAll('.journal-record-details img[data-offline-media-url], .journal-record-details video[data-offline-media-url]').forEach((element) => {
        const key = getJournalRecordMediaPreserveKey(element);
        const preserved = takeJournalRecordPreservedMediaNode(key);
        if (!preserved || preserved === element || preserved.tagName !== element.tagName) return;

        preserved.className = element.className;
        preserved.style.cssText = element.style.cssText;
        preserved.dataset.offlineMediaUrl = element.dataset.offlineMediaUrl || '';
        preserved.dataset.offlineMediaType = element.dataset.offlineMediaType || '';
        preserved.dataset.journalMediaKey = element.dataset.journalMediaKey || '';
        if (element instanceof HTMLImageElement && preserved instanceof HTMLImageElement) {
            preserved.alt = element.alt || preserved.alt || '';
        }
        element.replaceWith(preserved);
    });
}

function isExclusiveSessionWriteBlocked() {
    try {
        return Boolean(window.__TRAINING_DIARY_WRITE_GUARD__?.()?.blocked);
    } catch (_) {
        return false;
    }
}

function isRecoverableOfflineUploadError(error) {
    if (getAppNetworkStatus().online === false) return true;
    const code = String(error?.code || '').trim().toLowerCase();
    const message = String(error?.message || error || '').trim().toLowerCase();
    if (
        code.includes('unauthorized')
        || code.includes('unauthenticated')
        || code.includes('canceled')
        || code.includes('quota-exceeded')
    ) {
        return false;
    }
    return code.includes('network')
        || code.includes('unknown')
        || code.includes('unavailable')
        || code.includes('timeout')
        || code.includes('retry-limit-exceeded')
        || message.includes('network')
        || message.includes('failed to fetch')
        || message.includes('timeout')
        || message.includes('offline');
}

function normalizePendingMediaUrls(urls = []) {
    return Array.from(new Set(
        (Array.isArray(urls) ? urls : [])
            .map((url) => String(url || '').trim())
            .filter((url) => isPendingMediaUrl(url))
    ));
}

async function cacheUploadedMediaBestEffort(remoteUrl, blob, options = {}) {
    const normalizedRemoteUrl = String(remoteUrl || '').trim();
    const pendingUrl = String(options.pendingUrl || '').trim();
    if (!normalizedRemoteUrl || !(blob instanceof Blob) || blob.size <= 0) {
        if (pendingUrl) {
            await updatePendingMediaCacheState(pendingUrl, {
                status: 'skipped',
                error: 'local_cache_source_missing',
                completedAt: Date.now()
            });
        }
        return { ok: false, skipped: 'local-cache-source-missing' };
    }

    const attemptAt = Date.now();
    if (pendingUrl) {
        await updatePendingMediaCacheState(pendingUrl, {
            status: 'caching',
            error: '',
            attemptAt,
            completedAt: 0
        });
    }

    let result;
    let cacheError = null;
    try {
        result = await cacheMediaBlobForUrl(normalizedRemoteUrl, blob, {
            contentType: String(options.contentType || blob.type || 'application/octet-stream'),
            warmObjectUrl: options.warmObjectUrl !== false,
            ownerUid: options.ownerUid,
            cycleId: options.cycleId
        });
    } catch (error) {
        cacheError = error;
        result = { ok: false, error };
    }

    const ok = result?.ok === true;
    const errorText = ok
        ? ''
        : String(
            cacheError?.message
            || result?.error?.message
            || result?.skipped
            || 'local_media_cache_failed'
        ).trim();
    if (pendingUrl) {
        await updatePendingMediaCacheState(pendingUrl, {
            status: ok ? 'cached' : 'failed',
            error: errorText,
            attemptAt,
            completedAt: Date.now()
        });
    }
    if (!ok) {
        console.warn('[media-cache] cloud media saved without local cache:', cacheError || result);
    }
    return { ...result, ok, error: errorText };
}

function scheduleUploadedMediaCache(remoteUrl, blob, options = {}) {
    void cacheUploadedMediaBestEffort(remoteUrl, blob, options).catch((error) => {
        console.warn('[media-cache] best-effort cache task failed:', error);
    });
}

async function attachPendingMediaTargetsByUrls(urls = [], target) {
    const pendingUrls = normalizePendingMediaUrls(urls);
    if (!pendingUrls.length || !target) return;
    let dependency = target.dependency || null;
    for (const delayMs of [0, 10, 25, 50]) {
        if (dependency) break;
        if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        dependency = await getDurableMutationDependencyForPath(target.docPath, {
            ownerUid: getCurrentAuthUid()
        });
    }
    const targetWithDependency = {
        ...target,
        dependency: dependency || null
    };

    await Promise.allSettled(
        pendingUrls.map((pendingUrl) => attachPendingMediaTarget(pendingUrl, targetWithDependency))
    );
}

async function purgePendingMediaUrls(urls = [], options = {}) {
    const pendingUrls = normalizePendingMediaUrls(urls);
    if (!pendingUrls.length) return;

    await Promise.allSettled(
        pendingUrls.map(async (pendingUrl) => {
            if (options.target) {
                await removePendingMediaTarget(pendingUrl, options.target);
            }
            const record = await getPendingMediaRecord(pendingUrl);
            if (!record) return;
            const activeTargets = (Array.isArray(record.targets) ? record.targets : [])
                .filter((target) => !['applied', 'cancelled'].includes(target.status));
            if (activeTargets.length === 0) {
                if (record.remoteUrl) {
                    await completePendingMediaUpload(pendingUrl);
                } else {
                    await deletePendingMediaUpload(pendingUrl);
                }
            }
        })
    );
}

export async function bindPendingMediaUrlsToTarget(urls = [], target) {
    await attachPendingMediaTargetsByUrls(urls, target);
}

export async function discardPendingMediaDraftUrls(urls = [], options = {}) {
    await purgePendingMediaUrls(urls, options);
}

export function discardPendingMediaTargetsForDocument(docPath, options = {}) {
    return removePendingMediaTargetsForDocumentPath(docPath, {
        ownerUid: options.ownerUid || getCurrentAuthUid(),
        prefix: options.prefix === true
    });
}

export async function uploadUserMediaFileWithProgress(file, folder = 'uploads', onProgress) {
    const uid = getCurrentAuthUid();
    if (!uid) throw new Error('Нужна авторизация для загрузки файла');
    if (!isSessionWriteSyncAllowed(uid)) {
        throw new Error('media_upload_session_unverified');
    }

    if (isOfflineModeActive()) throw new Error('offline_media_upload_not_supported');
    const preparedFile = await prepareUserMediaFileForUpload(file);
    const safeFolder = String(folder || 'uploads').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'uploads';
    const rawName = preparedFile.name || file.name || 'file';
    const safeName = rawName.replace(/[^\w.\-+()]/g, '_').slice(0, 180);
    const fullPath = `users/${uid}/${safeFolder}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, fullPath);
    const cycleId = folder === 'support' ? '' : String(state.selectedCycleId || '').trim();
    const task = uploadBytesResumable(storageRef, preparedFile, {
        contentType: preparedFile.type || file.type || 'application/octet-stream',
        customMetadata: {
            uploaderUid: uid,
            ownerUid: uid,
            ...(cycleId ? { cycleId } : {})
        }
    });

    return new Promise((resolve, reject) => {
        task.on(
            'state_changed',
            (snapshot) => {
                if (typeof onProgress === 'function' && snapshot.totalBytes > 0) {
                    const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
                    onProgress(pct);
                }
            },
            (err) => reject(err),
            async () => {
                try {
                    const url = await getDownloadURL(task.snapshot.ref);
                    scheduleUploadedMediaCache(url, preparedFile, {
                        contentType: preparedFile.type || file.type || 'application/octet-stream',
                        warmObjectUrl: true,
                        ownerUid: uid,
                        cycleId
                    });
                    if (typeof onProgress === 'function') onProgress(100);
                    resolve(url);
                } catch (e) {
                    reject(e);
                }
            }
        );
    });
}

/** Удаление файла из Firebase Storage по HTTPS download URL (наш bucket). Облако Cloudinary / чужие URL пропускаются. */
async function uploadPreparedUserMediaFileToStorage(preparedFile, originalFile, folder = 'uploads', onProgress, options = {}) {
    const uid = getCurrentAuthUid();
    if (!uid) throw new Error('media_upload_auth_required');
    if (!isSessionWriteSyncAllowed(uid)) {
        throw new Error('media_upload_session_unverified');
    }
    const linkedClientUid = folder !== 'support'
        && state.currentMode === 'personal'
        && selectedCycleUsesClientCanonical()
        ? getActiveLinkedClientUid()
        : '';
    const storageOwnerUid = String(options.storageOwnerUid || linkedClientUid || uid).trim();
    const storageCycleId = folder === 'support'
        ? ''
        : String(options.storageCycleId || state.selectedCycleId || '').trim();

    const safeFolder = String(folder || 'uploads').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'uploads';
    const rawName = preparedFile.name || originalFile?.name || 'file';
    const safeName = rawName.replace(/[^\w.\-+()]/g, '_').slice(0, 180);
    const stableObjectId = String(options.objectId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 96);
    const fullPath = stableObjectId
        ? `users/${storageOwnerUid}/${safeFolder}/pending_${stableObjectId}_${safeName}`
        : `users/${storageOwnerUid}/${safeFolder}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, fullPath);
    const task = uploadBytesResumable(storageRef, preparedFile, {
        contentType: preparedFile.type || originalFile?.type || 'application/octet-stream',
        customMetadata: {
            uploaderUid: uid,
            ownerUid: storageOwnerUid,
            ...(storageCycleId ? { cycleId: storageCycleId } : {})
        }
    });

    return new Promise((resolve, reject) => {
        const resolveUploadedObject = async (uploadedRef) => {
            const url = await getDownloadURL(uploadedRef);
            if (options.cacheLocally !== false) {
                scheduleUploadedMediaCache(url, preparedFile, {
                    contentType: preparedFile.type || originalFile?.type || 'application/octet-stream',
                    warmObjectUrl: true,
                    ownerUid: storageOwnerUid,
                    cycleId: storageCycleId
                });
            }
            if (typeof onProgress === 'function') onProgress(100);
            resolve(url);
        };

        task.on(
            'state_changed',
            (snapshot) => {
                if (typeof onProgress === 'function' && snapshot.totalBytes > 0) {
                    const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
                    onProgress(pct);
                }
            },
            async (error) => {
                if (stableObjectId) {
                    try {
                        await resolveUploadedObject(storageRef);
                        return;
                    } catch (_) {
                        // The object was not committed; the durable media queue will retry create.
                    }
                }
                reject(error);
            },
            async () => {
                try {
                    await resolveUploadedObject(task.snapshot.ref);
                } catch (error) {
                    reject(error);
                }
            }
        );
    });
}

async function queueOfflineUserMediaFile(file, preparedFile, folder = 'uploads', onProgress) {
    const uid = getCurrentAuthUid();
    if (!uid) throw new Error('media_upload_auth_required');
    const linkedClientUid = folder !== 'support'
        && state.currentMode === 'personal'
        && selectedCycleUsesClientCanonical()
        ? getActiveLinkedClientUid()
        : '';

    const queued = await queuePendingMediaFile(preparedFile, {
        ownerUid: uid,
        storageOwnerUid: linkedClientUid || uid,
        storageCycleId: folder === 'support' ? '' : String(state.selectedCycleId || '').trim(),
        folder
    });

    if (typeof onProgress === 'function') onProgress(100);
    return queued.pendingUrl;
}

export async function uploadUserMediaFileOrQueueWithProgress(file, folder = 'uploads', onProgress) {
    const uid = getCurrentAuthUid();
    if (!uid) throw new Error('media_upload_auth_required');

    const preparedFile = await prepareUserMediaFileForUpload(file);

    if (isOnlineOnlyWorkMode() && (isOfflineModeActive() || !isSessionWriteSyncAllowed(uid))) {
        throw new Error(
            isOfflineModeActive()
                ? 'Нет интернета. В онлайн-режиме файл не был сохранён.'
                : 'Сессия ещё не подтверждена. Файл не был сохранён.'
        );
    }
    if (isOfflineModeActive() || !isSessionWriteSyncAllowed(uid)) {
        return queueOfflineUserMediaFile(file, preparedFile, folder, onProgress);
    }

    const uploadSessionContext = getSessionWriteRecordContext(uid);
    const journalId = createSyncJournalId('media', folder);
    const journalBase = {
        id: journalId,
        ownerUid: uid,
        queueKey: '',
        kind: 'media',
        title: getMediaSyncTitle(null, folder),
        detail: String(preparedFile.name || file?.name || '').trim()
    };
    void upsertSyncJournalEntry({
        ...journalBase,
        status: 'syncing',
        attempts: 1
    });
    activeDirectMediaUploads += 1;
    scheduleAppSyncDiagnosticsRefresh(0);

    try {
        const remoteUrl = await uploadPreparedUserMediaFileToStorage(
            preparedFile,
            file,
            folder,
            onProgress
        );
        const completionDisposition = evaluateSessionBoundRecord({
            ownerUid: uid,
            originDeviceHash: uploadSessionContext.originDeviceHash,
            sessionVersion: uploadSessionContext.sessionVersion
        });
        if (!completionDisposition.allowed) {
            if (isOnlineOnlyWorkMode()) {
                throw new Error('Сессия изменилась во время загрузки. Файл не был прикреплён.');
            }
            const pendingUrl = await queueOfflineUserMediaFile(
                file,
                preparedFile,
                folder,
                onProgress
            );
            await updatePendingMediaState(pendingUrl, {
                status: 'quarantined',
                remoteUrl,
                quarantineReason: completionDisposition.reason,
                quarantinedAt: Date.now()
            });
            void upsertSyncJournalEntry({
                ...journalBase,
                queueKey: pendingUrl,
                status: 'quarantined',
                attempts: 1,
                error: completionDisposition.reason
            });
            return pendingUrl;
        }
        void upsertSyncJournalEntry({
            ...journalBase,
            status: 'success',
            attempts: 1,
            error: ''
        });
        return remoteUrl;
    } catch (error) {
        const failureDisposition = evaluateSessionBoundRecord({
            ownerUid: uid,
            originDeviceHash: uploadSessionContext.originDeviceHash,
            sessionVersion: uploadSessionContext.sessionVersion
        });
        if (!failureDisposition.allowed) {
            if (isOnlineOnlyWorkMode()) {
                throw error;
            }
            const pendingUrl = await queueOfflineUserMediaFile(
                file,
                preparedFile,
                folder,
                onProgress
            );
            await updatePendingMediaState(pendingUrl, {
                status: 'quarantined',
                quarantineReason: failureDisposition.reason,
                quarantinedAt: Date.now(),
                lastError: String(error?.message || error || '').trim()
            });
            void upsertSyncJournalEntry({
                ...journalBase,
                queueKey: pendingUrl,
                status: 'quarantined',
                attempts: 1,
                error: failureDisposition.reason
            });
            return pendingUrl;
        }
        if (isRecoverableOfflineUploadError(error)) {
            if (isOnlineOnlyWorkMode()) {
                void upsertSyncJournalEntry({
                    ...journalBase,
                    status: 'error',
                    attempts: 1,
                    error: String(error?.message || error || 'media_upload_failed').trim()
                });
                throw error;
            }
            void upsertSyncJournalEntry({
                ...journalBase,
                status: 'queued',
                attempts: 1,
                error: ''
            });
            return queueOfflineUserMediaFile(file, preparedFile, folder, onProgress);
        }
        void upsertSyncJournalEntry({
            ...journalBase,
            status: 'error',
            attempts: 1,
            error: String(error?.message || error || 'media_upload_failed').trim()
        });
        throw error;
    } finally {
        activeDirectMediaUploads = Math.max(0, activeDirectMediaUploads - 1);
        scheduleAppSyncDiagnosticsRefresh(0);
    }
}

function replaceTrainingMediaPendingUrl(items = [], pendingUrl, remoteUrl) {
    let changed = false;
    const nextItems = (Array.isArray(items) ? items : []).map((item) => {
        if (!item || typeof item !== 'object') return item;
        if (getTrainingMediaItemUrl(item) !== pendingUrl) return item;
        changed = true;
        return { ...item, url: remoteUrl };
    });
    return { changed, nextItems };
}

function replaceExerciseMediaPendingUrl(exercises = [], exerciseId, pendingUrl, remoteUrl) {
    let changed = false;
    const nextExercises = JSON.parse(JSON.stringify(Array.isArray(exercises) ? exercises : []));

    nextExercises.forEach((exercise) => {
        if (String(exercise?.id || '').trim() !== String(exerciseId || '').trim()) return;
        const mediaItems = Array.isArray(exercise.media) ? exercise.media : [];
        exercise.media = mediaItems.map((item) => {
            if (!item || typeof item !== 'object') return item;
            if (getTrainingMediaItemUrl(item) !== pendingUrl) return item;
            changed = true;
            return { ...item, url: remoteUrl };
        });
    });

    return { changed, nextExercises };
}

function replaceExercisePhotoPendingUrl(exercises = [], exerciseId, pendingUrl, remoteUrl) {
    let changed = false;
    const nextExercises = JSON.parse(JSON.stringify(Array.isArray(exercises) ? exercises : []));

    nextExercises.forEach((exercise) => {
        if (String(exercise?.id || '').trim() !== String(exerciseId || '').trim()) return;
        const currentPhoto = normalizeExercisePhoto(exercise.photo || exercise.photoUrl);
        if (!currentPhoto || String(currentPhoto.url || '').trim() !== pendingUrl) return;

        changed = true;
        exercise.photo = {
            ...currentPhoto,
            url: remoteUrl,
            type: 'photo'
        };
        delete exercise.photoUrl;
    });

    return { changed, nextExercises };
}

function replaceMealPhotoPendingUrl(items = [], pendingUrl, remoteUrl) {
    let changed = false;
    const nextItems = (Array.isArray(items) ? items : []).map((item) => {
        if (!item || typeof item !== 'object') return item;
        if (item?.isMealPhoto !== true) return item;
        if (String(item.photoUrl || '').trim() !== pendingUrl) return item;
        changed = true;
        return { ...item, photoUrl: remoteUrl };
    });
    return { changed, nextItems };
}

function replaceReportPhotoPendingUrl(items = [], pendingUrl, remoteUrl) {
    let changed = false;
    const nextItems = (Array.isArray(items) ? items : []).map((item) => {
        if (!item || typeof item !== 'object') return item;
        if (String(item.url || '').trim() !== pendingUrl) return item;
        changed = true;
        return { ...item, url: remoteUrl };
    });
    return { changed, nextItems };
}

function replaceSupportAttachmentPendingUrl(items = [], pendingUrl, remoteUrl) {
    let changed = false;
    const nextItems = (Array.isArray(items) ? items : []).map((item) => {
        if (!item || typeof item !== 'object') return item;
        if (String(item.url || '').trim() !== pendingUrl) return item;
        changed = true;
        return { ...item, url: remoteUrl };
    });
    return { changed, nextItems };
}

function replaceJournalRecordMediaPendingUrl(recordData = {}, pendingUrl, remoteUrl) {
    let changed = false;
    const nextTrainingMedia = (Array.isArray(recordData.trainingMedia) ? recordData.trainingMedia : []).map((item) => {
        if (!item || typeof item !== 'object') return item;
        if (getTrainingMediaItemUrl(item) !== pendingUrl) return item;
        changed = true;
        return { ...item, url: remoteUrl };
    });
    const nextExercises = JSON.parse(JSON.stringify(Array.isArray(recordData.exercises) ? recordData.exercises : []));

    nextExercises.forEach((exercise) => {
        const currentPhoto = normalizeExercisePhoto(exercise.photo || exercise.photoUrl);
        if (currentPhoto && String(currentPhoto.url || '').trim() === pendingUrl) {
            changed = true;
            exercise.photo = {
                ...currentPhoto,
                url: remoteUrl,
                type: 'photo'
            };
            delete exercise.photoUrl;
        }

        if (!Array.isArray(exercise.media)) return;
        exercise.media = exercise.media.map((item) => {
            if (!item || typeof item !== 'object') return item;
            if (getTrainingMediaItemUrl(item) !== pendingUrl) return item;
            changed = true;
            return { ...item, url: remoteUrl };
        });
    });

    return {
        changed,
        patch: {
            trainingMedia: nextTrainingMedia,
            exercises: nextExercises
        }
    };
}

function collectJournalRecordPendingMediaUrls(recordData = {}) {
    const urls = [];
    (Array.isArray(recordData.trainingMedia) ? recordData.trainingMedia : []).forEach((item) => {
        urls.push(getTrainingMediaItemUrl(item));
    });
    (Array.isArray(recordData.exercises) ? recordData.exercises : []).forEach((exercise) => {
        const exercisePhoto = normalizeExercisePhoto(exercise?.photo || exercise?.photoUrl);
        urls.push(exercisePhoto?.url);
        (Array.isArray(exercise?.media) ? exercise.media : []).forEach((item) => {
            urls.push(getTrainingMediaItemUrl(item));
        });
    });
    return normalizePendingMediaUrls(urls);
}

async function buildPendingMediaTargetUpdate(target, pendingUrl, remoteUrl) {
    const docPath = String(target?.docPath || '').trim();
    if (!docPath) return { ok: false, skipped: 'missing-doc-path' };

    const refToUpdate = doc(db, docPath);
    const snap = await getDoc(refToUpdate);
    if (!snap.exists()) {
        return { ok: false, skipped: 'missing-doc' };
    }

    const data = snap.data() || {};
    const missingPlaceholderResult = () => (
        documentValueContainsUrl(data, remoteUrl)
            ? { ok: true, alreadyApplied: true }
            : { ok: false, skipped: 'missing-placeholder' }
    );

    switch (String(target?.type || '').trim()) {
        case 'program-training-media': {
            const { changed, nextItems } = replaceTrainingMediaPendingUrl(data.trainingMedia, pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch: { trainingMedia: nextItems } };
        }
        case 'program-exercise-media': {
            const { changed, nextExercises } = replaceExerciseMediaPendingUrl(data.exercises, target.exerciseId, pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch: { exercises: nextExercises } };
        }
        case 'program-exercise-photo': {
            const { changed, nextExercises } = replaceExercisePhotoPendingUrl(data.exercises, target.exerciseId, pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch: { exercises: nextExercises } };
        }
        case 'meal-photo': {
            const mealId = String(target?.mealId || '').trim();
            if (!mealId) return { ok: false, skipped: 'missing-meal-id' };
            const { changed, nextItems } = replaceMealPhotoPendingUrl(data[mealId], pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch: { [mealId]: nextItems } };
        }
        case 'report-photo': {
            const { changed, nextItems } = replaceReportPhotoPendingUrl(data.photos, pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch: { photos: nextItems } };
        }
        case 'support-ticket-attachment': {
            const { changed, nextItems } = replaceSupportAttachmentPendingUrl(data.attachments, pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch: { attachments: nextItems } };
        }
        case 'journal-record-media': {
            const { changed, patch } = replaceJournalRecordMediaPendingUrl(data, pendingUrl, remoteUrl);
            if (!changed) return missingPlaceholderResult();
            return { ok: true, ref: refToUpdate, patch };
        }
        default:
            return { ok: false, skipped: 'unsupported-target-type' };
    }
}

async function applyUploadedPendingMediaToTarget(record, target, remoteUrl) {
    const pendingUrl = String(record?.pendingUrl || '').trim();
    if (!pendingUrl || !target) return { ok: false, skipped: 'missing-target' };

    const updatePlan = await buildPendingMediaTargetUpdate(target, pendingUrl, remoteUrl);
    if (!updatePlan.ok) {
        return updatePlan;
    }

    if (updatePlan.alreadyApplied) return { ok: true, alreadyApplied: true };
    await updateDoc(updatePlan.ref, updatePlan.patch);
    return { ok: true };
}

function isPendingMediaTargetTerminal(target = {}) {
    return ['applied', 'cancelled'].includes(String(target.status || '').trim());
}

function isPendingMediaTargetDue(target = {}, options = {}) {
    if (options.force === true) return true;
    const nextRetryAt = Math.max(0, Number(target.nextRetryAt || 0) || 0);
    return !nextRetryAt || nextRetryAt <= Date.now();
}

async function schedulePendingMediaTargetRetry(record, target, reason, options = {}) {
    const attempts = Math.max(0, Number(target?.attempts || 0) || 0) + 1;
    const retryable = options.retryable !== false;
    const nextRetryAt = retryable
        ? Date.now() + getPendingMediaTargetRetryDelayMs(attempts)
        : 0;
    await updatePendingMediaTargetState(record.pendingUrl, target.id, {
        status: retryable ? 'retry-wait' : 'blocked',
        attempts,
        lastAttemptAt: Date.now(),
        nextRetryAt,
        lastError: String(reason || 'pending_media_target_failed').trim(),
        retryable
    });
    return { retryable, nextRetryAt };
}

async function waitForPendingMediaTargetDependency(record, target, dependencyState) {
    const dependencyRetryAt = Math.max(0, Number(dependencyState?.nextRetryAt || 0) || 0);
    await updatePendingMediaTargetState(record.pendingUrl, target.id, {
        dependency: dependencyState?.dependency || target.dependency || null,
        status: 'waiting-dependency',
        nextRetryAt: dependencyRetryAt > Date.now()
            ? dependencyRetryAt
            : Date.now() + getPendingMediaTargetRetryDelayMs(1),
        lastError: '',
        retryable: true
    });
}

async function processPendingMediaUploadQueue(options = {}) {
    if (isOfflineModeActive()) {
        return { ok: false, skipped: 'offline' };
    }

    if (isExclusiveSessionWriteBlocked()) {
        return { ok: false, skipped: 'read-only-session' };
    }

    const uid = getCurrentAuthUid();
    if (!uid) return { ok: false, skipped: 'missing-user' };
    if (!isSessionWriteSyncAllowed(uid)) {
        return { ok: false, skipped: 'session-unverified' };
    }

    await recoverInterruptedPendingMediaUploads({ ownerUid: uid });

    const requestedPendingUrl = String(options.pendingUrl || '').trim();
    const pendingItems = (await listPendingMediaUploads({
        ownerUid: uid,
        requireTarget: true
    }))
        .filter((record) => record.status === 'pending' || record.status === 'uploaded')
        .filter((record) => (
            options.force === true
            || !Number(record.nextRetryAt || 0)
            || Number(record.nextRetryAt || 0) <= Date.now()
        ))
        .filter((record) => !requestedPendingUrl || record.pendingUrl === requestedPendingUrl);
    if (!pendingItems.length) {
        return { ok: true, processed: 0, uploaded: 0, skipped: 0, failed: 0 };
    }

    let uploaded = 0;
    let skipped = 0;
    let failed = 0;

    for (const record of pendingItems) {
        const pendingUrl = String(record?.pendingUrl || '').trim();
        const initialDisposition = evaluateSessionBoundRecord(record);
        if (!initialDisposition.allowed) {
            await updatePendingMediaState(pendingUrl, {
                status: initialDisposition.action === 'quarantine' || initialDisposition.action === 'legacy'
                    ? 'quarantined'
                    : 'pending',
                quarantineReason: initialDisposition.reason,
                quarantinedAt: initialDisposition.action === 'hold' ? 0 : Date.now()
            });
            skipped += 1;
            continue;
        }
        try {
            let remoteUrl = String(record.remoteUrl || '').trim();
            if (!remoteUrl) {
                if (!pendingUrl || !record?.fileBlob) {
                    await updatePendingMediaState(pendingUrl, {
                        status: 'pending',
                        lastError: 'pending_media_blob_missing',
                        retryable: false,
                        nextRetryAt: 0
                    });
                    failed += 1;
                    continue;
                }

                const nextAttempt = Math.max(0, Number(record.attempts) || 0) + 1;
                await updatePendingMediaState(pendingUrl, {
                    status: 'uploading',
                    attempts: nextAttempt,
                    lastAttemptAt: Date.now(),
                    lastError: '',
                    retryable: true,
                    nextRetryAt: 0
                });

                const uploadFile = new File(
                    [record.fileBlob],
                    record.fileName || 'image.jpg',
                    {
                        type: record.mimeType || record.fileBlob.type || 'application/octet-stream',
                        lastModified: Number(record.lastModified || Date.now()) || Date.now()
                    }
                );
                remoteUrl = await uploadPreparedUserMediaFileToStorage(
                    uploadFile,
                    uploadFile,
                    record.folder || 'uploads',
                    null,
                    {
                        objectId: record.id,
                        storageOwnerUid: record.storageOwnerUid || record.ownerUid,
                        storageCycleId: record.storageCycleId,
                        cacheLocally: false
                    }
                );
                await updatePendingMediaState(pendingUrl, {
                    status: 'uploaded',
                    remoteUrl,
                    lastAttemptAt: Date.now(),
                    lastError: '',
                    retryable: true,
                    nextRetryAt: 0
                });
                await updatePendingMediaCacheState(pendingUrl, {
                    status: 'pending',
                    error: '',
                    attemptAt: 0,
                    completedAt: 0
                });
            }

            if (
                record.fileBlob
                && !['cached', 'caching', 'failed'].includes(String(record.cacheStatus || '').trim())
            ) {
                scheduleUploadedMediaCache(remoteUrl, record.fileBlob, {
                    pendingUrl,
                    contentType: record.mimeType || record.fileBlob.type || 'application/octet-stream',
                    warmObjectUrl: true,
                    ownerUid: record.storageOwnerUid || record.ownerUid,
                    cycleId: record.storageCycleId
                });
            }

            const latestBeforeApply = await getPendingMediaRecord(pendingUrl) || record;
            const commitDisposition = evaluateSessionBoundRecord(latestBeforeApply);
            if (!commitDisposition.allowed) {
                await updatePendingMediaState(pendingUrl, {
                    status: 'quarantined',
                    remoteUrl,
                    quarantineReason: commitDisposition.reason,
                    quarantinedAt: Date.now(),
                    lastAttemptAt: Date.now()
                });
                skipped += 1;
                continue;
            }

            const targets = Array.isArray(latestBeforeApply.targets)
                ? latestBeforeApply.targets
                : [];
            for (const target of targets) {
                if (isPendingMediaTargetTerminal(target)) continue;
                if (!isPendingMediaTargetDue(target, options)) {
                    skipped += 1;
                    continue;
                }

                const dependencyState = await getDurableMutationDependencyState(
                    target.dependency,
                    {
                        path: target.docPath,
                        ownerUid: latestBeforeApply.ownerUid || uid
                    }
                );
                if (dependencyState.state === 'pending') {
                    await waitForPendingMediaTargetDependency(
                        latestBeforeApply,
                        target,
                        dependencyState
                    );
                    skipped += 1;
                    continue;
                }
                if (dependencyState.state === 'quarantined') {
                    await updatePendingMediaState(pendingUrl, {
                        status: 'quarantined',
                        remoteUrl,
                        quarantineReason: dependencyState.reason || 'stale-session',
                        quarantinedAt: Date.now(),
                        lastError: ''
                    });
                    skipped += 1;
                    break;
                }
                if (dependencyState.state === 'blocked') {
                    await schedulePendingMediaTargetRetry(
                        latestBeforeApply,
                        target,
                        dependencyState.reason || 'firestore_dependency_failed',
                        { retryable: false }
                    );
                    failed += 1;
                    continue;
                }

                await updatePendingMediaTargetState(pendingUrl, target.id, {
                    dependency: dependencyState.dependency || target.dependency || null,
                    status: 'applying',
                    lastAttemptAt: Date.now(),
                    nextRetryAt: 0,
                    lastError: ''
                });

                try {
                    const applyResult = await applyUploadedPendingMediaToTarget(
                        latestBeforeApply,
                        target,
                        remoteUrl
                    );
                    if (!applyResult.ok) {
                        const permanentTargetError = [
                            'missing-doc-path',
                            'missing-meal-id',
                            'missing-target',
                            'unsupported-target-type'
                        ].includes(String(applyResult.skipped || ''));
                        await schedulePendingMediaTargetRetry(
                            latestBeforeApply,
                            target,
                            applyResult.skipped || 'pending_media_target_not_ready',
                            { retryable: !permanentTargetError }
                        );
                        if (permanentTargetError) failed += 1;
                        else skipped += 1;
                        continue;
                    }

                    await updatePendingMediaTargetState(pendingUrl, target.id, {
                        status: 'applied',
                        appliedAt: Date.now(),
                        lastAttemptAt: Date.now(),
                        nextRetryAt: 0,
                        lastError: '',
                        retryable: false
                    });
                } catch (targetError) {
                    const retryable = isRecoverableOfflineUploadError(targetError);
                    await schedulePendingMediaTargetRetry(
                        latestBeforeApply,
                        target,
                        String(targetError?.message || targetError || 'pending_media_target_failed'),
                        { retryable }
                    );
                    if (retryable) skipped += 1;
                    else failed += 1;
                }
            }

            const latestAfterApply = await getPendingMediaRecord(pendingUrl);
            if (!latestAfterApply || latestAfterApply.status === 'quarantined') {
                continue;
            }
            const activeTargets = (Array.isArray(latestAfterApply.targets)
                ? latestAfterApply.targets
                : []
            ).filter((target) => !isPendingMediaTargetTerminal(target));
            if (activeTargets.length === 0) {
                const completed = await completePendingMediaUpload(pendingUrl);
                if (completed) uploaded += 1;
                else skipped += 1;
            } else {
                await updatePendingMediaState(pendingUrl, {
                    status: 'uploaded',
                    remoteUrl,
                    lastError: '',
                    retryable: activeTargets.some((target) => target.retryable !== false)
                });
            }
        } catch (error) {
            console.error('[pending-media-queue] upload failed:', error);
            failed += 1;
            const failureDisposition = evaluateSessionBoundRecord(record);
            const retryable = failureDisposition.allowed && isRecoverableOfflineUploadError(error);
            const retryAttempt = Math.max(1, Number(record.attempts || 0));
            await updatePendingMediaState(pendingUrl, {
                status: failureDisposition.action === 'quarantine' || failureDisposition.action === 'legacy'
                    ? 'quarantined'
                    : 'pending',
                quarantineReason: failureDisposition.allowed ? '' : failureDisposition.reason,
                quarantinedAt: failureDisposition.allowed ? 0 : Date.now(),
                lastError: String(error?.message || error || '').trim(),
                lastAttemptAt: Date.now(),
                retryable,
                nextRetryAt: retryable
                    ? Date.now() + getPendingMediaTargetRetryDelayMs(retryAttempt)
                    : 0
            });
        }
    }

    if (uploaded > 0) {
        showToast(uploaded === 1
            ? '1 фото загружено из офлайн-очереди'
            : `${uploaded} фото загружено из офлайн-очереди`);
    }

    return {
        ok: failed === 0,
        processed: pendingItems.length,
        uploaded,
        skipped,
        failed
    };
}

async function armPendingMediaRetryWake() {
    if (pendingMediaRetryWakeTimer) {
        clearTimeout(pendingMediaRetryWakeTimer);
        pendingMediaRetryWakeTimer = 0;
    }
    const uid = getCurrentAuthUid();
    if (!uid || getAppNetworkStatus().online === false || !isSessionWriteSyncAllowed(uid)) return;

    const retryTimes = (await listPendingMediaUploads({ ownerUid: uid }))
        .flatMap((record) => [
            Number(record.nextRetryAt || 0),
            ...(Array.isArray(record.targets)
                ? record.targets.map((target) => Number(target.nextRetryAt || 0))
                : [])
        ])
        .filter((value) => value > Date.now());
    if (!retryTimes.length) return;

    const nextRetryAt = Math.min(...retryTimes);
    pendingMediaRetryWakeTimer = setTimeout(() => {
        pendingMediaRetryWakeTimer = 0;
        void schedulePendingMediaUploadFlush();
    }, Math.max(25, nextRetryAt - Date.now()));
}

function schedulePendingMediaUploadFlush(options = {}) {
    if (pendingMediaUploadFlushPromise) {
        if (options.force === true) {
            return pendingMediaUploadFlushPromise.then(() => (
                schedulePendingMediaUploadFlush(options)
            ));
        }
        return pendingMediaUploadFlushPromise;
    }

    const run = Promise.resolve()
        .then(() => processPendingMediaUploadQueue(options))
        .catch((error) => {
            console.warn('[pending-media-queue] flush failed:', error);
            return { ok: false, skipped: 'error', error };
        });

    const trackedRun = run.finally(() => {
        if (pendingMediaUploadFlushPromise === trackedRun) {
            pendingMediaUploadFlushPromise = null;
        }
        void armPendingMediaRetryWake();
    });
    pendingMediaUploadFlushPromise = trackedRun;

    return pendingMediaUploadFlushPromise;
}

export function flushPendingMediaUploadQueue(options = {}) {
    return schedulePendingMediaUploadFlush(options);
}

export async function retryPendingMediaUploadByUrl(pendingUrl) {
    const normalized = String(pendingUrl || '').trim();
    if (!isPendingMediaUrl(normalized)) {
        return { ok: false, skipped: 'invalid-pending-url' };
    }
    const record = await getPendingMediaRecord(normalized);
    if (!record) {
        return { ok: false, skipped: 'missing-record' };
    }
    if (record.status === 'quarantined') {
        return { ok: false, skipped: 'quarantined' };
    }
    if (!isSessionWriteSyncAllowed(record.ownerUid || getCurrentAuthUid())) {
        return { ok: false, skipped: 'session-unverified' };
    }
    if (getAppNetworkStatus().online === false) {
        showToast('Нет сети. Фото останется в очереди.');
        return { ok: false, skipped: 'offline' };
    }

    await updatePendingMediaState(normalized, {
        status: record.remoteUrl ? 'uploaded' : 'pending',
        lastError: '',
        retryable: true,
        nextRetryAt: 0
    });
    await Promise.allSettled(
        (Array.isArray(record.targets) ? record.targets : [])
            .filter((target) => !isPendingMediaTargetTerminal(target))
            .map((target) => updatePendingMediaTargetState(normalized, target.id, {
                status: 'pending',
                attempts: 0,
                lastAttemptAt: 0,
                nextRetryAt: 0,
                lastError: '',
                retryable: true
            }))
    );
    schedulePendingMediaRetryUiRefresh(normalized);
    const result = await schedulePendingMediaUploadFlush({
        force: true,
        pendingUrl: normalized
    });
    schedulePendingMediaRetryUiRefresh(normalized);
    return result;
}

export async function retryAppSynchronization(queueKey = '') {
    const normalizedKey = String(queueKey || '').trim();
    if (getAppNetworkStatus().online === false) {
        showToast('Нет сети. Изменения останутся в очереди.');
        return { ok: false, skipped: 'offline' };
    }

    const isMediaRetry = normalizedKey.startsWith('local-media://');
    const dataResult = isMediaRetry
        ? null
        : normalizedKey
            ? await retryDurableFirestoreMutation(normalizedKey)
            : await flushDurableFirestoreMutations({
            firestore: db,
            ownerUid: getCurrentAuthUid()
        });
    const mediaResult = isMediaRetry
        ? await retryPendingMediaUploadByUrl(normalizedKey)
        : normalizedKey
            ? null
            : await schedulePendingMediaUploadFlush({ force: true });
    await refreshAppSyncDiagnostics();
    const dataOk = dataResult?.ok !== false
        && dataResult?.timedOut !== true
        && Number(dataResult?.failed || 0) === 0;
    const mediaOk = mediaResult?.ok !== false;
    return { ok: dataOk && mediaOk, dataResult, mediaResult };
}

export async function resolveAppSynchronizationConflict(queueKey, resolution) {
    const normalizedResolution = String(resolution || '').trim();
    if (
        normalizedResolution !== 'keep-server'
        && getAppNetworkStatus().online === false
    ) {
        showToast('Для проверки конфликта нужен интернет.');
        return { ok: false, skipped: 'offline' };
    }

    const result = await resolveQuarantinedDurableMutation(
        String(queueKey || '').trim(),
        normalizedResolution
    );
    await refreshAppSyncDiagnostics();
    return result;
}

export async function inspectAppSynchronizationConflict(queueKey = '') {
    return inspectDurableFirestoreMutation(String(queueKey || '').trim(), {
        firestore: db,
        preferCache: getAppNetworkStatus().online === false
    });
}

export function openMealSynchronizationTarget(target = {}, queueKey = '') {
    const date = String(target.date || '').trim();
    const cycleId = String(target.cycleId || '').trim();
    const clientId = String(target.clientId || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !cycleId) {
        showToast('Не удалось определить день этой записи.');
        return false;
    }
    if (clientId && state.selectedClientId && clientId !== state.selectedClientId) {
        showToast('Сначала откройте клиента, к которому относится эта запись.');
        return false;
    }

    if (state.selectedCycleId !== cycleId) {
        const cycle = (Array.isArray(state.cycles) ? state.cycles : [])
            .find((item) => String(item?.id || '') === cycleId);
        if (!cycle) {
            showToast('Цикл этой записи сейчас недоступен.');
            return false;
        }
        applyCycleSelection(cycle, { preload: false });
    }

    state.pendingMealSyncReview = {
        ...target,
        queueKey: String(queueKey || target.queueKey || '').trim(),
        date,
        cycleId
    };
    state.selectedDate = date;
    state.currentMealId = String(target.mealId || '').trim() || null;
    state.mealView = 'main';
    state.currentPage = 'meal';
    render();
    return true;
}

export function openAppSynchronizationReview(queueKey = '') {
    const normalizedKey = String(queueKey || '').trim();
    if (!normalizedKey) return false;
    state.pendingSyncHistoryQueueKey = normalizedKey;
    state.currentPage = 'syncHistory';
    render();
    return true;
}

export function openAppSynchronizationHistory(filter = 'all') {
    const normalizedFilter = String(filter || '').trim();
    state.pendingSyncHistoryFilter = ['pending', 'error', 'review'].includes(normalizedFilter)
        ? normalizedFilter
        : '';
    state.currentPage = 'syncHistory';
    render();
    return true;
}

export { refreshAppSyncDiagnostics };

export async function releaseUserMediaReference(downloadUrl, options = {}) {
    const u = String(downloadUrl || '').trim();
    if (!u) return true;
    if (isPendingMediaUrl(u)) {
        await purgePendingMediaUrls([u], { target: options.target || null });
        return true;
    }
    // The URL has already been removed by the owning Firestore mutation.
    // Immutable cloud media is reclaimed only by the server registry.
    return true;
}

function normalizeTrainingMediaReferenceUrl(url) {
    return String(url || '').trim();
}

function getTrainingMediaItemUrl(item) {
    if (typeof item === 'string') {
        return normalizeTrainingMediaReferenceUrl(item);
    }
    if (!item || typeof item !== 'object') return '';
    return normalizeTrainingMediaReferenceUrl(item.url || item.photoUrl || item.videoUrl);
}

function getTrainingMediaItemType(item, fallbackUrl = '') {
    const explicit = String(item?.type || '').trim();
    if (explicit) return explicit;

    const url = String(fallbackUrl || getTrainingMediaItemUrl(item) || '').trim();
    return /\.(mp4|mov|m4v|avi|webm)(?:[?#].*)?$/i.test(url) ? 'video' : 'photo';
}

async function releaseTrainingMediaReference(downloadUrl, options = {}) {
    const u = normalizeTrainingMediaReferenceUrl(downloadUrl);
    if (!u) return true;

    if (isPendingMediaUrl(u)) {
        await purgePendingMediaUrls([u], { target: options.target || null });
        return true;
    }
    return true;
}

// -----------------------------------------------------------
// Дополнительно: прежняя загрузка в Cloudinary (оставлена для совместимости)
// -----------------------------------------------------------
export async function uploadFileToCloudinaryWithProgress(file, onProgress) {
  if (isOfflineModeActive()) {
    throw new Error('offline_media_upload_not_supported');
  }

  const preparedFile = await prepareUserMediaFileForUpload(file);
  const url = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/upload`;
  const formData = new FormData();
  formData.append('file', preparedFile);
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.responseType = 'json';

    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.addEventListener('progress', (event) => {
        if (!event.lengthComputable || !event.total) return;
        const percent = Math.round((event.loaded * 100) / event.total);
        onProgress(percent);
      });
    }

    xhr.addEventListener('load', () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`cloudinary_upload_failed_${xhr.status}`));
        return;
      }

      const body = xhr.response && typeof xhr.response === 'object'
        ? xhr.response
        : JSON.parse(xhr.responseText || '{}');

      if (typeof onProgress === 'function') onProgress(100);
      resolve(body.secure_url);
    });

    xhr.addEventListener('error', () => reject(new Error('cloudinary_upload_network_error')));
    xhr.addEventListener('abort', () => reject(new Error('cloudinary_upload_aborted')));
    xhr.send(formData);
  });
}



// =================================================================
// МОДАЛКА ДОБАВЛЕНИЯ ПОДХОДА
// =================================================================


function openDuplicateSetModal(message, onYes, onNo) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'modal-content duplicate-modal'; // 👈 отдельный стиль

    const messageElement = createElement('p', 'duplicate-text', message);
    const controls = createElement('div', 'modal-controls duplicate-controls');
    const yesButton = createElement('button', 'btn btn-primary dup-yes', 'Да');
    const noButton = createElement('button', 'btn btn-secondary dup-no', 'Нет');
    controls.append(yesButton, noButton);
    modal.append(messageElement, controls);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    // закрытие при клике вне
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
    });

    modal.querySelector('.dup-yes').addEventListener('click', () => {
        onYes && onYes();
        overlay.remove();
    });

    modal.querySelector('.dup-no').addEventListener('click', () => {
        onNo && onNo();
        overlay.remove();
    });
}

// =================================================================
// ✅ Вспомогательная функция предпросмотра медиа с превью фото и видео
// =================================================================
const MEDIA_LONG_PRESS_DELETE_DELAY_MS = 520;

function requestMediaDeleteConfirmation(message, onDelete) {
    openConfirmModal(message || 'Удалить фото?', async () => {
        await onDelete?.();
    });
}

function createMediaUploadPlaceholder(extraClass = '') {
    const item = createElement('div', `media-item media-upload-placeholder ${extraClass}`.trim());
    item.append(createElement('span', 'media-upload-loader'));
    return item;
}

function attachMediaLongPressDelete(target, onDelete, options = {}) {
    if (!(target instanceof HTMLElement) || typeof onDelete !== 'function') return;

    let pressTimer = 0;
    let startX = 0;
    let startY = 0;
    let suppressNextClick = false;
    const delayMs = Number(options.delayMs) || MEDIA_LONG_PRESS_DELETE_DELAY_MS;
    const moveThreshold = Number(options.moveThreshold) || 10;
    const message = options.message || 'Удалить фото?';

    const clearTimer = () => {
        if (!pressTimer) return;
        clearTimeout(pressTimer);
        pressTimer = 0;
    };

    const triggerDelete = () => {
        pressTimer = 0;
        suppressNextClick = true;
        target.classList.add('media-longpress-delete-active');
        window.setTimeout(() => {
            target.classList.remove('media-longpress-delete-active');
        }, 180);
        requestMediaDeleteConfirmation(message, async () => {
            await onDelete();
        });
    };

    target.addEventListener('pointerdown', (event) => {
        if (event.button !== undefined && event.button !== 0) return;
        clearTimer();
        startX = event.clientX;
        startY = event.clientY;
        pressTimer = window.setTimeout(triggerDelete, delayMs);
    }, { passive: true });

    target.addEventListener('pointermove', (event) => {
        if (!pressTimer) return;
        if (Math.abs(event.clientX - startX) > moveThreshold || Math.abs(event.clientY - startY) > moveThreshold) {
            clearTimer();
        }
    }, { passive: true });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach((eventName) => {
        target.addEventListener(eventName, clearTimer, { passive: true });
    });

    target.addEventListener('click', (event) => {
        if (!suppressNextClick) return;
        suppressNextClick = false;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
    }, true);
}

function renderMediaPreview(container, media, options = {}) {
    const canDelete = options.canDelete !== false && typeof options.onDelete === 'function';
    const deleteMessage = options.deleteMessage || 'Удалить фото?';

    const openPreview = (file, index, initialDisplayUrl = '') => {
        const mediaUrl = getTrainingMediaItemUrl(file);
        if (!mediaUrl) return;
        openMediaFullScreen(mediaUrl, getTrainingMediaItemType(file, mediaUrl), {
            media,
            index,
            initialDisplayUrl,
            canDelete,
            deleteMessage,
            onDelete: canDelete ? (activeFile, activeIndex) => options.onDelete(activeFile, activeIndex) : null
        });
    };
    container.innerHTML = ''; // Очистить контейнер

    media.forEach((file, index) => {
        const mediaUrl = getTrainingMediaItemUrl(file);
        const mediaType = getTrainingMediaItemType(file, mediaUrl);
        if (!mediaUrl) return;

        const mediaItem = createElement('div', 'media-item');
        mediaItem.style.position = 'relative';
        mediaItem.style.display = 'inline-block';

        // === Если фото ===
        if (mediaType === 'photo') {
            const img = createElement('img');
            applyOfflineMediaSource(img, mediaUrl, 'photo');
            img.className = 'media-thumb';
            img.style.width = '60px';
            img.style.height = '60px';
            img.style.objectFit = 'cover';
            img.style.borderRadius = '6px';
            img.style.cursor = 'pointer';
            img.addEventListener('click', (event) => {
                event.stopPropagation();
                openPreview(file, index, event.currentTarget?.currentSrc || event.currentTarget?.src || '');
            });
            if (canDelete) {
                attachMediaLongPressDelete(img, () => options.onDelete(file, index), {
                    message: deleteMessage
                });
            }
            mediaItem.append(img);
        }

        // === Если видео — показываем миниплеер ===
        if (mediaType === 'video') {
            const video = createElement('video');
            applyOfflineMediaSource(video, mediaUrl, 'video');
            video.className = 'media-thumb';
            video.muted = true;
            video.playsInline = true; // чтобы не развернулось в полный экран на iPhone
            video.style.width = '60px';
            video.style.height = '60px';
            video.style.objectFit = 'cover';
            video.style.borderRadius = '6px';
            video.style.cursor = 'pointer';
            video.addEventListener('click', (event) => {
                event.stopPropagation();
                openPreview(file, index);
            });
            if (canDelete) {
                attachMediaLongPressDelete(video, () => options.onDelete(file, index), {
                    message: deleteMessage
                });
            }
            mediaItem.append(video);
        }

        // ❌ Кнопка удаления
        const delBtn = createElement('button', 'btn delete-media-btn');
           delBtn.innerHTML = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24">
                          <path fill="currentColor" d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59L7.11 5.7A1 1 0 1 0 5.7 7.11L10.59 12L5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4z"></path>
                        </svg>
           `;


        delBtn.addEventListener('click', async () => {
            const urlToDrop = getTrainingMediaItemUrl(file);
            if (urlToDrop) await releaseTrainingMediaReference(urlToDrop);
            media.splice(index, 1);      // Удаляем из массива
            renderMediaPreview(container, media); // Перерисовываем
        });

        if (options.showInlineDeleteButton) mediaItem.append(delBtn);
        container.append(mediaItem);
    });
    if (typeof container.__afterRender === 'function') {
        container.__afterRender();
    }
}

// =================================================================
// 🌟 ФУНКЦИЯ: Сохранение комментария к тренировке
// =================================================================
const EXERCISE_PHOTO_CAMERA_ICON = `
    <svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56" aria-hidden="true"><title>Camera-on-rectangle SVG Icon</title><path fill="currentColor" d="M6.155 41.944h3.763V47c0 4.038 2.078 6.076 6.155 6.076h33.772C53.922 53.076 56 51.038 56 47V26.479c0-4.038-2.078-6.077-6.155-6.077H45.26c-1.53 0-2-.294-2.882-1.293l-.313-.334v-4.312c0-4.038-2.059-6.076-6.135-6.076H6.155C2.058 8.387 0 10.425 0 14.463v21.424c0 4.038 2.058 6.057 6.155 6.057m.058-3.156c-1.96 0-3.057-1.039-3.057-3.077V14.64c0-2.039 1.097-3.097 3.057-3.097H35.87c1.94 0 3.038 1.058 3.038 3.097v1.372c-.568-.216-1.235-.314-2.098-.314h-7.82c-2.019 0-3.019.588-3.999 1.666l-1.587 1.745c-.863.98-1.353 1.293-2.882 1.293h-4.45c-4.076 0-6.154 2.039-6.154 6.077v12.309Zm9.919 11.133c-1.94 0-3.058-1.058-3.058-3.096v-20.19c0-2.019 1.117-3.077 3.058-3.077h5.174c1.764 0 2.725-.333 3.685-1.43l1.549-1.706c1.117-1.255 1.685-1.568 3.43-1.568h5.86c1.726 0 2.294.314 3.43 1.568l1.53 1.705c.98 1.098 1.92 1.431 3.685 1.431h5.312c1.94 0 3.057 1.058 3.057 3.077v20.19c0 2.038-1.117 3.096-3.057 3.096Zm16.837-3.136c5.92 0 10.682-4.743 10.682-10.721c0-5.96-4.743-10.703-10.682-10.703a10.654 10.654 0 0 0-10.702 10.702c0 5.979 4.763 10.722 10.702 10.722m14.073-15.504c1.333 0 2.43-1.078 2.43-2.411a2.43 2.43 0 1 0-4.86 0c0 1.333 1.097 2.41 2.43 2.41M32.97 43.806a7.734 7.734 0 0 1-7.742-7.742c0-4.293 3.469-7.723 7.742-7.723a7.7 7.7 0 0 1 7.722 7.722a7.704 7.704 0 0 1-7.722 7.743"/></svg>
`;

function normalizeExercisePhoto(photo) {
    if (!photo) return null;
    if (typeof photo === 'string') {
        const url = photo.trim();
        return url ? { url, type: 'photo' } : null;
    }
    if (typeof photo !== 'object') return null;

    const url = String(photo.url || photo.photoUrl || '').trim();
    if (!url) return null;

    return {
        ...photo,
        url,
        type: 'photo'
    };
}

async function bindPendingExercisePhotoTarget(programId, exerciseId, photo) {
    const normalizedPhoto = normalizeExercisePhoto(photo);
    if (!normalizedPhoto?.url || !isPendingMediaUrl(normalizedPhoto.url)) return;

    const programsCollection = getUserProgramsCollection();
    const programDocPath = programsCollection ? doc(programsCollection, programId).path : '';
    if (!programDocPath) return;

    await attachPendingMediaTargetsByUrls([normalizedPhoto.url], {
        type: 'program-exercise-photo',
        docPath: programDocPath,
        exerciseId
    });
    void schedulePendingMediaUploadFlush();
}

function createExercisePhotoPicker(initialPhoto = null) {
    const root = createElement('div', 'exercise-photo-picker');
    const input = createElement('input', 'exercise-photo-picker__input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';

    let currentPhoto = normalizeExercisePhoto(initialPhoto);
    const initialUrl = String(currentPhoto?.url || '').trim();
    const draftPendingUrls = new Set();
    const removedPendingUrls = new Set();
    let activeUploadPromise = null;
    let isUploadingPhoto = false;

    const render = () => {
        root.replaceChildren();

        if (isUploadingPhoto) {
            const item = createMediaUploadPlaceholder('exercise-photo-picker__preview exercise-photo-picker__uploading');
            root.append(item, input);
            return;
        }

        if (currentPhoto?.url) {
            const item = createElement('div', 'exercise-photo-picker__preview media-item');
            const img = createElement('img', 'media-thumb exercise-photo-picker__thumb');
            applyOfflineMediaSource(img, currentPhoto.url, 'photo');
            const removeCurrentPhoto = async () => {
                if (currentPhoto?.url && isPendingMediaUrl(currentPhoto.url)) {
                    removedPendingUrls.add(currentPhoto.url);
                }
                currentPhoto = null;
                render();
            };
            img.alt = 'Фото упражнения';
            img.addEventListener('click', (event) => {
                event.stopPropagation();
                openMediaFullScreen(currentPhoto.url, 'photo', {
                    initialDisplayUrl: img.currentSrc || img.src || '',
                    canDelete: true,
                    deleteMessage: 'Удалить фото упражнения?',
                    onDelete: removeCurrentPhoto
                });
            });
            attachMediaLongPressDelete(img, removeCurrentPhoto, {
                message: 'Удалить фото упражнения?'
            });

            const deleteBtn = createElement('button', 'btn delete-media-btn exercise-photo-picker__delete');
            deleteBtn.type = 'button';
            deleteBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><title>Close SVG Icon</title><path fill="currentColor" d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59L7.11 5.7A1 1 0 1 0 5.7 7.11L10.59 12L5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4z"/></svg>`;
            deleteBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                requestMediaDeleteConfirmation('Удалить фото упражнения?', removeCurrentPhoto);
            });

            item.append(img);
            root.append(item, input);
            return;
        }

        const addBtn = createElement('button', 'btn btn-secondary exercise-photo-picker__add');
        addBtn.type = 'button';
        attachModalButtonPressEffect(addBtn, 'neutral');
        addBtn.innerHTML = `${EXERCISE_PHOTO_CAMERA_ICON}<span class="exercise-photo-picker__add-text">Добавить фото</span>`;
        addBtn.addEventListener('click', async (event) => {
            const [file] = await openImageMediaPicker({
                anchorElement: event.currentTarget,
                title: 'Фото упражнения',
                subtitle: 'Сделайте снимок или выберите фото упражнения.'
            });
            await handleExercisePhotoFile(file);
        });
        root.append(addBtn, input);
    };

    const handleExercisePhotoFile = async (file) => {
        if (!file) return;

        if (!isSupportedUploadImageFile(file)) {
            showToast('Можно добавить только фото');
            input.value = '';
            return;
        }

        isUploadingPhoto = true;
        render();

        const uploadPromise = (async () => {
            try {
                const url = await uploadUserMediaFileOrQueueWithProgress(file, 'training-media');
                currentPhoto = {
                    url,
                    type: 'photo',
                    addedAt: Date.now()
                };
                if (isPendingMediaUrl(url) && url !== initialUrl) {
                    draftPendingUrls.add(url);
                }
                isUploadingPhoto = false;
                showToast(isPendingMediaUrl(url) ? getOfflineMediaQueuedMessage() : 'Фото добавлено');
                render();
            } catch (error) {
                console.error('[exercise-photo] upload failed:', error);
                showToast('Не удалось сохранить фото', 'error');
                currentPhoto = null;
                isUploadingPhoto = false;
                render();
            } finally {
                isUploadingPhoto = false;
                input.value = '';
            }
        })();

        activeUploadPromise = uploadPromise;
        await uploadPromise;
        if (activeUploadPromise === uploadPromise) {
            activeUploadPromise = null;
        }
    };

    input.addEventListener('change', async () => {
        await handleExercisePhotoFile(input.files?.[0]);
        input.value = '';
    });

    render();

    return {
        element: root,
        getPhoto: () => normalizeExercisePhoto(currentPhoto),
        waitForIdle: async () => {
            if (activeUploadPromise) {
                await activeUploadPromise;
            }
            return normalizeExercisePhoto(currentPhoto);
        },
        markSaved: () => {
            draftPendingUrls.clear();
        },
        discardDrafts: async () => {
            await purgePendingMediaUrls(Array.from(draftPendingUrls));
            draftPendingUrls.clear();
        },
        purgeRemovedAfterSave: async (target = null) => {
            const activeUrl = String(currentPhoto?.url || '').trim();
            const urls = Array.from(removedPendingUrls).filter((url) => url && url !== activeUrl);
            await purgePendingMediaUrls(urls, { target });
            removedPendingUrls.clear();
        }
    };
}

async function saveTrainingNote(programId, note, media = []) {
    const program = state.programs.find(p => p.id === programId);
    if (!program) return;

    program.trainingNote = note;
    program.trainingMedia = media;
    const programsCollection = getUserProgramsCollection();
    const programDocPath = programsCollection ? doc(programsCollection, programId).path : '';

    try {
        await updateProgramDocument(programsCollection, programId, {
            trainingNote: note,
            trainingMedia: media
        });
        await attachPendingMediaTargetsByUrls(media.map(getTrainingMediaItemUrl), {
            type: 'program-training-media',
            docPath: programDocPath
        });
        void schedulePendingMediaUploadFlush();
        showToast('Комментарий к тренировке сохранён!');
    } catch (err) {
        console.error(err);
        showToast('Ошибка сохранения комментария', 'error');
    }
}


// =================================================================
// 🌟 ФУНКЦИЯ: Сохранение комментария + медиа к упражнению
// =================================================================
async function saveExerciseNote(programId, exerciseId, note, media = []) {
    const program = state.programs.find(p => p.id === programId);
    if (!program) return;

    const exercise = program.exercises.find(ex => ex.id === exerciseId);
    if (!exercise) return;

    exercise.note = note;

    if (media) {
        exercise.media = media
            .map((item) => {
                const mediaUrl = getTrainingMediaItemUrl(item);
                if (!mediaUrl) return null;
                return {
                    url: mediaUrl,
                    type: getTrainingMediaItemType(item, mediaUrl),
                    addedAt: Number(item?.addedAt || 0) || Date.now()
                };
            })
            .filter(Boolean);
    }

    const cleanedExercises = JSON.parse(JSON.stringify(program.exercises));
    const programsCollection = getUserProgramsCollection();
    const programDocPath = programsCollection ? doc(programsCollection, programId).path : '';

    try {
        await queueProgramExercisesSave(programId, cleanedExercises, {
            errorMessage: 'Не удалось сохранить комментарий'
        });
        await attachPendingMediaTargetsByUrls(media.map(getTrainingMediaItemUrl), {
            type: 'program-exercise-media',
            docPath: programDocPath,
            exerciseId
        });
        void schedulePendingMediaUploadFlush();
        showToast('Комментарий сохранён');
    } catch (err) {
        console.error(err);
        showToast('Ошибка сохранения', 'error');
    }
}



// ===============================
// ✅ Новый менеджер свайпа
// ===============================
// ===============================
// ✅ Глобальный менеджер свайпов
// ===============================
let __openSwipeRoot = null;
let __activeExerciseReorder = null;
let __activeSetReorder = null;
const __pendingTrainingReorderCancels = new Set();

let __activeProgramReorder = null;

function clearTrainingReorderSafetyTimer(active) {
  if (!active?.safetyTimerId) return;
  window.clearTimeout(active.safetyTimerId);
  active.safetyTimerId = 0;
}

function armTrainingReorderSafetyTimer(active) {
  if (!active) return;
  clearTrainingReorderSafetyTimer(active);
  active.safetyTimerId = window.setTimeout(() => {
    if (
      __activeSetReorder === active
      || __activeExerciseReorder === active
      || __activeProgramReorder === active
    ) {
      cancelActiveTrainingReorders();
    }
  }, TRAINING_REORDER_SAFETY_TIMEOUT_MS);
}

function __createExerciseReorderPlaceholder(fromEl) {
  const ph = document.createElement('div');
  ph.className = 'exercise-reorder-placeholder';
  const r = fromEl.getBoundingClientRect();
  ph.style.height = `${Math.max(1, Math.round(r.height))}px`;
  return ph;
}

function __createExerciseReorderGhost(fromEl, rect) {
  const ghost = fromEl.cloneNode(true);
  ghost.classList.add('exercise-reorder-ghost');
  ghost.style.width = `${Math.round(rect.width)}px`;
  ghost.style.height = `${Math.round(rect.height)}px`;
  ghost.style.left = `0px`;
  ghost.style.top = `0px`;
  document.body.appendChild(ghost);
  return ghost;
}

function __clampGhostTranslateToViewport(ghostEl, x, y) {
  if (!ghostEl) return { x, y };
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  const w = ghostEl.offsetWidth || 0;
  const h = ghostEl.offsetHeight || 0;
  const maxX = Math.max(0, vw - w);
  const maxY = Math.max(0, vh - h);
  return {
    x: Math.min(maxX, Math.max(0, x)),
    y: Math.min(maxY, Math.max(0, y))
  };
}

function __exerciseReorderLayoutItems(parentEl, draggedEl) {
  return [...parentEl.querySelectorAll('.exercise-item')].filter((el) => {
    if (el === draggedEl) return false;
    return el.style.display !== 'none';
  });
}

function __setReorderLayoutItems(parentEl, draggedEl) {
  return [...parentEl.querySelectorAll('.set-row')].filter((el) => {
    if (el === draggedEl) return false;
    return el.style.display !== 'none';
  });
}

function __createSetReorderPlaceholder(fromEl) {
  const ph = document.createElement('div');
  ph.className = 'set-reorder-placeholder';
  const r = fromEl.getBoundingClientRect();
  ph.style.height = `${Math.max(1, Math.round(r.height))}px`;
  return ph;
}

function __createSetReorderGhost(fromEl, rect) {
  const ghost = fromEl.cloneNode(true);
  ghost.classList.add('set-reorder-ghost');
  ghost.classList.remove('open', 'open-left', 'open-right', 'set-row-pressed');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.querySelector('.set-swipe-actions')?.remove();
  const swipeContent = ghost.querySelector('.set-swipe-content');
  if (swipeContent instanceof HTMLElement) {
    swipeContent.style.transform = 'translate3d(0, 0, 0)';
    swipeContent.style.transition = 'none';
  }
  ghost.style.width = `${Math.round(rect.width)}px`;
  ghost.style.height = `${Math.round(rect.height)}px`;
  ghost.style.left = '0px';
  ghost.style.top = '0px';
  document.body.appendChild(ghost);
  return ghost;
}

function __setPlaceholderSlotIndex(parentEl, ph, draggedEl) {
  const layoutItems = __setReorderLayoutItems(parentEl, draggedEl);
  let el = ph.nextElementSibling;
  while (el && (!(el instanceof HTMLElement) || el.style.display === 'none')) {
    el = el.nextElementSibling;
  }
  if (!el || !el.classList?.contains('set-row')) return layoutItems.length;
  const idx = layoutItems.indexOf(el);
  return idx < 0 ? layoutItems.length : idx;
}

function __updateSetReorderGhostPos(active, clientX, clientY) {
  if (!active?.ghostEl || !active.placeholderEl) return;
  const ph = active.placeholderEl.getBoundingClientRect();
  const lift = typeof active.setGhostLiftPx === 'number' ? active.setGhostLiftPx : -6;
  const maxOff = Math.min(18, Math.min(ph.width, ph.height) * 0.2);
  const cx = ph.left + ph.width / 2;
  const cy = ph.top + ph.height / 2;
  const sx = active.setStartX ?? clientX;
  const sy = active.setStartY ?? clientY;
  let ox = 0;
  let oy = (clientY - sy) + lift;
  if (oy > maxOff) oy = maxOff;
  if (oy < -maxOff) oy = -maxOff;
  const gw = active.ghostEl.offsetWidth || ph.width || 0;
  const gh = active.ghostEl.offsetHeight || ph.height || 0;
  const rawX = cx - gw / 2 + ox;
  const rawY = cy - gh / 2 + oy;
  const { x, y } = __clampGhostTranslateToViewport(active.ghostEl, rawX, rawY);
  active.ghostEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function updateSetReorderVisual(active) {
  if (!active?.placeholderEl || !active?.parentEl || !active?.itemEl) return;
  const layoutItems = __setReorderLayoutItems(active.parentEl, active.itemEl);
  const currentIndex = __setPlaceholderSlotIndex(active.parentEl, active.placeholderEl, active.itemEl);
  const lastIndex = layoutItems.length;
  active.placeholderEl.classList.toggle('set-reorder-placeholder--can-up', currentIndex > 0);
  active.placeholderEl.classList.toggle('set-reorder-placeholder--can-down', currentIndex >= 0 && currentIndex < lastIndex);
  active.itemEl.classList.toggle('set-row--can-move-up', currentIndex > 0);
  active.itemEl.classList.toggle('set-row--can-move-down', currentIndex >= 0 && currentIndex < lastIndex);
}

function refreshSetApproachOrderNumbers(parentEl) {
  if (!parentEl) return;
  const dragged = [...parentEl.querySelectorAll('.set-row.set-row--dragging-source')][0];
  const layoutItems = __setReorderLayoutItems(parentEl, dragged || null);
  layoutItems.forEach((itemEl, index) => {
    const nextOrder = `${index + 1}.`;
    itemEl.dataset.approachOrder = String(index + 1);
    itemEl.querySelectorAll('.set-label').forEach((labelEl) => {
      labelEl.textContent = nextOrder;
    });
    itemEl.querySelectorAll('.set-display-line__ord').forEach((ordEl) => {
      ordEl.textContent = nextOrder;
    });
  });
}

function placeSetPlaceholderAtIndex(active, targetIndex) {
  if (!active?.placeholderEl || !active?.parentEl) return false;

  const parentEl = active.parentEl;
  const ph = active.placeholderEl;
  const layoutItems = __setReorderLayoutItems(parentEl, active.itemEl);
  const currentIndex = __setPlaceholderSlotIndex(parentEl, ph, active.itemEl);
  const clampedIndex = Math.max(0, Math.min(layoutItems.length, targetIndex | 0));

  if (currentIndex < 0 || currentIndex === clampedIndex) return false;

  const beforeRects = new Map();
  layoutItems.forEach((el) => {
    beforeRects.set(el, el.getBoundingClientRect());
  });

  if (clampedIndex >= layoutItems.length) {
    if (active.tailAnchorEl && active.tailAnchorEl !== ph && active.tailAnchorEl.parentElement === parentEl) {
      parentEl.insertBefore(ph, active.tailAnchorEl);
    } else {
      parentEl.appendChild(ph);
    }
  } else {
    const beforeEl = layoutItems[clampedIndex];
    if (beforeEl) parentEl.insertBefore(ph, beforeEl);
  }

  const afterLayout = __setReorderLayoutItems(parentEl, active.itemEl);
  afterLayout.forEach((el) => {
    const before = beforeRects.get(el);
    if (!before) return;
    const after = el.getBoundingClientRect();
    const dy = before.top - after.top;
    if (!dy) return;

    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    void el.offsetHeight;
    el.style.transition = 'transform 160ms ease';
    el.style.transform = '';
    window.setTimeout(() => {
      if (el.style.transition === 'transform 160ms ease') el.style.transition = '';
    }, 190);
  });

  active.didChange = clampedIndex !== (active.originSlotIndex ?? currentIndex);
  refreshSetApproachOrderNumbers(parentEl);
  updateSetReorderVisual(active);
  return true;
}

function moveSetPlaceholderByPointerY(active, pointerY) {
  if (!active?.itemEl || !active?.parentEl || !active.placeholderEl) return false;

  const layoutItems = __setReorderLayoutItems(active.parentEl, active.itemEl);
  let targetIndex = layoutItems.length;

  for (let index = 0; index < layoutItems.length; index += 1) {
    const rect = layoutItems[index].getBoundingClientRect();
    const mid = rect.top + rect.height / 2;
    if (pointerY < mid) {
      targetIndex = index;
      break;
    }
  }

  return placeSetPlaceholderAtIndex(active, targetIndex);
}

function moveSetInReorder(active, direction) {
  if (!active?.placeholderEl || !active?.parentEl || !direction) return false;

  const parentEl = active.parentEl;
  const ph = active.placeholderEl;
  const layoutItems = __setReorderLayoutItems(parentEl, active.itemEl);
  const effectiveFrom = __setPlaceholderSlotIndex(parentEl, ph, active.itemEl);
  const toIndex = effectiveFrom + direction;
  if (effectiveFrom < 0 || toIndex < 0 || toIndex > layoutItems.length) return false;
  return placeSetPlaceholderAtIndex(active, toIndex);
}

function __collectExerciseApproachGroups(exercise) {
  const groups = [];
  if (!Array.isArray(exercise?.sets)) return groups;

  let setIndex = 0;
  while (setIndex < exercise.sets.length) {
    if (exercise.sets[setIndex]?.continuation) {
      setIndex += 1;
      continue;
    }
    const [start, end] = __getDropSetGroupBounds(exercise, setIndex);
    groups.push({
      key: `${String(exercise.id)}:${start}`,
      start,
      end,
      sets: JSON.parse(JSON.stringify(exercise.sets.slice(start, end + 1)))
    });
    setIndex = end + 1;
  }

  return groups;
}

async function finishSetReorder(saveChanges = true) {
  const active = __activeSetReorder;
  if (!active) return;

  __activeSetReorder = null;
  clearTrainingReorderSafetyTimer(active);
  active.cancelInputListeners?.();

  if (active.ghostEl) {
    active.ghostEl.remove();
    active.ghostEl = null;
  }

  if (active.placeholderEl && active.placeholderEl.parentElement) {
    active.parentEl.insertBefore(active.itemEl, active.placeholderEl);
    active.placeholderEl.remove();
    active.placeholderEl = null;
  }

  active.itemEl.style.transform = '';
  if (active.restoreSetStyle) {
    active.itemEl.style.visibility = active.restoreSetStyle.visibility;
    active.itemEl.style.opacity = active.restoreSetStyle.opacity;
    active.itemEl.style.display = active.restoreSetStyle.display;
    active.itemEl.style.pointerEvents = active.restoreSetStyle.pointerEvents;
  } else {
    active.itemEl.style.visibility = '';
    active.itemEl.style.opacity = '';
    active.itemEl.style.display = '';
    active.itemEl.style.pointerEvents = '';
  }

  active.itemEl.dataset.setReorderLock = '0';
  active.itemEl.classList.remove(
    'set-row--reorder-active',
    'set-row--can-move-up',
    'set-row--can-move-down',
    'set-row--dragging-source'
  );
  if (active.placeholderEl) {
    active.placeholderEl.classList.remove('set-reorder-placeholder--can-up', 'set-reorder-placeholder--can-down');
  }
  document.documentElement.classList.remove('exercise-reorder-lock');
  document.body.classList.remove('exercise-reorder-lock');

  active.itemEl._preventClick = true;
  window.setTimeout(() => {
    active.itemEl._preventClick = false;
  }, 220);

  if (!saveChanges || !active.didChange) {
    refreshSetApproachOrderNumbers(active.parentEl);
    return;
  }

  const orderedKeys = [...active.parentEl.querySelectorAll('.set-row[data-approach-key]')]
    .map((rowEl) => rowEl.dataset.approachKey)
    .filter(Boolean);

  const nextGroups = orderedKeys
    .map((key) => active.groupMap.get(key))
    .filter(Boolean);

  if (!nextGroups.length) {
    refreshSetApproachOrderNumbers(active.parentEl);
    return;
  }

  active.exercise.sets = nextGroups.flatMap((group) => JSON.parse(JSON.stringify(group.sets)));

  try {
    void queueProgramExercisesSave(active.selectedProgram.id, active.selectedProgram.exercises, {
      delayMs: 240,
      errorMessage: 'Не удалось сохранить порядок подходов'
    }).catch((error) => {
      console.error('Не удалось сохранить порядок подходов:', error);
      active.exercise.sets = JSON.parse(JSON.stringify(active.originalSets));
      refreshProgramDetailsExerciseSets(active.selectedProgram.id, active.exercise.id);
    });
    refreshProgramDetailsExerciseSets(active.selectedProgram.id, active.exercise.id);
  } catch (error) {
    console.error('Не удалось сохранить порядок подходов:', error);
    active.exercise.sets = JSON.parse(JSON.stringify(active.originalSets));
    showToast('Не удалось сохранить порядок подходов');
    refreshProgramDetailsExerciseSets(active.selectedProgram.id, active.exercise.id);
  }
}
function attachSetReorderLongPress({ setRow, selectedProgram, exercise }) {
  if (!setRow || setRow.dataset.setReorderBound === '1') return;
  setRow.dataset.setReorderBound = '1';

  let pointerId = null;
  let touchId = null;
  let pressTimer = null;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let reorderStarted = false;
  const longPressDelayMs = 500;

  const clearPressTimer = () => {
    if (!pressTimer) return;
    clearTimeout(pressTimer);
    pressTimer = null;
  };

  const beginReorder = () => {
    pressTimer = null;
    const parentEl = setRow.parentElement;
    if (document.querySelector(`.${MODAL_TEXT_INPUT_CLASS}`)) {
      cancelSetReorderInput();
      return;
    }
    if (
      __activeSetReorder
      || __activeExerciseReorder
      || !isTrainingReorderDomCurrent({ itemEl: setRow, parentEl, handleEl: setRow })
      || setRow.classList.contains('open')
      || setRow.classList.contains('open-left')
      || setRow.classList.contains('open-right')
    ) {
      cancelSetReorderInput();
      return;
    }

    reorderStarted = true;
    setRow._preventClick = true;

    try {
      if (pointerId != null) setRow.setPointerCapture?.(pointerId);
    } catch (_) {
      /* noop */
    }

    const rect = setRow.getBoundingClientRect();
    const placeholderEl = __createSetReorderPlaceholder(setRow);
    parentEl.insertBefore(placeholderEl, setRow);
    const ghostEl = __createSetReorderGhost(setRow, rect);
    const tailAnchorEl = [...parentEl.children].find((child) =>
      child instanceof HTMLElement
      && child !== setRow
      && child !== placeholderEl
      && !child.classList.contains('set-row')
      && !child.classList.contains('set-reorder-placeholder')
    ) || null;

    const restoreSetStyle = {
      visibility: setRow.style.visibility,
      opacity: setRow.style.opacity,
      display: setRow.style.display,
      pointerEvents: setRow.style.pointerEvents
    };

    __activeSetReorder = {
      selectedProgram,
      exercise,
      itemEl: setRow,
      parentEl,
      placeholderEl,
      ghostEl,
      tailAnchorEl,
      originalSets: JSON.parse(JSON.stringify(exercise.sets || [])),
      groupMap: new Map(__collectExerciseApproachGroups(exercise).map((group) => [group.key, group])),
      didChange: false,
      setStartX: startX,
      setStartY: lastY,
      setGhostLiftPx: -6,
      originSlotIndex: __setPlaceholderSlotIndex(parentEl, placeholderEl, setRow),
      restoreSetStyle,
      cancelInputListeners: cancelSetReorderInput
    };
    armTrainingReorderSafetyTimer(__activeSetReorder);

    setRow.classList.add('set-row--reorder-active', 'set-row--dragging-source');
    setRow.dataset.setReorderLock = '1';
    setRow.style.opacity = '0';
    setRow.style.pointerEvents = 'none';
    setRow.style.display = 'none';
    document.documentElement.classList.add('exercise-reorder-lock');
    document.body.classList.add('exercise-reorder-lock');

    __updateSetReorderGhostPos(__activeSetReorder, startX, lastY);
    updateSetReorderVisual(__activeSetReorder);
  };

  const handlePointerDown = (e) => {
    if (e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('.delete-set-btn, .edit-note-btn, .action-btn, input, textarea, select, a, button')) return;
    if (setRow.classList.contains('open') || setRow.classList.contains('open-left') || setRow.classList.contains('open-right')) return;
    if (__activeSetReorder || __activeExerciseReorder) return;

    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    lastY = e.clientY;
    reorderStarted = false;
    clearPressTimer();
    __pendingTrainingReorderCancels.add(cancelSetReorderInput);
    pressTimer = setTimeout(beginReorder, longPressDelayMs);
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerCancel);
  };

  const handlePointerMove = (e) => {
    if (e.pointerId !== pointerId) return;

    lastY = e.clientY;

    if (!reorderStarted) {
      if (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10) {
        clearPressTimer();
      }
      return;
    }

    const active = __activeSetReorder;
    if (!active) return;

    if (e.cancelable) e.preventDefault();
    moveSetPlaceholderByPointerY(active, e.clientY);
    __updateSetReorderGhostPos(active, e.clientX, e.clientY);
  };

  const removeTouchWindowListeners = () => {
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
    window.removeEventListener('touchcancel', handleTouchCancel);
  };

  const getTrackedTouch = (touchList) => {
    if (touchId == null) return null;
    return [...touchList].find((touch) => touch.identifier === touchId) || null;
  };

  const handleTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    if (e.target.closest('.delete-set-btn, .edit-note-btn, .action-btn, input, textarea, select, a, button')) return;
    if (setRow.classList.contains('open') || setRow.classList.contains('open-left') || setRow.classList.contains('open-right')) return;
    if (__activeSetReorder || __activeExerciseReorder) return;

    const touch = e.changedTouches[0];
    touchId = touch.identifier;
    startX = touch.clientX;
    startY = touch.clientY;
    lastY = touch.clientY;
    reorderStarted = false;
    clearPressTimer();
    __pendingTrainingReorderCancels.add(cancelSetReorderInput);
    pressTimer = setTimeout(beginReorder, longPressDelayMs);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
    window.addEventListener('touchcancel', handleTouchCancel);
  };

  const handleTouchMove = (e) => {
    const touch = getTrackedTouch(e.touches);
    if (!touch) return;

    lastY = touch.clientY;

    if (!reorderStarted) {
      if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) {
        clearPressTimer();
      }
      return;
    }

    const active = __activeSetReorder;
    if (!active) return;

    if (e.cancelable) e.preventDefault();
    moveSetPlaceholderByPointerY(active, touch.clientY);
    __updateSetReorderGhostPos(active, touch.clientX, touch.clientY);
  };

  const releasePointer = () => {
    if (pointerId == null) return;
    try {
      setRow.releasePointerCapture?.(pointerId);
    } catch (_) {
      /* noop */
    }
    pointerId = null;
  };

  const removeWindowListeners = () => {
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerEnd);
    window.removeEventListener('pointercancel', handlePointerCancel);
  };

  function cancelSetReorderInput() {
    __pendingTrainingReorderCancels.delete(cancelSetReorderInput);
    clearPressTimer();
    removeWindowListeners();
    removeTouchWindowListeners();
    releasePointer();
    touchId = null;
    reorderStarted = false;
  }

  const handlePointerEnd = async () => {
    __pendingTrainingReorderCancels.delete(cancelSetReorderInput);
    clearPressTimer();
    removeWindowListeners();
    releasePointer();

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishSetReorder(true);
    }
  };

  const handlePointerCancel = async () => {
    __pendingTrainingReorderCancels.delete(cancelSetReorderInput);
    clearPressTimer();
    removeWindowListeners();
    releasePointer();

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishSetReorder(false);
    }
  };

  const handleTouchEnd = async (e) => {
    const trackedTouchEnded = touchId != null && [...e.changedTouches].some((touch) => touch.identifier === touchId);
    if (!trackedTouchEnded) return;

    __pendingTrainingReorderCancels.delete(cancelSetReorderInput);
    clearPressTimer();
    removeTouchWindowListeners();
    touchId = null;

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishSetReorder(true);
    }
  };

  const handleTouchCancel = async (e) => {
    const trackedTouchCancelled = touchId != null
      && [...e.changedTouches].some((touch) => touch.identifier === touchId);
    if (!trackedTouchCancelled) return;

    __pendingTrainingReorderCancels.delete(cancelSetReorderInput);
    clearPressTimer();
    removeTouchWindowListeners();
    touchId = null;

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishSetReorder(false);
    }
  };

  setRow.addEventListener('pointerdown', handlePointerDown);
  setRow.addEventListener('touchstart', handleTouchStart, { passive: true });
}

function __updateExerciseReorderGhostPos(active, clientX, clientY) {
  if (!active?.ghostEl || !active.placeholderEl) return;
  const ph = active.placeholderEl.getBoundingClientRect();
  const lift = typeof active.exerciseGhostLiftPx === 'number' ? active.exerciseGhostLiftPx : -6;
  const maxOff = Math.min(22, Math.min(ph.width, ph.height) * 0.2);
  const cx = ph.left + ph.width / 2;
  const cy = ph.top + ph.height / 2;
  const sx = active.exerciseStartX ?? clientX;
  const sy = active.exerciseStartY ?? clientY;
  let ox = 0;
  let oy = (clientY - sy) + lift;
  if (oy > maxOff) oy = maxOff;
  if (oy < -maxOff) oy = -maxOff;
  const gw = active.ghostEl.offsetWidth || ph.width || 0;
  const gh = active.ghostEl.offsetHeight || ph.height || 0;
  const rawX = cx - gw / 2 + ox;
  const rawY = cy - gh / 2 + oy;
  const { x, y } = __clampGhostTranslateToViewport(active.ghostEl, rawX, rawY);
  active.ghostEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function __createProgramReorderPlaceholder(fromEl) {
    const ph = document.createElement('div');
    ph.className = 'program-reorder-placeholder';
    const r = fromEl.getBoundingClientRect();
    ph.style.height = `${Math.max(1, Math.round(r.height))}px`;
    return ph;
}

function __createProgramReorderGhost(fromEl, rect) {
    const ghost = fromEl.cloneNode(true);
    clearModalButtonPressedState(ghost);
    ghost.classList.add('program-reorder-ghost');
    ghost.style.width = `${Math.round(rect.width)}px`;
    ghost.style.height = `${Math.round(rect.height)}px`;
    ghost.style.left = `0px`;
    ghost.style.top = `0px`;
    document.body.appendChild(ghost);
    return ghost;
}

function __programItemsVisualOrder(parentEl, excludeEl) {
    const items = [...parentEl.querySelectorAll('.program-item')].filter((el) => el !== excludeEl);
    return items
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .sort((a, b) => {
            const dy = a.r.top - b.r.top;
            if (Math.abs(dy) > 6) return dy;
            return a.r.left - b.r.left;
        })
        .map((x) => x.el);
}

function __programHoleCellFromSlot(ordered, slotIndex) {
    const n = ordered.length;
    const slot = Math.max(0, Math.min(n, slotIndex | 0));
    if (n === 0) return { row: 0, col: 0 };
    if (slot < n) return { row: Math.floor(slot / 3), col: slot % 3 };
    const last = n - 1;
    const lr = Math.floor(last / 3);
    const lc = last % 3;
    if (lc < 2) return { row: lr, col: lc + 1 };
    return { row: lr + 1, col: 0 };
}

function __programSlotIndexFromCell(ordered, cell) {
    const n = ordered.length;
    if (!n) return 0;
    if (!cell) return 0;
    const row = Math.max(0, cell.row | 0);
    const col = Math.min(2, Math.max(0, cell.col | 0));
    const idx = row * 3 + col;
    if (idx < 0) return 0;
    if (idx > n) return n;
    return idx;
}

function __idealProgramCellFromPointer(parentEl, pointerX, pointerY) {
    const pr = parentEl.getBoundingClientRect();
    if (pr.width <= 1 || pr.height <= 1) return { row: 0, col: 0 };

    const col = Math.min(2, Math.max(0, Math.floor(((pointerX - pr.left) / pr.width) * 3)));
    const sample = parentEl.querySelector('.program-item');
    const sr = sample?.getBoundingClientRect?.();
    const estTileH = Math.max(64, sr?.height || 84, pr.height / 8);
    const row = Math.min(64, Math.max(0, Math.floor((pointerY - pr.top) / estTileH)));
    return { row, col };
}

function __syncProgramReorderGhost(active, clientX, clientY) {
    if (!active?.ghostEl || !active.placeholderEl) return;
    const ph = active.placeholderEl.getBoundingClientRect();
    const lift = typeof active.ghostLiftPx === 'number' ? active.ghostLiftPx : -6;
    const maxOff = Math.min(26, Math.min(ph.width, ph.height) * 0.22);
    const cx = ph.left + ph.width / 2;
    const cy = ph.top + ph.height / 2;
    const sx = active.startX ?? clientX;
    const sy = active.startY ?? clientY;
    let ox = (clientX - sx);
    let oy = (clientY - sy) + lift;
    if (ox > maxOff) ox = maxOff;
    if (ox < -maxOff) ox = -maxOff;
    if (oy > maxOff) oy = maxOff;
    if (oy < -maxOff) oy = -maxOff;
    const gw = active.ghostEl.offsetWidth || ph.width || 0;
    const gh = active.ghostEl.offsetHeight || ph.height || 0;
    const rawX = cx - gw / 2 + ox;
    const rawY = cy - gh / 2 + oy;
    const { x, y } = __clampGhostTranslateToViewport(active.ghostEl, rawX, rawY);
    active.ghostEl.style.setProperty('transform', `translate3d(${x}px, ${y}px, 0)`, 'important');
}

function __applyProgramSlotIndex(active, slotIndex) {
    if (!active?.parentEl || !active.placeholderEl) return;
    const parentEl = active.parentEl;
    const addBtn = parentEl.querySelector('.add-program-btn');
    const ordered = __programItemsVisualOrder(parentEl, active.itemEl);
    const n = ordered.length;
    const idx = Math.max(0, Math.min(n, slotIndex | 0));

    if (idx >= n) {
        if (addBtn) parentEl.insertBefore(active.placeholderEl, addBtn);
        else parentEl.appendChild(active.placeholderEl);
        return;
    }
    const beforeEl = ordered[idx];
    if (beforeEl && active.placeholderEl !== beforeEl.previousSibling) {
        parentEl.insertBefore(active.placeholderEl, beforeEl);
    }
}

function __maybeStepProgramGrid(active, pointerX, pointerY) {
    if (!active?.parentEl || !active.placeholderEl) return;

    const STEP_COOLDOWN_MS = 165;
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (active.lastGridStepAt && now - active.lastGridStepAt < STEP_COOLDOWN_MS) return;

    const ordered = __programItemsVisualOrder(active.parentEl, active.itemEl);
    if (!ordered.length) return;

    let slot = active.slotIndex;
    if (slot == null) slot = active.originIndex;
    slot = Math.max(0, Math.min(ordered.length, slot | 0));

    const hole = __programHoleCellFromSlot(ordered, slot);
    const idealCell = __idealProgramCellFromPointer(active.parentEl, pointerX, pointerY);
    const ideal = __programSlotIndexFromCell(ordered, idealCell);

    if (ideal === slot) return;

    let dr = idealCell.row - hole.row;
    let dc = idealCell.col - hole.col;
    if (dr === 0 && dc === 0) return;

    let nextCell = { row: hole.row, col: hole.col };
    if (Math.abs(dr) >= Math.abs(dc) && dr !== 0) {
        nextCell = { row: hole.row + Math.sign(dr), col: hole.col };
    } else if (dc !== 0) {
        nextCell = { row: hole.row, col: hole.col + Math.sign(dc) };
    }

    const nextSlot = __programSlotIndexFromCell(ordered, nextCell);
    if (nextSlot === slot) return;

    active.lastGridStepAt = now;
    active.slotIndex = nextSlot;
    __applyProgramSlotIndex(active, nextSlot);

    const children = [...active.parentEl.children];
    let phIndexAmongPrograms = 0;
    for (const el of children) {
        if (el === active.placeholderEl) break;
        if (el.classList?.contains('program-item')) phIndexAmongPrograms += 1;
    }
    active.didChange = phIndexAmongPrograms !== active.originIndex;
}

let __programReorderAutoScrollRaf = 0;

function __stopProgramReorderAutoScroll() {
    if (__programReorderAutoScrollRaf) {
        cancelAnimationFrame(__programReorderAutoScrollRaf);
        __programReorderAutoScrollRaf = 0;
    }
}

function __scheduleProgramReorderAutoScroll(active, clientX, clientY) {
    if (!active?.ghostEl) return;
    const rootEl = document.getElementById('root');
    if (!rootEl) return;

    const EDGE_PX = 72;
    const MAX_STEP = 22;

    active.lastPointerX = clientX;
    active.lastPointerY = clientY;

    const step = () => {
        __programReorderAutoScrollRaf = 0;
        if (!__activeProgramReorder || __activeProgramReorder !== active) return;

        const py = active.lastPointerY;
        const px = active.lastPointerX;

        const vh = window.innerHeight || document.documentElement.clientHeight || 0;
        let dy = 0;
        if (py < EDGE_PX) {
            dy = -Math.ceil(((EDGE_PX - py) / EDGE_PX) * MAX_STEP);
        } else if (py > vh - EDGE_PX) {
            dy = Math.ceil(((py - (vh - EDGE_PX)) / EDGE_PX) * MAX_STEP);
        }

        if (dy) {
            const prevTop = rootEl.scrollTop;
            rootEl.scrollTop = Math.max(0, Math.min(rootEl.scrollHeight - rootEl.clientHeight, prevTop + dy));
            const applied = rootEl.scrollTop - prevTop;
            if (applied) {
                active.pointerOffsetY -= applied;
                __maybeStepProgramGrid(active, px, py);
                __syncProgramReorderGhost(active, px, py);
            }
        }

        const vh2 = window.innerHeight || document.documentElement.clientHeight || 0;
        if (py < EDGE_PX || py > vh2 - EDGE_PX) {
            __programReorderAutoScrollRaf = requestAnimationFrame(step);
        }
    };

    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    if (clientY < EDGE_PX || clientY > vh - EDGE_PX) {
        if (!__programReorderAutoScrollRaf) {
            __programReorderAutoScrollRaf = requestAnimationFrame(step);
        }
    }
}

async function finishProgramReorder(saveChanges = true) {
    const active = __activeProgramReorder;
    if (!active) return;

    __activeProgramReorder = null;
    clearTrainingReorderSafetyTimer(active);
    active.cancelInputListeners?.();
    __stopProgramReorderAutoScroll();

    if (active.ghostEl) {
        active.ghostEl.remove();
        active.ghostEl = null;
    }

    if (active.placeholderEl && active.placeholderEl.parentElement) {
        active.parentEl.insertBefore(active.itemEl, active.placeholderEl);
        active.placeholderEl.remove();
        active.placeholderEl = null;
    }

    if (active.restoreStyle) {
        active.itemEl.style.height = active.restoreStyle.height;
        active.itemEl.style.minHeight = active.restoreStyle.minHeight;
        active.itemEl.style.margin = active.restoreStyle.margin;
        active.itemEl.style.padding = active.restoreStyle.padding;
        active.itemEl.style.border = active.restoreStyle.border;
        active.itemEl.style.overflow = active.restoreStyle.overflow;
        active.itemEl.style.visibility = active.restoreStyle.visibility;
        active.itemEl.style.opacity = active.restoreStyle.opacity;
        active.itemEl.style.display = active.restoreStyle.display;
        active.itemEl.style.pointerEvents = active.restoreStyle.pointerEvents;
    } else {
        active.itemEl.style.visibility = '';
        active.itemEl.style.height = '';
        active.itemEl.style.minHeight = '';
        active.itemEl.style.margin = '';
        active.itemEl.style.padding = '';
        active.itemEl.style.border = '';
        active.itemEl.style.overflow = '';
        active.itemEl.style.opacity = '';
        active.itemEl.style.display = '';
        active.itemEl.style.pointerEvents = '';
    }
    active.itemEl.classList.remove('program-item--reorder-active', 'program-item--dragging-source');

    if (!saveChanges || !active.didChange) {
        document.documentElement.classList.remove('program-reorder-lock');
        document.body.classList.remove('program-reorder-lock');
        return;
    }

    const orderedIds = [...active.parentEl.querySelectorAll('.program-item')].map((el) => el.dataset.id).filter(Boolean);
    const programById = new Map(active.programs.map((p) => [p.id, p]));
    const nextPrograms = orderedIds.map((id) => programById.get(id)).filter(Boolean);
    state.programs = nextPrograms;
    persistProgramsShellCache(state.programs);

    try {
        await updateProgramOrder(getUserProgramsCollection(), orderedIds);
        render();
    } catch (error) {
        console.error('Не удалось сохранить порядок программ:', error);
        state.programs = Array.isArray(active.programs) ? active.programs : [];
        persistProgramsShellCache(state.programs);
        showToast('Не удалось сохранить порядок');
        render();
    } finally {
        document.documentElement.classList.remove('program-reorder-lock');
        document.body.classList.remove('program-reorder-lock');
    }
}

function attachProgramReorderLongPress({ itemEl, parentEl }) {
    if (!itemEl || itemEl.dataset.programReorderBound === '1') return;
    itemEl.dataset.programReorderBound = '1';

    let pressTimer = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let reorderStarted = false;
    let pointerId = null;
    let touchId = null;
    let windowListenersBound = false;
    const DRAG_START_MOVE_PX = 6;

    const clearPressTimer = () => {
        if (pressTimer) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
        __pendingTrainingReorderCancels.delete(cancelProgramReorderInput);
    };

    const bindWindowListeners = () => {
        if (windowListenersBound) return;
        windowListenersBound = true;
        window.addEventListener('pointermove', handlePointerMove, { passive: false });
        window.addEventListener('pointerup', handlePointerEnd);
        window.addEventListener('pointercancel', handlePointerCancel);
        window.addEventListener('touchmove', handleTouchMove, { passive: false });
        window.addEventListener('touchend', handleTouchEnd);
        window.addEventListener('touchcancel', handleTouchCancel);
    };

    const beginReorder = () => {
        pressTimer = null;
        __pendingTrainingReorderCancels.delete(cancelProgramReorderInput);
        if (
            document.querySelector(`.${MODAL_TEXT_INPUT_CLASS}`)
            || __activeProgramReorder
            || !isTrainingReorderDomCurrent({ itemEl, parentEl, handleEl: itemEl })
        ) {
            cancelProgramReorderInput();
            return;
        }
        reorderStarted = true;
        itemEl.dataset.suppressClick = '1';
        clearModalButtonPressedState(itemEl);
        const rect = itemEl.getBoundingClientRect();
        const originIndex = [...parentEl.querySelectorAll('.program-item')].indexOf(itemEl);
        const placeholderEl = __createProgramReorderPlaceholder(itemEl);
        parentEl.insertBefore(placeholderEl, itemEl);
        // Не схлопываем карточку до 0px — иначе grid пересобирается и ghost "прыгает" в сторону.
        // Плейсхолдер держит ячейку, саму карточку прячем из потока (display:none).
        const restoreStyle = {
            height: itemEl.style.height,
            minHeight: itemEl.style.minHeight,
            margin: itemEl.style.margin,
            padding: itemEl.style.padding,
            border: itemEl.style.border,
            overflow: itemEl.style.overflow,
            visibility: itemEl.style.visibility,
            opacity: itemEl.style.opacity,
            display: itemEl.style.display,
            pointerEvents: itemEl.style.pointerEvents
        };

        const ghostEl = __createProgramReorderGhost(itemEl, rect);
        ghostEl.dataset.sourceId = itemEl.dataset.id || '';

        itemEl.classList.add('program-item--reorder-active', 'program-item--dragging-source');
        itemEl.style.opacity = '0';
        itemEl.style.pointerEvents = 'none';
        itemEl.style.display = 'none';

        __activeProgramReorder = {
            itemEl,
            parentEl,
            startX,
            startY,
            didChange: false,
            programs: state.programs.slice(),
            placeholderEl,
            ghostEl,
            pointerOffsetX: startX - rect.left,
            pointerOffsetY: startY - rect.top,
            originIndex,
            slotIndex: originIndex,
            lastGridStepAt: 0,
            ghostLiftPx: -6,
            restoreStyle,
            cancelInputListeners: cancelProgramReorderInput
        };
        armTrainingReorderSafetyTimer(__activeProgramReorder);

        document.documentElement.classList.add('program-reorder-lock');
        document.body.classList.add('program-reorder-lock');

        __applyProgramSlotIndex(__activeProgramReorder, originIndex);
        __syncProgramReorderGhost(__activeProgramReorder, lastX, lastY);
    };

    const removeWindowListeners = () => {
        if (!windowListenersBound) return;
        windowListenersBound = false;
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerEnd);
        window.removeEventListener('pointercancel', handlePointerCancel);
        window.removeEventListener('touchmove', handleTouchMove);
        window.removeEventListener('touchend', handleTouchEnd);
        window.removeEventListener('touchcancel', handleTouchCancel);
    };

    function cancelProgramReorderInput() {
        __pendingTrainingReorderCancels.delete(cancelProgramReorderInput);
        clearPressTimer();
        removeWindowListeners();
        pointerId = null;
        touchId = null;
        reorderStarted = false;
    }

    const handlePointerMove = (e) => {
        if (pointerId == null) return;
        if (e.pointerId !== pointerId) return;
        lastX = e.clientX;
        lastY = e.clientY;

        if (!reorderStarted) {
            if (Math.abs(lastX - startX) > DRAG_START_MOVE_PX || Math.abs(lastY - startY) > DRAG_START_MOVE_PX) {
                clearPressTimer();
            }
            return;
        }

        const active = __activeProgramReorder;
        if (!active) return;
        if (e.cancelable) e.preventDefault();
        __maybeStepProgramGrid(active, e.clientX, e.clientY);
        __syncProgramReorderGhost(active, e.clientX, e.clientY);
        __scheduleProgramReorderAutoScroll(active, e.clientX, e.clientY);
    };

    const getTrackedTouch = (touchList) => {
        if (touchId == null) return null;
        return [...touchList].find((t) => t.identifier === touchId) || null;
    };

    const handleTouchMove = (e) => {
        const touch = getTrackedTouch(e.touches);
        if (!touch) return;
        lastX = touch.clientX;
        lastY = touch.clientY;

        if (!reorderStarted) {
            if (Math.abs(lastX - startX) > DRAG_START_MOVE_PX || Math.abs(lastY - startY) > DRAG_START_MOVE_PX) {
                clearPressTimer();
            }
            return;
        }

        const active = __activeProgramReorder;
        if (!active) return;
        if (e.cancelable) e.preventDefault();
        __maybeStepProgramGrid(active, touch.clientX, touch.clientY);
        __syncProgramReorderGhost(active, touch.clientX, touch.clientY);
        __scheduleProgramReorderAutoScroll(active, touch.clientX, touch.clientY);
    };

    const handlePointerEnd = async () => {
        clearPressTimer();
        removeWindowListeners();
        const didReorder = reorderStarted;
        reorderStarted = false;
        pointerId = null;
        touchId = null;
        if (didReorder) await finishProgramReorder(true);
    };

    const handlePointerCancel = async () => {
        clearPressTimer();
        removeWindowListeners();
        const didReorder = reorderStarted;
        reorderStarted = false;
        pointerId = null;
        touchId = null;
        if (didReorder) await finishProgramReorder(false);
    };

    const handleTouchEnd = async (e) => {
        const ended = touchId != null && [...e.changedTouches].some((t) => t.identifier === touchId);
        if (!ended) return;
        clearPressTimer();
        removeWindowListeners();
        const didReorder = reorderStarted;
        reorderStarted = false;
        touchId = null;
        pointerId = null;
        if (didReorder) await finishProgramReorder(true);
    };

    const handleTouchCancel = async (e) => {
        const cancelled = touchId != null && [...e.changedTouches].some((t) => t.identifier === touchId);
        if (!cancelled) return;
        clearPressTimer();
        removeWindowListeners();
        const didReorder = reorderStarted;
        reorderStarted = false;
        touchId = null;
        pointerId = null;
        if (didReorder) await finishProgramReorder(false);
    };

    itemEl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') return;
        if (e.button != null && e.button !== 0) return;
        if (e.target.closest('.menu-btn')) return;
        if (__activeExerciseReorder || __activeProgramReorder) return;
        pointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        lastX = startX;
        lastY = startY;
        reorderStarted = false;
        clearPressTimer();
        __pendingTrainingReorderCancels.add(cancelProgramReorderInput);
        pressTimer = setTimeout(beginReorder, 360);
        bindWindowListeners();
    }, { passive: true });

    itemEl.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        if (e.target.closest('.menu-btn')) return;
        if (__activeExerciseReorder || __activeProgramReorder) return;
        const touch = e.changedTouches[0];
        touchId = touch.identifier;
        startX = touch.clientX;
        startY = touch.clientY;
        lastX = startX;
        lastY = startY;
        pointerId = null;
        reorderStarted = false;
        clearPressTimer();
        __pendingTrainingReorderCancels.add(cancelProgramReorderInput);
        pressTimer = setTimeout(beginReorder, 360);
        bindWindowListeners();
    }, { passive: true });
}

function __closeSwipe(swipeRoot) {
  if (!swipeRoot) return;
  setExerciseSwipeShadowSuppressed(swipeRoot, false);
  setExerciseSwipeActiveVisual(swipeRoot, false);
  closeSwipeRowVisual(swipeRoot, () => {});
  swipeRoot.classList.remove('open-left', 'open-right');

  if (__openSwipeRoot === swipeRoot) __openSwipeRoot = null;
}

function closeAllSwipes() {
  __closeSwipe(__openSwipeRoot);
}

function getExerciseItemForSwipe(swipeRoot) {
  if (!swipeRoot || typeof swipeRoot.closest !== 'function') return null;
  return swipeRoot.closest('.exercise-item');
}

function setExerciseSwipeShadowSuppressed(swipeRoot, suppressed) {
  const exerciseItem = getExerciseItemForSwipe(swipeRoot);
  if (!exerciseItem) return;
  exerciseItem.style.boxShadow = suppressed ? 'none' : '';
}

function setExerciseSwipeActiveVisual(swipeRoot, active) {
  if (!swipeRoot || !swipeRoot.classList) return;
  swipeRoot.classList.toggle('exercise-swipe--active', Boolean(active));
}

// Закрываем свайпы при любом клике вне
document.addEventListener('pointerdown', (e) => {
  if (!__openSwipeRoot) return;
  const path = e.composedPath ? e.composedPath() : [];
  if (!path.includes(__openSwipeRoot)) {
    __closeSwipe(__openSwipeRoot);
    e.stopPropagation();
  }
}, true);

// ===============================
// ✅ Подключение свайпа
// ===============================
function attachSwipeActions(swipeRoot, selectedProgram, exercise) {
  const content = swipeRoot.querySelector('.food-info-header-content') || swipeRoot.querySelector('.swipe-content');
  if (!content) return;

  const MAX_RIGHT = 168;

  swipeRoot.querySelector('.action-edit')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setExerciseSwipeShadowSuppressed(swipeRoot, false);
    setExerciseSwipeActiveVisual(swipeRoot, false);
    closeSwipeRowVisual(swipeRoot, () => {});
    openEditExerciseModal(selectedProgram, exercise);
  });

  swipeRoot.querySelector('.action-delete')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setExerciseSwipeShadowSuppressed(swipeRoot, false);
    setExerciseSwipeActiveVisual(swipeRoot, false);
    closeSwipeRowVisual(swipeRoot, () => {});
    openConfirmModal('Удалить упражнение?', async () => {
      const progRef = doc(getUserProgramsCollection(), selectedProgram.id);
      const filtered = selectedProgram.exercises.filter(ex => ex.id !== exercise.id);
      selectedProgram.exercises = filtered;
      try {
        await queueProgramExercisesSave(selectedProgram.id, selectedProgram.exercises, { errorMessage: 'Не удалось удалить упражнение' });
        render();
      } catch (_) {}
    });
  });

  if (swipeRoot.dataset.exerciseSwipeBound === '1') return;
  swipeRoot.dataset.exerciseSwipeBound = '1';

  attachSwipeRow({
    swipeRoot,
    contentEl: content,
    maxSwipe: MAX_RIGHT,
    rootSelectorForSameType: '.exercise-swipe',
    onSwipeActiveVisual: (root) => {
      setExerciseSwipeShadowSuppressed(root, true);
      setExerciseSwipeActiveVisual(root, true);
    },
    onSwipeClosedVisual: (root) => {
      setExerciseSwipeShadowSuppressed(root, false);
      setExerciseSwipeActiveVisual(root, false);
    },
    onBeforeOpen: (root) => {
      root.closest('.exercise-item')?.querySelectorAll('.set-swipe.open, .set-swipe.open-left').forEach((setSwipe) => {
        closeSwipeRowVisual(setSwipe);
      });
    },
    addDocumentClickOutside: true,
    edgeWidth: 0,
    edgeWidthLeft: 0,
    maxSwipeLeft: 0
  });
}

function __exercisePlaceholderSlotIndex(parentEl, ph, draggedEl) {
  const layoutItems = __exerciseReorderLayoutItems(parentEl, draggedEl);
  let el = ph.nextElementSibling;
  while (el && (!(el instanceof HTMLElement) || el.style.display === 'none')) {
    el = el.nextElementSibling;
  }
  if (!el || !el.classList?.contains('exercise-item')) return layoutItems.length;
  const idx = layoutItems.indexOf(el);
  return idx < 0 ? layoutItems.length : idx;
}

function updateExerciseReorderVisual(active) {
  if (!active?.placeholderEl || !active?.parentEl) return;
  const layoutItems = __exerciseReorderLayoutItems(active.parentEl, active.itemEl);
  const ph = active.placeholderEl;
  const currentIndex = __exercisePlaceholderSlotIndex(active.parentEl, ph, active.itemEl);
  const lastIndex = layoutItems.length;
  ph.classList.toggle('exercise-reorder-placeholder--can-up', currentIndex > 0);
  ph.classList.toggle('exercise-reorder-placeholder--can-down', currentIndex >= 0 && currentIndex < lastIndex);
}

function refreshExerciseOrderNumbers(parentEl) {
  if (!parentEl) return;
  const dragged = [...parentEl.querySelectorAll('.exercise-item.exercise-item--dragging-source')][0];
  const layoutItems = __exerciseReorderLayoutItems(parentEl, dragged || null);
  layoutItems.forEach((itemEl, index) => {
    const numberEl = itemEl.querySelector('.exercise-number');
    if (numberEl) numberEl.textContent = `${index + 1}.`;
  });
}

function moveExerciseInReorder(active, direction) {
  if (!active?.placeholderEl || !active?.parentEl || !direction) return false;

  const parentEl = active.parentEl;
  const ph = active.placeholderEl;
  const layoutItems = __exerciseReorderLayoutItems(parentEl, active.itemEl);
  const effectiveFrom = __exercisePlaceholderSlotIndex(parentEl, ph, active.itemEl);
  const toIndex = effectiveFrom + direction;

  if (effectiveFrom < 0 || toIndex < 0 || toIndex > layoutItems.length) return false;

  const beforeRects = new Map();
  layoutItems.forEach((el) => {
    beforeRects.set(el, el.getBoundingClientRect());
  });

  if (direction < 0) {
    const beforeEl = layoutItems[toIndex];
    if (beforeEl) parentEl.insertBefore(ph, beforeEl);
  } else if (toIndex >= layoutItems.length) {
    parentEl.appendChild(ph);
  } else {
    const beforeEl = layoutItems[toIndex];
    if (beforeEl) parentEl.insertBefore(ph, beforeEl);
  }

  const afterLayout = __exerciseReorderLayoutItems(parentEl, active.itemEl);
  afterLayout.forEach((el) => {
    const before = beforeRects.get(el);
    if (!before) return;
    const after = el.getBoundingClientRect();
    const dy = before.top - after.top;
    if (!dy) return;

    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    void el.offsetHeight;
    el.style.transition = 'transform 160ms ease';
    el.style.transform = '';
    window.setTimeout(() => {
      if (el.style.transition === 'transform 160ms ease') el.style.transition = '';
    }, 190);
  });

  active.didChange = true;
  refreshExerciseOrderNumbers(active.parentEl);
  updateExerciseReorderVisual(active);
  return true;
}

async function finishExerciseReorder(saveChanges = true) {
  const active = __activeExerciseReorder;
  if (!active) return;

  __activeExerciseReorder = null;
  clearTrainingReorderSafetyTimer(active);
  active.cancelInputListeners?.();

  if (active.ghostEl) {
    active.ghostEl.remove();
    active.ghostEl = null;
  }

  if (active.placeholderEl && active.placeholderEl.parentElement) {
    active.parentEl.insertBefore(active.itemEl, active.placeholderEl);
    active.placeholderEl.remove();
    active.placeholderEl = null;
  }

  active.itemEl.style.transform = '';
  if (active.restoreExerciseStyle) {
    active.itemEl.style.visibility = active.restoreExerciseStyle.visibility;
    active.itemEl.style.opacity = active.restoreExerciseStyle.opacity;
    active.itemEl.style.display = active.restoreExerciseStyle.display;
    active.itemEl.style.pointerEvents = active.restoreExerciseStyle.pointerEvents;
  } else {
    active.itemEl.style.visibility = '';
    active.itemEl.style.opacity = '';
    active.itemEl.style.display = '';
    active.itemEl.style.pointerEvents = '';
  }
  active.itemEl.classList.remove(
    'exercise-item--reorder-active',
    'exercise-item--can-move-up',
    'exercise-item--can-move-down',
    'exercise-item--dragging-source'
  );
  if (active.placeholderEl) {
    active.placeholderEl.classList.remove('exercise-reorder-placeholder--can-up', 'exercise-reorder-placeholder--can-down');
  }
  if (active.headerEl) active.headerEl.dataset.suppressClick = '0';
  document.documentElement.classList.remove('exercise-reorder-lock');
  document.body.classList.remove('exercise-reorder-lock');

  if (!saveChanges || !active.didChange) return;

  active.selectedProgram.exercises = __exerciseReorderLayoutItems(active.parentEl, null)
    .map((itemEl) => active.exerciseMap.get(itemEl.dataset.exId))
    .filter(Boolean);

  try {
    void queueProgramExercisesSave(active.selectedProgram.id, active.selectedProgram.exercises, {
      delayMs: 240,
      errorMessage: 'Не удалось сохранить порядок упражнений'
    }).catch((error) => {
      console.error('Не удалось сохранить порядок упражнений:', error);
      active.selectedProgram.exercises = active.originalExercises;
      render();
    });
    render();
  } catch (error) {
    console.error('Не удалось сохранить порядок упражнений:', error);
    active.selectedProgram.exercises = active.originalExercises;
    showToast('Не удалось сохранить порядок');
    render();
  }
}

function cancelActiveTrainingReorders() {
  [...__pendingTrainingReorderCancels].forEach((cancelPendingInput) => {
    try {
      cancelPendingInput();
    } catch (_) {}
  });
  __pendingTrainingReorderCancels.clear();

  // finish* performs all DOM restoration synchronously before its first await.
  void finishSetReorder(false);
  void finishExerciseReorder(false);
  void finishProgramReorder(false);

  document.querySelectorAll(
    '.set-reorder-ghost, .exercise-reorder-ghost, .program-reorder-ghost, '
    + '.set-reorder-placeholder, .exercise-reorder-placeholder, .program-reorder-placeholder'
  ).forEach((element) => element.remove());

  document.documentElement.classList.remove('exercise-reorder-lock', 'program-reorder-lock');
  document.body.classList.remove('exercise-reorder-lock', 'program-reorder-lock');
}

function attachExerciseReorderLongPress({ headerEl, itemEl, swipeRoot, selectedProgram, exercise }) {
  if (!headerEl || headerEl.dataset.exerciseReorderBound === '1') return;
  headerEl.dataset.exerciseReorderBound = '1';

  let pointerId = null;
  let touchId = null;
  let pressTimer = null;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let reorderStarted = false;
  const STEP_COOLDOWN_MS = 140;
  // Чуть чувствительнее (~20%): меньше "запас" у середины соседней карточки
  const MID_CROSS_PADDING_PX = 5;

  const shouldStepNow = (active, now) => {
    const last = active?.lastStepAt || 0;
    if (now - last < STEP_COOLDOWN_MS) return false;
    active.lastStepAt = now;
    return true;
  };

  const tryStepByPointerY = (active, pointerY) => {
    if (!active?.itemEl || !active?.parentEl || !active.placeholderEl) return;
    const layoutItems = __exerciseReorderLayoutItems(active.parentEl, active.itemEl);
    const slot = __exercisePlaceholderSlotIndex(active.parentEl, active.placeholderEl, active.itemEl);

    const prev = slot > 0 ? layoutItems[slot - 1] : null;
    const next = slot < layoutItems.length ? layoutItems[slot] : null;

    // Вверх: переставляем только когда палец пересёк середину предыдущего элемента (с небольшим запасом).
    if (prev) {
      const r = prev.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (pointerY < mid - MID_CROSS_PADDING_PX) {
        moveExerciseInReorder(active, -1);
        return;
      }
    }

    // Вниз: переставляем только когда палец пересёк середину следующего элемента (с небольшим запасом).
    if (next) {
      const r = next.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (pointerY > mid + MID_CROSS_PADDING_PX) {
        moveExerciseInReorder(active, 1);
      }
    }
  };

  const clearPressTimer = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    __pendingTrainingReorderCancels.delete(cancelExerciseReorderInput);
  };

  const suppressNextClick = () => {
    headerEl.dataset.suppressClick = '1';
  };

  const beginReorder = () => {
    pressTimer = null;
    __pendingTrainingReorderCancels.delete(cancelExerciseReorderInput);
    const parentEl = itemEl.parentElement;
    if (
      document.querySelector(`.${MODAL_TEXT_INPUT_CLASS}`)
      || __activeExerciseReorder
      || !swipeRoot.isConnected
      || !isTrainingReorderDomCurrent({ itemEl, parentEl, handleEl: headerEl })
    ) {
      cancelExerciseReorderInput();
      return;
    }

    reorderStarted = true;
    suppressNextClick();
    closeAllSwipes();

    try {
      if (pointerId != null) headerEl.setPointerCapture?.(pointerId);
    } catch (_) {
      /* noop */
    }

    const rect = itemEl.getBoundingClientRect();
    const originIndex = [...parentEl.querySelectorAll('.exercise-item')].indexOf(itemEl);
    const placeholderEl = __createExerciseReorderPlaceholder(itemEl);
    parentEl.insertBefore(placeholderEl, itemEl);
    const ghostEl = __createExerciseReorderGhost(itemEl, rect);

    const restoreExerciseStyle = {
      visibility: itemEl.style.visibility,
      opacity: itemEl.style.opacity,
      display: itemEl.style.display,
      pointerEvents: itemEl.style.pointerEvents
    };

    __activeExerciseReorder = {
      selectedProgram,
      exerciseId: exercise.id,
      headerEl,
      itemEl,
      parentEl,
      exerciseMap: new Map(selectedProgram.exercises.map((ex) => [String(ex.id), ex])),
      originalExercises: selectedProgram.exercises.slice(),
      didChange: false,
      startY: lastY,
      placeholderEl,
      ghostEl,
      exerciseStartX: startX,
      exerciseStartY: lastY,
      exerciseGhostLiftPx: -6,
      restoreExerciseStyle,
      originIndex,
      cancelInputListeners: cancelExerciseReorderInput
    };
    armTrainingReorderSafetyTimer(__activeExerciseReorder);

    itemEl.classList.add('exercise-item--reorder-active', 'exercise-item--dragging-source');
    itemEl.style.opacity = '0';
    itemEl.style.pointerEvents = 'none';
    itemEl.style.display = 'none';
    document.documentElement.classList.add('exercise-reorder-lock');
    document.body.classList.add('exercise-reorder-lock');

    __updateExerciseReorderGhostPos(__activeExerciseReorder, startX, lastY);
    updateExerciseReorderVisual(__activeExerciseReorder);
  };

  const handlePointerDown = (e) => {
    if (e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('.edit-note-btn, .action-btn, input, textarea, select, a')) return;
    if (swipeRoot.classList.contains('open') || swipeRoot.classList.contains('open-left') || swipeRoot.classList.contains('open-right')) return;
    if (__activeExerciseReorder) return;

    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    lastY = e.clientY;
    reorderStarted = false;
    clearPressTimer();
    __pendingTrainingReorderCancels.add(cancelExerciseReorderInput);
    pressTimer = setTimeout(beginReorder, 320);
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerCancel);
  };

  const handlePointerMove = (e) => {
    if (e.pointerId !== pointerId) return;

    lastY = e.clientY;

    if (!reorderStarted) {
      if (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10) {
        clearPressTimer();
      }
      return;
    }

    const active = __activeExerciseReorder;
    if (!active) return;

    if (e.cancelable) e.preventDefault();

    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (shouldStepNow(active, now)) {
      tryStepByPointerY(active, e.clientY);
    }
    __updateExerciseReorderGhostPos(active, e.clientX, e.clientY);
  };

  const removeTouchWindowListeners = () => {
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
    window.removeEventListener('touchcancel', handleTouchCancel);
  };

  const getTrackedTouch = (touchList) => {
    if (touchId == null) return null;
    return [...touchList].find((touch) => touch.identifier === touchId) || null;
  };

  const handleTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    if (e.target.closest('.edit-note-btn, .action-btn, input, textarea, select, a')) return;
    if (swipeRoot.classList.contains('open') || swipeRoot.classList.contains('open-left') || swipeRoot.classList.contains('open-right')) return;
    if (__activeExerciseReorder) return;

    const touch = e.changedTouches[0];
    touchId = touch.identifier;
    startX = touch.clientX;
    startY = touch.clientY;
    lastY = touch.clientY;
    reorderStarted = false;
    clearPressTimer();
    __pendingTrainingReorderCancels.add(cancelExerciseReorderInput);
    pressTimer = setTimeout(beginReorder, 320);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
    window.addEventListener('touchcancel', handleTouchCancel);
  };

  const handleTouchMove = (e) => {
    const touch = getTrackedTouch(e.touches);
    if (!touch) return;

    lastY = touch.clientY;

    if (!reorderStarted) {
      if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) {
        clearPressTimer();
      }
      return;
    }

    const active = __activeExerciseReorder;
    if (!active) return;

    if (e.cancelable) e.preventDefault();

    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (shouldStepNow(active, now)) {
      tryStepByPointerY(active, touch.clientY);
    }
    __updateExerciseReorderGhostPos(active, touch.clientX, touch.clientY);
  };

  const releasePointer = () => {
    if (pointerId == null) return;
    try {
      headerEl.releasePointerCapture?.(pointerId);
    } catch (_) {
      /* noop */
    }
    pointerId = null;
  };

  const removeWindowListeners = () => {
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerEnd);
    window.removeEventListener('pointercancel', handlePointerCancel);
  };

  function cancelExerciseReorderInput() {
    __pendingTrainingReorderCancels.delete(cancelExerciseReorderInput);
    clearPressTimer();
    removeWindowListeners();
    removeTouchWindowListeners();
    releasePointer();
    touchId = null;
    reorderStarted = false;
  }

  const handlePointerEnd = async () => {
    clearPressTimer();
    removeWindowListeners();
    releasePointer();

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishExerciseReorder(true);
    }
  };

  const handlePointerCancel = async () => {
    clearPressTimer();
    removeWindowListeners();
    releasePointer();

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishExerciseReorder(false);
    }
  };

  const handleTouchEnd = async (e) => {
    const trackedTouchEnded = touchId != null && [...e.changedTouches].some((touch) => touch.identifier === touchId);
    if (!trackedTouchEnded) return;

    clearPressTimer();
    removeTouchWindowListeners();
    touchId = null;

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishExerciseReorder(true);
    }
  };

  const handleTouchCancel = async (e) => {
    const trackedTouchCancelled = touchId != null
      && [...e.changedTouches].some((touch) => touch.identifier === touchId);
    if (!trackedTouchCancelled) return;

    clearPressTimer();
    removeTouchWindowListeners();
    touchId = null;

    const didReorder = reorderStarted;
    reorderStarted = false;

    if (didReorder) {
      await finishExerciseReorder(false);
    }
  };

  headerEl.addEventListener('pointerdown', handlePointerDown);
  headerEl.addEventListener('touchstart', handleTouchStart, { passive: true });
}


// ===============================
// === done при свапе по подходу
// ===============================


const SET_ROW_CONFIRM_STATIC_SVG = `
    <svg class="set-row-confirm-icon set-row-confirm-icon--static" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
        <title>Confirm Circle SVG Icon</title>
        <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
            <path d="M3 12c0 -4.97 4.03 -9 9 -9c4.97 0 9 4.03 9 9c0 4.97 -4.03 9 -9 9c-4.97 0 -9 -4.03 -9 -9Z"></path>
            <path d="M8 12l3 3l5 -5"></path>
        </g>
    </svg>`;

const SET_ROW_CONFIRM_ANIMATED_SVG = `
    <svg class="set-row-confirm-icon set-row-confirm-icon--animated" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
        <title>Confirm Circle SVG Icon</title>
        <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
            <path stroke-dasharray="60" stroke-dashoffset="60" d="M3 12c0 -4.97 4.03 -9 9 -9c4.97 0 9 4.03 9 9c0 4.97 -4.03 9 -9 9c-4.97 0 -9 -4.03 -9 -9Z">
                <animate fill="freeze" attributeName="stroke-dashoffset" dur="0.6s" values="60;0"></animate>
            </path>
            <path stroke-dasharray="14" stroke-dashoffset="14" d="M8 12l3 3l5 -5">
                <animate fill="freeze" attributeName="stroke-dashoffset" begin="0.6s" dur="0.2s" to="0"></animate>
            </path>
        </g>
    </svg>`;

function renderSetRowConfirmIcon(confirmBlock, animated = false) {
    if (!(confirmBlock instanceof HTMLElement)) return;
    confirmBlock.classList.toggle('set-row-confirm--animated', Boolean(animated));
    confirmBlock.classList.toggle('set-row-confirm--static', !animated);
    confirmBlock.innerHTML = animated ? SET_ROW_CONFIRM_ANIMATED_SVG : SET_ROW_CONFIRM_STATIC_SVG;
    if (animated) {
        requestAnimationFrame(() => restartSetRowConfirmAnimation(confirmBlock));
    }
}

function getSvgAnimationDelayMs(animationEl) {
    const raw = String(animationEl?.getAttribute('begin') || '').trim();
    if (!raw) return 0;
    if (raw.endsWith('ms')) return Math.max(0, Number.parseFloat(raw) || 0);
    if (raw.endsWith('s')) return Math.max(0, (Number.parseFloat(raw) || 0) * 1000);
    return Math.max(0, Number.parseFloat(raw) || 0);
}

function restartSetRowConfirmAnimation(confirmBlock) {
    const svg = confirmBlock?.querySelector?.('.set-row-confirm-icon--animated');
    if (!svg) return;

    try {
        svg.pauseAnimations?.();
        svg.setCurrentTime?.(0);
        svg.unpauseAnimations?.();
    } catch (_) {}

    svg.querySelectorAll('animate').forEach((animationEl) => {
        const delayMs = getSvgAnimationDelayMs(animationEl);
        window.setTimeout(() => {
            if (!animationEl.isConnected || typeof animationEl.beginElement !== 'function') return;
            try {
                animationEl.beginElement();
            } catch (_) {}
        }, delayMs);
    });
}

function syncSetRowConfirmIcon(setRow, animated = false) {
    if (!(setRow instanceof HTMLElement)) return;
    renderSetRowConfirmIcon(setRow.querySelector('.set-row-confirm'), animated);
}

function cloneExercisesWithoutSetDoneFlags(exercises = []) {
    const snapshot = JSON.parse(JSON.stringify(Array.isArray(exercises) ? exercises : []));
    snapshot.forEach((exercise) => {
        if (!Array.isArray(exercise?.sets)) return;
        exercise.sets.forEach((set) => {
            if (set && typeof set === 'object') {
                delete set.done;
            }
        });
    });
    return snapshot;
}

function queueProgramSetDoneStateSave(programId, exercises) {
    if (!programId || !Array.isArray(exercises)) return;
    void queueProgramExercisesSave(programId, exercises, {
        delayMs: 0,
        errorMessage: 'Не удалось сохранить отметку подхода'
    }).catch(() => {});
}

function createSetRowArrow() {
    const setArrow = createElement('span', 'set-row-arrow');
    setArrow.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Arrow-drop-right-line SVG Icon</title><path fill="currentColor" d="M12.172 12L9.343 9.173l1.415-1.414L15 12l-4.242 4.242l-1.415-1.414z"></path></svg>';
    return setArrow;
}

const SET_SWIPE_DELETE_WIDTH = 120;
const SET_SWIPE_DELETE_ICON = `
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <title>Удалить подход</title>
        <path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path>
        <path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5A.75.75 0 0 0 14.998 16.794l.5-8.5Z"></path>
    </svg>`;

function attachSetSwipeDelete({ setRow, selectedProgram, exercise, groupStart, groupLength }) {
    if (!setRow || setRow.dataset.setSwipeDeleteBound === '1') return null;
    setRow.dataset.setSwipeDeleteBound = '1';

    const swipeContent = createElement('div', 'set-swipe-content swipe-content');
    const setContent = createElement('div', 'set-swipe-row');
    while (setRow.firstChild) {
        setContent.append(setRow.firstChild);
    }

    const actions = createElement('div', 'set-swipe-actions swipe-actions');
    const deleteSlot = createElement('div', 'set-swipe-delete-slot');
    const deleteBtn = createElement('button', 'action-btn action-delete set-action-delete');
    deleteBtn.type = 'button';
    deleteBtn.setAttribute('aria-label', 'Удалить подход');
    deleteBtn.innerHTML = SET_SWIPE_DELETE_ICON;
    attachPressedClassEffect(deleteBtn, 'exercise-action-delete-pressed');

    deleteBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        closeSwipeRowVisual(setRow);

        const deleteMessage = groupLength > 1
            ? 'Удалить подход со всеми сетами дропа?'
            : 'Удалить этот подход?';

        openConfirmModal(deleteMessage, () => {
            const currentProgram = state.programs.find((program) => program.id === selectedProgram.id);
            const currentExercise = currentProgram?.exercises?.find((item) => item.id === exercise.id);
            if (!currentProgram || !currentExercise || !Array.isArray(currentExercise.sets)) return;
            if (groupStart < 0 || groupStart >= currentExercise.sets.length) return;

            const [currentGroupStart, currentGroupEnd] = __getDropSetGroupBounds(currentExercise, groupStart);
            currentExercise.sets.splice(currentGroupStart, currentGroupEnd - currentGroupStart + 1);

            if (currentExercise.sets.length === 0) {
                currentProgram.exercises = currentProgram.exercises.filter((item) => item.id !== exercise.id);
            }

            void queueProgramExercisesSave(currentProgram.id, currentProgram.exercises, {
                errorMessage: 'Не удалось сохранить изменения тренировки'
            }).catch(() => {});
            if (currentExercise.sets.length === 0) {
                render();
            } else {
                refreshProgramDetailsExerciseSets(currentProgram.id, currentExercise.id);
            }
        });
    });

    deleteSlot.append(deleteBtn);
    actions.append(deleteSlot);
    setRow.classList.add('set-swipe');
    swipeContent.append(setContent, actions);
    setRow.append(swipeContent);

    attachSwipeRow({
        swipeRoot: setRow,
        contentEl: swipeContent,
        maxSwipe: SET_SWIPE_DELETE_WIDTH,
        rootSelectorForSameType: '.set-swipe',
        onBeforeOpen: () => {
            setRow
                .closest('.exercise-item')
                ?.querySelectorAll('.exercise-swipe.open, .exercise-swipe.open-left')
                .forEach((exerciseSwipe) => {
                    __closeSwipe(exerciseSwipe);
                });
        }
    });

    return swipeContent;
}

function enableSwipeDone(setRow, setsArg, options = {}) {
    const syncSets = Array.isArray(setsArg) ? setsArg : [setsArg];
    const swipeContent = options.swipeContent instanceof HTMLElement
        ? options.swipeContent
        : setRow;
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let isSwipe = false;
    let dragged = false;
    let panAxis = null;

    setRow.addEventListener("touchstart", (e) => {
        if (setRow.dataset.setReorderLock === '1') return;
        if (!e.touches || !e.touches.length) return;
        if (setRow.classList.contains('open') || setRow.classList.contains('open-left')) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        currentX = startX;
        isSwipe = true;
        dragged = false;
        panAxis = null;
    }, { passive: true });

    setRow.addEventListener("touchmove", (e) => {
        if (setRow.dataset.setReorderLock === '1') return;
        if (!isSwipe || !e.touches || !e.touches.length) return;

        currentX = e.touches[0].clientX;
        const deltaX = currentX - startX;
        const deltaY = e.touches[0].clientY - startY;

        if (!panAxis) {
            panAxis = resolveSwipePanAxis(deltaX, deltaY);
            if (panAxis == null) return;
            if (panAxis === "y") {
                isSwipe = false;
                return;
            }
        }

        if (panAxis !== "x") return;

        // Влево работает только swipe-слой удаления. Выполнение подхода - строго вправо.
        if (deltaX <= 0) {
            isSwipe = false;
            return;
        }

        if (e.cancelable) e.preventDefault();

        const diff = deltaX;
        if (Math.abs(diff) > 10) {
            swipeContent.style.transition = 'none';
            swipeContent.style.transform = `translateX(${diff * 0.3}px)`;
            dragged = true;
        }
    }, { passive: false });

    setRow.addEventListener("touchend", (e) => {
        if (setRow.dataset.setReorderLock === '1') {
            isSwipe = false;
            dragged = false;
            panAxis = null;
            swipeContent.style.transform = "translateX(0)";
            return;
        }
        panAxis = null;
        if (!isSwipe) return;
        isSwipe = false;

        const diff = (e.changedTouches && e.changedTouches[0]
            ? e.changedTouches[0].clientX
            : currentX) - startX;

        if (Math.abs(diff) > 45) {
            const newDone = !syncSets[0].done;
            syncSets.forEach((s) => { s.done = newDone; });
            setRow.classList.toggle("done", newDone);
            syncSetRowConfirmIcon(setRow, newDone);
            queueProgramSetDoneStateSave(options.programId, options.exercises);
        }

        swipeContent.style.transition = `transform ${SWIPE_SPRING_MS}ms ${SWIPE_SPRING_EASE}`;
        swipeContent.style.transform = "translateX(0)";
        window.setTimeout(() => {
            if (swipeContent.style.transition === `transform ${SWIPE_SPRING_MS}ms ${SWIPE_SPRING_EASE}`) {
                swipeContent.style.transition = '';
            }
        }, SWIPE_SPRING_MS + 40);

        if (dragged) {
            setRow._preventClick = true;
            setTimeout(() => { setRow._preventClick = false; }, 120);
        }
    });
}





// =================================================================
// 🌟 ФУНКЦИЯ: Отображение деталей программы с упражнениями (исправлено)
// =================================================================
function createProgramDetailsSummarySetsContainer(exercise, isExpanded) {
    const summarySetsContainer = createElement('div', `summary-sets-container ${!isExpanded ? 'visible' : ''}`);
    if (!Array.isArray(exercise?.sets) || !exercise.sets.length) return summarySetsContainer;

    let si = 0;
    while (si < exercise.sets.length) {
        if (exercise.sets[si].continuation) {
            si++;
            continue;
        }
        const [gs, ge] = __getDropSetGroupBounds(exercise, si);
        const groupSlice = exercise.sets.slice(gs, ge + 1);
        const nonEmptyParts = groupSlice.filter((st) => (st.weight && st.weight.trim() !== '') || (st.reps && st.reps.trim() !== ''));
        if (nonEmptyParts.length) {
            const chipOrd = __getApproachOrdinalForSet(exercise.sets, gs);
            const chipText = `${chipOrd}. ${nonEmptyParts.map((st) => `${st.weight || '0'} кг x ${st.reps || '0'} пов`).join(' · ')}`;
            const isMainChip = groupSlice.some((st) => st.isMain);
            const summarySpan = createElement('span', isMainChip ? 'main-set' : '', chipText);
            summarySetsContainer.append(summarySpan);
        }
        si = ge + 1;
    }

    return summarySetsContainer;
}

function appendProgramDetailsSetRows(setsContainer, selectedProgram, exercise) {
    if (!setsContainer || !selectedProgram || !exercise || !Array.isArray(exercise.sets)) return;

    let setIndex = 0;
    while (setIndex < exercise.sets.length) {
        if (exercise.sets[setIndex].continuation) {
            setIndex++;
            continue;
        }
        const [gStart, gEnd] = __getDropSetGroupBounds(exercise, setIndex);
        const groupSets = exercise.sets.slice(gStart, gEnd + 1);
        const isDropGroup = groupSets.length > 1;
        const headSet = groupSets[0];

        const setRow = createElement('div', `set-row ${headSet.isMain ? 'main-set' : ''}${isDropGroup ? ' set-row--drop-group' : ''}`);
        attachPressedClassEffect(setRow, 'set-row-pressed', {
            activationDelayMs: 70,
            cancelOnMove: true,
            moveThreshold: 6
        });
        const approachOrd = __getApproachOrdinalForSet(exercise.sets, gStart);
        setRow.dataset.approachKey = `${String(exercise.id)}:${gStart}`;
        setRow.dataset.approachOrder = String(approachOrd);
        if (groupSets.some((s) => s.done)) {
            setRow.classList.add('done');
        }

        if (isDropGroup) {
            const stack = createElement('div', 'set-display-stack');
            groupSets.forEach((part, j) => {
                const line = createElement(
                    'div',
                    j === 0
                        ? 'set-display-line set-display-line--drop set-display-line--drop-root'
                        : 'set-display-line set-display-line--drop'
                );
                const displayWeight = part.weight || '...';
                const displayReps = part.reps || '...';
                const fullHtml = __formatSetDisplayKgReps(displayWeight, displayReps);
                const isLastInDrop = j === groupSets.length - 1;
                const treeCell = createElement('span', 'set-display-line__tree');
                treeCell.innerHTML = j === 0 ? __DROP_SET_TREE_ROOT_SVG : __dropSetTreeSvg(isLastInDrop);
                const ordSpan = createElement(
                    'span',
                    j === 0 ? 'set-display-line__ord' : 'set-display-line__ord set-display-line__ord--phantom'
                );
                ordSpan.textContent = `${approachOrd}.`;
                if (j !== 0) ordSpan.setAttribute('aria-hidden', 'true');
                const text = createElement('span', 'set-display-line__text');
                text.innerHTML = fullHtml;
                line.append(treeCell, ordSpan, text);
                stack.append(line);
            });
            const confirmSetBlock = createElement('div', 'set-row-confirm');
            renderSetRowConfirmIcon(confirmSetBlock, false);
            confirmSetBlock.style.gridColumn = '1';
            const setArrow = createSetRowArrow();
            setArrow.style.gridColumn = '6';
            setRow.append(confirmSetBlock, stack, setArrow);
        } else {
            const ordLabel = createElement('span', 'set-label', `${approachOrd}.`);
            const setText = createElement('span', 'set-display');
            const displayWeight = headSet.weight || '...';
            const displayReps = headSet.reps || '...';
            setText.innerHTML = __formatSetDisplayKgReps(displayWeight, displayReps);
            const confirmSetBlock = createElement('div', 'set-row-confirm');
            renderSetRowConfirmIcon(confirmSetBlock, false);
            confirmSetBlock.style.gridColumn = '1';
            const setArrow = createSetRowArrow();
            setArrow.style.gridColumn = '6';
            setRow.append(confirmSetBlock, ordLabel, setText, setArrow);
        }

        setRow.addEventListener('click', (e) => {
            if (setRow._preventClick) return;
            e.stopPropagation();
            openEditSetModal(selectedProgram.id, exercise.id, gStart, headSet);
        });

        const swipeContent = attachSetSwipeDelete({
            setRow,
            selectedProgram,
            exercise,
            groupStart: gStart,
            groupLength: gEnd - gStart + 1
        });
        enableSwipeDone(setRow, groupSets, {
            programId: selectedProgram.id,
            exercises: selectedProgram.exercises,
            swipeContent
        });
        attachSetReorderLongPress({
            setRow,
            selectedProgram,
            exercise
        });

        setsContainer.append(setRow);
        setIndex = gEnd + 1;
    }
}

function refreshProgramDetailsExerciseSets(programId, exerciseId) {
    if (state.currentPage !== 'programDetails' || state.selectedProgramIdForDetails !== programId) {
        render();
        return;
    }

    const selectedProgram = state.programs.find((program) => program.id === programId);
    const exercise = selectedProgram?.exercises?.find((item) => item.id === exerciseId);
    if (!selectedProgram || !exercise) {
        render();
        return;
    }

    const content = document.getElementById('program-details-content');
    const exerciseItem = content
        ? [...content.querySelectorAll('.exercise-item')].find((item) => item.dataset.exId === String(exerciseId))
        : null;
    if (!exerciseItem) {
        render();
        return;
    }

    const isExpanded = state.expandedExerciseId === exercise.id;
    const oldSummary = [...exerciseItem.children].find((item) => item.classList?.contains('summary-sets-container'));
    const newSummary = createProgramDetailsSummarySetsContainer(exercise, isExpanded);
    if (oldSummary) {
        oldSummary.replaceWith(newSummary);
    } else {
        const setsContainerForInsert = [...exerciseItem.children].find((item) => item.classList?.contains('sets-container'));
        exerciseItem.insertBefore(newSummary, setsContainerForInsert || null);
    }

    const setsContainer = [...exerciseItem.children].find((item) => item.classList?.contains('sets-container'));
    if (!setsContainer) {
        render();
        return;
    }

    [...setsContainer.children]
        .filter((child) => child.classList?.contains('set-row'))
        .forEach((child) => child.remove());

    const firstStaticChild = [...setsContainer.children]
        .find((child) => !child.classList?.contains('set-reorder-placeholder'));
    const rowsFragment = document.createDocumentFragment();
    appendProgramDetailsSetRows(rowsFragment, selectedProgram, exercise);
    setsContainer.insertBefore(rowsFragment, firstStaticChild || null);
}

function getProgramDetailsMediaPreserveKey(element) {
    if (!(element instanceof HTMLElement)) return '';
    const url = String(element.dataset.offlineMediaUrl || '').trim();
    if (!url) return '';
    const exerciseId = element.closest('.exercise-item')?.dataset?.exId || 'training';
    return [
        String(state.selectedProgramIdForDetails || ''),
        exerciseId,
        element.tagName,
        String(element.dataset.offlineMediaType || ''),
        url,
        String(element.className || '')
    ].join('|');
}

function takeProgramDetailsPreservedMediaNode(key, renderMap) {
    const renderList = key && renderMap instanceof Map ? renderMap.get(key) : null;
    if (Array.isArray(renderList) && renderList.length) {
        return renderList.shift();
    }

    const detachedList = key ? programDetailsDetachedMediaNodes.get(key) : null;
    if (Array.isArray(detachedList) && detachedList.length) {
        const node = detachedList.shift();
        if (detachedList.length === 0) {
            programDetailsDetachedMediaNodes.delete(key);
        }
        return node;
    }

    return null;
}

function rememberProgramDetailsDetachedMediaNodes(mediaMap) {
    if (!(mediaMap instanceof Map) || mediaMap.size === 0) return;

    mediaMap.forEach((list, key) => {
        if (!Array.isArray(list) || !key) return;
        list.forEach((node) => {
            if (!(node instanceof HTMLElement) || node.isConnected) return;
            const stored = programDetailsDetachedMediaNodes.get(key) || [];
            stored.push(node);
            programDetailsDetachedMediaNodes.set(key, stored);
        });
    });

    while (programDetailsDetachedMediaNodes.size > PROGRAM_DETAILS_DETACHED_MEDIA_LIMIT) {
        const firstKey = programDetailsDetachedMediaNodes.keys().next().value;
        if (!firstKey) break;
        programDetailsDetachedMediaNodes.delete(firstKey);
    }
}

function collectProgramDetailsMediaNodesForPreserve() {
    const content = document.getElementById('program-details-content');
    const mediaMap = new Map();
    if (!content) return mediaMap;

    content.querySelectorAll('img[data-offline-media-url], video[data-offline-media-url]').forEach((element) => {
        const key = getProgramDetailsMediaPreserveKey(element);
        if (!key) return;
        const list = mediaMap.get(key) || [];
        list.push(element);
        mediaMap.set(key, list);
    });

    return mediaMap;
}

function restoreProgramDetailsMediaNodes(mediaMap) {
    const content = document.getElementById('program-details-content');
    if (!content) return;

    content.querySelectorAll('img[data-offline-media-url], video[data-offline-media-url]').forEach((element) => {
        const key = getProgramDetailsMediaPreserveKey(element);
        const preserved = takeProgramDetailsPreservedMediaNode(key, mediaMap);
        if (!preserved || preserved === element || preserved.tagName !== element.tagName) return;

        preserved.className = element.className;
        preserved.style.cssText = element.style.cssText;
        preserved.dataset.offlineMediaUrl = element.dataset.offlineMediaUrl || '';
        preserved.dataset.offlineMediaType = element.dataset.offlineMediaType || '';
        if (element instanceof HTMLImageElement && preserved instanceof HTMLImageElement) {
            preserved.alt = element.alt || preserved.alt || '';
        }
        element.replaceWith(preserved);
    });

    rememberProgramDetailsDetachedMediaNodes(mediaMap);
}

function renderProgramDetailsPreservingMedia() {
    if (state.currentPage !== 'programDetails') {
        render();
        return;
    }
    const mediaMap = collectProgramDetailsMediaNodesForPreserve();
    isProgramDetailsMediaPreserveRender = true;
    try {
        render();
    } finally {
        isProgramDetailsMediaPreserveRender = false;
    }
    restoreProgramDetailsMediaNodes(mediaMap);
}

function renderProgramDetailsPage() {




    state.lastProgramsPage = 'programDetails';

    const selectedProgram = state.programs.find(p => p.id === state.selectedProgramIdForDetails);

    if (!selectedProgram) {
        state.currentPage = 'programsInCycle';
        state.selectedProgramIdForDetails = null;
        render();
        return;
    }

    warmProgramMediaFromLocalCache([selectedProgram], 'program-details');

    const contentContainer = createElement('div', 'program-details-page');
    contentContainer.id = 'program-details-content';
    contentContainer.addEventListener('click', (event) => {
        if (Date.now() >= suppressProgramDetailsTapUntil) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
    }, true);

    // Заголовок
    contentContainer.append(createElement('h3', 'program-details-page-title', selectedProgram.name));

    // -----------------------------
    // Список упражнений
    // -----------------------------
    if (!selectedProgram.exercises || selectedProgram.exercises.length === 0) {
        contentContainer.append(createElement('div', 'muted', 'Нет упражнений. Добавьте первое!'));
    } else {
        const exercisesListSection = createElement('div', 'list-section');

        selectedProgram.exercises.forEach((exercise, index) => {
            const isExpanded = state.expandedExerciseId === exercise.id;
            const hasNote = exercise.note && exercise.note.trim() !== '';

            const exerciseItem = createElement('div', 'exercise-item');
            exerciseItem.dataset.exId = exercise.id;

            // 1. — СОЗДАЁМ HEADER (но НЕ добавляем в DOM напрямую)
            const exerciseHeader = createElement('div', `exercise-header food-info-header ${isExpanded ? 'expanded' : ''}`);

exerciseHeader.addEventListener('click', (event) => {
    if (Date.now() < suppressProgramDetailsTapUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
    }
    if (exerciseHeader.dataset.suppressClick === '1') {
        exerciseHeader.dataset.suppressClick = '0';
        return;
    }
    state.expandedExerciseId =
        state.expandedExerciseId === exercise.id ? null : exercise.id;

    renderProgramDetailsPreservingMedia();
});


            const exerciseTitle = createElement('div', 'exercise-title');
            const exerciseTitleCopy = createElement('div', 'exercise-title-copy');
            exerciseTitleCopy.append(createElement('span', 'exercise-name', exercise.name));
            if (String(exercise.description || '').trim()) {
                exerciseTitleCopy.append(
                    createElement('div', 'exercise-description', exercise.description.trim())
                );
            }
            const exerciseTitleParts = [
                createElement('span', 'exercise-number', `${index + 1}.`)
            ];
            const exercisePhoto = normalizeExercisePhoto(exercise.photo || exercise.photoUrl);
            if (exercisePhoto?.url) {
                const photoBtn = createElement('button', 'exercise-title-photo');
                photoBtn.type = 'button';
                const photoImg = createElement('img', 'exercise-title-photo__img');
                applyOfflineMediaSource(photoImg, exercisePhoto.url, 'photo');
                photoImg.alt = 'Фото упражнения';
                photoBtn.append(photoImg);
                photoBtn.addEventListener('click', (event) => {
                    event.stopPropagation();
                    openMediaFullScreen(exercisePhoto.url, 'photo', {
                        initialDisplayUrl: photoImg.currentSrc || photoImg.src || ''
                    });
                });
                attachMediaLongPressDelete(photoBtn, async () => {
                    delete exercise.photo;
                    delete exercise.photoUrl;
                    try {
                        await queueProgramExercisesSave(selectedProgram.id, selectedProgram.exercises, {
                            errorMessage: 'Не удалось сохранить удаление фото упражнения'
                        });
                    } catch (_) {
                        return;
                    }
                    await releaseTrainingMediaReference(exercisePhoto.url, {
                        target: {
                            type: 'program-exercise-photo',
                            docPath: `${getUserProgramsCollection()?.path || ''}/${selectedProgram.id}`,
                            exerciseId: exercise.id
                        }
                    });
                    render();
                }, {
                    message: 'Удалить фото упражнения?'
                });
                exerciseTitleParts.push(photoBtn);
            }
            exerciseTitleParts.push(exerciseTitleCopy);
            exerciseTitle.append(...exerciseTitleParts);


            // Кнопка "добавить комментарий": показываем только если комментария нет.
            let editNoteBtn = null;
            if (!hasNote) {
                editNoteBtn = createElement('button', 'btn edit-note-btn');
                editNoteBtn.innerHTML = `
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" id="Иконка 7" viewBox="0 0 17 12">
  <g>
    <path fill="none" fill-rule="evenodd" d="M6.5,12.39 L6.5,12.39 L6.44,12.4 L6.43,12.4 L6.43,12.4 L6.38,12.39 C6.38,12.37 6.38,12.39 6.37,12.39 L6.37,12.39 L6.36,12.64 L6.37,12.65 L6.37,12.65 L6.43,12.7 L6.44,12.7 L6.44,12.7 L6.51,12.65 L6.51,12.65 L6.52,12.64 L6.51,12.39 C6.51,12.39 6.5,12.39 6.5,12.39 M6.65,12.31 L6.65,12.31 L6.53,12.37 L6.53,12.37 L6.53,12.39 L6.53,12.62 L6.54,12.64 L6.54,12.64 L6.66,12.69 C6.68,12.7 6.68,12.7 6.69,12.69 L6.69,12.68 L6.66,12.32 C6.66,12.32 6.66,12.31 6.65,12.31 M6.23,12.31 C6.23,12.31 6.22,12.31 6.22,12.32 L6.22,12.32 L6.19,12.68 C6.19,12.69 6.2,12.69 6.2,12.7 L6.22,12.69 L6.34,12.64 L6.35,12.64 L6.35,12.62 L6.35,12.39 L6.35,12.37 L6.35,12.37 Z"/>
  </g>
  <g>
    <path fill="none" fill-rule="evenodd" d="M6.44,12.09 L6.44,12.09 L6.39,12.1 L6.38,12.1 L6.38,12.1 L6.34,12.09 C6.34,12.08 6.34,12.09 6.31,12.09 L6.31,12.09 L6.3,12.34 L6.31,12.36 L6.31,12.36 L6.38,12.4 L6.39,12.4 L6.39,12.4 L6.46,12.36 L6.46,12.36 L6.47,12.34 L6.46,12.09 C6.46,12.09 6.44,12.09 6.44,12.09 M6.6,12.02 L6.6,12.02 L6.48,12.08 L6.48,12.08 L6.48,12.09 L6.48,12.32 L6.49,12.34 L6.49,12.34 L6.61,12.39 C6.63,12.4 6.63,12.4 6.63,12.39 L6.63,12.38 L6.61,12.03 C6.61,12.03 6.61,12.02 6.6,12.02 M6.18,12.02 C6.18,12.02 6.17,12.02 6.17,12.03 L6.17,12.03 L6.15,12.38 C6.15,12.39 6.16,12.39 6.16,12.4 L6.17,12.39 L6.29,12.34 L6.29,12.34 L6.29,12.32 L6.29,12.09 L6.29,12.08 L6.29,12.08 Z"/>
    <g>
      <path fill="none" fill-rule="evenodd" d="M6.35,12.48 L6.35,12.48 L6.29,12.51 L6.28,12.51 L6.28,12.51 L6.24,12.48 C6.24,12.47 6.24,12.48 6.23,12.48 L6.23,12.48 L6.22,12.74 L6.23,12.75 L6.23,12.75 L6.28,12.8 L6.29,12.8 L6.29,12.8 L6.36,12.75 L6.36,12.75 L6.37,12.74 L6.36,12.48 C6.36,12.48 6.35,12.48 6.35,12.48 M6.51,12.41 L6.51,12.41 L6.38,12.47 L6.38,12.47 L6.38,12.48 L6.38,12.73 L6.39,12.74 L6.39,12.74 L6.52,12.79 C6.54,12.8 6.54,12.8 6.55,12.79 L6.55,12.78 L6.52,12.43 C6.52,12.43 6.52,12.41 6.51,12.41 M6.08,12.41 C6.08,12.41 6.06,12.41 6.06,12.43 L6.06,12.43 L6.04,12.78 C6.04,12.79 6.05,12.79 6.05,12.8 L6.06,12.79 L6.18,12.74 L6.2,12.74 L6.2,12.73 L6.2,12.48 L6.2,12.47 L6.2,12.47 Z"/>
    </g>
  </g>
  <g>
    <path fill="none" fill-rule="evenodd" d="M5.3,10.73 L5.3,10.73 L5.26,10.75 L5.26,10.75 L5.25,10.75 L5.21,10.73 C5.21,10.73 5.21,10.73 5.2,10.74 L5.2,10.74 L5.19,10.95 L5.2,10.96 L5.2,10.96 L5.25,11 L5.26,11 L5.26,11 L5.31,10.96 L5.32,10.95 L5.32,10.95 L5.31,10.74 C5.31,10.74 5.31,10.73 5.3,10.73 M5.43,10.68 L5.42,10.68 L5.34,10.72 L5.33,10.73 L5.33,10.73 L5.34,10.94 L5.34,10.95 L5.35,10.95 L5.44,10.99 C5.45,11 5.45,11 5.46,10.99 L5.46,10.98 L5.44,10.69 C5.44,10.68 5.44,10.68 5.43,10.68 M5.09,10.68 C5.08,10.68 5.08,10.68 5.08,10.68 L5.07,10.69 L5.06,10.98 C5.06,10.99 5.06,10.99 5.06,11 L5.07,10.99 L5.17,10.95 L5.17,10.95 L5.17,10.94 L5.18,10.73 L5.18,10.73 L5.18,10.72 Z"/>
    <path fill="currentColor" fill-rule="evenodd" d="M11.31,9.45 C11.56,9.2 11.99,9.19 12.26,9.41 C12.53,9.65 12.56,10.04 12.35,10.33 L12.28,10.4 L11.25,11.39 C10.4,12.2 9.04,12.2 8.19,11.39 C7.92,11.11 7.47,11.1 7.18,11.32 L7.1,11.39 L6.75,11.74 C6.49,11.98 6.08,11.98 5.81,11.76 C5.53,11.52 5.47,11.11 5.72,10.84 L5.78,10.79 L6.12,10.46 C6.95,9.64 8.31,9.64 9.17,10.46 C9.44,10.72 9.89,10.74 10.21,10.5 L10.26,10.46 Z M10.04,.58 C10.72,-.05 11.78,-.06 12.46,.55 C13.12,1.16 13.19,2.19 12.58,2.86 L12.49,2.94 L4.49,10.65 C4.39,10.74 4.27,10.83 4.14,10.86 L4.04,10.92 L2.07,11.44 C1.84,11.51 1.59,11.46 1.42,11.3 C1.26,11.14 1.18,10.92 1.21,10.69 L1.22,10.61 L1.78,8.73 C1.82,8.59 1.89,8.47 1.98,8.37 L2.04,8.29 Z M11.68,1.19 C11.56,1.08 11.23,1.1 11.1,1.19 L10.67,1.46 L2.89,8.93 L2.31,10.33 L3.76,9.91 L11.82,2.15 C11.96,2.03 11.96,1.86 11.96,1.46"/>
  </g>
</svg>`;

                editNoteBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    openCommentModal(
                        exercise.id,
                        exercise.note,
                        { prefix: 'Комментарий к', name: exercise.name },
                        (newNote, media) => saveExerciseNote(selectedProgram.id, exercise.id, newNote, media)
                    );
                });
                attachPressedClassEffect(editNoteBtn, 'edit-note-btn-pressed');
            }

            const headerArrow = createElement('span', 'exercise-header-arrow');
            headerArrow.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Arrow-drop-right-line SVG Icon</title><path fill="currentColor" d="M12.172 12L9.343 9.173l1.415-1.414L15 12l-4.242 4.242l-1.415-1.414z"></path></svg>';

            exerciseHeader.append(exerciseTitle, headerArrow);

            // Клик по заголовку

            // 2. — СОЗДАЁМ SWIPE ROOT
            const swipeRoot = createElement('div', 'exercise-swipe food-swipe food-swipe--meal-item food-swipe--exercise-item');
            const swipeRow = createElement('div', 'meal-food-item exercise-swipe-row');
            const swipeContent = createElement('div', 'food-info-header-content');
            const actionsStrip = createElement('div', 'food-swipe-meal-actions exercise-swipe-actions');

            const editSlot = createElement('div', 'food-swipe-plan-slot exercise-swipe-edit-slot');
            const editBtn = createElement('button', 'action-btn action-plan action-edit');
            editBtn.type = 'button';
            editBtn.innerHTML = `
              <span class="action-plan-text" role="img" aria-label="Edit exercise">
                <svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><title>Edit exercise</title><path fill="currentColor" d="M 14.96 1.812 C 14.01 1.875 13.23 2.479 12.62 3.165 C 9.636 6.167 6.628 9.151 3.651 12.16 C 2.981 12.89 2.991 13.94 2.731 14.85 C 2.558 15.67 2.348 16.49 2.197 17.32 C 2.22 17.74 2.708 17.9 3.055 17.74 C 4.394 17.42 5.752 17.18 7.078 16.81 C 7.617 16.62 8.021 16.2 8.41 15.8 C 8.307 15.4 8.24 15 8.211 14.59 C 7.701 15.02 7.32 15.65 6.678 15.89 C 5.577 16.16 4.465 16.39 3.359 16.64 C 3.627 15.5 3.846 14.35 4.144 13.22 C 4.449 12.6 5.062 12.2 5.511 11.69 C 7.823 9.38 10.14 7.07 12.45 4.76 C 13.38 5.69 14.31 6.62 15.24 7.551 C 14.82 7.971 14.41 8.391 13.99 8.811 C 14.4 8.842 14.8 8.907 15.2 9.01 C 16 8.179 16.87 7.41 17.62 6.537 C 18.58 5.306 18.3 3.354 17.05 2.432 C 16.46 1.971 15.7 1.747 14.96 1.812 z M 15.6 2.848 C 16.69 3.048 17.46 4.279 17.1 5.346 C 16.93 5.981 16.38 6.384 15.95 6.84 C 15.02 5.91 14.08 4.98 13.15 4.051 C 13.7 3.495 14.29 2.812 15.14 2.818 C 15.29 2.801 15.45 2.84 15.6 2.848 z "/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10" d="M12.07,13.39L13.71,12.47L15.35,13.39L15.35,15.22L13.71,16.15L12.07,15.22z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10" d="M16.98,13.5L17.8,12.6L17.18,11.55L15.97,11.84L14.59,11.1L14.32,10.22L13.1,10.22L12.82,11.1L11.45,11.84L10.24,11.55L9.62,12.6L10.44,13.5L10.44,15.12L9.62,16.01L10.24,17.07L11.45,16.78L12.82,17.52L13.1,18.4L14.32,18.4L14.59,17.52L15.97,16.78L17.18,17.07L17.8,16.01L16.98,15.12z"/></svg>
              </span>
            `;
            attachPressedClassEffect(editBtn, 'exercise-action-edit-pressed');
            editSlot.append(editBtn);

            const deleteSlot = createElement('div', 'food-swipe-delete-slot exercise-swipe-delete-slot');
            const deleteBtn = createElement('button', 'action-btn action-delete');
            deleteBtn.type = 'button';
            deleteBtn.innerHTML = `
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Trash-24 SVG Icon</title><path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path><path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path></svg>
            `;
            attachPressedClassEffect(deleteBtn, 'exercise-action-delete-pressed');
            deleteSlot.append(deleteBtn);

            actionsStrip.append(editSlot, deleteSlot);
            swipeContent.append(exerciseHeader, actionsStrip);
            swipeRow.append(swipeContent);
            swipeRoot.append(swipeRow);
            exerciseItem.append(swipeRoot);

             // 4️⃣ Подключаем свайп (только 1 раз!)
                  attachSwipeActions(swipeRoot, selectedProgram, exercise);
                  attachExerciseReorderLongPress({
                      headerEl: exerciseHeader,
                      itemEl: exerciseItem,
                      swipeRoot,
                      selectedProgram,
                      exercise
                  });






            // Контейнер для подходов
            const setsContainer = createElement('div', `sets-container ${isExpanded ? 'expanded' : ''}`);

            // Свернутый краткий вид подходов (чипсы) — одна группа дропа = один чип
            const summarySetsContainer = createElement('div', `summary-sets-container ${!isExpanded ? 'visible' : ''}`);
            if (Array.isArray(exercise.sets) && exercise.sets.length) {
                let si = 0;
                while (si < exercise.sets.length) {
                    if (exercise.sets[si].continuation) {
                        si++;
                        continue;
                    }
                    const [gs, ge] = __getDropSetGroupBounds(exercise, si);
                    const groupSlice = exercise.sets.slice(gs, ge + 1);
                    const nonEmptyParts = groupSlice.filter((st) => (st.weight && st.weight.trim() !== '') || (st.reps && st.reps.trim() !== ''));
                    if (nonEmptyParts.length) {
                        const chipOrd = __getApproachOrdinalForSet(exercise.sets, gs);
                        const chipText = `${chipOrd}. ${nonEmptyParts.map((st) => `${st.weight || '0'} кг x ${st.reps || '0'} пов`).join(' · ')}`;
                        const isMainChip = groupSlice.some((st) => st.isMain);
                        const summarySpan = createElement('span', isMainChip ? 'main-set' : '', chipText);
                        summarySetsContainer.append(summarySpan);
                    }
                    si = ge + 1;
                }
            }

            // Полный список подходов (дроп-группа — один set-row)
            if (Array.isArray(exercise.sets)) {
                let setIndex = 0;
                while (setIndex < exercise.sets.length) {
                    if (exercise.sets[setIndex].continuation) {
                        setIndex++;
                        continue;
                    }
                    const [gStart, gEnd] = __getDropSetGroupBounds(exercise, setIndex);
                    const groupSets = exercise.sets.slice(gStart, gEnd + 1);
                    const isDropGroup = groupSets.length > 1;
                    const headSet = groupSets[0];

                    const setRow = createElement('div', `set-row ${headSet.isMain ? 'main-set' : ''}${isDropGroup ? ' set-row--drop-group' : ''}`);
                    attachPressedClassEffect(setRow, 'set-row-pressed', {
                        activationDelayMs: 70,
                        cancelOnMove: true,
                        moveThreshold: 6
                    });
                    const approachOrd = __getApproachOrdinalForSet(exercise.sets, gStart);
                    setRow.dataset.approachKey = `${String(exercise.id)}:${gStart}`;
                    setRow.dataset.approachOrder = String(approachOrd);
                    if (groupSets.some((s) => s.done)) {
                        setRow.classList.add('done');
                    }

                    if (isDropGroup) {
                        const stack = createElement('div', 'set-display-stack');
                        groupSets.forEach((part, j) => {
                            const line = createElement(
                                'div',
                                j === 0
                                    ? 'set-display-line set-display-line--drop set-display-line--drop-root'
                                    : 'set-display-line set-display-line--drop'
                            );
                            const displayWeight = part.weight || '...';
                            const displayReps = part.reps || '...';
                            const fullHtml = __formatSetDisplayKgReps(displayWeight, displayReps);
                            const isLastInDrop = j === groupSets.length - 1;
                            const treeCell = createElement('span', 'set-display-line__tree');
                            treeCell.innerHTML = j === 0 ? __DROP_SET_TREE_ROOT_SVG : __dropSetTreeSvg(isLastInDrop);
                            const ordSpan = createElement(
                                'span',
                                j === 0 ? 'set-display-line__ord' : 'set-display-line__ord set-display-line__ord--phantom'
                            );
                            ordSpan.textContent = `${approachOrd}.`;
                            if (j !== 0) ordSpan.setAttribute('aria-hidden', 'true');
                            const text = createElement('span', 'set-display-line__text');
                            text.innerHTML = fullHtml;
                            line.append(treeCell, ordSpan, text);
                            stack.append(line);
                        });
                        const confirmSetBlock = createElement('div', 'set-row-confirm');
                        renderSetRowConfirmIcon(confirmSetBlock, false);
                        confirmSetBlock.style.gridColumn = '1';
                        const setArrow = createSetRowArrow();
                        setArrow.style.gridColumn = '6';
                        setRow.append(confirmSetBlock, stack, setArrow);
                    } else {
                        const ordLabel = createElement('span', 'set-label', `${approachOrd}.`);
                        const setText = createElement('span', 'set-display');
                        const displayWeight = headSet.weight || '...';
                        const displayReps = headSet.reps || '...';
                        setText.innerHTML = __formatSetDisplayKgReps(displayWeight, displayReps);
                        const confirmSetBlock = createElement('div', 'set-row-confirm');
                        renderSetRowConfirmIcon(confirmSetBlock, false);
                        confirmSetBlock.style.gridColumn = '1';
                        const setArrow = createSetRowArrow();
                        setArrow.style.gridColumn = '6';
                        setRow.append(confirmSetBlock, ordLabel, setText, setArrow);
                    }

                    setRow.addEventListener('click', (e) => {
                        if (setRow._preventClick) return;
                        e.stopPropagation();
                        openEditSetModal(selectedProgram.id, exercise.id, gStart, headSet);
                    });

                    const swipeContent = attachSetSwipeDelete({
                        setRow,
                        selectedProgram,
                        exercise,
                        groupStart: gStart,
                        groupLength: gEnd - gStart + 1
                    });
                    enableSwipeDone(setRow, groupSets, {
                        programId: selectedProgram.id,
                        exercises: selectedProgram.exercises,
                        swipeContent
                    });
                    attachSetReorderLongPress({
                        setRow,
                        selectedProgram,
                        exercise
                    });

                    setsContainer.append(setRow);
                    setIndex = gEnd + 1;
                }
            }

            // Кнопки под подходами (добавить подход, комментарий к упражнению + индикаторы медиа)
            const addSetBtn = createElement('button', 'add-set-btn');
            attachPressedClassEffect(addSetBtn, 'set-add-btn-pressed');
            addSetBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 14 14"><title>Add-1-solid SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M8 1a1 1 0 0 0-2 0v5H1a1 1 0 0 0 0 2h5v5a1 1 0 1 0 2 0V8h5a1 1 0 1 0 0-2H8z" clip-rule="evenodd"></path></svg><span>добавить подход</span>';

            addSetBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const getCurrentContext = () => {
                    const currentProgram = state.programs.find((program) => program.id === selectedProgram.id);
                    const currentExercise = currentProgram?.exercises?.find((item) => item.id === exercise.id);
                    return currentProgram && currentExercise
                        ? { currentProgram, currentExercise }
                        : null;
                };
                const queueAndRefresh = (context) => {
                    if (!context) return;
                    void queueProgramExercisesSave(context.currentProgram.id, context.currentProgram.exercises, {
                        errorMessage: 'Не удалось сохранить изменения тренировки'
                    }).catch(() => {});
                    refreshProgramDetailsExerciseSets(context.currentProgram.id, context.currentExercise.id);
                };
                const initialContext = getCurrentContext();
                if (!initialContext) return;
                initialContext.currentExercise.sets = initialContext.currentExercise.sets || [];

                if (initialContext.currentExercise.sets.length === 0) {
                    initialContext.currentExercise.sets.push({ weight: '', reps: '', isMain: false });
                    queueAndRefresh(initialContext);
                    return;
                }

                openDuplicateSetModal('Дублировать предыдущий подход?', async () => {
                    const context = getCurrentContext();
                    if (!context) return;
                    context.currentExercise.sets = context.currentExercise.sets || [];
                    const lastSet = context.currentExercise.sets[context.currentExercise.sets.length - 1] || {};
                    context.currentExercise.sets.push({
                        weight: lastSet.weight || '',
                        reps: lastSet.reps || '',
                        isMain: lastSet.isMain || false,
                        continuation: false
                    });
                    queueAndRefresh(context);
                }, async () => {
                    const context = getCurrentContext();
                    if (!context) return;
                    context.currentExercise.sets = context.currentExercise.sets || [];
                    context.currentExercise.sets.push({ weight: '', reps: '', isMain: false });
                    queueAndRefresh(context);
                });
            });



            const bottomButtons = createElement('div', 'exercise-bottom-buttons');
            bottomButtons.style.display = 'flex';
            bottomButtons.style.gap = '6px';
            bottomButtons.append(addSetBtn);
            if (editNoteBtn) bottomButtons.append(editNoteBtn);
            setsContainer.append(bottomButtons);

            // Отображение комментария под подходами (в раскрытом виде)
            if (isExpanded && (exercise.note || (exercise.media && exercise.media.length > 0))) {
                const exerciseNoteContainer = createElement('div', 'exercise-note-display');

                    // 🔥 Клик по блоку комментария = редактировать комментарий
                    exerciseNoteContainer.addEventListener("click", (e) => {
                        e.stopPropagation();
                        openCommentModal(
                            exercise.id,
                            exercise.note,
                            { prefix: 'Комментарий к', name: exercise.name },
                            (newNote, media) => saveExerciseNote(selectedProgram.id, exercise.id, newNote, media)
                        );
                    });

                // 1. Текст комментария
                if (exercise.note && exercise.note.trim() !== '') {
                    const noteText = createElement('p', 'comment-text', exercise.note);
                    exerciseNoteContainer.append(noteText);
                }

                // 2. Фото / Видео (иконки или миниатюры)
                if (exercise.media && exercise.media.length > 0) {
                    const mediaContainer = createElement('div', 'note-media-preview');
                    mediaContainer.style.display = 'flex';
                    mediaContainer.style.gap = '8px';
                    mediaContainer.style.marginTop = '10px';

                    exercise.media.forEach((file, mediaIndex) => {
                        const mediaUrl = getTrainingMediaItemUrl(file);
                        const mediaType = getTrainingMediaItemType(file, mediaUrl);
                        if (!mediaUrl) return;

                        if (mediaType === 'photo') {
                            const img = createElement('img');
                            applyOfflineMediaSource(img, mediaUrl, 'photo');
                            img.className = 'note-media-image';
                            img.style.width = '40px';
                            img.style.height = '40px';
                            img.style.objectFit = 'cover';
                            img.style.borderRadius = '5px';
                            img.style.marginRight = '7px';
                            img.style.cursor = 'pointer';
                            img.addEventListener('click', (e) => {
                                e.stopPropagation();
                                openMediaFullScreen(mediaUrl, 'photo', {
                                    media: exercise.media,
                                    index: mediaIndex,
                                    initialDisplayUrl: img.currentSrc || img.src || ''
                                });
                            });
                            attachMediaLongPressDelete(img, async () => {
                                const nextMedia = (exercise.media || []).filter((item) => item !== file);
                                await saveExerciseNote(selectedProgram.id, exercise.id, exercise.note || '', nextMedia);
                                await releaseTrainingMediaReference(mediaUrl, {
                                    target: {
                                        type: 'program-exercise-media',
                                        docPath: `${getUserProgramsCollection()?.path || ''}/${selectedProgram.id}`,
                                        exerciseId: exercise.id
                                    }
                                });
                                render();
                            }, {
                                message: 'Удалить фото из комментария?'
                            });
                            mediaContainer.append(img);
                        }
                        if (mediaType === 'video') {
                            const videoThumb = createElement('video');
                            applyOfflineMediaSource(videoThumb, mediaUrl, 'video');
                            videoThumb.className = 'note-media-video-thumb';
                            videoThumb.muted = true;
                            videoThumb.playsInline = true;
                            videoThumb.style.width = '40px';
                            videoThumb.style.height = '40px';
                            videoThumb.style.objectFit = 'cover';
                            videoThumb.style.borderRadius = '5px';
                            videoThumb.style.marginRight = '7px';
                            videoThumb.style.cursor = 'pointer';
                            videoThumb.onclick = () => openMediaFullScreen(mediaUrl, 'video');
                            videoThumb.addEventListener("click", (e) => e.stopPropagation());
                            mediaContainer.append(videoThumb);
                        }
                    });

                    exerciseNoteContainer.append(mediaContainer);
                }

                // Вставляем в DOM под подходами
                setsContainer.append(exerciseNoteContainer);
            }

            // ВАЖНО: добавляем только swipeRoot + summary + sets (без прямого повторного exerciseHeader)
            exerciseItem.append(summarySetsContainer, setsContainer);

            // Показывать комментарий под summarySets, даже если упражнение закрыто
            if (!isExpanded && (exercise.note || (exercise.media && exercise.media.length > 0))) {
                const collapsedNote = createElement('div', 'exercise-note-collapsed');

                if (exercise.note && exercise.note.trim() !== '') {
                    const noteText = createElement('p', 'comment-text-collapsed', exercise.note);
                    collapsedNote.append(noteText);
                }

                if (exercise.media && exercise.media.length > 0) {
                    const icons = createElement('span', 'media-icons-inline');

                    const photoSVG = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Camera SVG Icon</title><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M3 9a2 2 0 0 1 2-2h.93a2 2 0 0 0 1.664-.89l.812-1.22A2 2 0 0 1 10.07 4h3.86a2 2 0 0 1 1.664.89l.812 1.22A2 2 0 0 0 18.07 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 13a3 3 0 1 1-6 0a3 3 0 0 1 6 0"/></g></svg>
                    `;
                    const videoSVG = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Video-camera SVG Icon</title><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="m15.75 10.5l4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25"/></svg>
                    `;

                    const hasPhoto = exercise.media.some(m => m.type === 'photo' || /\.(jpg|jpeg|png|webp)$/i.test(m.url));
                    if (hasPhoto) {
                        const span = createElement('span', 'icon-photo');
                        span.innerHTML = photoSVG;
                        icons.append(span);
                    }

                    const hasVideo = exercise.media.some(m => m.type === 'video' || /\.(mp4|mov|avi|webm)$/i.test(m.url));
                    if (hasVideo) {
                        const span = createElement('span', 'icon-video');
                        span.innerHTML = videoSVG;
                        icons.append(span);
                    }

                    collapsedNote.append(icons);
                }

                exerciseItem.append(collapsedNote);
            }

            exercisesListSection.append(exerciseItem);
        });

        contentContainer.append(exercisesListSection);
    }

    // -----------------------------
    // Кнопка "Добавить упражнение"
    // -----------------------------
    const addExerciseBtn = createElement('button', 'btn btn-primary add-exercise-btn', 'добавить упражнение');
    attachPressedClassEffect(addExerciseBtn, 'list-card-pressed');
    addExerciseBtn.addEventListener('click', () => {
        openAddExerciseModal(selectedProgram);
    });
    contentContainer.append(addExerciseBtn);

    // -----------------------------
    // Комментарий к тренировке
    // -----------------------------
const hasTrainingNote = selectedProgram.trainingNote && selectedProgram.trainingNote.trim() !== '';
const commentWrapper = createElement('div', 'comment-wrapper');

// --- создаём общий контейнер (он и будет кликабельным) ---
const commentButtonGroup = createElement('div', 'comment-btn-group');
attachPressedClassEffect(commentButtonGroup, 'comment-trigger-pressed');

// --- иконка (SVG внутри кнопки) ---
const commentBtn = createElement('button', `btn comment-toggle-btn ${hasTrainingNote ? 'has-note' : ''}`);
commentBtn.innerHTML = `
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" id="Иконка 7" viewBox="0 0 17 12">
  <g>
    <path fill="none" fill-rule="evenodd" d="M6.5,12.39 L6.5,12.39 L6.44,12.4 L6.43,12.4 L6.43,12.4 L6.38,12.39 C6.38,12.37 6.38,12.39 6.37,12.39 L6.37,12.39 L6.36,12.64 L6.37,12.65 L6.37,12.65 L6.43,12.7 L6.44,12.7 L6.44,12.7 L6.51,12.65 L6.51,12.65 L6.52,12.64 L6.51,12.39 C6.51,12.39 6.5,12.39 6.5,12.39 M6.65,12.31 L6.65,12.31 L6.53,12.37 L6.53,12.37 L6.53,12.39 L6.53,12.62 L6.54,12.64 L6.54,12.64 L6.66,12.69 C6.68,12.7 6.68,12.7 6.69,12.69 L6.69,12.68 L6.66,12.32 C6.66,12.32 6.66,12.31 6.65,12.31 M6.23,12.31 C6.23,12.31 6.22,12.31 6.22,12.32 L6.22,12.32 L6.19,12.68 C6.19,12.69 6.2,12.69 6.2,12.7 L6.22,12.69 L6.34,12.64 L6.35,12.64 L6.35,12.62 L6.35,12.39 L6.35,12.37 L6.35,12.37 Z"/>
  </g>
  <g>
    <path fill="none" fill-rule="evenodd" d="M6.44,12.09 L6.44,12.09 L6.39,12.1 L6.38,12.1 L6.38,12.1 L6.34,12.09 C6.34,12.08 6.34,12.09 6.31,12.09 L6.31,12.09 L6.3,12.34 L6.31,12.36 L6.31,12.36 L6.38,12.4 L6.39,12.4 L6.39,12.4 L6.46,12.36 L6.46,12.36 L6.47,12.34 L6.46,12.09 C6.46,12.09 6.44,12.09 6.44,12.09 M6.6,12.02 L6.6,12.02 L6.48,12.08 L6.48,12.08 L6.48,12.09 L6.48,12.32 L6.49,12.34 L6.49,12.34 L6.61,12.39 C6.63,12.4 6.63,12.4 6.63,12.39 L6.63,12.38 L6.61,12.03 C6.61,12.03 6.61,12.02 6.6,12.02 M6.18,12.02 C6.18,12.02 6.17,12.02 6.17,12.03 L6.17,12.03 L6.15,12.38 C6.15,12.39 6.16,12.39 6.16,12.4 L6.17,12.39 L6.29,12.34 L6.29,12.34 L6.29,12.32 L6.29,12.09 L6.29,12.08 L6.29,12.08 Z"/>
    <g>
      <path fill="none" fill-rule="evenodd" d="M6.35,12.48 L6.35,12.48 L6.29,12.51 L6.28,12.51 L6.28,12.51 L6.24,12.48 C6.24,12.47 6.24,12.48 6.23,12.48 L6.23,12.48 L6.22,12.74 L6.23,12.75 L6.23,12.75 L6.28,12.8 L6.29,12.8 L6.29,12.8 L6.36,12.75 L6.36,12.75 L6.37,12.74 L6.36,12.48 C6.36,12.48 6.35,12.48 6.35,12.48 M6.51,12.41 L6.51,12.41 L6.38,12.47 L6.38,12.47 L6.38,12.48 L6.38,12.73 L6.39,12.74 L6.39,12.74 L6.52,12.79 C6.54,12.8 6.54,12.8 6.55,12.79 L6.55,12.78 L6.52,12.43 C6.52,12.43 6.52,12.41 6.51,12.41 M6.08,12.41 C6.08,12.41 6.06,12.41 6.06,12.43 L6.06,12.43 L6.04,12.78 C6.04,12.79 6.05,12.79 6.05,12.8 L6.06,12.79 L6.18,12.74 L6.2,12.74 L6.2,12.73 L6.2,12.48 L6.2,12.47 L6.2,12.47 Z"/>
    </g>
  </g>
  <g>
    <path fill="none" fill-rule="evenodd" d="M5.3,10.73 L5.3,10.73 L5.26,10.75 L5.26,10.75 L5.25,10.75 L5.21,10.73 C5.21,10.73 5.21,10.73 5.2,10.74 L5.2,10.74 L5.19,10.95 L5.2,10.96 L5.2,10.96 L5.25,11 L5.26,11 L5.26,11 L5.31,10.96 L5.32,10.95 L5.32,10.95 L5.31,10.74 C5.31,10.74 5.31,10.73 5.3,10.73 M5.43,10.68 L5.42,10.68 L5.34,10.72 L5.33,10.73 L5.33,10.73 L5.34,10.94 L5.34,10.95 L5.35,10.95 L5.44,10.99 C5.45,11 5.45,11 5.46,10.99 L5.46,10.98 L5.44,10.69 C5.44,10.68 5.44,10.68 5.43,10.68 M5.09,10.68 C5.08,10.68 5.08,10.68 5.08,10.68 L5.07,10.69 L5.06,10.98 C5.06,10.99 5.06,10.99 5.06,11 L5.07,10.99 L5.17,10.95 L5.17,10.95 L5.17,10.94 L5.18,10.73 L5.18,10.73 L5.18,10.72 Z"/>
    <path fill="currentColor" fill-rule="evenodd" d="M11.31,9.45 C11.56,9.2 11.99,9.19 12.26,9.41 C12.53,9.65 12.56,10.04 12.35,10.33 L12.28,10.4 L11.25,11.39 C10.4,12.2 9.04,12.2 8.19,11.39 C7.92,11.11 7.47,11.1 7.18,11.32 L7.1,11.39 L6.75,11.74 C6.49,11.98 6.08,11.98 5.81,11.76 C5.53,11.52 5.47,11.11 5.72,10.84 L5.78,10.79 L6.12,10.46 C6.95,9.64 8.31,9.64 9.17,10.46 C9.44,10.72 9.89,10.74 10.21,10.5 L10.26,10.46 Z M10.04,.58 C10.72,-.05 11.78,-.06 12.46,.55 C13.12,1.16 13.19,2.19 12.58,2.86 L12.49,2.94 L4.49,10.65 C4.39,10.74 4.27,10.83 4.14,10.86 L4.04,10.92 L2.07,11.44 C1.84,11.51 1.59,11.46 1.42,11.3 C1.26,11.14 1.18,10.92 1.21,10.69 L1.22,10.61 L1.78,8.73 C1.82,8.59 1.89,8.47 1.98,8.37 L2.04,8.29 Z M11.68,1.19 C11.56,1.08 11.23,1.1 11.1,1.19 L10.67,1.46 L2.89,8.93 L2.31,10.33 L3.76,9.91 L11.82,2.15 C11.96,2.03 11.96,1.86 11.96,1.46"/>
  </g>
</svg>
`;

// --- текст рядом с иконкой ---
const commentLabel = createElement(
  'span',
  'comment-label',
  hasTrainingNote ? 'Редактировать комментарий' : 'Добавить комментарий к тренировке'
);

// --- единый обработчик клика ---
const handleClick = (e) => {
  e.stopPropagation(); // предотвращает двойные вызовы
  openCommentModal(
    selectedProgram.id,
    selectedProgram.trainingNote,
    'Комментарий к тренировке',
    (newNote, media) => {
      saveTrainingNote(selectedProgram.id, newNote, media);
      commentLabel.textContent =
        newNote && newNote.trim() !== ''
          ? 'Редактировать комментарий'
          : 'Добавить комментарий к тренировке';
    }
  );
};

// --- назначаем клик только на общий контейнер ---
commentButtonGroup.addEventListener('click', handleClick);

// --- собираем элементы ---
commentButtonGroup.append(commentBtn, commentLabel);
commentWrapper.append(commentButtonGroup);

// --- если есть заметка — показываем её ниже ---
if (hasTrainingNote) {
  const noteContainer = createElement('div', 'training-note-display');

  if (selectedProgram.trainingNote.trim() !== '') {
    noteContainer.append(createElement('p', 'comment-text-display', selectedProgram.trainingNote));
  }

  if (selectedProgram.trainingMedia?.length > 0) {
    const mediaContainer = createElement('div', 'training-media-preview');
    mediaContainer.style.display = 'flex';
    mediaContainer.style.gap = '8px';
    mediaContainer.style.marginTop = '5px';

    selectedProgram.trainingMedia.forEach((file, mediaIndex) => {
      const mediaUrl = getTrainingMediaItemUrl(file);
      const mediaType = getTrainingMediaItemType(file, mediaUrl);
      if (!mediaUrl) return;

      if (mediaType === 'photo') {
        const img = createElement('img');
        applyOfflineMediaSource(img, mediaUrl, 'photo');
        Object.assign(img.style, {
          width: '30px',
          height: '30px',
          objectFit: 'cover',
          borderRadius: '5px',
          cursor: 'pointer',
        });
        img.addEventListener('click', (event) => {
          event.stopPropagation();
          openMediaFullScreen(mediaUrl, 'photo', {
            media: selectedProgram.trainingMedia,
            index: mediaIndex,
            initialDisplayUrl: img.currentSrc || img.src || ''
          });
        });
        attachMediaLongPressDelete(img, async () => {
          const nextMedia = (selectedProgram.trainingMedia || []).filter((item) => item !== file);
          await saveTrainingNote(selectedProgram.id, selectedProgram.trainingNote || '', nextMedia);
          await releaseTrainingMediaReference(mediaUrl, {
            target: {
              type: 'program-training-media',
              docPath: `${getUserProgramsCollection()?.path || ''}/${selectedProgram.id}`
            }
          });
          render();
        }, {
          message: 'Удалить фото из комментария тренировки?'
        });
        mediaContainer.append(img);
      } else if (mediaType === 'video') {
        const videoThumb = createElement('video');
        Object.assign(videoThumb, {
          muted: true,
        });
        applyOfflineMediaSource(videoThumb, mediaUrl, 'video');
        Object.assign(videoThumb.style, {
          width: '30px',
          height: '30px',
          objectFit: 'cover',
          borderRadius: '5px',
          cursor: 'pointer',
        });
        videoThumb.onclick = () => openMediaFullScreen(mediaUrl, 'video');
        mediaContainer.append(videoThumb);
      }
    });

    noteContainer.append(mediaContainer);
  }

  commentWrapper.append(noteContainer);
}

// --- добавляем в контент ---
contentContainer.append(commentWrapper);

  // -----------------------------
  // Кнопка "Завершить тренировку"
  // -----------------------------
  const completeTrainingBtn = createElement('button', 'btn complete-training-btn', 'Завершить тренировку');
  attachPressedClassEffect(completeTrainingBtn, 'complete-training-btn-pressed');
  completeTrainingBtn.addEventListener('click', () => {
    openConfirmModal('Завершить и сохранить тренировку в дневник?', async () => {

      const completedProgramExercises = cloneExercisesWithoutSetDoneFlags(selectedProgram.exercises || []);
      const exercisesToSave = completedProgramExercises
        .filter(ex => {
          const hasSets = ex.sets && ex.sets.some(set => set.weight || set.reps);
          const hasDescription = String(ex.description || '').trim() !== '';
          const hasPhoto = Boolean(normalizeExercisePhoto(ex.photo || ex.photoUrl));
          const hasMedia = Array.isArray(ex.media) && ex.media.length > 0;
          return ex.note || hasSets || hasDescription || hasPhoto || hasMedia;
        })
        .map(ex => ({ ...ex }));

      if (exercisesToSave.length === 0 && !selectedProgram.trainingNote) {
        showToast('Нечего сохранять!');
        return;
      }

      const currentCycle = state.cycles.find(c => c.id === state.selectedCycleId);
      const trainingRecord = {
        date: new Date().toLocaleDateString('ru-RU'),
        time: new Date().toLocaleTimeString('ru-RU'),
        programId: selectedProgram.id,
        programName: selectedProgram.name,
        cycleId: currentCycle?.id || state.selectedCycleId || '',
        category: currentCycle ? currentCycle.name : selectedProgram.name,
        cycleName: currentCycle ? currentCycle.name : 'Без цикла',
        comment: selectedProgram.trainingNote || '',
        trainingMedia: Array.isArray(selectedProgram.trainingMedia) ? selectedProgram.trainingMedia.map((item) => ({ ...item })) : [],
        exercises: exercisesToSave
      };
      if (state.currentMode === 'personal' && state.selectedClientId) {
        trainingRecord.clientId = state.selectedClientId;
      }

      try {
        const journalCollection = getUserJournalCollection();
        const todayStr = new Date().toLocaleDateString('ru-RU');
        if (!journalCollection) throw new Error('journal_collection_missing');

        const saveCompletedRecord = async (recordsToReplace = []) => {
          const replaceRecordIds = recordsToReplace.map((record) => record?.id).filter(Boolean);
          const completedRecordRef = await replacePlannedTrainingWithCompleted(db, journalCollection, todayStr, trainingRecord, {
              replaceRecordIds
          });
          const completedStateRecord = {
              id: completedRecordRef.id,
              ...trainingRecord,
              isPlanned: false
          };
          state.journal = [
              ...(state.journal || []).filter((record) => !replaceRecordIds.includes(record.id) && record.id !== completedRecordRef.id),
              completedStateRecord
          ];

          void attachPendingMediaTargetsByUrls(collectJournalRecordPendingMediaUrls(trainingRecord), {
              type: 'journal-record-media',
              docPath: completedRecordRef.path
          }).then(() => {
              void schedulePendingMediaUploadFlush();
          }).catch((error) => {
              console.warn('[journal-complete-training] pending media target bind failed:', error);
          });
          selectedProgram.exercises = cloneProgramExercisesSnapshot(completedProgramExercises);
          await queueProgramExercisesSave(selectedProgram.id, selectedProgram.exercises, {
              delayMs: 0,
              errorMessage: 'Не удалось сохранить итоговую версию тренировки'
          });
          showToast('Тренировка сохранена в дневнике!');
          const legacyOrigin = state.programDetailsOrigin;
          state.programDetailsOrigin = null;
          state.currentPage = legacyOrigin === 'journal' ? 'journal' : 'programsInCycle';
          state.selectedProgramIdForDetails = null;
          state.expandedExerciseId = null;
          render();
        };

        const todayRecords = getJournalDayRecords(todayStr, currentCycle);
        const matchingPlannedRecord = todayRecords.find((record) => {
          if (!record?.isPlanned) return false;
          if (record.programId && selectedProgram.id) return record.programId === selectedProgram.id;
          return record.programName === selectedProgram.name;
        });

        if (matchingPlannedRecord) {
          await saveCompletedRecord([matchingPlannedRecord]);
          return;
        }

        if (todayRecords.length === 0) {
          await saveCompletedRecord();
          return;
        }

        window.setTimeout(() => {
          openJournalCompletionConflictModal({
            existingRecords: todayRecords,
            programName: selectedProgram.name,
            onAdd: async () => {
              const latestRecords = getJournalDayRecords(todayStr, currentCycle);
              if (latestRecords.length >= JOURNAL_MAX_TRAININGS_PER_DAY) {
                showToast(`На один день можно добавить не более ${JOURNAL_MAX_TRAININGS_PER_DAY} тренировок`);
                return;
              }
              await saveCompletedRecord();
            },
            onReplace: async (record) => {
              const latestRecord = (state.journal || []).find((item) => item.id === record?.id);
              if (!latestRecord) {
                showToast('Выбранная тренировка уже была удалена');
                return;
              }
              await saveCompletedRecord([latestRecord]);
            }
          });
        }, 320);
        return;

      } catch (error) {
        console.error("❌ Ошибка при сохранении тренировки:", error);
        showToast('Ошибка сохранения записи дневника.');
      }
    });
  });

  contentContainer.append(completeTrainingBtn);


   // Итог
    root.append(contentContainer);
    setupProgramDetailsTopBarTitleSync();



}


// =================================================================
// Добавляем универсальную функцию full-screen просмотра
// =================================================================


function getFullscreenPhotoItems(url, type, media) {
    const source = Array.isArray(media) && media.length
        ? media
        : [{ url, type }];

    return source
        .map((item, sourceIndex) => {
            if (typeof item === 'string') {
                return { url: item, type: 'photo', sourceIndex, sourceItem: item };
            }
            const mediaUrl = getTrainingMediaItemUrl(item);
            return {
                url: mediaUrl,
                type: getTrainingMediaItemType(item, mediaUrl),
                sourceIndex,
                sourceItem: item
            };
        })
        .filter((item) => item.url && item.type === 'photo');
}

// ✅ Универсальная функция full-screen медиа (фото или видео)
function getInitialFullscreenDisplayUrl(url, options = {}) {
    const initialUrl = String(options.initialDisplayUrl || '').trim();
    if (initialUrl && !/^about:/i.test(initialUrl)) return initialUrl;
    return getSynchronousOfflineMediaDisplayUrl(url);
}

function applyFullscreenPhotoSource(img, url, options = {}) {
    if (!(img instanceof HTMLImageElement)) return;
    img.decoding = 'async';
    img.loading = options.loading || 'eager';

    const initialDisplayUrl = sanitizeMediaUrl(
        getInitialFullscreenDisplayUrl(url, options),
        { allowPending: false }
    );
    if (initialDisplayUrl && img.src !== initialDisplayUrl) {
        img.src = initialDisplayUrl;
    }
    applyOfflineMediaSource(img, url, 'photo');
}

export function openMediaFullScreen(url, type = 'photo', options = {}) {
    const overlay = document.createElement('div');
    overlay.className = 'media-fullscreen-overlay';
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.left = '0';
    overlay.style.width = '100vw';
    overlay.style.height = '100vh';
    overlay.style.backgroundColor = 'rgba(0,0,0,0.9)';
    overlay.style.display = 'flex';
    overlay.style.justifyContent = 'center';
    overlay.style.alignItems = 'center';
    overlay.style.zIndex = '9999';
    overlay.style.overflow = 'hidden';

    const closeFullscreenOverlay = (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        event?.stopImmediatePropagation?.();
        suppressProgramDetailsTapUntil = Date.now() + 360;
        overlay.remove();
    };

    const photoItems = type === 'photo'
        ? getFullscreenPhotoItems(url, type, options.media)
        : [];
    let currentPhotoIndex = Math.max(0, photoItems.findIndex((item) => item.url === String(url || '').trim()));
    const requestedPhotoIndex = Number(options.index);
    if (Number.isInteger(requestedPhotoIndex) && photoItems[requestedPhotoIndex]?.url === String(url || '').trim()) {
        currentPhotoIndex = requestedPhotoIndex;
    }
    const initialPhotoIndex = currentPhotoIndex;

    const canDelete = Boolean(options.canDelete && typeof options.onDelete === 'function');
    if (canDelete) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'media-fullscreen-delete-btn';
        deleteBtn.textContent = options.deleteLabel || 'Удалить';
        deleteBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            overlay.remove();
            const currentPhoto = photoItems[currentPhotoIndex] || { url, type, sourceIndex: 0 };
            requestMediaDeleteConfirmation(options.deleteMessage || 'Удалить фото?', () => {
                options.onDelete(currentPhoto.sourceItem || currentPhoto, currentPhoto.sourceIndex);
            });
        });
        overlay.appendChild(deleteBtn);
    }

    // Если фото
    if (type === 'photo') {
        if (photoItems.length <= 1) {
            const img = document.createElement('img');
            applyFullscreenPhotoSource(img, url, options);
            img.style.maxWidth = '90%';
            img.style.maxHeight = '90%';
            img.style.borderRadius = '10px';
            img.style.boxShadow = '0 0 20px rgba(255,255,255,0.2)';
            overlay.appendChild(img);
        } else {
            overlay.classList.add('media-fullscreen-overlay--carousel');
            const stage = document.createElement('div');
            stage.className = 'media-fullscreen-carousel-stage';
            const track = document.createElement('div');
            track.className = 'media-fullscreen-carousel-track';
            const slideImages = [];
            const hydratedSlideIndexes = new Set();

            photoItems.forEach((photo, index) => {
                const slide = document.createElement('div');
                slide.className = 'media-fullscreen-carousel-slide';
                const img = document.createElement('img');
                img.className = 'media-fullscreen-carousel-image';
                img.alt = `Фото ${index + 1}`;
                img.loading = index === currentPhotoIndex ? 'eager' : 'lazy';
                img.decoding = 'async';
                slideImages[index] = img;
                slide.appendChild(img);
                track.appendChild(slide);
            });

            const hydrateSlide = (index, hydrateOptions = {}) => {
                if (index < 0 || index >= photoItems.length || hydratedSlideIndexes.has(index)) return;
                const img = slideImages[index];
                const photo = photoItems[index];
                if (!img || !photo?.url) return;
                hydratedSlideIndexes.add(index);
                applyFullscreenPhotoSource(img, photo.url, {
                    loading: index === currentPhotoIndex ? 'eager' : 'lazy',
                    initialDisplayUrl: hydrateOptions.initialDisplayUrl || ''
                });
            };

            const hydrateAroundCurrent = () => {
                hydrateSlide(currentPhotoIndex, {
                    initialDisplayUrl: currentPhotoIndex === initialPhotoIndex ? options.initialDisplayUrl : ''
                });
                hydrateSlide(currentPhotoIndex - 1);
                hydrateSlide(currentPhotoIndex + 1);
            };

            const hydrateRemainingSlides = () => {
                photoItems.forEach((_, index) => hydrateSlide(index));
            };

            const setTrackPosition = (offset = 0, animate = false) => {
                track.style.transition = animate
                    ? 'transform 340ms cubic-bezier(0.32, 0.72, 0, 1)'
                    : 'none';
                track.style.transform = `translate3d(calc(${-currentPhotoIndex * 100}% + ${offset}px), 0, 0)`;
            };

            let pointerId = null;
            let startX = 0;
            let startY = 0;
            let dragX = 0;
            let dragAxis = null;
            const carouselTapMoveThreshold = 8;

            const finishCarouselSwipe = (commit) => {
                if (pointerId == null) return;
                if (commit && dragAxis === 'x' && Math.abs(dragX) >= 52) {
                    const nextIndex = dragX < 0 ? currentPhotoIndex + 1 : currentPhotoIndex - 1;
                    currentPhotoIndex = Math.max(0, Math.min(photoItems.length - 1, nextIndex));
                }
                hydrateAroundCurrent();
                setTrackPosition(0, true);
                pointerId = null;
                dragAxis = null;
                dragX = 0;
            };

            stage.addEventListener('pointerdown', (event) => {
                if (!event.isPrimary) return;
                pointerId = event.pointerId;
                startX = event.clientX;
                startY = event.clientY;
                dragX = 0;
                dragAxis = null;
                stage.setPointerCapture?.(event.pointerId);
            });
            stage.addEventListener('pointermove', (event) => {
                if (event.pointerId !== pointerId) return;
                const diffX = event.clientX - startX;
                const diffY = event.clientY - startY;
                if (!dragAxis) {
                    if (Math.abs(diffX) < 8 && Math.abs(diffY) < 8) return;
                    dragAxis = Math.abs(diffX) > Math.abs(diffY) * 1.25 ? 'x' : 'y';
                }
                if (dragAxis !== 'x') return;

                event.preventDefault();
                const pastFirst = currentPhotoIndex === 0 && diffX > 0;
                const pastLast = currentPhotoIndex === photoItems.length - 1 && diffX < 0;
                dragX = (pastFirst || pastLast) ? diffX * 0.24 : diffX;
                setTrackPosition(dragX, false);
            }, { passive: false });
            stage.addEventListener('pointerup', (event) => {
                if (event.pointerId !== pointerId) return;
                const diffX = event.clientX - startX;
                const diffY = event.clientY - startY;
                const isTap = !dragAxis &&
                    Math.abs(diffX) <= carouselTapMoveThreshold &&
                    Math.abs(diffY) <= carouselTapMoveThreshold;
                const tappedEmptyStage =
                    event.target === stage ||
                    event.target === track ||
                    event.target?.classList?.contains('media-fullscreen-carousel-slide');

                if (isTap && tappedEmptyStage) {
                    pointerId = null;
                    dragAxis = null;
                    dragX = 0;
                    closeFullscreenOverlay(event);
                    return;
                }

                finishCarouselSwipe(true);
            });
            stage.addEventListener('pointercancel', (event) => {
                if (event.pointerId === pointerId) finishCarouselSwipe(false);
            });

            stage.appendChild(track);
            overlay.appendChild(stage);
            setTrackPosition(0, false);
            hydrateAroundCurrent();
            window.requestAnimationFrame(() => {
                window.setTimeout(hydrateRemainingSlides, 80);
            });
        }
    }

    // Если видео
    if (type === 'video') {
        const video = document.createElement('video');
        applyOfflineMediaSource(video, url, 'video');
        video.controls = true;
        video.autoplay = true;
        video.style.maxWidth = '90%';
        video.style.maxHeight = '90%';
        overlay.appendChild(video);
    }

    // Закрыть по клику на фон
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeFullscreenOverlay(e);
    });

    document.body.appendChild(overlay);
}





// =================================================================
// 🌟 МОДАЛКА: Добавление нового упражнения
// =================================================================
function openAddExerciseModal(program) {
    const modal = createElement('div', 'modal-overlay program-details');
    const modalContent = createElement('div', `modal-content modal-add-exercise modal-simple-form ${MODAL_TEXT_INPUT_CLASS}`);
    prepareKeyboardDockedModal(modal, modalContent);

    const titleRow = createElement('div', 'modal-simple-form__header');
    const title = createElement('h3', 'modal-simple-form__title', 'Новое упражнение');
    const libraryBtn = createElement('button', 'modal-simple-form__library-btn', 'добавить из списка');
    libraryBtn.type = 'button';
    attachPressedClassEffect(libraryBtn, 'modal-button-pressed-neutral');
    libraryBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openExerciseLibraryPicker(program);
    });
    titleRow.append(title, libraryBtn);

    const input = createElement('input', 'modal-input');
    input.placeholder = 'Название упражнения';
    const descriptionInput = createElement('input', 'modal-input');
    descriptionInput.placeholder = 'Уточнение';
    const photoPicker = createExercisePhotoPicker();
    let isAddExerciseSaved = false;
    let isAddExerciseSaving = false;

    const closeAddExerciseModal = async () => {
        if (!isAddExerciseSaved) {
            await photoPicker.discardDrafts();
        }
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
    };

    const btnGroup = createElement('div', 'modal-buttons');

    const cancelBtn = createElement('button', 'btn cancel-btn', 'Отмена');
    const saveBtn = createElement('button', 'btn btn-primary', 'Добавить');
    attachModalButtonPressEffects({
        neutral: cancelBtn,
        primary: saveBtn
    });

    cancelBtn.addEventListener('click', () => {
        void closeAddExerciseModal();
    });

    saveBtn.addEventListener('click', async () => {
        if (isAddExerciseSaving) return;
        const name = input.value.trim();
        if (!name) return showToast('Введите название упражнения!');

        isAddExerciseSaving = true;
        saveBtn.disabled = true;
        const description = descriptionInput.value.trim();
        const exercisePhoto = await photoPicker.waitForIdle();
        const newExercise = {
            id: Date.now().toString(),
            name,
            description,
            sets: [{ weight: '', reps: '' }],
            note: ''
        };
        if (exercisePhoto) {
            newExercise.photo = exercisePhoto;
        }
        program.exercises = program.exercises || [];
        program.exercises.push(newExercise);

        await queueProgramExercisesSave(program.id, program.exercises, { errorMessage: 'Не удалось сохранить изменения тренировки' });
        isAddExerciseSaved = true;
        photoPicker.markSaved();
        await bindPendingExercisePhotoTarget(program.id, newExercise.id, exercisePhoto);
        await photoPicker.purgeRemovedAfterSave({
            type: 'program-exercise-photo',
            docPath: `${getUserProgramsCollection()?.path || ''}/${program.id}`,
            exerciseId: newExercise.id
        });
        document.body.removeChild(modal);
        render();
    });

    btnGroup.append(cancelBtn, saveBtn);
    modalContent.append(titleRow, input, descriptionInput, photoPicker.element, btnGroup);
    modal.append(modalContent);
    presentKeyboardDockedModal(modal, modalContent);

    // Закрытие при клике вне модалки
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            void closeAddExerciseModal();
        }
    });
}


// =================================================================
// 🌟 МОДАЛКА: Меню упражнения (Редактировать / Удалить)
// =================================================================
function openExerciseMenuModal(program, exercise) {
    if (!program || !exercise) return;

    // Создаём оверлей
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-remove-edit';

    // Контент модалки
    const modalContent = document.createElement('div');
    modalContent.className = 'modal-remove-edit';

    // Кнопка Редактировать
    const editBtn = createElement('button', 'btn btn-primary');
    attachPressedClassEffect(editBtn, 'icon-tile-pressed');

// SVG-код для иконки редактирования (карандаша)
    const editSvgIcon = `
 <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 512 512"><title>Pen-to-square SVG Icon</title><path fill="currentColor" d="M471.6 21.7c-21.9-21.9-57.3-21.9-79.2 0l-30.1 30l97.9 97.9l30.1-30.1c21.9-21.9 21.9-57.3 0-79.2zm-299.2 220c-6.1 6.1-10.8 13.6-13.5 21.9l-29.6 88.8c-2.9 8.6-.6 18.1 5.8 24.6s15.9 8.7 24.6 5.8l88.8-29.6c8.2-2.7 15.7-7.4 21.9-13.5l167.3-167.4l-98-98zM96 64c-53 0-96 43-96 96v256c0 53 43 96 96 96h256c53 0 96-43 96-96v-96c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7-14.3 32-32 32H96c-17.7 0-32-14.3-32-32V160c0-17.7 14.3-32 32-32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32z"/></svg>
`;

// Вставляем SVG, а затем добавляем текст
    editBtn.innerHTML = editSvgIcon + '';

    editBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openEditExerciseModal(program, exercise); // передаём программу и упражнение
    });

    // Кнопка Удалить
    const deleteBtn = createElement('button', 'btn cancel-btn');
    attachPressedClassEffect(deleteBtn, 'icon-tile-pressed');
    const deleteSvgIcon = `
<svg xmlns="http://www.w3.org/2000/svg"  viewBox="0 0 16 16"><title>Trash3-fill SVG Icon</title><path fill="currentColor" d="M11 1.5v1h3.5a.5.5 0 0 1 0 1h-.538l-.853 10.66A2 2 0 0 1 11.115 16h-6.23a2 2 0 0 1-1.994-1.84L2.038 3.5H1.5a.5.5 0 0 1 0-1H5v-1A1.5 1.5 0 0 1 6.5 0h3A1.5 1.5 0 0 1 11 1.5m-5 0v1h4v-1a.5.5 0 0 0-.5-.5h-3a.5.5 0 0 0-.5.5M4.5 5.029l.5 8.5a.5.5 0 1 0 .998-.06l-.5-8.5a.5.5 0 1 0-.998.06m6.53-.528a.5.5 0 0 0-.528.47l-.5 8.5a.5.5 0 0 0 .998.058l.5-8.5a.5.5 0 0 0-.47-.528M8 4.5a.5.5 0 0 0-.5.5v8.5a.5.5 0 0 0 1 0V5a.5.5 0 0 0-.5-.5"/></svg>
`;
    // Вставляем SVG, а затем добавляем текст
    deleteBtn.innerHTML = deleteSvgIcon + '';


    deleteBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        openConfirmModal("Удалить это упражнение?", async () => {
            program.exercises = (program.exercises || []).filter(ex => ex.id !== exercise.id);
            state.expandedExerciseId = null;
            state.editingSetId = null;
            try {
                await queueProgramExercisesSave(program.id, program.exercises, { errorMessage: 'Не удалось сохранить изменения тренировки' });
                render(); // рендерим после удаления
            } catch (_) {}
        });
    });

    // Добавляем кнопки в модалку
    modalContent.append(editBtn, deleteBtn);
    modal.append(modalContent);
    document.body.append(modal);

    // Закрытие при клике вне модалки
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            document.body.removeChild(modal);
        }
    });
}

//// =================================================================
  // ✏️ Модалка редактирования названия упражнения
  // =================================================================
  function openEditExerciseModal(selectedProgram, exercise) {
      const overlay = createElement('div', 'modal-overlay');
      const photoPicker = createExercisePhotoPicker(exercise.photo || exercise.photoUrl);
      let isEditExerciseSaved = false;
      let isEditExerciseSaving = false;
      const closeEditExerciseModal = async () => {
          if (!isEditExerciseSaved) {
              await photoPicker.discardDrafts();
          }
          if (document.body.contains(overlay)) {
              document.body.removeChild(overlay);
          }
      };
      overlay.addEventListener('click', (e) => {
          if (e.target === overlay) void closeEditExerciseModal();
      });

      const modal = createElement('div', `modal-content modal-compact modal-edit-exercise-name modal-simple-form ${MODAL_TEXT_INPUT_CLASS}`);
      prepareKeyboardDockedModal(overlay, modal);

      const title = createElement('h3', 'modal-simple-form__title', 'Редактировать упражнение');

      const nameInput = createElement('input', 'modal-input');
      nameInput.type = 'text';
      nameInput.value = exercise.name;
      const descriptionInput = createElement('input', 'modal-input');
      descriptionInput.type = 'text';
      descriptionInput.placeholder = 'Уточнение';
      descriptionInput.value = String(exercise.description || '');

      const controls = createElement('div', 'modal-buttons');
      const cancel = createElement('button', 'btn cancel-btn', 'Отмена');
      const save = createElement('button', 'btn btn-primary', 'Изменить');
      attachModalButtonPressEffects({
          neutral: cancel,
          primary: save
      });

      cancel.addEventListener('click', () => {
          void closeEditExerciseModal();
      });

      save.addEventListener('click', async () => {
          if (isEditExerciseSaving) return;
          const nextName = nameInput.value.trim();
          if (!nextName) {
              showToast('Введите название');
              return;
          }

          isEditExerciseSaving = true;
          save.disabled = true;
          exercise.name = nextName;
          exercise.description = descriptionInput.value.trim();
          const exercisePhoto = await photoPicker.waitForIdle();
          if (exercisePhoto) {
              exercise.photo = exercisePhoto;
          } else {
              delete exercise.photo;
          }
          delete exercise.photoUrl;
          await queueProgramExercisesSave(selectedProgram.id, selectedProgram.exercises, {
              errorMessage: 'Не удалось сохранить изменения тренировки'
          });
          isEditExerciseSaved = true;
          photoPicker.markSaved();
          await bindPendingExercisePhotoTarget(selectedProgram.id, exercise.id, exercisePhoto);
          await photoPicker.purgeRemovedAfterSave({
              type: 'program-exercise-photo',
              docPath: `${getUserProgramsCollection()?.path || ''}/${selectedProgram.id}`,
              exerciseId: exercise.id
          });
          showToast('Обновлено');
          document.body.removeChild(overlay);
          render();
      });

      controls.append(cancel, save);
      modal.append(title, nameInput, descriptionInput, photoPicker.element, controls);
      overlay.appendChild(modal);
      presentKeyboardDockedModal(overlay, modal);
  }




// -----------------------------------------------------------
// ⏱ Модальное окно таймера отдыха с чекбоксом активации плавающего режима
// -----------------------------------------------------------
function openTimerModal() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'modal-window timer-modal';

    modal.innerHTML = `
        <div class="timer-toggle-row">
            <label class="timer-toggle-label">
                <input type="checkbox" id="timer-float-toggle" class="timer-toggle-checkbox" />
                <span class="timer-toggle-box"></span>
                <span>Показывать кнопку при прокрутке</span>
            </label>
        </div>
        <div class="timer-heder">
                <div class="timer-presets left">
                    <button data-min="0" data-sec="30">30с</button>
                    <button data-min="1" data-sec="0">1м</button>
                    <button data-min="1" data-sec="30">1.5м</button>
                </div>

                        <div class="timer-heder-center">
                            <h3>Таймер отдыха</h3>
                            <div class="timer-display">00:00</div>
                        </div>
                <div class="timer-presets right">
                    <button data-min="2" data-sec="0">2м</button>
                    <button data-min="2" data-sec="30">2.5м</button>
                    <button data-min="3" data-sec="0">3м</button>
                </div>

        </div>


        <div class="timer-body">
            <div class="timer-center">
                <div class="timer-timepicker">
                    <input type="time" id="timer-time" step="1" value="00:01:00">
                </div>

                <div class="timer-buttons">
                    <button id="timer-start" class="btn btn-primary">Старт</button>
                    <button id="timer-stop" class="btn btn-secondary">Стоп</button>
                    <button id="timer-reset" class="btn btn-danger">Сброс</button>
                </div>
            </div>


        </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('visible'));

    // чекбокс: читаем сохранённое и навешиваем обработчик
    const floatToggle = modal.querySelector('#timer-float-toggle');
    floatToggle.checked = isFloatingEnabled();
    floatToggle.addEventListener('change', () => {
        setFloatingEnabled(floatToggle.checked);
        // мгновенно применяем поведение
        const topBar = document.querySelector('.top-bar');
        applyFloatingSetting(topBar);
    });

    const display = modal.querySelector('.timer-display');
    const timeInput = modal.querySelector('#timer-time');
    const startBtn = modal.querySelector('#timer-start');
    const stopBtn = modal.querySelector('#timer-stop');
    const resetBtn = modal.querySelector('#timer-reset');
    const presetButtons = modal.querySelectorAll('.timer-presets button');

    let timerInterval;
    let remainingSeconds = 0;
    let isRunning = false;

    const flashScreen = (duration = 200) => {
        modal.classList.add('flash');
        navigator.vibrate?.(100);
        setTimeout(() => modal.classList.remove('flash'), duration);
    };

    const updateDisplay = () => {
        const m = Math.floor(remainingSeconds / 60);
        const s = remainingSeconds % 60;
        display.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };

    startBtn.onclick = () => {
        if (isRunning) return;

        const [hours, minutes, seconds] = timeInput.value.split(':').map(Number);
        remainingSeconds = (hours * 3600) + (minutes * 60) + (seconds || 0);
        if (remainingSeconds <= 0) return;

        isRunning = true;
        updateDisplay();

        timerInterval = setInterval(() => {
            remainingSeconds--;
            updateDisplay();

            if ([15, 13, 11].includes(remainingSeconds)) flashScreen(250);
            if ([10, 9, 8, 7, 5, 4].includes(remainingSeconds)) flashScreen(200);
            if ([3, 2, 1].includes(remainingSeconds)) flashScreen(150);
            if (remainingSeconds <= 3 && remainingSeconds > 0) {
                setTimeout(() => flashScreen(100), 500);
            }

            if (remainingSeconds <= 0) {
                clearInterval(timerInterval);
                isRunning = false;
                flashScreen(400);
                showToast('⏰ Отдых закончен!');
                navigator.vibrate?.([200, 100, 200]);
            }
        }, 1000);
    };

    stopBtn.onclick = () => {
        clearInterval(timerInterval);
        isRunning = false;
    };

    resetBtn.onclick = () => {
        clearInterval(timerInterval);
        isRunning = false;
        display.textContent = '00:00';
        timeInput.value = "00:01:00";
    };

    presetButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const m = (btn.dataset.min || '0').padStart(2, '0');
            const s = (btn.dataset.sec || '0').padStart(2, '0');
            timeInput.value = `00:${m}:${s}`;
            display.textContent = `${m}:${s}`;
        });
    });

    overlay.onclick = (e) => {
        if (e.target === overlay) {
            clearInterval(timerInterval);
            overlay.classList.remove('visible');
            setTimeout(() => overlay.remove(), 200);
        }
    };
}
// -----------------------------------------------------------
// 🌟 применения настройки и очистки:
// -----------------------------------------------------------
function applyFloatingSetting(topBar) {
    const btn = document.querySelector('.btn-timer');
    if (!btn || !topBar) return;

    // если включено — создаём/обновляем наблюдение
    if (isFloatingEnabled()) {
        setupFloatingTimer(topBar);
    } else {
        // выключено: убрать плавающий режим и вернуть на панель
        cleanupFloatingTimer();
        btn.classList.remove('floating', 'dragging');
        btn.style.left = '';
        btn.style.top = '';
        if (btn.parentElement === document.body) {
            topBar.appendChild(btn);
        }
    }
}

let timerObserver = null;
let dragging = false;
let longPressTimer = null;
let dragDX = 0;
let dragDY = 0;
let cleanupProgramDetailsTopBarTitleSync = null;
let cleanupJournalRecordDetailsTopBarTitleSync = null;
let cleanupProfileCabinetTopBarTitleSync = null;

function cleanupFloatingTimer() {
    if (timerObserver) {
        try { timerObserver.disconnect(); } catch(_) {}
        timerObserver = null;
    }
}

function teardownProgramDetailsTopBarTitleSync() {
    if (typeof cleanupProgramDetailsTopBarTitleSync === 'function') {
        try { cleanupProgramDetailsTopBarTitleSync(); } catch (_) {}
    }
    cleanupProgramDetailsTopBarTitleSync = null;
}

function teardownJournalRecordDetailsTopBarTitleSync() {
    if (typeof cleanupJournalRecordDetailsTopBarTitleSync === 'function') {
        try { cleanupJournalRecordDetailsTopBarTitleSync(); } catch (_) {}
    }
    cleanupJournalRecordDetailsTopBarTitleSync = null;
}

function teardownProfileCabinetTopBarTitleSync() {
    if (typeof cleanupProfileCabinetTopBarTitleSync === 'function') {
        try { cleanupProfileCabinetTopBarTitleSync(); } catch (_) {}
    }
    cleanupProfileCabinetTopBarTitleSync = null;
}

function setupProgramDetailsTopBarTitleSync() {
    teardownProgramDetailsTopBarTitleSync();

    if (state.currentPage !== 'programDetails') return;

    const rootScroll = document.getElementById('root');
    const topBar = document.querySelector('.top-bar.top-bar--program-details');
    const pageBlock = document.getElementById('program-details-content');
    const barTitle = topBar?.querySelector('.top-bar-program-title');
    const pageTitle = document.querySelector('#program-details-content > h3.program-details-page-title');
    if (!rootScroll || !topBar || !pageBlock || !barTitle || !pageTitle) return;

    let frameId = 0;
    const EPS = 0.5;

    const update = () => {
        frameId = 0;

        const topBarRect = topBar.getBoundingClientRect();
        const pageBlockRect = pageBlock.getBoundingClientRect();
        const pageTitleRect = pageTitle.getBoundingClientRect();
        const overlapPx = topBarRect.bottom - pageBlockRect.top;
        const titleSwapThreshold = Math.max(22, Math.round((pageTitleRect.height || 44) / 2));
        const shouldShowBorder = overlapPx > EPS;
        const shouldSwapTitles = overlapPx >= titleSwapThreshold;

        barTitle.style.opacity = shouldSwapTitles ? '1' : '0';
        pageTitle.style.opacity = shouldSwapTitles ? '0' : '1';
        topBar.classList.toggle('top-bar-stuck-border', shouldShowBorder);
    };

    const requestUpdate = () => {
        if (frameId) return;
        frameId = window.requestAnimationFrame(update);
    };

    barTitle.style.opacity = '0';
    pageTitle.style.opacity = '1';
    topBar.classList.remove('top-bar-stuck-border');

    rootScroll.addEventListener('scroll', requestUpdate, { passive: true });
    window.addEventListener('resize', requestUpdate);

    requestUpdate();

    cleanupProgramDetailsTopBarTitleSync = () => {
        if (frameId) {
            window.cancelAnimationFrame(frameId);
            frameId = 0;
        }
        rootScroll.removeEventListener('scroll', requestUpdate);
        window.removeEventListener('resize', requestUpdate);
        barTitle.style.opacity = '0';
        pageTitle.style.opacity = '1';
        topBar.classList.remove('top-bar-stuck-border');
    };
}

function setupJournalRecordDetailsTopBarTitleSync() {
    teardownJournalRecordDetailsTopBarTitleSync();

    if (state.currentPage !== 'journal' || !state.selectedJournalRecord) return;

    const rootScroll = document.getElementById('root');
    const topBar = document.querySelector('.top-bar.top-bar--journal-record-details');
    const headerBlock = document.querySelector('.journal-record-details .record-header');
    const barTitle = topBar?.querySelector('.top-bar-program-title');
    const deleteBtn = topBar?.querySelector('.top-delete-btn');
    const headerTitleGroup = headerBlock?.querySelector('.title-del');
    if (!rootScroll || !topBar || !headerBlock || !barTitle || !headerTitleGroup || !deleteBtn) return;

    let frameId = 0;
    const EPS = 0.5;
    const titleSwapThreshold = 25;

    const update = () => {
        frameId = 0;

        const topBarRect = topBar.getBoundingClientRect();
        const headerRect = headerBlock.getBoundingClientRect();
        const overlapPx = topBarRect.bottom - headerRect.top;
        const shouldShowBorder = overlapPx > EPS;
        const shouldSwapTitles = overlapPx >= titleSwapThreshold;

        barTitle.style.opacity = shouldSwapTitles ? '1' : '0';
        headerTitleGroup.style.opacity = shouldSwapTitles ? '0' : '1';
        deleteBtn.style.opacity = shouldSwapTitles ? '0' : '1';
        deleteBtn.style.pointerEvents = shouldSwapTitles ? 'none' : 'auto';
        topBar.classList.toggle('top-bar-stuck-border', shouldShowBorder);
    };

    const requestUpdate = () => {
        if (frameId) return;
        frameId = window.requestAnimationFrame(update);
    };

    barTitle.style.opacity = '0';
    headerTitleGroup.style.opacity = '1';
    deleteBtn.style.opacity = '1';
    deleteBtn.style.pointerEvents = 'auto';
    topBar.classList.remove('top-bar-stuck-border');

    rootScroll.addEventListener('scroll', requestUpdate, { passive: true });
    window.addEventListener('resize', requestUpdate);

    requestUpdate();

    cleanupJournalRecordDetailsTopBarTitleSync = () => {
        if (frameId) {
            window.cancelAnimationFrame(frameId);
            frameId = 0;
        }
        rootScroll.removeEventListener('scroll', requestUpdate);
        window.removeEventListener('resize', requestUpdate);
        barTitle.style.opacity = '0';
        headerTitleGroup.style.opacity = '1';
        deleteBtn.style.opacity = '1';
        deleteBtn.style.pointerEvents = 'auto';
        topBar.classList.remove('top-bar-stuck-border');
    };
}

function closeSelectedJournalRecordDetails() {
    state.selectedJournalRecord = null;
    render();
}

function deleteSelectedJournalRecordFromDetails() {
    const record = state.journal.find(r => r.id === state.selectedJournalRecord);
    if (!record) {
        state.selectedJournalRecord = null;
        render();
        return;
    }

    openConfirmModal('Удалить эту тренировку?', async () => {
        try {
            const journalCollection = getUserJournalCollection();
            await deleteJournalRecord(journalCollection, record.id);
            if (journalCollection?.path) {
                void removePendingMediaTargetsForDocumentPath(
                    `${journalCollection.path}/${record.id}`,
                    { ownerUid: getCurrentAuthUid() }
                );
            }
            state.journal = (state.journal || []).filter((item) => item.id !== record.id);
            showToast('Тренировка удалена');
            state.selectedJournalRecord = null;
            render();
        } catch (error) {
            console.error(error);
            showToast('Ошибка удаления');
        }
    });
}

// -----------------------------------------------------------
// 🌟 Плавающий таймер: появляется при скролле вниз + перетаскивание, возвращается обратно
// -----------------------------------------------------------
function setupFloatingTimer(topBar) {
    const btn = document.querySelector('.btn-timer');
    if (!btn || !topBar) return;

    // если настройка выключена — просто очищаем и выходим
    if (!isFloatingEnabled()) {
        cleanupFloatingTimer();
        return;
    }

    // убираем прежний observer, если был
    cleanupFloatingTimer();

    // сохраним исходного родителя, чтобы возвращать кнопку на место
    const originalParent = topBar;
    const originalNext = btn.nextSibling;

    timerObserver = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
            // top-bar виден — вернуть кнопку
            btn.classList.remove('floating', 'dragging');
            btn.style.left = '';
            btn.style.top = '';
            if (btn.parentElement === document.body) {
                if (originalNext) originalParent.insertBefore(btn, originalNext);
                else originalParent.appendChild(btn);
            }
        } else {
            // top-bar ушёл — сделать кнопку плавающей
            document.body.appendChild(btn);
            btn.classList.add('floating');
        }
    }, { threshold: 0 });

    timerObserver.observe(topBar);

    // перетаскивание (долгое нажатие)
    const startLongPress = (clientX, clientY) => {
        longPressTimer = setTimeout(() => {
            dragging = true;
            btn.classList.add('dragging');
            const r = btn.getBoundingClientRect();
            dragDX = clientX - r.left;
            dragDY = clientY - r.top;
        }, 400);
    };
    const stopLongPress = () => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
    };

    // touch
    btn.addEventListener('touchstart', (e) => {
        if (!btn.classList.contains('floating')) return;
        const t = e.touches[0];
        startLongPress(t.clientX, t.clientY);
    });

    btn.addEventListener('touchmove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        const t = e.touches[0];
        btn.style.left = `${t.clientX - dragDX}px`;
        btn.style.top  = `${t.clientY - dragDY}px`;
    }, { passive: false });

    btn.addEventListener('touchend', () => {
        stopLongPress();
        if (dragging) {
            dragging = false;
            btn.classList.remove('dragging');
        }
    });

    // mouse (для отладки на ПК)
    btn.addEventListener('mousedown', (e) => {
        if (!btn.classList.contains('floating')) return;
        startLongPress(e.clientX, e.clientY);
    });
    document.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        btn.style.left = `${e.clientX - dragDX}px`;
        btn.style.top  = `${e.clientY - dragDY}px`;
    });
    document.addEventListener('mouseup', () => {
        stopLongPress();
        if (dragging) {
            dragging = false;
            btn.classList.remove('dragging');
        }
    });
}


// ===============================================================
// 📦 ЗАГРУЗКА ЦИКЛОВ личные
// ===============================================================



async function loadUserCycles() {
  try {
    console.log("📥 Загружаю личные циклы...");

    const userId = auth.currentUser?.uid;
    if (!userId) return [];

    const appId = db._databaseId?.projectId || "training-diary-51bcb";

    const cyclesRef = collection(
      db,
      "artifacts",
      appId,
      "users",
      userId,
      "cycles"
    );

    const snapshot = await getDocs(cyclesRef);
    const cycles = sortCyclesForAccessUi(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    console.log("📦 Найдено личных циклов:", cycles.length, cycles);

    // 🔹 Загружаем журнал пользователя
    const journalRef = collection(
      db,
      "artifacts",
      appId,
      "users",
      userId,
      "journal"
    );
    const jSnap = await getDocs(journalRef);
    const records = jSnap.docs.map(d => d.data());

    if (records.length > 0) {
      const today = new Date();
        today.setHours(0, 0, 0, 0);
      const withDates = records.map(r => ({
        ...r,
        jsDate: (() => {
          const [d, m, y] = r.date.split('.').map(Number);
          return new Date(y, m - 1, d);
        })()
      }));

      const future = withDates
        .filter(r => r.jsDate >= today)
        .sort((a, b) => a.jsDate - b.jsDate)[0];

      const past = withDates
        .filter(r => r.jsDate < today)
        .sort((a, b) => b.jsDate - a.jsDate)[0];

      const best = future || past;

      if (best) {
        const foundCycle = cycles.find(c => c.name === best.cycleName);
        if (foundCycle) {
          applyCycleSelection(foundCycle);
          console.log("📘 Автовыбран личный цикл по ближайшей дате:", foundCycle.name, best.date);
        }
      }
    } else if (cycles.length > 0) {
      const lastCycle = cycles[cycles.length - 1];
      applyCycleSelection(lastCycle);
      console.log("📘 Установлен личный цикл по умолчанию:", lastCycle.name);
    } else {
      state.selectedCycleId = null;
      state.selectedJournalCategory = "Выберите цикл";
      console.log("ℹ️ Нет личных циклов");
    }

    return cycles;
  } catch (error) {
    console.error("❌ Ошибка при загрузке личных циклов:", error);
    return [];
  }
}




// ===============================================================
// 📦 ЗАГРУЗКА ЦИКЛОВ КЛИЕНТА
// ===============================================================

async function loadClientCycles(clientId) {
  try {
    console.log("📥 Загружаю циклы для клиента:", clientId);

    const uid = auth.currentUser?.uid;
    if (!uid) return [];

    const clientMeta = state.clients?.find((c) => c.id === clientId);
    const linkedUid =
      clientMeta?.linkedUserUid && clientMeta?.linkStatus === 'active' ? clientMeta.linkedUserUid : null;
    let linkedAccess = null;

    if (linkedUid) {
      const linkedAccessSnap = await getDoc(getLinkedTrainerDocRef(linkedUid, uid));
      if (linkedAccessSnap.exists()) {
        linkedAccess = normalizeTrainerCycleAccessSettings(linkedAccessSnap.data());
      }
    }

    const byId = new Map();
    if (linkedUid) {
      const clientCyclesRef = collection(db, "artifacts", appId, "users", linkedUid, "cycles");
      const snapC = await getDocs(clientCyclesRef);
      for (const d of snapC.docs) {
        const cycleData = { id: d.id, ...d.data(), _firesAtClient: true };
        if (trainerAccessAllowsCycle(linkedAccess, cycleData.id)) {
          byId.set(d.id, cycleData);
        }
      }
    } else {
      const trainerCyclesRef = collection(
        db,
        "artifacts",
        appId,
        "users",
        uid,
        "clients",
        clientId,
        "cycles"
      );
      const snapT = await getDocs(trainerCyclesRef);
      for (const d of snapT.docs) {
        byId.set(d.id, { id: d.id, ...d.data(), _firesAtClient: false });
      }
    }
    const cycles = sortCyclesForAccessUi(Array.from(byId.values()));
    console.log("📦 Найдено циклов для клиента (слияние):", cycles.length, cycles);

    // 🔹 Журнал: при активной связи — канон клиента, иначе карточка тренера
    const journalRef = linkedUid
      ? collection(db, "artifacts", appId, "users", linkedUid, "journal")
      : collection(db, "artifacts", appId, "users", uid, "clients", clientId, "journal");
    const jSnap = await getDocs(journalRef);
    const records = jSnap.docs.map(d => d.data());

    if (records.length > 0) {
      const today = new Date();
        today.setHours(0, 0, 0, 0);
      // Преобразуем даты
      const withDates = records.map(r => ({
        ...r,
        jsDate: (() => {
          const [d, m, y] = r.date.split('.').map(Number);
          return new Date(y, m - 1, d);
        })()
      }));

      // Ближайшая будущая (или сегодняшняя)
      const future = withDates
        .filter(r => r.jsDate >= today)
        .sort((a, b) => a.jsDate - b.jsDate)[0];

      // Последняя прошедшая
      const past = withDates
        .filter(r => r.jsDate < today)
        .sort((a, b) => b.jsDate - a.jsDate)[0];

      const best = future || past;

      if (best) {
        const foundCycle = cycles.find(c => c.name === best.cycleName);
        if (foundCycle) {
          applyCycleSelection(foundCycle);
          console.log("📘 Автовыбран цикл по ближайшей дате:", foundCycle.name, best.date);
        }
      }
    } else if (cycles.length > 0) {
      const lastCycle = cycles[cycles.length - 1];
      applyCycleSelection(lastCycle);
      console.log("📘 Установлен цикл по умолчанию:", lastCycle.name);
    } else {
      state.selectedCycleId = null;
      state.selectedJournalCategory = "Выберите цикл";
      console.log("ℹ️ Нет циклов у клиента");
    }

    return cycles;
  } catch (error) {
    console.error("❌ Ошибка при загрузке циклов клиента:", error);
    return [];
  }
}


// =================================================================
// 🌟 ЛОГИКА СТРАНИЦЫ ДНЕВНИКА
// =================================================================
function renderJournalPage() {
    const contentContainer = document.createElement('div');

    console.log("📋 Текущий режим:", state.currentMode, "Клиент:", state.selectedClientId);
    console.log("📦 Циклы в state:", state.cycles);



// 🔧 Вспомогательная функция для разбора даты
function parseDate(dateStr) {
  if (!dateStr) return new Date(0);
  const [d, m, y] = dateStr.split('.').map(Number);
  return new Date(y, m - 1, d);
}

// 🔧 Функция поиска ближайшей (или последней) тренировки
function getNearestRecord(records) {
  const today = new Date();

  const futureRecords = records
    .filter(r => parseDate(r.date) >= today)
    .sort((a, b) => parseDate(a.date) - parseDate(b.date));

  if (futureRecords.length > 0) return futureRecords[0]; // ближайшая будущая

  const pastRecords = records
    .filter(r => parseDate(r.date) < today)
    .sort((a, b) => parseDate(b.date) - parseDate(a.date));

  return pastRecords[0] || null; // последняя прошедшая
}

// Циклы и связанные данные теперь загружаются только через attachCycleDataListeners()/setupDynamicListeners().
// Старый одноразовый loadUserCycles/loadClientCycles здесь убран, чтобы не было гонки между
// getDocs-подгрузкой и snapshot-потоком, из-за которой экран циклов периодически показывал пустой список.






if (state.currentMode === 'personal' && !state.selectedClientId) {
  // Если в персональном режиме клиент не выбран
  const msg = createElement('div', 'muted', 'Сначала выберите клиента для отображения календаря.');
  root.append(msg);
  return;
}

const visibleJournalRecords = filterJournalRecordsForVisibleCycles(state.journal);
if (!state.selectedJournalCategory && visibleJournalRecords.length > 0) {
  // Фильтруем только релевантные записи
  const relevantRecords = visibleJournalRecords.filter(r => {
    if (state.currentMode === 'own') return true;
    if (state.currentMode === 'personal') {
      const linked = getActiveLinkedClientUid();
      if (linked) {
        return state.cycles.some((c) => c.name === r.cycleName || c.id === r.cycleId);
      }
      return state.cycles.some(
        (c) =>
          c.name === r.cycleName &&
          (!r.clientId || r.clientId === state.selectedClientId)
      );
    }
    return false;
  });

  if (relevantRecords.length > 0) {
    // Сортируем по дате (новые сверху)
    const sorted = [...relevantRecords].sort((a, b) => {
      const [dA, mA, yA] = a.date.split('.').map(Number);
      const [dB, mB, yB] = b.date.split('.').map(Number);
      return new Date(yB, mB - 1, dB) - new Date(yA, mA - 1, dA);
    });

    // Находим последнюю завершённую
    const lastCompleted = sorted.find(r => !r.isPlanned);
    // Если нет — последнюю запланированную
    const lastPlanned = sorted.find(r => r.isPlanned);

    // Выбираем приоритетно завершённую, если она новее
    let lastRelevant = lastPlanned;
    if (lastCompleted) {
      const [dC, mC, yC] = lastCompleted.date.split('.').map(Number);
      const [dP, mP, yP] = lastPlanned ? lastPlanned.date.split('.').map(Number) : [0, 0, 0];
      const dateCompleted = new Date(yC, mC - 1, dC);
      const datePlanned = new Date(yP, mP - 1, dP);
      lastRelevant = (!lastPlanned || dateCompleted > datePlanned) ? lastCompleted : lastPlanned;
    }

    if (lastRelevant) {
      // Находим соответствующий цикл
      const foundCycle = state.cycles.find(c => c.name === lastRelevant.cycleName);
      if (foundCycle) {
        // В журнале не трогаем глобальный selectedCycleId — только локальный фильтр
        state.selectedJournalCategory = foundCycle.name;
        console.log('✅ Автовыбран цикл (только для фильтра журнала):', foundCycle.name);
      } else {
        console.warn('⚠️ Цикл из последней тренировки не найден:', lastRelevant.cycleName);
      }
    }
  }
}

    // В журнале selectedJournalCategory — это фильтр, он не обязан совпадать с глобальным selectedCycleId.

    contentContainer.id = 'journal-content';

        // ✅ Если выбрана конкретная запись — показываем детальный просмотр
        if (state.selectedJournalRecord) {
            renderJournalRecordDetails(contentContainer);
            root.append(contentContainer);
            return;
        }

    contentContainer.className = 'journal-page';




    const header = createElement('h3', null, 'Дневник тренировок');
    contentContainer.append(header);


 // Контейнер под календарь
    const calendarContainer = createElement('div', 'calendar-container');
    contentContainer.append(calendarContainer);

    // После добавления calendarContainer
    let calendarRecords = visibleJournalRecords;

    // фильтр по циклу
    if (state.selectedJournalCategory) {
        calendarRecords = calendarRecords.filter(r => r.cycleName === state.selectedJournalCategory);
    }

    // фильтр по программе
    if (state.selectedJournalProgram) {
        calendarRecords = calendarRecords.filter(r => r.programName === state.selectedJournalProgram);
    }

    renderCalendar(calendarContainer, calendarRecords);




// ✅ ФИЛЬТРЫ ЖУРНАЛА: цикл + тренировки
const filterWrapper = createElement('div', 'journal-filters');

// --- 1. СТРОКА ЦИКЛА (клик → выбор цикла) ---
const cycleLabelBlock = createElement('div', 'cycle-label-block');
const cycleLabelIcon = createElement('span', 'active-filter-label', 'Цикл:');
const cycleLabelText = createElement('span', 'cycle-label-text',
    state.selectedJournalCategory || 'Цикл не выбран'
);
const cycleArrow = createCycleLabelArrow();
cycleLabelBlock.append(cycleLabelIcon, cycleLabelText, cycleArrow);

const allCycleNames = [...new Set(
    state.cycles
        .filter(c => state.currentMode === 'own' || state.currentMode === 'personal')
        .map(c => c.name)
)];

if (allCycleNames.length > 0) {
    const cycleDropdown = createElement('div', 'filter-dropdown cycle-dropdown');
    const cycleDropdownLabel = createElement('div', 'filter-section-label', 'Циклы');
    cycleDropdown.append(cycleDropdownLabel);

    const cyclePills = createElement('div', 'program-pills');
    allCycleNames.forEach(name => {
        const pill = createElement('button',
            'program-pill' + (state.selectedJournalCategory === name ? ' active' : ''),
            name
        );
        pill.addEventListener('click', (e) => {
            e.stopPropagation();
            state.selectedJournalCategory = name;
            state.selectedJournalProgram = '';
            render();
        });
        cyclePills.append(pill);
    });
    cycleDropdown.append(cyclePills);
    filterWrapper.append(cycleDropdown);

    cycleLabelBlock.addEventListener('click', (e) => {
        e.stopPropagation();
        const programDd = filterWrapper.querySelector('.program-dropdown');
        if (programDd) { programDd.classList.remove('open'); }
        cycleDropdown.classList.toggle('open');
        cycleArrow.classList.toggle('open');
    });
}

filterWrapper.append(cycleLabelBlock);

// --- 2. СТРОКА ФИЛЬТРА ТРЕНИРОВОК (клик → выбор программы) ---
if (state.selectedJournalCategory) {
    const programs = [...new Set(
        visibleJournalRecords
            .filter(r => r.cycleName === state.selectedJournalCategory)
            .map(r => r.programName)
            .filter(Boolean)
    )];

    const activeFilterRow = createElement('div', 'active-filter-row');
    const activeFilterLabel = createElement('span', 'active-filter-label', 'Тренировка:');
    const activeFilterValue = createElement('span', 'active-filter-value' + (!state.selectedJournalProgram ? ' all' : ''),
        state.selectedJournalProgram || 'Все'
    );
    const filterArrow = createCycleLabelArrow();
    activeFilterRow.append(activeFilterLabel, activeFilterValue, filterArrow);

    if (programs.length > 0) {
        const programDropdown = createElement('div', 'filter-dropdown program-dropdown');
        const programDropdownLabel = createElement('div', 'filter-section-label', 'Тренировки');
        programDropdown.append(programDropdownLabel);

        const pillsContainer = createElement('div', 'program-pills');

        const allPill = createElement('button', 'program-pill' + (!state.selectedJournalProgram ? ' active' : ''), 'Все');
        allPill.addEventListener('click', (e) => {
            e.stopPropagation();
            state.selectedJournalProgram = '';
            render();
        });
        pillsContainer.append(allPill);

        programs.forEach(prog => {
            const pill = createElement('button',
                'program-pill' + (state.selectedJournalProgram === prog ? ' active' : ''),
                prog
            );
            pill.addEventListener('click', (e) => {
                e.stopPropagation();
                state.selectedJournalProgram = prog;
                render();
            });
            pillsContainer.append(pill);
        });

        programDropdown.append(pillsContainer);
        filterWrapper.append(programDropdown);

        activeFilterRow.style.cursor = 'pointer';
        activeFilterRow.addEventListener('click', (e) => {
            e.stopPropagation();
            const cycleDd = filterWrapper.querySelector('.cycle-dropdown');
            if (cycleDd) { cycleDd.classList.remove('open'); cycleArrow.classList.remove('open'); }
            programDropdown.classList.toggle('open');
            filterArrow.classList.toggle('open');
        });
    }

    filterWrapper.append(activeFilterRow);
}

document.addEventListener('click', () => {
    filterWrapper.querySelectorAll('.filter-dropdown').forEach(d => d.classList.remove('open'));
    filterWrapper.querySelectorAll('.cycle-label-arrow').forEach(a => a.classList.remove('open'));
});

// ✅ Добавляем в DOM
contentContainer.append(filterWrapper);

root.append(contentContainer);
}

// ------------------------------------------------
// 📅 ГЛАВНАЯ ФУНКЦИЯ — РЕНДЕР КАЛЕНДАРЯ
// ------------------------------------------------
let journalCalendarSuppressTapUntil = 0;
let detachTrainingDropdownOutsideClose = null;
let activeTrainingDropdownCell = null;
const JOURNAL_MAX_TRAININGS_PER_DAY = 4;
const JOURNAL_LONG_PRESS_DELAY_MS = 650;

function clearJournalCalendarCellPressState(cell) {
    if (!cell) return;
    cell.classList.remove(
        'journal-cell-pressed',
        'journal-cell-dropdown-active',
        'journal-cell-longpress'
    );
}

function setJournalCalendarCellPressed(cell, isPressed) {
    if (!cell || activeTrainingDropdownCell === cell) return;
    cell.classList.toggle('journal-cell-pressed', Boolean(isPressed));
    if (!isPressed) {
        cell.classList.remove('journal-cell-longpress');
    }
}

function setActiveTrainingDropdownCell(cell) {
    if (activeTrainingDropdownCell && activeTrainingDropdownCell !== cell) {
        clearJournalCalendarCellPressState(activeTrainingDropdownCell);
    }

    activeTrainingDropdownCell = cell || null;
    if (activeTrainingDropdownCell) {
        activeTrainingDropdownCell.classList.add('journal-cell-pressed', 'journal-cell-dropdown-active');
        activeTrainingDropdownCell.classList.remove('journal-cell-longpress');
    }
}

function clearActiveTrainingDropdownCell() {
    if (!activeTrainingDropdownCell) return;
    clearJournalCalendarCellPressState(activeTrainingDropdownCell);
    activeTrainingDropdownCell = null;
}

function journalRecordMatchesCycle(record, cycle) {
    if (!record || !cycle) return false;
    return record.cycleId === cycle.id || record.cycleName === cycle.name;
}

function getJournalDayRecords(dateStr, cycle = null) {
    return (state.journal || []).filter((record) => {
        if (record?.date !== dateStr) return false;
        return cycle ? journalRecordMatchesCycle(record, cycle) : true;
    });
}

async function removeJournalRecordOptimistically(record, message = 'Тренировка удалена') {
    if (!record?.id) return;
    const journalCollection = getUserJournalCollection();
    try {
        await deleteJournalRecord(journalCollection, record.id);
        if (journalCollection?.path) {
            void removePendingMediaTargetsForDocumentPath(
                `${journalCollection.path}/${record.id}`,
                { ownerUid: getCurrentAuthUid() }
            );
        }
        state.journal = (state.journal || []).filter((item) => item.id !== record.id);
        showToast(message);
        render();
    } catch (error) {
        console.error('[journal-delete] failed:', error);
        showToast('Не удалось удалить тренировку');
    }
}

function attachJournalLongPress(target, onLongPress, options = {}) {
    if (!(target instanceof HTMLElement) || typeof onLongPress !== 'function') return;

    const delayMs = Math.max(350, Number(options.delayMs) || JOURNAL_LONG_PRESS_DELAY_MS);
    const moveCancelPx = Math.max(6, Number(options.moveCancelPx) || 10);
    let timer = 0;
    let startX = 0;
    let startY = 0;
    let activePointerId = null;
    let suppressClickUntil = 0;

    const clearTimer = () => {
        if (!timer) return;
        window.clearTimeout(timer);
        timer = 0;
    };

    const finish = () => {
        clearTimer();
        activePointerId = null;
        options.onPressEnd?.();
    };

    target.addEventListener('pointerdown', (event) => {
        if (event.button != null && event.button !== 0) return;
        startX = event.clientX;
        startY = event.clientY;
        activePointerId = event.pointerId;
        clearTimer();
        timer = window.setTimeout(() => {
            timer = 0;
            suppressClickUntil = Date.now() + 700;
            suppressJournalCalendarCellTap();
            navigator.vibrate?.(12);
            options.onActivate?.();
            onLongPress();
        }, delayMs);
    }, { passive: true });

    target.addEventListener('pointermove', (event) => {
        if (activePointerId !== event.pointerId) return;
        if (
            Math.abs(event.clientX - startX) > moveCancelPx ||
            Math.abs(event.clientY - startY) > moveCancelPx
        ) {
            finish();
        }
    }, { passive: true });

    target.addEventListener('pointerup', finish, { passive: true });
    target.addEventListener('pointercancel', finish, { passive: true });
    target.addEventListener('pointerleave', finish, { passive: true });
    target.addEventListener('contextmenu', (event) => event.preventDefault());
    target.addEventListener('click', (event) => {
        if (Date.now() >= suppressClickUntil) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
}

function createJournalTrainingModal(titleText, extraClass = '') {
    const overlay = createElement('div', `modal-overlay journal-training-modal-overlay ${extraClass}`.trim());
    const modal = createElement('div', 'modal-content journal-training-modal');
    const body = createElement('div', 'journal-training-modal__body');
    if (titleText) {
        modal.append(createElement('h3', 'journal-training-modal__title', titleText));
    }
    modal.append(body);
    overlay.append(modal);
    document.body.append(overlay);

    let closed = false;
    const close = (options = {}) => {
        if (closed) return;
        closed = true;
        overlay.classList.remove('active');
        clearActiveTrainingDropdownCell();
        if (options?.immediate === true) {
            overlay.remove();
            return;
        }
        window.setTimeout(() => overlay.remove(), 220);
    };

    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
    });
    requestAnimationFrame(() => overlay.classList.add('active'));

    return { overlay, modal, body, close };
}

async function openJournalCalendarRecord(record) {
    if (!record) return;

    if (!record.isPlanned) {
        state.selectedJournalRecord = record.id;
        state.currentPage = 'journal';
        render();
        return;
    }

    await openPlannedTraining(record);
}

function showJournalRecordDeleteConfirmation(record, parentModal) {
    const body = parentModal?.body;
    const close = parentModal?.close;
    if (!(body instanceof HTMLElement) || typeof close !== 'function') return false;

    const parentTitle = body.parentElement?.querySelector('.journal-training-modal__title');
    parentTitle?.remove();

    const message = createElement('p', 'journal-record-delete-confirm__message');
    message.append(
        createElement('span', 'journal-record-delete-confirm__prompt', 'Удалить тренировку?'),
        createElement(
            'span',
            'journal-record-delete-confirm__name',
            `«${record?.programName || 'Без названия'}»`
        )
    );
    const controls = createElement('div', 'modal-controls journal-record-delete-confirm__controls');
    const cancelButton = createElement('button', 'btn btn-secondary cancel-btn', 'Нет');
    const confirmButton = createElement('button', 'btn btn-danger confirm-btn', 'Да');
    cancelButton.type = 'button';
    confirmButton.type = 'button';

    attachModalButtonPressEffects({
        neutral: cancelButton,
        danger: confirmButton
    });
    cancelButton.addEventListener('click', close);
    confirmButton.addEventListener('click', () => {
        close();
        removeJournalRecordOptimistically(record);
    });

    controls.append(cancelButton, confirmButton);
    body.replaceChildren(message, controls);
    return true;
}

function requestJournalRecordDelete(record, parentModal = null) {
    if (showJournalRecordDeleteConfirmation(record, parentModal)) return;

    const closeParent = typeof parentModal === 'function' ? parentModal : null;
    closeParent?.();
    window.setTimeout(() => {
        openConfirmModal(`Удалить тренировку «${record?.programName || 'Без названия'}»?`, () => {
            removeJournalRecordOptimistically(record);
        });
    }, closeParent ? 230 : 0);
}

function openJournalDayRecordsModal(dayRecords, dateStr) {
    const records = (dayRecords || []).filter(Boolean);
    if (!records.length) return;

    const { modal, body, close } = createJournalTrainingModal('Тренировки', 'journal-day-records-overlay');
    const title = modal.querySelector('.journal-training-modal__title');
    title?.append(' ', createElement('span', null, dateStr));
    const list = createElement('div', 'journal-day-records-list');

    records.forEach((record) => {
        const button = createElement(
            'button',
            `journal-day-record-item journal-day-record-item--${record.isPlanned ? 'planned' : 'completed'}`
        );
        button.type = 'button';
        const name = createElement(
            'span',
            'journal-day-record-item__name',
            record.programName || 'Без названия'
        );
        const status = createElement(
            'span',
            'journal-day-record-item__status',
            record.isPlanned ? 'Запланирована' : 'Завершена'
        );
        button.append(name, status);
        attachModalButtonPressEffects({ neutral: button });
        attachJournalLongPress(button, () => requestJournalRecordDelete(record, { body, close }), {
            onActivate: () => button.classList.add('journal-day-record-item--longpress'),
            onPressEnd: () => button.classList.remove('journal-day-record-item--longpress')
        });
        button.addEventListener('click', () => {
            void (async () => {
                try {
                    await openJournalCalendarRecord(record);
                } finally {
                    close({ immediate: true });
                }
            })();
        });
        list.append(button);
    });

    const hint = createElement('p', 'journal-day-records-hint', 'Зажмите тренировку, чтобы удалить');
    body.append(list, hint);
}

function openJournalCellActionsModal(cell, dateStr, dayRecords) {
    const records = (dayRecords || []).filter(Boolean);
    if (!records.length) return;

    if (records.length >= JOURNAL_MAX_TRAININGS_PER_DAY) {
        clearJournalCalendarCellPressState(cell);
        showToast(`На один день можно добавить не более ${JOURNAL_MAX_TRAININGS_PER_DAY} тренировок`);
        return;
    }

    const { body, close } = createJournalTrainingModal('', 'journal-cell-actions-overlay');
    const actions = createElement('div', 'journal-training-modal__actions');

    const addButton = createElement(
        'button',
        'btn btn-secondary journal-training-modal__action',
        records.length === 1 ? 'Добавить тренировку' : 'Добавить ещё тренировку'
    );
    addButton.type = 'button';
    attachModalButtonPressEffects({ neutral: addButton });
    addButton.addEventListener('click', () => {
        close();
        window.setTimeout(() => openPlanTrainingDropdown(cell, dateStr), 230);
    });
    actions.append(addButton);

    if (records.length === 1) {
        const deleteButton = createElement('button', 'btn btn-danger journal-training-modal__action', 'Удалить тренировку');
        deleteButton.type = 'button';
        attachModalButtonPressEffects({ danger: deleteButton });
        deleteButton.addEventListener('click', () => requestJournalRecordDelete(records[0], { body, close }));
        actions.append(deleteButton);
    }

    body.append(actions);
}

function openJournalCompletionConflictModal({ existingRecords, programName, onAdd, onReplace }) {
    const records = (existingRecords || []).filter((record) => record?.id);
    if (!records.length) {
        void onAdd?.();
        return;
    }

    const { body, close } = createJournalTrainingModal('Тренировки на сегодня', 'journal-completion-conflict-overlay');
    const description = createElement('p', 'journal-completion-conflict__text');
    description.textContent = records.length === 1
        ? `Уже записана тренировка «${records[0].programName || 'Без названия'}». Заменить её на «${programName}» или добавить ещё одну?`
        : `На сегодня уже записано тренировок: ${records.length}. Вы можете добавить «${programName}» или выбрать тренировку для замены.`;
    body.append(description);

    let selectedRecord = records.length === 1 ? records[0] : null;
    let replacementPickerVisible = records.length === 1;
    let replacementMenuOpen = false;

    const replacementField = createElement('div', 'journal-replacement-field');
    const replacementLabel = createElement('div', 'journal-replacement-field__label', 'Выберите тренировку для замены');
    const replacementTrigger = createElement('button', 'journal-replacement-field__trigger');
    replacementTrigger.type = 'button';
    const replacementValue = createElement('span', 'journal-replacement-field__value', 'Выберите тренировку');
    const replacementArrow = createElement('span', 'journal-replacement-field__arrow');
    replacementArrow.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m7 10 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    replacementTrigger.append(replacementValue, replacementArrow);

    const replacementOptions = createElement('div', 'journal-replacement-options');
    records.forEach((record) => {
        const option = createElement('button', 'journal-replacement-option');
        option.type = 'button';
        option.append(
            createElement('span', null, record.programName || 'Без названия'),
            createElement('small', null, record.isPlanned ? 'Запланирована' : 'Завершена')
        );
        option.addEventListener('click', (event) => {
            event.stopPropagation();
            selectedRecord = record;
            replacementValue.textContent = record.programName || 'Без названия';
            replacementField.classList.remove('journal-replacement-field--open');
            replacementMenuOpen = false;
        });
        replacementOptions.append(option);
    });

    replacementTrigger.addEventListener('click', (event) => {
        event.stopPropagation();
        replacementMenuOpen = !replacementMenuOpen;
        replacementField.classList.toggle('journal-replacement-field--open', replacementMenuOpen);
    });
    replacementField.append(replacementLabel, replacementTrigger, replacementOptions);
    replacementField.hidden = true;
    body.append(replacementField);

    const actions = createElement('div', 'journal-training-modal__actions');
    const replaceButton = createElement('button', 'btn btn-secondary journal-training-modal__action', 'Заменить тренировку');
    replaceButton.type = 'button';
    attachModalButtonPressEffects({ neutral: replaceButton });
    replaceButton.addEventListener('click', () => {
        if (!replacementPickerVisible && records.length > 1) {
            replacementPickerVisible = true;
            replacementField.hidden = false;
            replacementTrigger.focus({ preventScroll: true });
            return;
        }
        if (!selectedRecord) {
            showToast('Выберите тренировку для замены');
            return;
        }
        close();
        void onReplace?.(selectedRecord);
    });
    actions.append(replaceButton);

    if (records.length < JOURNAL_MAX_TRAININGS_PER_DAY) {
        const addButton = createElement('button', 'btn btn-primary journal-training-modal__action', 'Добавить тренировку');
        addButton.type = 'button';
        attachModalButtonPressEffects({ primary: addButton });
        addButton.addEventListener('click', () => {
            close();
            void onAdd?.();
        });
        actions.append(addButton);
    }

    body.append(actions);
}

function attachJournalCalendarCellPressVisual(cell, { keepActiveForDropdown = false } = {}) {
    if (!cell || cell.dataset.journalPressVisualBound === '1') return;
    cell.dataset.journalPressVisualBound = '1';

    let startX = 0;
    let startY = 0;
    let pointerActive = false;
    const MOVE_CANCEL_PX = 10;

    const release = () => {
        pointerActive = false;
        window.setTimeout(() => {
            if (keepActiveForDropdown && activeTrainingDropdownCell === cell) return;
            setJournalCalendarCellPressed(cell, false);
        }, keepActiveForDropdown ? 120 : 180);
    };

    cell.addEventListener('pointerdown', (event) => {
        if (event.button != null && event.button !== 0) return;
        if (shouldSuppressJournalCalendarCellTap()) return;
        startX = event.clientX;
        startY = event.clientY;
        pointerActive = true;
        setJournalCalendarCellPressed(cell, true);
    }, { passive: true });

    cell.addEventListener('pointermove', (event) => {
        if (!pointerActive) return;
        if (Math.abs(event.clientX - startX) <= MOVE_CANCEL_PX && Math.abs(event.clientY - startY) <= MOVE_CANCEL_PX) return;
        pointerActive = false;
        if (!(keepActiveForDropdown && activeTrainingDropdownCell === cell)) {
            setJournalCalendarCellPressed(cell, false);
        }
    }, { passive: true });

    cell.addEventListener('pointerup', release, { passive: true });
    cell.addEventListener('pointercancel', release, { passive: true });
    cell.addEventListener('pointerleave', release, { passive: true });
}

function getJournalCalendarMonthDate() {
    if (state.calendarYear === undefined) {
        const today = new Date();
        state.calendarYear = today.getFullYear();
        state.calendarMonth = today.getMonth();
    }

    return new Date(state.calendarYear, state.calendarMonth, 1);
}

function setJournalCalendarMonthDate(monthDate) {
    state.calendarYear = monthDate.getFullYear();
    state.calendarMonth = monthDate.getMonth();
}

function addJournalCalendarMonths(monthDate, offset) {
    return new Date(monthDate.getFullYear(), monthDate.getMonth() + offset, 1);
}

function getJournalCalendarMonthTitle(monthDate) {
    const monthNames = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
    return `${monthNames[monthDate.getMonth()]} ${monthDate.getFullYear()}`;
}

function changeJournalCalendarMonth(direction) {
    const nextMonthDate = addJournalCalendarMonths(getJournalCalendarMonthDate(), direction);
    setJournalCalendarMonthDate(nextMonthDate);
    render();
}

function suppressJournalCalendarCellTap() {
    journalCalendarSuppressTapUntil = Date.now() + 340;
}

function shouldSuppressJournalCalendarCellTap() {
    return Date.now() < journalCalendarSuppressTapUntil;
}

function removeTrainingDropdown({ suppressTap = false } = {}) {
    const dropdown = document.querySelector('.training-dropdown');
    if (dropdown) dropdown.remove();
    clearActiveTrainingDropdownCell();

    if (typeof detachTrainingDropdownOutsideClose === 'function') {
        detachTrainingDropdownOutsideClose();
        detachTrainingDropdownOutsideClose = null;
    }

    if (suppressTap) suppressJournalCalendarCellTap();
}

function bindTrainingDropdownOutsideClose(dropdown) {
    if (!dropdown) return;

    if (typeof detachTrainingDropdownOutsideClose === 'function') {
        detachTrainingDropdownOutsideClose();
        detachTrainingDropdownOutsideClose = null;
    }

    const handleOutsidePointerDown = (event) => {
        if (!dropdown.isConnected) {
            if (typeof detachTrainingDropdownOutsideClose === 'function') {
                detachTrainingDropdownOutsideClose();
                detachTrainingDropdownOutsideClose = null;
            }
            return;
        }

        if (dropdown.contains(event.target)) return;
        removeTrainingDropdown({ suppressTap: true });
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    detachTrainingDropdownOutsideClose = () => {
        document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
}

function syncJournalCalendarLayout(container, viewport, track) {
    const activePage = track?.children?.[1];
    if (!container || !viewport || !activePage) return;

    const weeksCount = Number.parseInt(activePage.dataset.weeksCount || '', 10);
    const safeWeeksCount = Number.isFinite(weeksCount) && weeksCount > 0 ? weeksCount : 6;
    syncBottomNavClearanceVar();

    const journalRoot = document.getElementById('journal-content');
    const filters = journalRoot?.querySelector('.journal-filters');

    const filtersH = filters?.getBoundingClientRect?.().height || 0;
    journalRoot?.style?.setProperty?.('--journal-filters-height', `${Math.round(filtersH)}px`);

    const containerTop = container.getBoundingClientRect().top || 0;
    const gapBeforeFilters = 18;

    // Самый надёжный способ (особенно на iOS): ограничиваем календарь фактическим верхом фиксированных фильтров.
    // Тогда нижний ряд дней физически не сможет уйти "под" `journal-filters`.
    let available = 0;
    const filtersTop = filters?.getBoundingClientRect?.().top;
    if (Number.isFinite(filtersTop) && filtersTop > 0) {
        // Небольшой зазор между календарём и fixed-блоком фильтров
        // Чуть больше буфера, чтобы нижний ряд дней никогда не заходил под фильтры
        available = Math.max(0, Math.floor(filtersTop - containerTop - gapBeforeFilters));
    } else {
        // Fallback: считаем от высоты viewport (на случай, если фильтры ещё не в DOM / не измерились).
        const vvHeight = window.innerHeight || document.documentElement.clientHeight || 0;
        const bottomNavOccupied = typeof readCssPxVar === 'function' ? readCssPxVar('--bottom-nav-occupied', 82) : 82;
        const bottomNavGap = typeof readCssPxVar === 'function' ? readCssPxVar('--bottom-nav-gap', 10) : 10;
        // -19px тот же буфер, что и в основном пути (через filtersTop)
        available = Math.max(0, Math.floor(vvHeight - containerTop - bottomNavOccupied - bottomNavGap - filtersH - gapBeforeFilters));
    }

    const calendarHeader = container.querySelector('.calendar-header');
    const weekHeader = container.querySelector('.calendar-row.header');
    const headerBlockH = (calendarHeader?.getBoundingClientRect?.().height || 0) + (weekHeader?.getBoundingClientRect?.().height || 0);

    // Заполняем всё доступное пространство до `journal-filters` (не перекрывая фикс-блок).
    const targetCalendarHeight = Math.max(220, Math.floor(available));
    container.style.height = `${targetCalendarHeight}px`;

    const viewportH = Math.max(180, Math.floor(targetCalendarHeight - Math.round(headerBlockH)));
    viewport.style.height = `${viewportH}px`;

    const cellH = Math.max(38, Math.floor(viewportH / safeWeeksCount));
    container.style.setProperty('--journal-calendar-cell-height', `${cellH}px`);
}

function attachJournalCalendarSwipe(viewport, track) {
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let currentY = 0;
    let panAxis = null;
    let isDragging = false;
    let isAnimating = false;
    const animationDuration = 220;
    const swipeThreshold = 40;

    const animateTo = (direction) => {
        if (isAnimating) return;
        isAnimating = true;
        track.style.transition = `transform ${animationDuration}ms ease`;

        if (direction === 'next') {
            track.style.transform = 'translate3d(-200%, 0, 0)';
            navigator.vibrate?.(8);
            setTimeout(() => changeJournalCalendarMonth(1), animationDuration);
            return;
        }

        if (direction === 'prev') {
            track.style.transform = 'translate3d(0%, 0, 0)';
            navigator.vibrate?.(8);
            setTimeout(() => changeJournalCalendarMonth(-1), animationDuration);
            return;
        }

        track.style.transform = 'translate3d(-100%, 0, 0)';
        setTimeout(() => {
            isAnimating = false;
        }, animationDuration);
    };

    viewport.addEventListener('touchstart', (event) => {
        if (isAnimating || !event.touches?.length) return;
        const touch = event.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        currentX = startX;
        currentY = startY;
        panAxis = null;
        isDragging = true;
        track.style.transition = 'none';
    }, { passive: true });

    viewport.addEventListener('touchmove', (event) => {
        if (!isDragging || isAnimating || !event.touches?.length) return;

        const touch = event.touches[0];
        const diffX = touch.clientX - startX;
        const diffY = touch.clientY - startY;
        currentX = touch.clientX;
        currentY = touch.clientY;

        if (!panAxis) {
            panAxis = resolveSwipePanAxis(diffX, diffY);
            if (panAxis == null) return;
            if (panAxis === 'y') {
                isDragging = false;
                track.style.transition = `transform ${animationDuration}ms ease`;
                track.style.transform = 'translate3d(-100%, 0, 0)';
                return;
            }
        }

        if (panAxis !== 'x') return;
        if (event.cancelable) event.preventDefault();

        const width = viewport.offsetWidth || 1;
        const percent = (diffX / width) * 100;
        track.style.transform = `translate3d(calc(-100% + ${percent}%), 0, 0)`;
    }, { passive: false });

    viewport.addEventListener('touchend', () => {
        const wasHorizontalSwipe = panAxis === 'x';
        panAxis = null;
        if (!isDragging || isAnimating) return;
        isDragging = false;

        const diffX = currentX - startX;

        if (wasHorizontalSwipe) {
            suppressJournalCalendarCellTap();
        }

        if (diffX <= -swipeThreshold) {
            animateTo('next');
            return;
        }

        if (diffX >= swipeThreshold) {
            animateTo('prev');
            return;
        }

        animateTo('current');
    });

    viewport.addEventListener('touchcancel', () => {
        panAxis = null;
        isDragging = false;
        if (!isAnimating) {
            track.style.transition = `transform ${animationDuration}ms ease`;
            track.style.transform = 'translate3d(-100%, 0, 0)';
        }
    });
}

function renderCalendar(container, journalRecords) {
    container.innerHTML = '';

    const monthDate = getJournalCalendarMonthDate();
    const calendarHeader = createElement('div', 'calendar-header');

    const prevBtn = createElement('button', 'calendar-nav-btn');
    prevBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M13.83 19a1 1 0 0 1-.78-.37l-4.83-6a1 1 0 0 1 0-1.27l5-6a1 1 0 0 1 1.54 1.28L10.29 12l4.32 5.36a1 1 0 0 1-.78 1.64"/></svg>`;
    prevBtn.addEventListener('click', () => changeJournalCalendarMonth(-1));

    const nextBtn = createElement('button', 'calendar-nav-btn');
    nextBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M10 19a1 1 0 0 1-.64-.23a1 1 0 0 1-.13-1.41L13.71 12L9.39 6.63a1 1 0 0 1 .15-1.41a1 1 0 0 1 1.46.15l4.83 6a1 1 0 0 1 0 1.27l-5 6A1 1 0 0 1 10 19"/></svg>`;
    nextBtn.addEventListener('click', () => changeJournalCalendarMonth(1));

    const title = createElement('div', 'calendar-title', getJournalCalendarMonthTitle(monthDate));

    calendarHeader.append(prevBtn, title, nextBtn);
    container.append(calendarHeader);

    const daysOfWeek = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
    const headerRow = createElement('div', 'calendar-row header');
    daysOfWeek.forEach(d => headerRow.append(createElement('div', 'calendar-cell header-cell', d)));
    container.append(headerRow);

    const viewport = createElement('div', 'calendar-months-viewport');
    const track = createElement('div', 'calendar-months-track');
    track.style.transform = 'translate3d(-100%, 0, 0)';

    [-1, 0, 1].forEach((offset) => {
        const page = createElement('div', 'calendar-month-page');
        renderJournalCalendarMonthPage(page, addJournalCalendarMonths(monthDate, offset), journalRecords);
        track.append(page);
    });

    viewport.append(track);
    attachJournalCalendarSwipe(viewport, track);
    container.append(viewport);
    requestAnimationFrame(() => syncJournalCalendarLayout(container, viewport, track));

    if (viewport.dataset.journalCalendarLayoutBound !== '1') {
        viewport.dataset.journalCalendarLayoutBound = '1';
        const resync = () => syncJournalCalendarLayout(container, viewport, track);
        window.addEventListener('resize', resync, { passive: true });
        window.addEventListener('orientationchange', resync, { passive: true });
    }

}

function renderJournalCalendarMonthPage(page, monthDate, journalRecords) {
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const totalDays = lastDay.getDate();
    page.dataset.weeksCount = String(Math.ceil((startOffset + totalDays) / 7));
    const now = new Date();
    const grid = createElement('div', 'calendar-grid');

    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = 'repeat(7, 1fr)';

    // Дни предыдущего месяца (видимые "пустышки" с датами)
    const prevMonthLastDay = new Date(year, month, 0).getDate();
    for (let i = 0; i < startOffset; i++) {
        const dayNum = prevMonthLastDay - startOffset + 1 + i;
        const cell = createElement('div', 'calendar-cell other-month');
        cell.innerHTML = `<div class="day-number">${dayNum}</div>`;
        grid.append(cell);
    }

    for (let day = 1; day <= totalDays; day++) {
        const dateStr = `${String(day).padStart(2, '0')}.${String(month + 1).padStart(2, '0')}.${year}`;
        const dayRecords = journalRecords.filter((record) => record.date === dateStr);
        const cell = createElement('div', 'calendar-cell');
        cell.dataset.date = dateStr;
        cell.innerHTML = `<div class="day-number">${day}</div>`;
        attachJournalCalendarCellPressVisual(cell, {
            keepActiveForDropdown: dayRecords.length === 0
        });

        if (day === now.getDate() && month === now.getMonth() && year === now.getFullYear()) {
            cell.classList.add('today');
        }

        if (dayRecords.length > 0) {
            const completedCount = dayRecords.filter((record) => !record.isPlanned).length;
            const allCompleted = completedCount === dayRecords.length;
            cell.classList.add(allCompleted ? 'has-training' : 'planned');

            const label = createElement('div', 'training-label');
            if (dayRecords.length === 1) {
                label.textContent = dayRecords[0].programName || 'Тренировка';
            } else if (completedCount > 0) {
                label.classList.add('training-label--summary');
                label.innerHTML = `
                    <span>Завершено</span>
                    <span>тренировок</span>
                    <strong>${completedCount}/${dayRecords.length}</strong>
                `;
            } else {
                label.classList.add('training-label--summary');
                label.innerHTML = `
                    <span>Запланировано</span>
                    <span>тренировок</span>
                    <strong>${dayRecords.length}</strong>
                `;
            }
            cell.append(label);

            const openJournalDayRecord = async () => {
                if (shouldSuppressJournalCalendarCellTap()) return;
                setJournalCalendarCellPressed(cell, true);

                if (dayRecords.length === 1) {
                    await openJournalCalendarRecord(dayRecords[0]);
                    return;
                }

                openJournalDayRecordsModal(dayRecords, dateStr);
            };

            cell.addEventListener('click', async (event) => {
                event.stopPropagation();
                await openJournalDayRecord();
            });

            attachJournalLongPress(cell, () => {
                cell.classList.add('journal-cell-pressed', 'journal-cell-longpress');
                openJournalCellActionsModal(cell, dateStr, dayRecords);
            }, {
                delayMs: 700,
                onPressEnd: () => {
                    if (!document.querySelector('.journal-cell-actions-overlay')) {
                        clearJournalCalendarCellPressState(cell);
                    }
                }
            });
        } else {
            cell.addEventListener('click', () => {
                if (shouldSuppressJournalCalendarCellTap()) {
                    setJournalCalendarCellPressed(cell, false);
                    return;
                }
                openPlanTrainingDropdown(cell, dateStr);
            });
        }

        grid.append(cell);
    }

    // Дни следующего месяца (добиваем сетку до полных недель)
    const totalCells = startOffset + totalDays;
    const remainder = totalCells % 7;
    const trailing = remainder === 0 ? 0 : 7 - remainder;
    for (let i = 1; i <= trailing; i++) {
        const cell = createElement('div', 'calendar-cell other-month');
        cell.innerHTML = `<div class="day-number">${i}</div>`;
        grid.append(cell);
    }

    page.append(grid);
}




// ------------------------------------------------
// 📌 Меню планирования тренировки в пустой ячейке
// ------------------------------------------------

function openPlanTrainingDropdown(cell, dateStr) {
    removeTrainingDropdown();

    // 1️⃣ Определяем выбранный цикл (по названию из select-display)
    let currentCycleName = state.selectedJournalCategory;
    let currentCycle = state.cycles.find(c => c.name === currentCycleName)
        || state.cycles.find(c => c.id === state.selectedCycleId);
    if (currentCycle) currentCycleName = currentCycle.name;

    // 2️⃣ Если цикл найден — при расхождении id с активным циклом обновляем подписки
    if (currentCycle) {
        applyCycleSelection(currentCycle, {
            reloadData: state.selectedCycleId !== currentCycle.id
        });
    }

    // 3️⃣ Если всё ещё нет ID → предупреждаем
    if (!state.selectedCycleId) {
        showToast('Сначала выберите цикл');
        return;
    }

    const existingDayRecords = getJournalDayRecords(dateStr, currentCycle);
    if (existingDayRecords.length >= JOURNAL_MAX_TRAININGS_PER_DAY) {
        showToast(`На один день можно добавить не более ${JOURNAL_MAX_TRAININGS_PER_DAY} тренировок`);
        return;
    }

    // Берем программы из текущего локального состояния/кеша цикла.
    const stateProgramOrder = new Map((state.programs || []).map((program, index) => [program.id, index]));
    const programList = (state.programs || []).map((program) => ({ ...program })).sort((a, b) => {
            const aOrder = typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : Number.POSITIVE_INFINITY;
            const bOrder = typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : Number.POSITIVE_INFINITY;
            if (aOrder !== bOrder) return aOrder - bOrder;

            const aStateOrder = stateProgramOrder.get(a.id) ?? Number.POSITIVE_INFINITY;
            const bStateOrder = stateProgramOrder.get(b.id) ?? Number.POSITIVE_INFINITY;
            if (aStateOrder !== bStateOrder) return aStateOrder - bStateOrder;

            return String(a.name || '').localeCompare(String(b.name || ''), 'ru');
        });

        if (programList.length === 0) {
            showToast('В этом цикле нет программ. Добавьте их в разделе "Программы".');
            return;
        }

        const dropdown = document.createElement('ul');
        dropdown.className = 'training-dropdown';
        setActiveTrainingDropdownCell(cell);

        programList.forEach(program => {
            const li = document.createElement('li');
            li.className = 'training-dropdown-item';
            li.textContent = program.name;
            li.addEventListener('click', async () => {
                const latestDayRecords = getJournalDayRecords(dateStr, currentCycle);
                if (latestDayRecords.length >= JOURNAL_MAX_TRAININGS_PER_DAY) {
                    removeTrainingDropdown();
                    showToast(`На один день можно добавить не более ${JOURNAL_MAX_TRAININGS_PER_DAY} тренировок`);
                    return;
                }

                const recordData = {
                    date: dateStr,
                    cycleName: currentCycleName,
                    cycleId: currentCycle?.id || state.selectedCycleId,
                    programName: program.name,
                    programId: program.id,
                    isPlanned: true,
                    exercises: []
                };
                const recordRef = await createJournalRecord(getUserJournalCollection(), recordData);
                state.journal = [
                    ...(state.journal || []).filter((item) => item.id !== recordRef.id),
                    { id: recordRef.id, ...recordData }
                ];
                removeTrainingDropdown();
                showToast('Тренировка запланирована!');
                render();
            });
            dropdown.append(li);
        });

        document.body.append(dropdown);
        bindTrainingDropdownOutsideClose(dropdown);
         // ✅ 4. Умное позиционирование (вниз/вверх если не помещается)
            smartPositionDropdown(dropdown, cell);

        const rect = cell.getBoundingClientRect();
        dropdown.style.left = rect.left + 'px';
        dropdown.style.top = rect.bottom + 'px';

        // ✅ После вставки — проверяем границы
        requestAnimationFrame(() => {
            const menuRect = dropdown.getBoundingClientRect();

            // 👉 Если вылезает вправо — сдвигаем влево
            if (menuRect.right > window.innerWidth) {
                dropdown.style.left = Math.max(5, rect.right - menuRect.width) + 'px';
            }

            // 👉 Если вылезает вниз — переносим вверх
            if (menuRect.bottom > window.innerHeight) {
                dropdown.style.top = Math.max(5, rect.top - menuRect.height) + 'px';
            }
        });



}




// =================================================================
// 🔥 Универсальная функция позиционирования dropdown
// =================================================================


function smartPositionDropdown(dropdown, anchorElement) {
    const rect = anchorElement.getBoundingClientRect();
    const menuRect = dropdown.getBoundingClientRect();

    let top = rect.bottom;
    let left = rect.left;

    // Если не помещается вниз — открываем вверх
    if (rect.bottom + menuRect.height > window.innerHeight) {
        top = rect.top - menuRect.height;
    }

    // Если dropdown вылезает справа — смещаем влево
    if (left + menuRect.width > window.innerWidth) {
        left = window.innerWidth - menuRect.width - 10;
    }

    // Если dropdown уходит влево за экран
    if (left < 0) left = 10;

    dropdown.style.top = top + 'px';
    dropdown.style.left = left + 'px';
    dropdown.style.opacity = 1;   // для плавного появления
}



// =================================================================
// 🆕 Открытие запланированной тренировки с умным ожиданием
// =================================================================
const openPlannedTraining = async (record) => {
    const cycle = state.cycles.find(c => c.name === record.cycleName);
    // Не переключаем глобальный цикл из журнала.
    // Запланированную тренировку можно открыть только если глобально выбран нужный цикл.
    if (cycle && state.selectedCycleId !== cycle.id) {
        showToast('Чтобы открыть запланированную тренировку, выберите нужный цикл на странице «Циклы»');
        state.currentPage = 'programs';
        render();
        return;
    }

    let program = state.programs.find(p => p.id === record.programId);

    if (!program) {
        const snap = isOfflineModeActive()
            ? await getDocsFromCache(getUserProgramsCollection())
            : await getDocs(getUserProgramsCollection());
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        program = list.find(p => p.id === record.programId);
    }

    if (program) {
        state.selectedProgramIdForDetails = program.id;
        state.programDetailsOrigin = 'journal';
        state.currentPage = 'programDetails';
        render();
    } else {
        showToast(`⚠️ Программа "${record.programName}" не найдена`);
    }
};


// =================================================================
//  модалка редактирования даты завершенной тренировки
// =================================================================
export function openDateModal(currentDate, onSave, options = {}) {
  return openCustomDateModal(currentDate, onSave, options);
  // Парсим дату в формат YYYY-MM-DD
  let [d, m, y] = currentDate.split('.');
  const formatted = `${y}-${m}-${d}`;

  // затемняющий фон
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  // модальное окно
  const modal = document.createElement('div');
  modal.className = 'modal-window';

  const title = document.createElement('h3');
  title.textContent = 'Выбери дату';

  const input = document.createElement('input');
  input.type = 'date';
  input.value = formatted;
  input.className = 'modal-date-input';

  const btnRow = document.createElement('div');
  btnRow.className = 'modal-btn-row';

  const saveBtn = document.createElement('button');
  saveBtn.textContent = 'Сохранить';
  saveBtn.className = 'btn modal-save-btn';

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Отмена';
  cancelBtn.className = 'btn modal-cancel-btn';

  btnRow.append(cancelBtn, saveBtn);
  modal.append(title, input, btnRow);
  overlay.append(modal);
  document.body.append(overlay);

  // плавное появление
  requestAnimationFrame(() => overlay.classList.add('visible'));

  // обработчики
  cancelBtn.onclick = () => {
    overlay.classList.remove('visible');
    setTimeout(() => overlay.remove(), 200);
    onSave(null);
  };

  saveBtn.onclick = () => {
    const val = input.value;
    overlay.classList.remove('visible');
    setTimeout(() => overlay.remove(), 200);
    onSave(val);
  };

  overlay.onclick = (e) => {
    if (e.target === overlay) cancelBtn.click();
  };
}





// =================================================================
// 🔥 новая страница с завершенными тренировками
// =================================================================
const DATE_MODAL_MONTH_NAMES = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
];
const DATE_MODAL_WEEKDAY_SHORT_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function parseDateModalSource(dateStr) {
    if (typeof dateStr !== 'string' || !dateStr.trim()) {
        const today = new Date();
        return new Date(today.getFullYear(), today.getMonth(), today.getDate());
    }

    if (/^\d{2}\.\d{2}\.\d{4}$/.test(dateStr)) {
        const [day, month, year] = dateStr.split('.').map(Number);
        return new Date(year, month - 1, day);
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        const [year, month, day] = dateStr.split('-').map(Number);
        return new Date(year, month - 1, day);
    }

    const parsed = new Date(dateStr);
    if (!Number.isNaN(parsed.getTime())) {
        return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
    }

    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

function formatDateModalIso(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatDateModalHuman(date) {
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${day}.${month}.${date.getFullYear()}`;
}

function getDateModalMonthStart(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addDateModalMonths(date, delta) {
    return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function isSameDateModalDay(dateA, dateB) {
    return (
        dateA.getFullYear() === dateB.getFullYear() &&
        dateA.getMonth() === dateB.getMonth() &&
        dateA.getDate() === dateB.getDate()
    );
}

function isSameDateModalMonth(dateA, dateB) {
    return (
        dateA.getFullYear() === dateB.getFullYear() &&
        dateA.getMonth() === dateB.getMonth()
    );
}

function getDateModalMonthMatrix(monthDate) {
    const firstDay = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
    const startWeekday = (firstDay.getDay() + 6) % 7;
    const gridStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1 - startWeekday);
    const cells = [];

    for (let index = 0; index < 42; index += 1) {
        const cellDate = new Date(gridStart);
        cellDate.setDate(gridStart.getDate() + index);
        cells.push(cellDate);
    }

    return cells;
}

function getDateModalMonthTitle(date) {
    return `${DATE_MODAL_MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

function openCustomDateModal(currentDate, onSave, options = {}) {
    const initialDate = parseDateModalSource(currentDate);
    const today = parseDateModalSource(formatDateModalIso(new Date()));
    let selectedDate = new Date(initialDate.getFullYear(), initialDate.getMonth(), initialDate.getDate());
    let visibleMonth = getDateModalMonthStart(selectedDate);
    const requireConfirm = options?.requireConfirm === true;
    const confirmLabel = options?.confirmLabel || 'Изменить дату';

    {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay modal-overlay--date-picker';

        const modal = document.createElement('div');
        modal.className = 'date-modal-sheet';

        const header = document.createElement('div');
        header.className = 'date-modal-header';

        const eyebrow = document.createElement('span');
        eyebrow.className = 'date-modal-eyebrow';
        eyebrow.textContent = 'Изменение даты';

        const title = document.createElement('h3');
        title.className = 'date-modal-title';
        title.textContent = 'Выбери дату';

        const selectedValue = document.createElement('div');
        selectedValue.className = 'date-modal-selected-value';
        header.append(eyebrow, title, selectedValue);

        const monthNav = document.createElement('div');
        monthNav.className = 'date-modal-month-nav';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'date-modal-nav-btn date-modal-nav-btn--prev';
        prevBtn.setAttribute('aria-label', 'Предыдущий месяц');
        prevBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M14.53 5.47a.75.75 0 0 1 0 1.06L9.06 12l5.47 5.47a.75.75 0 1 1-1.06 1.06l-6-6a.75.75 0 0 1 0-1.06l6-6a.75.75 0 0 1 1.06 0"/></svg>';

        const monthTitle = document.createElement('div');
        monthTitle.className = 'date-modal-month-title';

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'date-modal-nav-btn date-modal-nav-btn--next';
        nextBtn.setAttribute('aria-label', 'Следующий месяц');
        nextBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M9.47 18.53a.75.75 0 0 1 0-1.06L14.94 12L9.47 6.53a.75.75 0 1 1 1.06-1.06l6 6a.75.75 0 0 1 0 1.06l-6 6a.75.75 0 0 1-1.06 0"/></svg>';

        monthNav.append(prevBtn, monthTitle, nextBtn);

        const weekdayRow = document.createElement('div');
        weekdayRow.className = 'date-modal-weekdays';
        DATE_MODAL_WEEKDAY_SHORT_NAMES.forEach((weekdayName) => {
            const weekday = document.createElement('span');
            weekday.className = 'date-modal-weekday';
            weekday.textContent = weekdayName;
            weekdayRow.append(weekday);
        });

        const calendarBody = document.createElement('div');
        calendarBody.className = 'date-modal-calendar-body';

        const monthsViewport = document.createElement('div');
        monthsViewport.className = 'date-modal-months-viewport';

        const monthsTrack = document.createElement('div');
        monthsTrack.className = 'date-modal-months-track';
        monthsViewport.append(monthsTrack);
        calendarBody.append(weekdayRow, monthsViewport);

        const quickActions = document.createElement('div');
        quickActions.className = 'date-modal-quick-actions';

        const todayBtn = document.createElement('button');
        todayBtn.type = 'button';
        todayBtn.className = 'date-modal-today-btn';
        todayBtn.textContent = 'Сегодня';
        quickActions.append(todayBtn);

        const actions = document.createElement('div');
        actions.className = 'date-modal-actions';

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'btn date-modal-action-btn date-modal-action-btn--save';
        confirmBtn.textContent = confirmLabel;
        actions.append(confirmBtn);

        modal.append(header, monthNav, calendarBody, quickActions);
        if (requireConfirm) {
            modal.append(actions);
        }
        overlay.append(modal);
        document.body.append(overlay);

        let suppressDayTapUntil = 0;

        function syncConfirmButtonState() {
            if (!requireConfirm) return;
            const hasChanged = !isSameDateModalDay(selectedDate, initialDate);
            confirmBtn.disabled = !hasChanged;
            confirmBtn.setAttribute('aria-disabled', hasChanged ? 'false' : 'true');
        }

        function closeModal(result = null) {
            document.removeEventListener('keydown', handleKeydown);
            overlay.classList.remove('visible');
            setTimeout(() => {
                overlay.remove();
                onSave(result);
            }, 200);
        }

        function handleKeydown(event) {
            if (event.key === 'Escape') {
                closeModal(null);
            }
        }

        function buildMonthPage(monthDate) {
            const page = document.createElement('div');
            page.className = 'date-modal-month-page';

            const pageGrid = document.createElement('div');
            pageGrid.className = 'date-modal-grid';

            getDateModalMonthMatrix(monthDate).forEach((cellDate) => {
                const dayBtn = document.createElement('button');
                dayBtn.type = 'button';
                dayBtn.className = 'date-modal-day';
                dayBtn.textContent = String(cellDate.getDate());

                if (!isSameDateModalMonth(cellDate, monthDate)) {
                    dayBtn.classList.add('is-outside');
                }
                if (isSameDateModalDay(cellDate, today)) {
                    dayBtn.classList.add('is-today');
                }
                if (isSameDateModalDay(cellDate, selectedDate)) {
                    dayBtn.classList.add('is-selected');
                }

                dayBtn.addEventListener('click', () => {
                    if (Date.now() < suppressDayTapUntil) {
                        return;
                    }
                    selectedDate = new Date(cellDate.getFullYear(), cellDate.getMonth(), cellDate.getDate());
                    visibleMonth = getDateModalMonthStart(selectedDate);
                    if (requireConfirm) {
                        renderTriplet();
                        return;
                    }
                    closeModal(formatDateModalIso(selectedDate));
                });

                pageGrid.append(dayBtn);
            });

            page.append(pageGrid);
            return page;
        }

        function renderTriplet() {
            selectedValue.textContent = formatDateModalHuman(selectedDate);
            monthTitle.textContent = getDateModalMonthTitle(visibleMonth);
            syncConfirmButtonState();
            todayBtn.style.display = isSameDateModalDay(selectedDate, today) ? 'none' : 'inline-flex';

            monthsTrack.replaceChildren(
                buildMonthPage(addDateModalMonths(visibleMonth, -1)),
                buildMonthPage(visibleMonth),
                buildMonthPage(addDateModalMonths(visibleMonth, 1))
            );
            monthsTrack.style.transition = 'none';
            monthsTrack.style.transform = 'translate3d(-100%, 0, 0)';
            requestAnimationFrame(() => {
                monthsTrack.style.transition = 'transform 220ms ease';
            });
        }

        function shiftMonth(delta) {
            visibleMonth = addDateModalMonths(visibleMonth, delta);
            renderTriplet();
            try {
                navigator.vibrate?.(8);
            } catch (_) {}
        }

        prevBtn.addEventListener('click', () => shiftMonth(-1));
        nextBtn.addEventListener('click', () => shiftMonth(1));

        todayBtn.addEventListener('click', () => {
            selectedDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
            visibleMonth = getDateModalMonthStart(selectedDate);
            if (requireConfirm) {
                renderTriplet();
                return;
            }
            closeModal(formatDateModalIso(selectedDate));
        });

        if (requireConfirm) {
            confirmBtn.addEventListener('click', () => {
                closeModal(formatDateModalIso(selectedDate));
            });
        }

        attachMonthCarouselSwipe(monthsViewport, monthsTrack, {
            animationDuration: 220,
            swipeThreshold: 40,
            onCommitNext: () => {
                visibleMonth = addDateModalMonths(visibleMonth, 1);
                renderTriplet();
            },
            onCommitPrev: () => {
                visibleMonth = addDateModalMonths(visibleMonth, -1);
                renderTriplet();
            },
            onHorizontalSwipeEnd: () => {
                suppressDayTapUntil = Date.now() + 280;
            }
        });

        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) {
                closeModal(null);
            }
        });

        document.addEventListener('keydown', handleKeydown);
        renderTriplet();
        requestAnimationFrame(() => overlay.classList.add('visible'));
        return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay modal-overlay--date-picker';

    const modal = document.createElement('div');
    modal.className = 'date-modal-sheet';

    const header = document.createElement('div');
    header.className = 'date-modal-header';

    const eyebrow = document.createElement('span');
    eyebrow.className = 'date-modal-eyebrow';
    eyebrow.textContent = 'Изменение даты';

    const title = document.createElement('h3');
    title.className = 'date-modal-title';
    title.textContent = 'Выбери дату';

    const selectedValue = document.createElement('div');
    selectedValue.className = 'date-modal-selected-value';
    header.append(eyebrow, title, selectedValue);

    const monthNav = document.createElement('div');
    monthNav.className = 'date-modal-month-nav';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'date-modal-nav-btn date-modal-nav-btn--prev';
    prevBtn.setAttribute('aria-label', 'Предыдущий месяц');
    prevBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M14.53 5.47a.75.75 0 0 1 0 1.06L9.06 12l5.47 5.47a.75.75 0 1 1-1.06 1.06l-6-6a.75.75 0 0 1 0-1.06l6-6a.75.75 0 0 1 1.06 0"/></svg>';

    const monthTitle = document.createElement('div');
    monthTitle.className = 'date-modal-month-title';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'date-modal-nav-btn date-modal-nav-btn--next';
    nextBtn.setAttribute('aria-label', 'Следующий месяц');
    nextBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M9.47 18.53a.75.75 0 0 1 0-1.06L14.94 12L9.47 6.53a.75.75 0 1 1 1.06-1.06l6 6a.75.75 0 0 1 0 1.06l-6 6a.75.75 0 0 1-1.06 0"/></svg>';

    monthNav.append(prevBtn, monthTitle, nextBtn);

    const weekdayRow = document.createElement('div');
    weekdayRow.className = 'date-modal-weekdays';
    DATE_MODAL_WEEKDAY_SHORT_NAMES.forEach((weekdayName) => {
        const weekday = document.createElement('span');
        weekday.className = 'date-modal-weekday';
        weekday.textContent = weekdayName;
        weekdayRow.append(weekday);
    });

    const calendarBody = document.createElement('div');
    calendarBody.className = 'date-modal-calendar-body';

    const grid = document.createElement('div');
    grid.className = 'date-modal-grid';
    calendarBody.append(weekdayRow, grid);

    const quickActions = document.createElement('div');
    quickActions.className = 'date-modal-quick-actions';

    const todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'date-modal-today-btn';
    todayBtn.textContent = 'Сегодня';
    quickActions.append(todayBtn);

    const actions = document.createElement('div');
    actions.className = 'date-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn date-modal-action-btn date-modal-action-btn--cancel';
    cancelBtn.textContent = 'Отмена';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn date-modal-action-btn date-modal-action-btn--save';
    saveBtn.textContent = 'Сохранить';

    actions.append(cancelBtn, saveBtn);
    modal.append(header, monthNav, calendarBody, quickActions);
    overlay.append(modal);
    document.body.append(overlay);

    const swipeState = {
        startX: 0,
        startY: 0,
        deltaX: 0,
        deltaY: 0,
        active: false,
        panAxis: null,
        suppressClickUntil: 0
    };

    function shiftMonth(delta) {
        visibleMonth = addDateModalMonths(visibleMonth, delta);
        renderCalendar();
        try {
            navigator.vibrate?.(8);
        } catch (_) {}
    }

    function renderCalendar() {
        selectedValue.textContent = formatDateModalHuman(selectedDate);
        monthTitle.textContent = getDateModalMonthTitle(visibleMonth);
        grid.innerHTML = '';

        getDateModalMonthMatrix(visibleMonth).forEach((cellDate) => {
            const dayBtn = document.createElement('button');
            dayBtn.type = 'button';
            dayBtn.className = 'date-modal-day';
            dayBtn.textContent = String(cellDate.getDate());

            if (!isSameDateModalMonth(cellDate, visibleMonth)) {
                dayBtn.classList.add('is-outside');
            }
            if (isSameDateModalDay(cellDate, today)) {
                dayBtn.classList.add('is-today');
            }
            if (isSameDateModalDay(cellDate, selectedDate)) {
                dayBtn.classList.add('is-selected');
            }

            dayBtn.addEventListener('click', () => {
                if (Date.now() < swipeState.suppressClickUntil) {
                    return;
                }
                selectedDate = new Date(cellDate.getFullYear(), cellDate.getMonth(), cellDate.getDate());
                closeModal(formatDateModalIso(selectedDate));
            });

            grid.append(dayBtn);
        });
    }

    function handleKeydown(event) {
        if (event.key === 'Escape') {
            closeModal(null);
        }
    }

    function cleanup() {
        document.removeEventListener('keydown', handleKeydown);
    }

    function closeModal(result = null) {
        cleanup();
        overlay.classList.remove('visible');
        setTimeout(() => {
            overlay.remove();
            onSave(result);
        }, 200);
    }

    prevBtn.addEventListener('click', () => {
        shiftMonth(-1);
    });

    nextBtn.addEventListener('click', () => {
        shiftMonth(1);
    });

    todayBtn.addEventListener('click', () => {
        selectedDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        closeModal(formatDateModalIso(selectedDate));
    });

    calendarBody.addEventListener('touchstart', (event) => {
        if (event.touches.length !== 1) return;
        const touch = event.touches[0];
        swipeState.startX = touch.clientX;
        swipeState.startY = touch.clientY;
        swipeState.deltaX = 0;
        swipeState.deltaY = 0;
        swipeState.active = true;
        swipeState.panAxis = null;
    }, { passive: true });

    calendarBody.addEventListener('touchmove', (event) => {
        if (!swipeState.active || event.touches.length !== 1) return;
        const touch = event.touches[0];
        swipeState.deltaX = touch.clientX - swipeState.startX;
        swipeState.deltaY = touch.clientY - swipeState.startY;

        if (!swipeState.panAxis) {
            swipeState.panAxis = resolveSwipePanAxis(swipeState.deltaX, swipeState.deltaY);
        }

        if (swipeState.panAxis === 'x') {
            event.preventDefault();
        }
    }, { passive: false });

    function finishSwipe() {
        if (!swipeState.active) return;
        const deltaX = swipeState.deltaX;
        const deltaY = swipeState.deltaY;
        const isHorizontal = swipeState.panAxis === 'x' && Math.abs(deltaX) > Math.abs(deltaY);

        swipeState.active = false;
        swipeState.panAxis = null;
        swipeState.deltaX = 0;
        swipeState.deltaY = 0;

        if (!isHorizontal || Math.abs(deltaX) < 36) {
            return;
        }

        swipeState.suppressClickUntil = Date.now() + 280;
        shiftMonth(deltaX < 0 ? 1 : -1);
    }

    calendarBody.addEventListener('touchend', finishSwipe);
    calendarBody.addEventListener('touchcancel', finishSwipe);
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
            closeModal(null);
        }
    });

    document.addEventListener('keydown', handleKeydown);
    renderCalendar();
    requestAnimationFrame(() => overlay.classList.add('visible'));
}

function renderJournalRecordDetails(container) {
    const record = state.journal.find(r => r.id === state.selectedJournalRecord);
    if (!record) {
        state.selectedJournalRecord = null;
        render();
        return;
    }

    container.className = 'journal-record-details';
    container.dataset.journalRecordId = record.id;

    const goBack = () => {
        state.selectedJournalRecord = null;
        render();
    };

    const deleteTraining = () => {
        openConfirmModal('Удалить эту тренировку?', async () => {
            try {
                const journalCollection = getUserJournalCollection();
                await deleteJournalRecord(journalCollection, record.id);
                if (journalCollection?.path) {
                    void removePendingMediaTargetsForDocumentPath(
                        `${journalCollection.path}/${record.id}`,
                        { ownerUid: getCurrentAuthUid() }
                    );
                }
                state.journal = (state.journal || []).filter((item) => item.id !== record.id);
                showToast('Тренировка удалена');
                state.selectedJournalRecord = null;
                render();
            } catch (error) {
                console.error(error);
                showToast('Ошибка удаления');
            }
        });
    };

    // Верхнее меню (как было): назад + удалить
    const menuRecord = createElement('div', 'menu-record');

    const backBtn = createElement('button', 'btn back-btn');
    backBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Ios-arrow-ltr-24-filled SVG Icon</title><path fill="currentColor" d="M12.727 3.687a1 1 0 1 0-1.454-1.374l-8.5 9a1 1 0 0 0 0 1.374l8.5 9.001a1 1 0 1 0 1.454-1.373L4.875 12z"></path></svg>';
    backBtn.addEventListener('click', goBack);

    const deleteBtn = createElement('button', 'btn delete-record-btn');
    deleteBtn.innerHTML = ' <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Trash-24 SVG Icon</title><path fill="currentColor" d="M16 1.75V3h5.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H8V1.75C8 .784 8.784 0 9.75 0h4.5C15.216 0 16 .784 16 1.75m-6.5 0V3h5V1.75a.25.25 0 0 0-.25-.25h-4.5a.25.25 0 0 0-.25.25M4.997 6.178a.75.75 0 1 0-1.493.144L4.916 20.92a1.75 1.75 0 0 0 1.742 1.58h10.684a1.75 1.75 0 0 0 1.742-1.581l1.413-14.597a.75.75 0 0 0-1.494-.144l-1.412 14.596a.25.25 0 0 1-.249.226H6.658a.25.25 0 0 1-.249-.226z"></path><path fill="currentColor" d="M9.206 7.501a.75.75 0 0 1 .793.705l.5 8.5A.75.75 0 1 1 9 16.794l-.5-8.5a.75.75 0 0 1 .705-.793Zm6.293.793A.75.75 0 1 0 14 8.206l-.5 8.5a.75.75 0 0 0 1.498.088l.5-8.5Z"></path></svg> ';
    deleteBtn.addEventListener('click', deleteTraining);

    menuRecord.append(backBtn, deleteBtn);
    container.append(menuRecord);

    // Заголовок
// 🔹 Заголовок с редактированием даты
const titleWrapper = createElement('div', 'record-header');
const titleDel = createElement('div', 'title-del');
const dateEdit = createElement('div', 'date-edit');




let nameElement = createElement('span', 'record-name', `${record.programName}`);
let dateElement = createElement('span', 'record-date', `${record.date}`);
const editBtn = createElement('button', 'edit-date-btn');
editBtn.innerHTML =
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Edit-settings-24-filled SVG Icon</title><path fill="currentColor" d="M15.891 3.048a3.578 3.578 0 1 1 5.061 5.06l-.892.893L15 3.94zM13.94 5.001L3.94 15a3.1 3.1 0 0 0-.825 1.476L2.02 21.078a.75.75 0 0 0 .904.903l4.601-1.096a3.1 3.1 0 0 0 1.477-.825l1.151-1.151a6.5 6.5 0 0 1 7.754-7.755L19 10.06zm-.662 8.975a2 2 0 0 1-1.441 2.497l-.584.144a5.7 5.7 0 0 0 .006 1.807l.54.13a2 2 0 0 1 1.45 2.51l-.187.632c.44.386.94.699 1.485.922l.493-.52a2 2 0 0 1 2.899.001l.499.525a5.3 5.3 0 0 0 1.482-.913l-.198-.686a2 2 0 0 1 1.442-2.496l.583-.144a5.7 5.7 0 0 0-.006-1.808l-.54-.13a2 2 0 0 1-1.449-2.51l.186-.63a5.3 5.3 0 0 0-1.484-.923l-.493.519a2 2 0 0 1-2.9 0l-.498-.525c-.544.22-1.044.53-1.483.912zm3.222 5.025c-.8 0-1.45-.672-1.45-1.5c0-.829.65-1.5 1.45-1.5s1.45.671 1.45 1.5c0 .828-.65 1.5-1.45 1.5"/></svg>';

titleWrapper.append(titleDel, dateEdit);
titleDel.append(nameElement,dateElement, editBtn);

container.append(titleWrapper);

// 📌 Редактирование даты
editBtn.addEventListener('click', () => {
  openDateModal(record.date, async (newDate) => {
    if (!newDate) return;
    const [year, month, day] = newDate.split('-');
    const formatted = `${day}.${month}.${year}`;

    try {
      const journalCollection = getUserJournalCollection();
      if (!journalCollection) throw new Error('journal_collection_missing');

      const matchingPlannedRecordIds = findMatchingPlannedJournalRecordIds(
        state.journal,
        record,
        formatted
      );
      const moveResult = await moveCompletedJournalRecordToDate(
        db,
        journalCollection,
        record.id,
        formatted,
        {
          replacePlannedRecordIds: matchingPlannedRecordIds,
          programName: record.programName
        }
      );

      const replacedIds = new Set(moveResult.replacedPlannedRecordIds || []);
      state.journal = (state.journal || []).filter((item) => !replacedIds.has(item.id));
      record.date = formatted;
      record.isPlanned = false;
      const stateRecord = (state.journal || []).find((item) => item.id === record.id);
      if (stateRecord) {
        stateRecord.date = formatted;
        stateRecord.isPlanned = false;
      }
      showToast(replacedIds.size
        ? 'Дата обновлена, плановая тренировка заменена'
        : 'Дата обновлена!');
      render();
    } catch (e) {
      console.error(e);
      showToast('Ошибка обновления даты');
    }
  }, {
    requireConfirm: true,
    confirmLabel: 'Изменить дату'
  });
});





    // 🔹 Комментарий к тренировке + медиа
    if (record.comment || (record.trainingMedia?.length > 0)) {
        container.append(createElement('h3', 'training-comment-heading', 'Комментарий к тренировке'));

        const commentBlock = createElement('div', 'training-comment-block');

        if (record.comment) {
            const commentText = createElement('p', 'comment-text', record.comment);
            commentBlock.append(commentText);
        }
        if (record.trainingMedia && record.trainingMedia.length > 0) {
            const mediaWrap = createElement('div', 'media-wrap');
            record.trainingMedia.forEach((file, mediaIndex) => {
                const mediaUrl = getTrainingMediaItemUrl(file);
                const mediaType = getTrainingMediaItemType(file, mediaUrl);
                if (!mediaUrl) return;

                if (mediaType === 'photo') {
                    const img = createElement('img', 'media-thumb');
                    img.dataset.journalMediaKey = `training:${mediaIndex}:${mediaUrl}`;
                    applyOfflineMediaSource(img, mediaUrl, 'photo');
                    img.onclick = () => openMediaFullScreen(mediaUrl, 'photo');
                    mediaWrap.append(img);
                } else {
                    const video = createElement('video', 'media-thumb');
                    video.dataset.journalMediaKey = `training:${mediaIndex}:${mediaUrl}`;
                    applyOfflineMediaSource(video, mediaUrl, 'video');
                    video.controls = true;
                    mediaWrap.append(video);
                }
            });
            commentBlock.append(mediaWrap);
        }

        container.append(commentBlock);
    }

    // 🔹 Упражнения
    record.exercises.forEach((exercise, index) => {
        const block = createElement('div', 'exercise-block');
        const exTitle = createElement('h4', 'journal-exercise-title');
        exTitle.append(createElement('span', 'journal-exercise-title__number', `${index + 1}.`));

        const exercisePhoto = normalizeExercisePhoto(exercise.photo || exercise.photoUrl);
        if (exercisePhoto?.url) {
            const photoBtn = createElement('button', 'journal-exercise-title__photo');
            photoBtn.type = 'button';
            const photoImg = createElement('img', 'journal-exercise-title__photo-img');
            photoImg.dataset.journalMediaKey = `exercise:${exercise.id || index}:photo:${exercisePhoto.url}`;
            applyOfflineMediaSource(photoImg, exercisePhoto.url, 'photo');
            photoImg.alt = 'Фото упражнения';
            photoBtn.append(photoImg);
            photoBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                openMediaFullScreen(exercisePhoto.url, 'photo');
            });
            exTitle.append(photoBtn);
        }

        exTitle.append(createElement('span', 'journal-exercise-title__name', exercise.name || 'Упражнение'));
        block.append(exTitle);

        const exerciseDescription = String(exercise.description || '').trim();
        if (exerciseDescription) {
            const titleTextWrap = createElement('span', 'journal-exercise-title__text');
            const titleName = exTitle.querySelector('.journal-exercise-title__name');
            if (titleName) {
                titleName.replaceWith(titleTextWrap);
                titleTextWrap.append(titleName);
            } else {
                exTitle.append(titleTextWrap);
            }
            titleTextWrap.append(createElement('span', 'journal-exercise-description', exerciseDescription));
        }

        const sets = createElement('div', 'sets-line');
        const blockRegular = createElement('div', 'sets-line-block sets-line-block--regular');
        const blockMain = createElement('div', 'sets-line-block sets-line-block--main');

        const fullSets = exercise.sets || [];
        const setsRef = { sets: fullSets };
        let si = 0;
        while (si < fullSets.length) {
            if (!(fullSets[si].weight || fullSets[si].reps)) {
                si++;
                continue;
            }
            if (fullSets[si].continuation) {
                si++;
                continue;
            }
            const [gStart, gEnd] = __getDropSetGroupBounds(setsRef, si);
            const parts = [];
            for (let k = gStart; k <= gEnd; k++) {
                const sk = fullSets[k];
                if (sk.weight || sk.reps) parts.push(sk);
            }
            if (!parts.length) {
                si = gEnd + 1;
                continue;
            }
            const headSet = fullSets[gStart];
            const ord = __getApproachOrdinalForSet(fullSets, gStart);
            const isMainGroup = !!headSet.isMain;
            const hasExtraSetsInMain = isMainGroup && parts.length > 1;
            let chipClasses = 'set-item';
            if (isMainGroup) chipClasses += ' main-set';
            if (hasExtraSetsInMain) chipClasses += ' gap';
            const span = createElement('span', chipClasses);
            span.append(createElement('span', 'set-item__ord', `${ord}.`));
            parts.forEach((part, pi) => {
                if (pi > 0) span.append(createElement('span', 'set-item__compact-gap', ' · '));
                __appendJournalTrainingCompact(span, part.weight, part.reps);
            });
            if (isMainGroup) {
                blockMain.append(span);
            } else {
                blockRegular.append(span);
            }
            si = gEnd + 1;
        }

        if (blockRegular.childElementCount > 0) {
            const groupRegular = createElement('div', 'sets-line-group sets-line-group--regular');
            groupRegular.append(
                createElement('div', 'sets-line-group__title', 'Разминочные'),
                blockRegular
            );
            sets.append(groupRegular);
        }
        if (blockMain.childElementCount > 0) {
            const groupMain = createElement('div', 'sets-line-group sets-line-group--main');
            groupMain.append(
                createElement('div', 'sets-line-group__title', 'Рабочие'),
                blockMain
            );
            sets.append(groupMain);
        }

        block.append(sets);


            const noteMediaWrap = createElement('div', 'note-media-wrap');
        if (exercise.note) {
            const note = createElement('p', 'exercise-note', exercise.note);

            noteMediaWrap.append(note);
        }

        if (exercise.media && exercise.media.length > 0) {
            const mediaWrap = createElement('div', 'media-wrap');
            exercise.media.forEach((file, mediaIndex) => {
                const mediaUrl = getTrainingMediaItemUrl(file);
                const mediaType = getTrainingMediaItemType(file, mediaUrl);
                if (!mediaUrl) return;

                if (mediaType === 'photo') {
                    const img = createElement('img', 'media-thumb');
                    img.dataset.journalMediaKey = `exercise:${exercise.id || index}:media:${mediaIndex}:${mediaUrl}`;
                    applyOfflineMediaSource(img, mediaUrl, 'photo');
                    img.onclick = () => openMediaFullScreen(mediaUrl, 'photo');
                    mediaWrap.append(img);
                } else {
                    const video = createElement('video', 'media-thumb');
                    video.dataset.journalMediaKey = `exercise:${exercise.id || index}:media:${mediaIndex}:${mediaUrl}`;
                    applyOfflineMediaSource(video, mediaUrl, 'video');
                    video.controls = true;
                    mediaWrap.append(video);
                }
            });
            noteMediaWrap.append(mediaWrap);
        }
            block.append(noteMediaWrap);
        container.append(block);
    });

    root.append(container);
    setupJournalRecordDetailsTopBarTitleSync();
}








// =================================================================
// ✅ ГАРАНТИЯ ВЫБОРА ЦИКЛА
// =================================================================
export function ensureCycleSelected(onSelectedCallback) {
    if (isPersonalMode() && !hasSelectedClient()) {
        state.currentPage = 'programs';
        if (typeof onSelectedCallback === 'function') onSelectedCallback();
        return false;
    }
    if (!state.selectedCycleId) {
        openCycleSelectModal(onSelectedCallback);
        return false;
    }
    return true;
}


// =====================================================================
// 📦 МОДАЛЬНОЕ ОКНО ВЫБОРА ЦИКЛА
// =====================================================================
 export function openCycleSelectModal(callback) {
     const modal = document.createElement('div');
     modal.className = 'modal-overlay';

     const box = document.createElement('div');
     box.className = 'modal-box-cycle-list-supplements';

     const title = createElement('h3', null, 'Выберите цикл');
     box.append(title);

     const list = createElement('div', 'cycle-list');
     list.style.display = 'flex';
     list.style.flexDirection = 'column';
     list.style.gap = '8px';
     list.style.margin = '15px 0';

     if (!state.cycles || state.cycles.length === 0) {
         list.append(createElement('div', 'muted', 'Циклов пока нет.'));
     } else {
         state.cycles.forEach(cycle => {
             const btn = createElement('button', 'btn btn-light', cycle.name);

             btn.addEventListener('click', () => {
                 applyCycleSelection(cycle, { reloadData: true });
                 console.log('✅ Цикл выбран:', cycle.name);
                 document.body.removeChild(modal);
                 rerenderCurrentPage();
             });

             list.append(btn);
         });
     }

     const cancel = createElement('button', 'btn btn-outline', 'Отмена');
     cancel.addEventListener('click', () => document.body.removeChild(modal));

     box.append(list, cancel);
     modal.append(box);
     document.body.append(modal);
 }

function rerenderCurrentPage() {
    switch (state.currentPage) {
        case 'meals':
            return renderMealPage();

        case 'supplements':
            return renderSupplementsPage();

        case 'programs':
            return renderProgramsPage?.();

        default:
            return render();
    }
}

















// 🔥 НОВАЯ ЛОГИКА: Получение базового пути для Storage
function getStoragePathForClient(reportId) {
    // Используем ту же логику пути, что и для Firestore, чтобы связать фото с клиентом/пользователем
    const basePath = state.currentMode === 'own' ? userId : state.selectedClientId;

    // Если reportId еще нет (создание нового отчета), используем временный ID
    const reportPath = reportId ? reportId : `temp_${Date.now()}`;

    // Структура: artifacts/{appId}/users/{basePath}/reports/{reportId}/photos/
    // Предполагается, что appId, userId, state доступны
    return `artifacts/${appId}/users/${basePath}/reports/${reportPath}/`;
}


// 🔥 ПОЛНОСТЬЮ ИСПРАВЛЕННАЯ ФУНКЦИЯ renderPhotoControls
// 🔥 ПЕРЕРАБОТАННАЯ ФУНКЦИЯ renderPhotoControls



// 🔑 Безопасная функция просмотра фото в полный экран
const openPhotoFullScreen = (url, name = '') => {
    const overlay = createElement('div', 'overlay');
    overlay.style.cssText = `
        position: fixed; top:0; left:0; width:100%; height:100%;
        background: rgba(0,0,0,0.9); display:flex; justify-content:center; align-items:center;
        z-index:1000;
    `;

    const fullImg = createElement('img');
    applyOfflineMediaSource(fullImg, url, 'photo');
    fullImg.alt = name;
    fullImg.style.maxWidth = '90%';
    fullImg.style.maxHeight = '90%';
    fullImg.style.borderRadius = '5px';
    fullImg.style.boxShadow = '0 0 20px rgba(0,0,0,0.5)';

    overlay.appendChild(fullImg);

    overlay.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
};


// 🔥 Исправленная функция открытия фото в полный размер
function openFullScreenPhoto(url, name = '') {
    const overlay = createElement('div', 'overlay');
    overlay.style.cssText = `
        position: fixed; top:0; left:0; width:100%; height:100%;
        background: rgba(0,0,0,0.9); display:flex; justify-content:center; align-items:center;
        z-index:1000;
    `;

    const fullImg = createElement('img');
    applyOfflineMediaSource(fullImg, url, 'photo');
    fullImg.alt = name;
    fullImg.style.maxWidth = '90%';
    fullImg.style.maxHeight = '90%';
    fullImg.style.borderRadius = '5px';
    fullImg.style.boxShadow = '0 0 20px rgba(0,0,0,0.5)';

    overlay.appendChild(fullImg);

    // клик по фону закрывает просмотр
    overlay.addEventListener('click', () => overlay.remove());

    document.body.appendChild(overlay);
}

function setupProfileCabinetTopBarTitleSync() {
    teardownProfileCabinetTopBarTitleSync();

    if (state.currentPage !== 'profile') return;

    const rootScroll = document.getElementById('root');
    const topBar = document.querySelector('.top-bar.top-bar--profile');
    const barTitle = topBar?.querySelector('.top-bar-profile-title');
    const historyActions = topBar?.querySelector('.top-profile-history-actions');
    const pageTitle = document.querySelector('.profile-cabinet-page > .profile-cabinet-title');
    if (!rootScroll || !topBar || !barTitle || !pageTitle) return;

    let frameId = 0;
    const HIDDEN_RATIO_THRESHOLD = 0.3;
    const EPS = 0.5;

    const update = () => {
        frameId = 0;

        const topBarRect = topBar.getBoundingClientRect();
        const titleRect = pageTitle.getBoundingClientRect();
        const titleHeight = Math.max(1, titleRect.height || 1);
        const hiddenPx = Math.max(0, topBarRect.bottom - titleRect.top);
        const hiddenRatio = Math.min(1, hiddenPx / titleHeight);
        const shouldSwapTitles = hiddenRatio >= HIDDEN_RATIO_THRESHOLD;
        const shouldShowBorder = hiddenPx > EPS;

        barTitle.style.opacity = shouldSwapTitles ? '1' : '0';
        if (historyActions) {
            historyActions.style.opacity = shouldSwapTitles ? '0' : '1';
            historyActions.style.pointerEvents = shouldSwapTitles ? 'none' : 'auto';
        }
        pageTitle.style.opacity = shouldSwapTitles ? '0' : '1';
        topBar.classList.toggle('top-bar-stuck-border', shouldShowBorder);
    };

    const requestUpdate = () => {
        if (frameId) return;
        frameId = window.requestAnimationFrame(update);
    };

    barTitle.style.opacity = '0';
    pageTitle.style.opacity = '1';
    topBar.classList.remove('top-bar-stuck-border');

    rootScroll.addEventListener('scroll', requestUpdate, { passive: true });
    window.addEventListener('resize', requestUpdate);

    requestUpdate();

    cleanupProfileCabinetTopBarTitleSync = () => {
        if (frameId) {
            window.cancelAnimationFrame(frameId);
            frameId = 0;
        }
        rootScroll.removeEventListener('scroll', requestUpdate);
        window.removeEventListener('resize', requestUpdate);
        barTitle.style.opacity = '0';
        if (historyActions) {
            historyActions.style.opacity = '1';
            historyActions.style.pointerEvents = 'auto';
        }
        pageTitle.style.opacity = '1';
        topBar.classList.remove('top-bar-stuck-border');
    };
}

function sortProgramsForExerciseLibrary(programs = []) {
    return [...programs].sort((a, b) => {
        const ao = Number.isFinite(Number(a?.order)) ? Number(a.order) : Number.POSITIVE_INFINITY;
        const bo = Number.isFinite(Number(b?.order)) ? Number(b.order) : Number.POSITIVE_INFINITY;
        if (ao !== bo) return ao - bo;
        return String(a?.name || '').localeCompare(String(b?.name || ''), 'ru');
    });
}

async function loadProgramsForExerciseLibrary(cycleId) {
    const normalizedCycleId = String(cycleId || '').trim();
    if (!normalizedCycleId) return [];

    if (normalizedCycleId === state.selectedCycleId) {
        return sortProgramsForExerciseLibrary(state.programs || []);
    }

    const ref = getProgramsCollectionForCycle(normalizedCycleId);
    if (!ref) return [];

    let cacheError = null;
    try {
        const cachedSnap = await getDocsFromCache(ref);
        const cachedPrograms = cachedSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
        if (cachedPrograms.length > 0 || isOfflineModeActive()) {
            return sortProgramsForExerciseLibrary(cachedPrograms);
        }
    } catch (error) {
        cacheError = error;
    }

    if (isOfflineModeActive()) {
        if (cacheError) console.warn('[exercise-library] cache load failed:', cacheError);
        return [];
    }

    const snap = await getDocs(ref);
    return sortProgramsForExerciseLibrary(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })));
}

function createExerciseLibraryTopbar({ title, showTitle = true, onBack, actionText = '', actionDisabled = true, onAction = null } = {}) {
    const topbar = createElement('div', 'exercise-library-topbar');

    const leading = createElement('div', 'exercise-library-topbar__leading');
    const backBtn = createElement('button', 'exercise-library-back-btn');
    backBtn.type = 'button';
    backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
    backBtn.addEventListener('click', () => {
        if (typeof onBack === 'function') onBack();
    });
    leading.append(backBtn);

    const center = showTitle
        ? createElement('div', 'exercise-library-topbar__title', title || '')
        : createElement('div', 'exercise-library-topbar__spacer');
    const actions = createElement('div', 'exercise-library-topbar__actions');

    if (actionText) {
        const actionBtn = createElement('button', 'exercise-library-add-btn', actionText);
        actionBtn.type = 'button';
        actionBtn.disabled = actionDisabled;
        actionBtn.classList.toggle('active', !actionDisabled);
        actionBtn.addEventListener('click', () => {
            if (actionBtn.disabled) return;
            if (typeof onAction === 'function') onAction();
        });
        actions.append(actionBtn);
    }

    topbar.append(leading, center, actions);
    return topbar;
}

function createExerciseLibraryEmpty(text) {
    return createElement('div', 'exercise-library-empty', text);
}

function getExerciseLibraryCycleName(cycleId) {
    return state.cycles?.find((cycle) => cycle.id === cycleId)?.name || 'Цикл не выбран';
}

function makeExerciseCopyId() {
    const random = Math.random().toString(36).slice(2, 8);
    return `exercise_${Date.now()}_${random}`;
}

function cloneExerciseFromLibrary(sourceExercise = {}) {
    const source = JSON.parse(JSON.stringify(sourceExercise || {}));
    delete source.done;
    delete source.completed;
    const sets = Array.isArray(source.sets) && source.sets.length > 0
        ? source.sets.map((set) => {
            const nextSet = { ...set };
            delete nextSet.done;
            return nextSet;
        })
        : [{ weight: '', reps: '' }];

    return {
        ...source,
        id: makeExerciseCopyId(),
        name: String(source.name || '').trim() || 'Упражнение',
        description: String(source.description || '').trim(),
        sets,
        note: String(source.note || ''),
        media: Array.isArray(source.media) ? source.media.map((item) => ({ ...item })) : []
    };
}

function openExerciseLibraryPicker(targetProgram) {
    if (!targetProgram?.id) {
        showToast('Программа не найдена');
        return;
    }

    const overlay = createElement('div', 'exercise-library-overlay');
    const pickerState = {
        view: 'programs',
        selectedCycleId: state.selectedCycleId || state.cycles?.[0]?.id || '',
        selectedProgram: null,
        selectedExerciseId: '',
        programs: [],
        loading: false,
        loadToken: 0,
        cycleDropdownOpen: false
    };
    let cleanupExerciseLibraryStuckBorder = null;

    function closePicker() {
        if (typeof cleanupExerciseLibraryStuckBorder === 'function') {
            cleanupExerciseLibraryStuckBorder();
            cleanupExerciseLibraryStuckBorder = null;
        }
        overlay.remove();
        document.body?.classList.remove('exercise-library-overlay-active');
        setMealBottomNavSuppressed(false);
    }

    async function addSelectedExercise() {
        const exercise = pickerState.selectedProgram?.exercises?.find((item) => item.id === pickerState.selectedExerciseId);
        if (!exercise) {
            showToast('Выберите упражнение');
            return;
        }

        const copiedExercise = cloneExerciseFromLibrary(exercise);
        targetProgram.exercises = Array.isArray(targetProgram.exercises) ? targetProgram.exercises : [];
        targetProgram.exercises.push(copiedExercise);
        state.expandedExerciseId = copiedExercise.id;
        state.editingSetId = null;
        state.openSwipedExerciseId = null;
        state.openSide = null;

        try {
            await queueProgramExercisesSave(targetProgram.id, targetProgram.exercises, {
                errorMessage: 'Не удалось сохранить изменения тренировки'
            });
        } catch (_) {
            return;
        }
        showToast('Упражнение добавлено');
        closePicker();
        render();
    }

    async function loadPrograms(cycleId) {
        const token = ++pickerState.loadToken;
        pickerState.selectedCycleId = cycleId;
        pickerState.selectedProgram = null;
        pickerState.selectedExerciseId = '';
        pickerState.programs = [];
        pickerState.loading = true;
        pickerState.cycleDropdownOpen = false;
        renderPicker();

        try {
            const programs = await loadProgramsForExerciseLibrary(cycleId);
            if (token !== pickerState.loadToken) return;
            pickerState.programs = programs;
        } catch (error) {
            if (token !== pickerState.loadToken) return;
            console.error('[exercise-library] programs load failed:', error);
            showToast('Не удалось загрузить программы');
            pickerState.programs = [];
        } finally {
            if (token !== pickerState.loadToken) return;
            pickerState.loading = false;
            renderPicker();
        }
    }

    function bindExerciseLibraryStuckBorder(scrollRoot, fixedBlock, contentBlock, className) {
        if (!scrollRoot || !fixedBlock || !contentBlock) return;
        if (typeof cleanupExerciseLibraryStuckBorder === 'function') {
            cleanupExerciseLibraryStuckBorder();
            cleanupExerciseLibraryStuckBorder = null;
        }

        let ticking = false;
        let isBorderVisible = false;
        const EPS = 0.5;

        const updateBorderState = () => {
            ticking = false;

            const fixedRect = fixedBlock.getBoundingClientRect();
            const contentRect = contentBlock.getBoundingClientRect();
            const hasOverlap = contentRect.top < fixedRect.bottom - EPS;

            if (hasOverlap !== isBorderVisible) {
                isBorderVisible = hasOverlap;
                fixedBlock.classList.toggle(className, hasOverlap);
            }
        };

        const scheduleUpdate = () => {
            if (ticking) return;
            ticking = true;
            requestAnimationFrame(updateBorderState);
        };

        updateBorderState();
        requestAnimationFrame(updateBorderState);
        scrollRoot.addEventListener('scroll', scheduleUpdate, { passive: true });
        scrollRoot.addEventListener('touchend', scheduleUpdate, { passive: true });
        window.addEventListener('resize', scheduleUpdate);
        cleanupExerciseLibraryStuckBorder = () => {
            scrollRoot.removeEventListener('scroll', scheduleUpdate);
            scrollRoot.removeEventListener('touchend', scheduleUpdate);
            window.removeEventListener('resize', scheduleUpdate);
            fixedBlock.classList.remove(className);
        };
    }

    function renderProgramsView() {
        overlay.innerHTML = '';
        const topbar = createExerciseLibraryTopbar({
            showTitle: false,
            title: 'Список упражнений',
            onBack: closePicker
        });

        const body = createElement('div', 'exercise-library-body exercise-library-body--programs');
        const list = createElement('div', 'exercise-library-program-list');

        if (pickerState.loading) {
            list.append(createExerciseLibraryEmpty('Загрузка программ...'));
        } else if (!pickerState.programs.length) {
            list.append(createExerciseLibraryEmpty('В этом цикле пока нет программ'));
        } else {
            pickerState.programs.forEach((program) => {
                const item = createElement('button', 'exercise-library-program-item');
                item.type = 'button';
                attachPressedClassEffect(item, 'list-card-pressed');

                const title = createElement('span', 'exercise-library-program-item__title', program.name || 'Без названия');
                const count = Array.isArray(program.exercises) ? program.exercises.length : 0;
                const meta = createElement(
                    'span',
                    'exercise-library-program-item__meta',
                    `${count} ${pluralizeRussianUnit(count, 'упражнение', 'упражнения', 'упражнений')}`
                );
                item.append(title, meta);
                item.addEventListener('click', () => {
                    pickerState.view = 'exercises';
                    pickerState.selectedProgram = program;
                    pickerState.selectedExerciseId = '';
                    renderPicker();
                });
                list.append(item);
            });
        }

        const controls = renderCycleControls();
        body.append(list);
        overlay.append(topbar, controls, body);
        bindExerciseLibraryStuckBorder(body, controls, list, 'exercise-library-controls-stuck-border');
    }

    function renderCycleControls() {
        const controls = createElement('div', 'exercise-library-controls');
        const label = createElement('div', 'exercise-library-controls__label', 'Цикл');
        const wrap = createElement('div', 'exercise-library-cycle-select');
        const trigger = createElement('button', 'exercise-library-cycle-trigger');
        trigger.type = 'button';
        const cycleName = createElement(
            'span',
            null,
            getExerciseLibraryCycleName(pickerState.selectedCycleId)
        );
        const cycleArrow = createElement('span', 'exercise-library-cycle-trigger__arrow');
        cycleArrow.append(createCycleLabelArrow());
        trigger.append(cycleName, cycleArrow);
        trigger.classList.toggle('open', pickerState.cycleDropdownOpen);
        trigger.addEventListener('click', () => {
            pickerState.cycleDropdownOpen = !pickerState.cycleDropdownOpen;
            renderPicker();
        });

        const dropdown = createElement('div', `exercise-library-cycle-dropdown ${pickerState.cycleDropdownOpen ? 'open' : ''}`);
        (state.cycles || []).forEach((cycle) => {
            const item = createElement('button', `exercise-library-cycle-option ${cycle.id === pickerState.selectedCycleId ? 'active' : ''}`, cycle.name || 'Без названия');
            item.type = 'button';
            item.addEventListener('click', () => {
                void loadPrograms(cycle.id);
            });
            dropdown.append(item);
        });

        wrap.append(trigger, dropdown);
        controls.append(label, wrap);
        return controls;
    }

    function createExerciseLibraryMetaRow(labelText, valueText, valueClassName) {
        const row = createElement('div', 'exercise-library-meta__row');
        row.append(document.createTextNode(`${labelText}: `));
        row.append(createElement('span', `exercise-library-meta__value ${valueClassName}`, valueText));
        return row;
    }

    function renderExercisesView() {
        const sourceProgram = pickerState.selectedProgram;
        overlay.innerHTML = '';
        const topbar = createExerciseLibraryTopbar({
            showTitle: false,
            title: 'Выбор упражнения',
            actionText: 'Добавить',
            actionDisabled: !pickerState.selectedExerciseId,
            onBack: () => {
                pickerState.view = 'programs';
                pickerState.selectedExerciseId = '';
                renderPicker();
            },
            onAction: addSelectedExercise
        });

        const body = createElement('div', 'exercise-library-body exercise-library-body--exercises');
        const meta = createElement('div', 'exercise-library-meta');
        meta.append(
            createExerciseLibraryMetaRow(
                'Цикл',
                getExerciseLibraryCycleName(pickerState.selectedCycleId),
                'exercise-library-meta__value--cycle'
            ),
            createExerciseLibraryMetaRow(
                'Программа',
                sourceProgram?.name || 'Без названия',
                'exercise-library-meta__value--program'
            )
        );
        const exercises = Array.isArray(sourceProgram?.exercises) ? sourceProgram.exercises : [];
        const list = createElement('div', 'exercise-library-exercise-list');

        if (!exercises.length) {
            list.append(createExerciseLibraryEmpty('В этой программе нет упражнений'));
        } else {
            exercises.forEach((exercise, index) => {
                const item = createElement('button', `exercise-library-exercise-item ${exercise.id === pickerState.selectedExerciseId ? 'active' : ''}`);
                item.type = 'button';
                item.dataset.exerciseId = exercise.id;

                const title = createElement('div', 'exercise-library-exercise-item__title');
                title.append(
                    createElement('span', 'exercise-library-exercise-item__number', `${index + 1}.`),
                    createElement('span', 'exercise-library-exercise-item__name', exercise.name || 'Упражнение')
                );
                const description = String(exercise.description || '').trim();
                item.append(title);
                if (description) {
                    item.append(createElement('div', 'exercise-library-exercise-item__description', description));
                }
                item.addEventListener('click', () => {
                    pickerState.selectedExerciseId = pickerState.selectedExerciseId === exercise.id ? '' : exercise.id;
                    renderPicker();
                });
                list.append(item);
            });
        }

        body.append(list);
        overlay.append(topbar, meta, body);
        bindExerciseLibraryStuckBorder(body, meta, list, 'exercise-library-meta-stuck-border');
    }

    function renderPicker() {
        if (pickerState.view === 'exercises') {
            renderExercisesView();
        } else {
            renderProgramsView();
        }
    }

    document.body.append(overlay);
    document.body?.classList.add('exercise-library-overlay-active');
    setMealBottomNavSuppressed(true);
    renderPicker();
    void loadPrograms(pickerState.selectedCycleId);
}























// =================================================================
// ⚙️ СЛУШАТЕЛИ FIREBASE (Управление динамическими коллекциями)
// =================================================================

function computeCyclesLinkKey() {
    if (state.currentMode !== 'personal' || !state.selectedClientId) return '';
    const cx = state.clients?.find((x) => x.id === state.selectedClientId);
    return `${cx?.linkStatus || 'none'}:${cx?.linkedUserUid || ''}`;
}

function createAsyncSnapshotRevisionGuard(isContextCurrent) {
    let revision = 0;
    return {
        begin() {
            revision += 1;
            return revision;
        },
        isCurrent(candidate) {
            return candidate === revision && isContextCurrent();
        }
    };
}

function attachCycleDataListeners(
    currentSupplementListenerGeneration = supplementListenerGeneration,
    currentDynamicListenerGeneration = dynamicListenerGeneration
) {
    const currentCycleDataListenerGeneration = ++cycleDataListenerGeneration;
    const listenerOwnerUid = String(userId || '');
    const listenerMode = state.currentMode;
    const listenerClientId = String(state.selectedClientId || '');
    cyclesUnsubscribeTrainer();
    cyclesUnsubscribeClient();
    linkedTrainerAccessUnsubscribe();
    cyclesTrainerBuffer = [];
    cyclesClientBuffer = [];
    hydrateCyclesFromShellCache();
    const listenerCycleId = String(state.selectedCycleId || '');
    const cycleCatalogListenerContext = {
        dynamicGeneration: currentDynamicListenerGeneration,
        cycleGeneration: currentCycleDataListenerGeneration,
        ownerUid: listenerOwnerUid,
        mode: listenerMode,
        clientId: listenerClientId
    };
    const selectedCycleListenerContext = {
        ...cycleCatalogListenerContext,
        cycleId: listenerCycleId
    };
    const getCurrentCycleListenerContext = () => ({
            dynamicGeneration: dynamicListenerGeneration,
            cycleGeneration: cycleDataListenerGeneration,
            ownerUid: userId,
            mode: state.currentMode,
            clientId: state.selectedClientId,
            cycleId: state.selectedCycleId
    });
    const isCurrentCycleCatalogListener = () => isAppDataListenerContextCurrent(
        cycleCatalogListenerContext,
        getCurrentCycleListenerContext()
    );
    const isCurrentSelectedCycleListener = () => isAppDataListenerContextCurrent(
        selectedCycleListenerContext,
        getCurrentCycleListenerContext()
    );
    const ownCyclesProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentCycleCatalogListener);
    const linkedCyclesProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentCycleCatalogListener);
    const trainerCyclesProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentCycleCatalogListener);
    const programsProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentSelectedCycleListener);
    const journalProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentCycleCatalogListener);
    const reportsProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentSelectedCycleListener);
    if (!isCurrentCycleCatalogListener()) return;
    state.isCyclesLoading = true;

    const handleCyclesListenerError = (label, error) => {
        if (!isCurrentCycleCatalogListener()) return;
        state.isCyclesLoading = false;
        console.warn(`[cycles] ${label} listener failed:`, error);
        if (state.currentPage === 'programs') render();
    };

    const mergeCyclesAndMaybeRender = () => {
        if (!isCurrentCycleCatalogListener()) return;
        const cyclesChanged = mergeCyclesTrainerClientBuffers();
        if (cyclesChanged && ['programs', 'programsInCycle', 'programDetails', 'journal', 'meal', 'reports', 'supplements'].includes(state.currentPage)) {
            render();
        }
    };

    if (state.currentMode === 'own') {
        const ref = collection(db, `artifacts/${appId}/users/${userId}/cycles`);
        cyclesUnsubscribeTrainer = onSnapshot(ref, { includeMetadataChanges: true }, async (snapshot) => {
            if (!isCurrentCycleCatalogListener()) return;
            const projectionRevision = ownCyclesProjectionGuard.begin();
            const projectedCycles = await projectPendingDurableCollectionSnapshot(
                ref.path,
                snapshot.docs.map((d) => ({ id: d.id, ...d.data() })),
                { ownerUid: listenerOwnerUid }
            );
            if (!ownCyclesProjectionGuard.isCurrent(projectionRevision)) return;
            const nextCycles = reconcileAppShellSnapshotItems(
                state.cycles,
                projectedCycles,
                snapshot.metadata
            );
            if (shouldKeepAppShellListWhileCacheWarms(snapshot, nextCycles, state.cycles)) return;
            cyclesTrainerBuffer = nextCycles;
            cyclesClientBuffer = [];
            const cyclesChanged = mergeCyclesTrainerClientBuffers();
            if (cyclesChanged && state.currentPage === 'programs') render();
        }, (error) => {
            handleCyclesListenerError('own', error);
        });
        cyclesUnsubscribeClient = () => {};
        cyclesUnsubscribe = () => {
            cyclesUnsubscribeTrainer();
            cyclesUnsubscribeClient();
            linkedTrainerAccessUnsubscribe();
        };
    } else if (state.currentMode === 'personal' && state.selectedClientId) {
        const linkedUid = getActiveLinkedClientUid();
        if (linkedUid) {
            cyclesUnsubscribeTrainer = () => {};
            cyclesTrainerBuffer = [];
            // До прихода ОБОИХ снимков (доступ + циклы) не мержим: иначе пустой merge
            // сбрасывает выбранный цикл через syncSelectedCycleAfterVisibilityChange и тренер
            // не может зайти в разрешённый цикл после applyCycleSelection → setupDynamicListeners.
            let linkedAccessSnapReceived = false;
            let clientCyclesSnapReceived = false;

            const mergeLinkedTrainerCyclesAndMaybeRender = () => {
                if (!isCurrentCycleCatalogListener()) return;
                const cyclesChanged = mergeCyclesTrainerClientBuffers();
                if (
                    cyclesChanged
                    &&
                    ['programs', 'programsInCycle', 'programDetails', 'journal', 'meal', 'reports', 'supplements'].includes(
                        state.currentPage
                    )
                ) {
                    render();
                }
            };

            const tryMergeLinkedTrainerCycles = () => {
                if (!isCurrentCycleCatalogListener()) return;
                if (!linkedAccessSnapReceived || !clientCyclesSnapReceived) return;
                mergeLinkedTrainerCyclesAndMaybeRender();
            };

            const linkedAccessRef = getLinkedTrainerDocRef(linkedUid, userId);
            linkedTrainerAccessUnsubscribe = onSnapshot(linkedAccessRef, { includeMetadataChanges: true }, (snapshot) => {
                if (!isCurrentCycleCatalogListener()) return;
                if (
                    !snapshot.exists()
                    && snapshot.metadata?.fromCache
                    && state.cycles.length > 0
                ) {
                    return;
                }
                if (!isTransientAppShellSnapshot(snapshot.metadata) || !state.selectedClientTrainerAccess) {
                    state.selectedClientTrainerAccess = snapshot.exists()
                        ? normalizeTrainerCycleAccessSettings(snapshot.data())
                        : null;
                }
                linkedAccessSnapReceived = true;
                tryMergeLinkedTrainerCycles();
            }, (error) => {
                handleCyclesListenerError('linked-access', error);
            });

            const clientCanonRef = collection(db, `artifacts/${appId}/users/${linkedUid}/cycles`);
            cyclesUnsubscribeClient = onSnapshot(clientCanonRef, { includeMetadataChanges: true }, async (snapshot) => {
                if (!isCurrentCycleCatalogListener()) return;
                const projectionRevision = linkedCyclesProjectionGuard.begin();
                const projectedCycles = await projectPendingDurableCollectionSnapshot(
                    clientCanonRef.path,
                    snapshot.docs.map((d) => ({ id: d.id, ...d.data() })),
                    { ownerUid: listenerOwnerUid }
                );
                if (!linkedCyclesProjectionGuard.isCurrent(projectionRevision)) return;
                const nextCycles = reconcileAppShellSnapshotItems(
                    state.cycles,
                    projectedCycles,
                    snapshot.metadata
                );
                if (shouldKeepAppShellListWhileCacheWarms(snapshot, nextCycles, state.cycles)) return;
                cyclesClientBuffer = nextCycles;
                clientCyclesSnapReceived = true;
                tryMergeLinkedTrainerCycles();
            }, (error) => {
                handleCyclesListenerError('linked-client', error);
            });
        } else {
            const trainerCardRef = collection(
                db,
                `artifacts/${appId}/users/${userId}/clients/${state.selectedClientId}/cycles`
            );
            cyclesUnsubscribeTrainer = onSnapshot(trainerCardRef, { includeMetadataChanges: true }, async (snapshot) => {
                if (!isCurrentCycleCatalogListener()) return;
                const projectionRevision = trainerCyclesProjectionGuard.begin();
                const projectedCycles = await projectPendingDurableCollectionSnapshot(
                    trainerCardRef.path,
                    snapshot.docs.map((d) => ({ id: d.id, ...d.data() })),
                    { ownerUid: listenerOwnerUid }
                );
                if (!trainerCyclesProjectionGuard.isCurrent(projectionRevision)) return;
                const nextCycles = reconcileAppShellSnapshotItems(
                    state.cycles,
                    projectedCycles,
                    snapshot.metadata
                );
                if (shouldKeepAppShellListWhileCacheWarms(snapshot, nextCycles, state.cycles)) return;
                cyclesTrainerBuffer = nextCycles;
                mergeCyclesAndMaybeRender();
            }, (error) => {
                handleCyclesListenerError('trainer-client-card', error);
            });
            linkedTrainerAccessUnsubscribe = () => {};
            cyclesUnsubscribeClient = () => {};
            cyclesClientBuffer = [];
        }
        cyclesUnsubscribe = () => {
            cyclesUnsubscribeTrainer();
            cyclesUnsubscribeClient();
            linkedTrainerAccessUnsubscribe();
        };
    } else {
        cyclesUnsubscribe = () => {};
        linkedTrainerAccessUnsubscribe = () => {};
        state.cycles = [];
        state.isCyclesLoading = false;
    }

    const programsRef = getUserProgramsCollection();
    if (programsRef && state.selectedCycleId) {
        hydrateProgramsFromShellCache(programsRef);
        state.isProgramsLoading = true;
        programsUnsubscribe = onSnapshot(programsRef, { includeMetadataChanges: true }, async (snapshot) => {
            if (!isCurrentSelectedCycleListener()) return;
            const projectionRevision = programsProjectionGuard.begin();
            const previousRenderSignature = getProgramsRenderSignature(state.programs);
            rememberConfirmedProgramExercises(snapshot, programsRef);
            confirmProgramExercisesDrafts(snapshot, programsRef);
            const projectedPrograms = await projectPendingDurableCollectionSnapshot(
                programsRef.path,
                snapshot.docs.map((programDoc) => ({ id: programDoc.id, ...programDoc.data() })),
                { ownerUid: listenerOwnerUid }
            );
            if (!programsProjectionGuard.isCurrent(projectionRevision)) return;
            const nextPrograms = mergePendingProgramExercises(
                reconcileAppShellSnapshotItems(
                    state.programs,
                    projectedPrograms,
                    snapshot.metadata
                ),
                programsRef
            );
            const hasOrder = nextPrograms.some((p) => typeof p.order === 'number' && Number.isFinite(p.order));
            const orderedPrograms = hasOrder
                ? nextPrograms.sort((a, b) => (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY))
                : nextPrograms;
            const nextRenderSignature = getProgramsRenderSignature(orderedPrograms);
            state.programs = reconcileProgramStateObjects(state.programs, orderedPrograms);
            persistProgramsShellCache(state.programs, programsRef);
            state.isProgramsLoading = false;
            warmProgramMediaFromLocalCache(state.programs, 'programs-listener');
            const programsChanged = previousRenderSignature !== nextRenderSignature;
            if (
                programsChanged
                && ['programsInCycle', 'programDetails', 'journal', 'reports'].includes(state.currentPage)
            ) {
                render();
            }
        });
    } else {
        state.isProgramsLoading = false;
    }

    const journalRef = getUserJournalCollection();
    if (journalRef) {
        journalUnsubscribe = onSnapshot(journalRef, async (snapshot) => {
            if (!isCurrentCycleCatalogListener()) return;
            const projectionRevision = journalProjectionGuard.begin();
            const projectedJournal = await projectPendingDurableCollectionSnapshot(
                journalRef.path,
                snapshot.docs.map((journalDoc) => ({ id: journalDoc.id, ...journalDoc.data() })),
                { ownerUid: listenerOwnerUid }
            );
            if (!journalProjectionGuard.isCurrent(projectionRevision)) return;
            state.journal = projectedJournal;
            const selectedCycle = state.cycles?.find((cycle) => cycle.id === state.selectedCycleId);
            if (selectedCycle) {
                warmJournalMediaFromLocalCache(
                    state.journal.filter((record) => journalRecordBelongsToCycle(record, selectedCycle)),
                    'journal-listener'
                );
            }

            if (state.currentMode === 'personal' && state.selectedClientId && state.journal.length > 0 && !state.selectedCycleId) {
                const linked = getActiveLinkedClientUid();
                const clientRecords = linked
                    ? state.journal
                    : state.journal.filter((r) => r.clientId === state.selectedClientId);

                if (clientRecords.length > 0) {
                    const latestRecord = clientRecords.sort((a, b) => {
                        const aTime = a.updatedAt?.seconds || a.createdAt?.seconds || 0;
                        const bTime = b.updatedAt?.seconds || b.createdAt?.seconds || 0;
                        return bTime - aTime;
                    })[0];

                    const usedCycle =
                        state.cycles.find((c) => c.id === latestRecord.cycleId) ||
                        state.cycles.find((c) => c.name === latestRecord.cycleName);

                    if (usedCycle && (!state.selectedCycleId || state.selectedCycleId !== usedCycle.id)) {
                        applyCycleSelection(usedCycle, { preserveJournalSelection: true });
                        console.log(`📘 Установлен цикл по умолчанию (журнал): ${usedCycle.name}`);
                    }
                }
            }

            if (state.currentPage === 'journal') render();
        });
    }

    if (state.selectedCycleId) {
        const listenerCycleId = state.selectedCycleId;
        const cycleRef = getCycleDocRef?.();
        if (cycleRef) {
            state.isSupplementPlanLoading = true;
            state.supplementPlanLoadError = '';
            void loadSupplementPageModule()
                .then((module) => {
                    if (
                        !isCurrentSelectedCycleListener()
                        ||
                        currentSupplementListenerGeneration !== supplementListenerGeneration
                        || listenerCycleId !== state.selectedCycleId
                    ) {
                        return;
                    }
                    const {
                        getSupplementPlanSnapshotSignature,
                        sanitizeSupplementPlan
                    } = module;
                    const isCurrentSupplementListener = () => (
                        isCurrentSelectedCycleListener()
                        && currentSupplementListenerGeneration === supplementListenerGeneration
                        && listenerCycleId === state.selectedCycleId
                    );
                    const cyclePlanProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentSupplementListener);
                    const doseDaysProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentSupplementListener);
                    const handleSupplementSnapshotError = (source, error) => {
                        console.error(`[supplements] ${source} snapshot failed:`, error);
                        if (!isCurrentSupplementListener()) return;
                        state.isSupplementPlanLoading = false;
                        state.supplementPlanLoadError = String(error?.message || error || source);
                        if (state.currentPage === 'supplements') render();
                    };
                    let cyclePlanSnapshotReady = false;
                    let doseDaysSnapshotReady = false;
                    const publishSupplementPlanState = () => {
                        if (!isCurrentSupplementListener()) return;
                        if (!cyclePlanSnapshotReady || !doseDaysSnapshotReady) return;
                        const legacyBasePlan = state.supplementPlanLegacyBase || {
                            supplements: [],
                            data: [],
                            doseMerges: []
                        };
                        const resolvedStructureState = resolveSupplementStructurePlan(
                            legacyBasePlan,
                            state.supplementStructureDocs
                        );
                        state.supplementStructureConflicts = Array.isArray(resolvedStructureState.conflicts)
                            ? resolvedStructureState.conflicts
                            : [];
                        const { plan: basePlan } = sanitizeSupplementPlan(resolvedStructureState.plan);
                        state.supplementPlanBase = basePlan;
                        const hasV3Structure = state.supplementStructureDocs.some((entry) => (
                            ['structure-op-v3', 'structure-base-v3'].includes(entry?.kind)
                        ));
                        if (
                            !hasV3Structure
                            && state.supplementStructureMigrationCycleId !== listenerCycleId
                            && (
                                basePlan.supplements.length > 0
                                || basePlan.data.length > 0
                                || basePlan.doseMerges.length > 0
                            )
                        ) {
                            state.supplementStructureMigrationCycleId = listenerCycleId;
                            void queueSupplementStructureMigration(cycleRef, basePlan).catch((error) => {
                                console.error('[supplement-structure-migration] failed:', error);
                            });
                        }
                        const compactionCheckpoint = resolvedStructureState.compactionCheckpoint;
                        if (compactionCheckpoint?.checkpointMode === 'safe-prefix-v4') {
                            const checkpointSignature = JSON.stringify({
                                cycleId: listenerCycleId,
                                baseGeneration: resolvedStructureState.baseGeneration,
                                operationIds: compactionCheckpoint.prefixOperationIds,
                                plan: getSupplementPlanSnapshotSignature(compactionCheckpoint.plan),
                                conflicts: compactionCheckpoint.replayState?.conflicts || []
                            });
                            if (state.supplementStructureCheckpointSignature !== checkpointSignature) {
                                state.supplementStructureCheckpointSignature = checkpointSignature;
                                void queueSupplementStructureCheckpoint(
                                    cycleRef,
                                    basePlan,
                                    resolvedStructureState
                                ).catch((error) => {
                                    console.error('[supplement-structure-checkpoint] failed:', error);
                                });
                            }
                        }
                        const planWithDoseEdits = applySupplementDoseEditsOverlay(
                            basePlan,
                            state.supplementDoseEdits
                        );
                        const nextPlan = applySupplementIntakeOverlay(
                            planWithDoseEdits,
                            state.supplementIntake
                        );
                        const visiblePlan = preservePendingSupplementTableChanges(nextPlan);
                        state.supplementPlan = visiblePlan;
                        state.isSupplementPlanLoading = false;
                        state.supplementPlanLoadError = '';
                        syncSupplementsBottomNavBadge(visiblePlan);

                        const nextSignature = getSupplementPlanSnapshotSignature(visiblePlan);
                        if (state._supplementsSkipNextRenderSignature === nextSignature) {
                            delete state._supplementsSkipNextRenderSignature;
                            return;
                        }
                        delete state._supplementsSkipNextRenderSignature;
                        if (state.currentPage === 'supplements') {
                            if (supplementPageModule?.refreshVisibleSupplementsTableFromState?.()) return;
                            render();
                        }
                    };

                    const cyclePlanUnsubscribe = onSnapshot(
                        cycleRef,
                        async (docSnap) => {
                            if (!isCurrentSupplementListener()) return;
                            const projectionRevision = cyclePlanProjectionGuard.begin();
                            const projectedCycle = await projectPendingDurableDocumentSnapshot(
                                cycleRef.path,
                                docSnap.exists() ? docSnap.data() : null,
                                { ownerUid: listenerOwnerUid, exists: docSnap.exists() }
                            );
                            if (!cyclePlanProjectionGuard.isCurrent(projectionRevision)) return;
                            const docData = projectedCycle.exists ? projectedCycle.data || {} : {};
                            const supplementPlan = docData.supplementPlan || {};
                            const supplementIntake = docData.supplementIntake && typeof docData.supplementIntake === 'object'
                                ? docData.supplementIntake
                                : {};
                            const rawPlan = {
                                supplements: Array.isArray(supplementPlan.supplements) ? supplementPlan.supplements : [],
                                data: Array.isArray(supplementPlan.data) ? supplementPlan.data : [],
                                doseMerges: Array.isArray(supplementPlan.doseMerges) ? supplementPlan.doseMerges : []
                            };
                            const { plan: sanitizedPlan } = sanitizeSupplementPlan(rawPlan);
                            state.supplementPlanLegacyBase = sanitizedPlan;
                            state.supplementIntake = supplementIntake;
                            cyclePlanSnapshotReady = true;
                            publishSupplementPlanState();
                        },
                        (error) => handleSupplementSnapshotError('cycle', error)
                    );

                    const doseDaysRef = collection(cycleRef, 'supplements');
                    const doseDaysUnsubscribe = onSnapshot(
                        doseDaysRef,
                        async (snapshot) => {
                            if (!isCurrentSupplementListener()) return;
                            const projectionRevision = doseDaysProjectionGuard.begin();
                            const projectedDoseDays = await projectPendingDurableCollectionSnapshot(
                                doseDaysRef.path,
                                snapshot.docs.map((doseDayDoc) => ({
                                    id: doseDayDoc.id,
                                    ...doseDayDoc.data()
                                })),
                                { ownerUid: listenerOwnerUid }
                            );
                            if (!doseDaysProjectionGuard.isCurrent(projectionRevision)) return;
                            const nextDoseEdits = {};
                            const nextStructureDocs = [];
                            projectedDoseDays.forEach((doseDay) => {
                                if (doseDay.kind === 'dose-day-v2') {
                                    nextDoseEdits[doseDay.id] = doseDay;
                                } else if ([
                                    'structure-v2',
                                    'structure-op-v3',
                                    'structure-base-v3'
                                ].includes(doseDay.kind)) {
                                    nextStructureDocs.push(doseDay);
                                }
                            });
                            state.supplementDoseEdits = nextDoseEdits;
                            state.supplementStructureDocs = nextStructureDocs;
                            doseDaysSnapshotReady = true;
                            publishSupplementPlanState();
                        },
                        (error) => handleSupplementSnapshotError('dose-days', error)
                    );

                    supplementsUnsubscribe = () => {
                        cyclePlanUnsubscribe();
                        doseDaysUnsubscribe();
                    };
                })
                .catch((error) => {
                    console.error('[supplements] listener module failed:', error);
                    if (
                        isCurrentSelectedCycleListener()
                        && currentSupplementListenerGeneration === supplementListenerGeneration
                        && listenerCycleId === state.selectedCycleId
                    ) {
                        state.isSupplementPlanLoading = false;
                        state.supplementPlanLoadError = String(error?.message || error || '');
                        if (state.currentPage === 'supplements') render();
                    }
                });
        }
    }

    if (state.selectedCycleId) {
        const reportsRef = getReportsCollection();
        if (reportsRef) {
            reportsUnsubscribe = onSnapshot(reportsRef, async (snapshot) => {
                if (!isCurrentSelectedCycleListener()) return;
                const projectionRevision = reportsProjectionGuard.begin();
                const nextReports = await projectPendingDurableCollectionSnapshot(
                    reportsRef.path,
                    snapshot.docs.map((reportDoc) => ({ id: reportDoc.id, ...reportDoc.data() })),
                    { ownerUid: listenerOwnerUid }
                );
                if (!reportsProjectionGuard.isCurrent(projectionRevision)) return;
                const reportsChanged = JSON.stringify(state.reports || []) !== JSON.stringify(nextReports);
                state.reports = nextReports;
                const reportMediaUrls = collectReportMediaUrls(state.reports);
                warmReportMediaFromLocalCache(state.reports, 'reports-listener');
                if (reportMediaUrls.length > 0 && getAppNetworkStatus().online !== false) {
                    void preloadOfflineMediaUrls(reportMediaUrls, {
                        concurrency: 3,
                        warmObjectUrl: true,
                        ownerUid: getCurrentAuthUid(),
                        cycleId: state.selectedCycleId
                    }).catch((error) => {
                        console.warn('[reports] media cache preload failed:', error);
                    });
                }
                if (state.currentPage === 'reports' && reportsChanged) render();
            });
        }
    }

    if (isCurrentCycleCatalogListener()) {
        cyclesLinkKey = computeCyclesLinkKey();
    }
}

function applyPendingAppleHealthSyncReturn() {
    const pending = state.appleHealthSyncReturn;
    if (!pending || pending._handled) return;
    if (pending.target !== 'mealBurned' && pending.target !== 'mealMainBurned') return;
    if (!state.selectedCycleId) return;

    state.currentPage = 'meal';
    state.mealView = pending.target === 'mealMainBurned' ? 'main' : 'burnedSummary';
    if (pending.date) {
        state.mealBurnedSummaryDate = pending.target === 'mealMainBurned' ? null : pending.date;
        state.selectedDate = pending.date;
    }
    pending._handled = true;
}

function unsubscribeAll() {
    dynamicListenerGeneration += 1;
    cycleDataListenerGeneration += 1;
    programsUnsubscribe();
    journalUnsubscribe();
    clientsUnsubscribe();
    cyclesUnsubscribe();
    linkedTrainerAccessUnsubscribe();
    ownLinkedTrainersUnsubscribe();
    // 🔥 НОВЫЕ ОТПИСКИ
    supplementsUnsubscribe();
    reportsUnsubscribe();
}

function setupDynamicListeners() {
    unsubscribeAll();
    const currentDynamicListenerGeneration = dynamicListenerGeneration;
    const currentSupplementListenerGeneration = ++supplementListenerGeneration;
    const listenerOwnerUid = String(userId || '');
    const listenerMode = state.currentMode;
    const listenerClientId = String(state.selectedClientId || '');
    const dynamicListenerContext = {
        dynamicGeneration: currentDynamicListenerGeneration,
        ownerUid: listenerOwnerUid,
        mode: listenerMode,
        clientId: listenerClientId
    };
    const isCurrentDynamicListener = () => isAppDataListenerContextCurrent(
        dynamicListenerContext,
        {
            dynamicGeneration: dynamicListenerGeneration,
            ownerUid: userId,
            mode: state.currentMode,
            clientId: state.selectedClientId
        }
    );

    if (!userId) return;

    state.ownLinkedTrainersAccess = [];
    if (state.currentMode === 'own') {
        const linkedTrainersRef = collection(db, 'artifacts', appId, 'users', userId, 'linkedTrainers');
        ownLinkedTrainersUnsubscribe = onSnapshot(linkedTrainersRef, (snapshot) => {
            if (!isCurrentDynamicListener()) return;
            state.ownLinkedTrainersAccess = snapshot.docs
                .map((item) => normalizeTrainerCycleAccessSettings(item.data()))
                .filter((access) => access.active);
            if (state.currentPage === 'programs') render();
        });
    } else {
        ownLinkedTrainersUnsubscribe = () => {};
    }

    // 1. Клиенты
    if (state.currentMode === 'personal') {
        hydrateClientsFromShellCache();
        state.isClientsLoading = true;
        const clientsRef = getClientsCollection();
        if (clientsRef) {
            const clientsProjectionGuard = createAsyncSnapshotRevisionGuard(isCurrentDynamicListener);
            clientsUnsubscribe = onSnapshot(clientsRef, { includeMetadataChanges: true }, async (snapshot) => {
                if (!isCurrentDynamicListener()) return;
                const projectionRevision = clientsProjectionGuard.begin();
                const projectedClients = await projectPendingDurableCollectionSnapshot(
                    clientsRef.path,
                    snapshot.docs.map((clientDoc) => ({ id: clientDoc.id, ...clientDoc.data() })),
                    { ownerUid: listenerOwnerUid }
                );
                if (!clientsProjectionGuard.isCurrent(projectionRevision)) return;
                const nextClients = reconcileTrainerClientsSnapshot(
                    state.clients,
                    projectedClients,
                    state.selectedClientId,
                    snapshot.metadata
                );
                if (!shouldKeepAppShellListWhileCacheWarms(snapshot, nextClients, state.clients)) {
                    const wasLoading = state.isClientsLoading;
                    const clientsChanged = !areAppShellListsEqual(state.clients, nextClients);
                    state.clients = nextClients;
                    state.isClientsLoading = false;
                    persistClientsShellCache(nextClients);
                    if ((clientsChanged || wasLoading) && state.currentPage === 'programs' && !state.selectedClientId) {
                        render();
                    }
                }
                void syncTrainerClientCardsFromAcceptedInvites({
                    isContextCurrent: isCurrentDynamicListener
                }).catch((error) => {
                    console.warn('[clients] invitation reconciliation failed:', error);
                });
                const nk = computeCyclesLinkKey();
                if (state.currentMode === 'personal' && state.selectedClientId && nk !== cyclesLinkKey) {
                    programsUnsubscribe();
                    journalUnsubscribe();
                    supplementsUnsubscribe();
                    reportsUnsubscribe();
                    cyclesUnsubscribe();
                    attachCycleDataListeners(
                        supplementListenerGeneration,
                        currentDynamicListenerGeneration
                    );
                    if (['programs', 'programsInCycle', 'programDetails', 'journal', 'meal', 'reports', 'supplements'].includes(state.currentPage)) {
                        render();
                    }
                }
            }, (error) => {
                if (!isCurrentDynamicListener()) return;
                state.isClientsLoading = false;
                console.warn('[clients] listener failed:', error);
                if (state.currentPage === 'programs' && !state.selectedClientId) render();
            });
        }
    } else {
        state.isClientsLoading = false;
    }

    // 2–6. Циклы, программы, журнал, БАДы, отчёты
    attachCycleDataListeners(
        currentSupplementListenerGeneration,
        currentDynamicListenerGeneration
    );
}


// -----------------------------------------------------------
// универсальную функция подтверждения удаления
// -----------------------------------------------------------

export function openConfirmModal(message, onConfirm, options = {}) {
    const extraClass = String(options?.overlayClass || options?.className || '').trim();
    const modal = createElement('div', `modal-overlay ${extraClass}`.trim());
    if (options?.zIndex != null) {
        modal.style.zIndex = String(options.zIndex);
    }
    const modalContent = createElement('div', 'modal-content modal-compact');
    if (options?.contentZIndex != null) {
        modalContent.style.zIndex = String(options.contentZIndex);
    }
    const messageElement = createElement('p', null, message);
    const controls = createElement('div', 'modal-controls');
    const cancelButton = createElement('button', 'btn btn-secondary cancel-btn', 'Нет');
    const confirmButton = createElement('button', 'btn btn-danger confirm-btn', 'Да');
    controls.append(cancelButton, confirmButton);
    modalContent.append(messageElement, controls);
    modal.append(modalContent);
    document.body.append(modal);
    attachModalButtonPressEffects({
        neutral: modal.querySelector('.cancel-btn'),
        danger: modal.querySelector('.confirm-btn')
    });

    // Активация анимации
    setTimeout(() => modal.classList.add('active'), 50);

    const closeModal = () => {
        modal.classList.remove('active');
        setTimeout(() => modal.remove(), 300);
    };

    modal.querySelector('.cancel-btn').addEventListener('click', closeModal);
    modal.querySelector('.confirm-btn').addEventListener('click', async () => {
        await onConfirm();
        closeModal();
    });
}

// -----------------------------------------------------------
//  функция Top Bar
// -----------------------------------------------------------

// Рендер верхней панели
// ✅ ВЕРХНЯЯ ПАНЕЛЬ (стрелка + гамбургер + текст)
export function renderTopBar() {

    const oldBar = document.querySelector('.top-bar');
    const root = document.getElementById('root');
    teardownProgramDetailsTopBarTitleSync();
    teardownJournalRecordDetailsTopBarTitleSync();
    teardownProfileCabinetTopBarTitleSync();
    if (oldBar) oldBar.remove();


        // 🧹 ОЧИСТКА старого плавающего таймера при переходе между страницами
        if (timerObserver) {
            try { timerObserver.disconnect(); } catch (_) {}
            timerObserver = null;
        }
        const oldFloating = document.querySelector('.btn-timer.floating');
        if (oldFloating) oldFloating.remove();
        // 🧹 конец очистки

    const topBar = document.createElement('div');
    topBar.className = 'top-bar';
    if (state.currentPage === 'programDetails') {
        topBar.classList.add('top-bar--program-details');
    }
    if (state.currentPage === 'profile') {
        topBar.classList.add('top-bar--profile');
    }
    if (state.currentPage === 'syncHistory') {
        topBar.classList.add('top-bar--sync-history');
    }
    if (state.currentPage === 'actionHistory') {
        topBar.classList.add('top-bar--action-history');
    }
    if (state.currentPage === 'journal' && state.selectedJournalRecord) {
        topBar.classList.add('top-bar--journal-record-details');
    }
    if (isSupplementsDetailSubpageActive()) {
        topBar.classList.add('top-bar--supplements-day-details');
    }
    if (state.currentPage === 'support') {
        topBar.classList.add('top-bar--support');
    }
    if (state.currentPage === 'accountSecurity') {
        topBar.classList.add('top-bar--account-security');
    }
    if (state.currentPage === 'reports') {
        topBar.classList.add('top-bar--reports');
        if (state.reportsView === 'form') {
            topBar.classList.add('top-bar--reports-form');
        }
        if (state.reportsView === 'details') {
            topBar.classList.add('top-bar--reports-details');
        }
        if (state.reportsView === 'summary') {
            topBar.classList.add('top-bar--reports-summary');
        }
    }


 if (state.currentPage === 'meal' || (state.currentPage === 'supplements' && !isSupplementsDetailSubpageActive())) {

     const wrap = document.createElement('div');
     wrap.className = 'topbar-cycle-btns';

                    // 📄 PDF кнопка
                    const pdfButton = document.createElement('button');
                    pdfButton.className = 'btn btn-primaryPdf';
                    pdfButton.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 32 32"><title>Pdf SVG Icon</title><path fill="currentColor" d="M30 11V9h-8v14h2v-6h5v-2h-5v-4zM8 9H2v14h2v-5h4a2 2 0 0 0 2-2v-5a2 2 0 0 0-2-2m0 7H4v-5h4zm8 7h-4V9h4a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4m-2-2h2a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2z"></path></svg>
         `;

            pdfButton.onclick = () => {
                console.log('PDF CLICK');

                const cycle = state.cycles?.find(c => c.id === state.selectedCycleId);

                if (!cycle) {
                    console.log('❌ нет цикла');
                    return;
                }

                console.log('currentPage:', state.currentPage);

                if (state.currentPage === 'supplements') {
                    console.log('?? supplements');
                    openPdfDateModal(cycle);
                }

                if (state.currentPage === 'meal') {
                    console.log('?? meal');
                    openMealsPdfModal(cycle);
                }
            };

            if (state.currentPage === 'meal') {
                const summaryBtn = document.createElement('button');
                summaryBtn.type = 'button';
                summaryBtn.className = 'calendar-btn meal-kcal-summary-btn';
                summaryBtn.id = 'meal-kcal-summary-btn';
                summaryBtn.innerHTML = `
                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Round-graph-broken SVG Icon</title><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5"><path d="M12 2c5.523 0 10 4.477 10 10c0 1.821-.487 3.53-1.338 5M5 4.859A9.97 9.97 0 0 0 2 12c0 5.523 4.477 10 10 10c1.821 0 3.53-.487 5-1.338"/><path d="M5 12c0 1.487.464 2.866 1.255 4M12 5a7 7 0 1 1-3 13.326"/><path d="M12 16a4 4 0 0 0 0-8"/></g></svg>
                `;
                summaryBtn.onclick = () => {
                    if (isOfflineModeActive()) {
                        showToast('Сводка активности доступна только онлайн. Подключитесь к интернету и повторите.');
                        return;
                    }
                    const now = new Date();
                    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                    state.mealSummarySelectedDate = todayStr;
                    state.mealSummaryMonth = String(todayStr).slice(0, 7);
                    state.mealBurnedSummaryDate = null;
                    state.mealView = 'monthSummary';
                    renderMealPage();
                };

                const targetBtn = document.createElement('button');
                targetBtn.type = 'button';
                targetBtn.className = 'calendar-btn meal-target-btn';
                targetBtn.id = 'meal-target-btn';
                targetBtn.innerHTML = `
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><title>Target-arrow-16-regular SVG Icon</title><path fill="currentColor" d="M11.691 1.038A.5.5 0 0 1 12 1.5V4h2.5a.5.5 0 0 1 .354.854l-2 2A.5.5 0 0 1 12.5 7H9.707l-.74.741A1 1 0 0 1 8 9a1 1 0 0 1-1-1l.001-.046a1 1 0 0 1 1.258-.92L9 6.293V3.5a.5.5 0 0 1 .146-.354l2-2a.5.5 0 0 1 .545-.108M12.293 6l1-1H11.5a.5.5 0 0 1-.5-.5V2.707l-1 1V6zm1.652 1.176q.056.405.056.825a6 6 0 1 1-5.178-5.945l-.383.383a1.5 1.5 0 0 0-.354.562L8 3a5 5 0 1 0 5 4.914a1.5 1.5 0 0 0 .56-.353zM8 4.5A3.5 3.5 0 1 0 11.5 8h-1A2.5 2.5 0 1 1 8 5.5z"/></svg>
                `;
                targetBtn.onclick = () => {
                    state.mealView = 'goal';
                    renderMealPage();
                };
                wrap.append(pdfButton, summaryBtn, targetBtn);
            } else {
                wrap.append(pdfButton);
            }

            topBar.appendChild(wrap);
        }




    // ------- СТРЕЛКА НАЗАД (с текстом) -------
    if (state.currentPage === 'reports' && (state.reportsView || 'list') === 'list') {
        const wrap = document.createElement('div');
        wrap.className = 'topbar-cycle-btns reports-topbar-actions';

        const summaryBtn = document.createElement('button');
        summaryBtn.type = 'button';
        summaryBtn.className = 'reports-topbar-action reports-topbar-action--summary';
        summaryBtn.setAttribute('aria-label', 'Сводный отчет');
        summaryBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h9l5 5v11q0 .825-.587 1.413T17 21zm8-12V5H5v14h12V9zm-6 8h2v-5H7zm4 0h2V7h-2zm4 0h2v-3h-2z"/>
            </svg>
        `;
        summaryBtn.onclick = () => window.openReportsSummaryModal?.();

        const compareBtn = document.createElement('button');
        compareBtn.type = 'button';
        compareBtn.className = 'reports-topbar-action reports-topbar-action--compare';
        compareBtn.setAttribute('aria-label', 'Сравнить отчеты');
        compareBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M7 3h2v18H7zm8 0h2v18h-2zM3 7h2v10H3zm16 3h2v4h-2zm-8-4h2v12h-2z"/>
            </svg>
        `;
        compareBtn.onclick = () => window.openReportsCompareModal?.();

        wrap.append(summaryBtn, compareBtn);
        topBar.appendChild(wrap);
    }

    let showBack = false;
    const backBtn = document.createElement('button');
    backBtn.className = 'top-back-btn';

    // ✅ 1. Если мы в циклах клиента — показать стрелку "к клиентам"
        if (state.currentMode === 'personal' && state.currentPage === 'programs' && state.selectedClientId) {
            backBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Ios-arrow-ltr-24-filled SVG Icon</title><path fill="currentColor" d="M12.727 3.687a1 1 0 1 0-1.454-1.374l-8.5 9a1 1 0 0 0 0 1.374l8.5 9.001a1 1 0 1 0 1.454-1.373L4.875 12z"></path></svg>';
            backBtn.onclick = () => {
                resetClientScopedState();
                state.currentPage = 'programs'; // вернёмся в список клиентов
                setupDynamicListeners();
                render();
            };
            showBack = true;
        }

    if (state.currentPage === 'profile') {
        backBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><title>Ios-arrow-ltr-24-filled SVG Icon</title><path fill="currentColor" d="M12.727 3.687a1 1 0 1 0-1.454-1.374l-8.5 9a1 1 0 0 0 0 1.374l8.5 9.001a1 1 0 1 0 1.454-1.373L4.875 12z"></path></svg>';
        backBtn.onclick = () => {
            state.profileCabinetEditing = false;
            state.currentPage = state.profileOriginPage || 'programs';
            state.profileOriginPage = null;
            render();
        };
        showBack = true;
    }

    if (state.currentPage === 'actionHistory') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => {
            state.currentPage = 'profile';
            render();
        };
        showBack = true;
    }

    if (state.currentPage === 'syncHistory') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => {
            state.currentPage = 'profile';
            render();
        };
        showBack = true;
    }

    if (state.currentPage === 'support') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = closeSupportPage;
        showBack = true;
    }

    if (state.currentPage === 'accountSecurity') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = closeAccountSecurityPage;
        showBack = true;
    }

    if (state.currentPage === 'reports' && state.reportsView === 'form') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => window.closeReportFormPage?.();
        showBack = true;
    }

    if (state.currentPage === 'reports' && state.reportsView === 'details') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => window.closeReportDetailsPage?.();
        showBack = true;
    }

    if (state.currentPage === 'reports' && state.reportsView === 'summary') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => window.closeReportsSummaryPage?.();
        showBack = true;
    }

    if (state.currentPage === 'programsInCycle') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => { state.currentPage = 'programs'; render(); };
        showBack = true;
    }

    if (state.currentPage === 'programDetails') {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = () => {
            const origin = state.programDetailsOrigin;
            state.programDetailsOrigin = null;
            if (origin === 'journal') {
                state.currentPage = 'journal';
            } else {
                state.currentPage = 'programsInCycle';
            }
            render();
        };
        showBack = true;

        // 🔥 Кнопка таймера для страницы деталей программы
    }


    if (state.currentPage === 'journal' && state.selectedJournalRecord) {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = closeSelectedJournalRecordDetails;
        showBack = true;
    }

    if (isSupplementsDetailSubpageActive()) {
        backBtn.innerHTML = TOPBAR_BACK_ARROW_MARKUP;
        backBtn.onclick = closeSupplementDayDetailsPage;
        showBack = true;
    }

    if (showBack) topBar.appendChild(backBtn);

    if (state.currentPage === 'syncHistory') {
        const barTitle = document.createElement('div');
        barTitle.className = 'top-bar-sync-history-title';
        barTitle.textContent = 'Синхронизация';
        topBar.appendChild(barTitle);
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'actionHistory') {
        const barTitle = document.createElement('div');
        barTitle.className = 'top-bar-action-history-title';
        barTitle.textContent = 'История';

        const actions = document.createElement('div');
        actions.className = 'action-history-topbar__actions';
        const createHistoryArrow = (className, label, svg, onClick, disabled) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `action-history-topbar__button ${className}`;
            button.setAttribute('aria-label', label);
            button.innerHTML = svg;
            button.disabled = disabled;
            button.addEventListener('click', onClick);
            return button;
        };
        const undo = createHistoryArrow(
            'action-history-topbar__undo',
            'Отменить последнее действие',
            '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7.825 13H15q1.25 0 2.125.875T18 16t-.875 2.125T15 19H8q-.425 0-.712-.288T7 18t.288-.712T8 17h7q.425 0 .713-.288T16 16t-.288-.712T15 15H7.825l1.6 1.6q.275.275.275.7t-.275.7t-.7.275t-.7-.275l-3.3-3.3q-.15-.15-.213-.325T4.45 14t.063-.375t.212-.325l3.3-3.3q.275-.275.7-.275t.7.275t.275.7t-.275.7z"/></svg>',
            () => void undoLatestAppAction(),
            !state.actionHistoryCanUndo || state.actionHistoryBusy
        );
        const redo = createHistoryArrow(
            'action-history-topbar__redo',
            'Вернуть отменённое действие',
            '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.175 13H9q-1.25 0-2.125.875T6 16t.875 2.125T9 19h7q.425 0 .713-.288T17 18t-.288-.712T16 17H9q-.425 0-.712-.288T8 16t.288-.712T9 15h7.175l-1.6 1.6q-.275.275-.275.7t.275.7t.7.275t.7-.275l3.3-3.3q.15-.15.213-.325T19.55 14t-.062-.375t-.213-.325l-3.3-3.3q-.275-.275-.7-.275t-.7.275t-.275.7t.275.7z"/></svg>',
            () => void redoLatestAppAction(),
            !state.actionHistoryCanRedo || state.actionHistoryBusy
        );
        actions.append(undo, redo);
        topBar.append(barTitle, actions);
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'reports' && state.reportsView === 'summary') {
        const barTitle = document.createElement('div');
        barTitle.className = 'reports-summary-topbar-title reports-details-topbar-title';
        barTitle.textContent = 'Сводный отчёт';
        topBar.appendChild(barTitle);

        const printBtn = document.createElement('button');
        printBtn.type = 'button';
        printBtn.className = 'reports-summary-print-topbar';
        printBtn.setAttribute('aria-label', 'Печатать PDF');
        printBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M6 22q-.825 0-1.412-.587T4 20v-4H2V9q0-1.275.875-2.137T5 6h14q1.275 0 2.138.863T22 9v7h-2v4q0 .825-.587 1.413T18 22zm12-4H6v2h12zM6 8q-.425 0-.712.288T5 9t.288.713T6 10t.713-.288T7 9t-.288-.712T6 8m12 6V8H6v6zM7 5V2h10v3z"/>
            </svg>
            <span>PDF</span>
        `;
        printBtn.onclick = () => window.printReportsSummaryPage?.();
        topBar.appendChild(printBtn);

        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'reports' && state.reportsView === 'details') {
        const selectedReport = (Array.isArray(state.reports) ? state.reports : [])
            .find((report) => String(report?.id || '') === String(state.selectedReportId || ''));

        const barTitle = document.createElement('div');
        barTitle.className = 'reports-details-topbar-title';
        barTitle.textContent = selectedReport?.date || 'Отчет';
        topBar.appendChild(barTitle);

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'reports-details-topbar-edit';
        editBtn.setAttribute('aria-label', 'Редактировать отчет');
        editBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M15.891 3.048a3.578 3.578 0 1 1 5.061 5.06l-.892.893L15 3.94zM13.94 5.001L3.94 15a3.1 3.1 0 0 0-.825 1.476L2.02 21.078a.75.75 0 0 0 .904.903l4.601-1.096a3.1 3.1 0 0 0 1.477-.825l1.151-1.151a6.5 6.5 0 0 1 7.754-7.755L19 10.06zm-.662 8.975a2 2 0 0 1-1.441 2.497l-.584.144a5.7 5.7 0 0 0 .006 1.807l.54.13a2 2 0 0 1 1.45 2.51l-.187.632c.44.386.94.699 1.485.922l.493-.52a2 2 0 0 1 2.899.001l.499.525a5.3 5.3 0 0 0 1.482-.913l-.198-.686a2 2 0 0 1 1.442-2.496l.583-.144a5.7 5.7 0 0 0-.006-1.808l-.54-.13a2 2 0 0 1-1.449-2.51l.186-.63a5.3 5.3 0 0 0-1.484-.923l-.493.519a2 2 0 0 1-2.9 0l-.498-.525c-.544.22-1.044.53-1.483.912zm3.222 5.025c-.8 0-1.45-.672-1.45-1.5c0-.829.65-1.5 1.45-1.5s1.45.671 1.45 1.5c0 .828-.65 1.5-1.45 1.5"/>
            </svg>
        `;
        editBtn.disabled = !selectedReport;
        editBtn.addEventListener('click', () => {
            window.editSelectedReportDetailsPage?.();
        });
        topBar.appendChild(editBtn);

        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'profile') {
        const center = document.createElement('div');
        center.className = 'top-profile-center';

        const historyBtn = document.createElement('button');
        historyBtn.type = 'button';
        historyBtn.className = 'top-profile-sync-history-btn';
        historyBtn.setAttribute('aria-label', 'Синхронизация');
        historyBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M12 3a9 9 0 1 1-8.49 6H1l3.25-3.25L7.5 9H5.58A7 7 0 1 0 12 5zm-1 4h2v4.59l3.2 3.2l-1.41 1.42L11 12.41z"/>
            </svg>
            <span>Синхронизация</span>
        `;
        historyBtn.onclick = () => {
            state.currentPage = 'syncHistory';
            render();
        };

        const actionHistoryBtn = document.createElement('button');
        actionHistoryBtn.type = 'button';
        actionHistoryBtn.className = 'top-profile-action-history-btn';
        actionHistoryBtn.setAttribute('aria-label', 'История действий');
        actionHistoryBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M5 3h14q.825 0 1.413.588T21 5v14q0 .825-.587 1.413T19 21H5q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3m2 5h10V6H7zm0 5h10v-2H7zm0 5h7v-2H7z"/>
            </svg>
            <span>История</span>
        `;
        actionHistoryBtn.onclick = () => {
            state.currentPage = 'actionHistory';
            render();
        };

        const profileActions = document.createElement('div');
        profileActions.className = 'top-profile-history-actions';
        profileActions.append(historyBtn, actionHistoryBtn);

        const barTitle = document.createElement('div');
        barTitle.className = 'top-bar-profile-title top-bar-program-title';
        barTitle.textContent = 'Личный кабинет';
        barTitle.style.opacity = '0';
        center.append(profileActions, barTitle);
        topBar.appendChild(center);

        const settingsBtn = document.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.className = 'top-profile-settings-btn';
        settingsBtn.setAttribute('aria-label', 'Настройки');
        settingsBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24"><title>Settings SVG Icon</title><path fill="currentColor" d="M19.43 12.98q.04-.32.04-.68t-.04-.68l2.11-1.65q.19-.15.24-.38t-.07-.44l-2-3.46q-.12-.22-.345-.31t-.455-.01l-2.49 1q-.55-.42-1.18-.69L14.86 3q-.04-.24-.22-.38T14.22 2h-4q-.24 0-.42.14T9.58 3L9.2 5.68q-.63.27-1.18.69l-2.49-1q-.23-.08-.455.01t-.345.31l-2 3.46q-.12.21-.07.44t.24.38l2.11 1.65q-.04.32-.04.68t.04.68L2.9 14.63q-.19.15-.24.38t.07.44l2 3.46q.12.22.345.31t.455.01l2.49-1q.55.42 1.18.69l.38 2.68q.04.24.22.38t.42.14h4q.24 0 .42-.14t.22-.38l.38-2.68q.63-.27 1.18-.69l2.49 1q.23.08.455-.01t.345-.31l2-3.46q.12-.21.07-.44t-.24-.38zM12.22 15.5q-1.45 0-2.475-1.025T8.72 12t1.025-2.475T12.22 8.5t2.475 1.025T15.72 12t-1.025 2.475T12.22 15.5"/></svg>
        `;
        settingsBtn.onclick = openProfileSettingsModal;
        topBar.appendChild(settingsBtn);

        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'support') {
        const barTitle = document.createElement('div');
        barTitle.className = 'top-bar-support-title';
        barTitle.textContent = 'Поддержка';
        topBar.appendChild(barTitle);
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'accountSecurity') {
        const barTitle = document.createElement('div');
        barTitle.className = 'top-bar-account-security-title top-bar-support-title';
        barTitle.textContent = 'Безопасность';
        topBar.appendChild(barTitle);
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    // ------- ГАМБУРГЕР (ВСЕГДА СПРАВА) -------
    if (state.currentPage === 'reports' && state.reportsView === 'form') {
        const barTitle = document.createElement('div');
        barTitle.className = 'reports-form-topbar-title reports-details-topbar-title';
        barTitle.textContent = state.reportFormDraft?.id ? 'Редактировать отчет' : 'Новый отчет';
        topBar.appendChild(barTitle);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'reports-form-save-top-btn';
        saveBtn.textContent = 'Сохранить';
        saveBtn.disabled = true;
        saveBtn.onclick = () => window.submitReportFormPage?.();
        topBar.appendChild(saveBtn);
        window.syncReportFormSaveButton?.(saveBtn);
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (state.currentPage === 'programDetails' || (state.currentPage === 'journal' && state.selectedJournalRecord)) {
        let titleText = '';
        if (state.currentPage === 'programDetails') {
            const selectedProgram = state.programs.find(p => p.id === state.selectedProgramIdForDetails);
            titleText = selectedProgram?.name || '';
        } else {
            const selectedRecord = state.journal.find(r => r.id === state.selectedJournalRecord);
            titleText = selectedRecord?.programName || '';
        }

        const barTitle = document.createElement('div');
        barTitle.className = 'top-bar-program-title';
        barTitle.textContent = titleText;
        topBar.appendChild(barTitle);
    }

    if (state.currentPage === 'journal' && state.selectedJournalRecord) {
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'top-menu-btn top-delete-btn';
        deleteBtn.textContent = 'Удалить';
        deleteBtn.onclick = deleteSelectedJournalRecordFromDetails;
        topBar.appendChild(deleteBtn);
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    if (isSupplementsDetailSubpageActive()) {
        root.prepend(topBar);
        setupFloatingTimer(topBar);
        return;
    }

    const burger = document.createElement('button');
    burger.className = 'top-menu-btn';
    burger.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 15 15"><title>Hamburger-menu SVG Icon</title><path fill="currentColor" fill-rule="evenodd" d="M1.5 3a.5.5 0 0 0 0 1h12a.5.5 0 0 0 0-1zM1 7.5a.5.5 0 0 1 .5-.5h12a.5.5 0 0 1 0 1h-12a.5.5 0 0 1-.5-.5m0 4a.5.5 0 0 1 .5-.5h12a.5.5 0 0 1 0 1h-12a.5.5 0 0 1-.5-.5" clip-rule="evenodd"></path></svg>';
    burger.onclick = openMenuModal;
    topBar.appendChild(burger);

    root.prepend(topBar);
    setupFloatingTimer(topBar);


}


// Открытие меню
// ✅ МЕНЮ ПРИ НАЖАТИИ НА ГАМБУРГЕР
function openProfileSettingsModal() {
    const old = document.querySelector('.profile-settings-overlay');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay profile-settings-overlay';

    const modal = document.createElement('div');
    modal.className = 'menu-modal profile-settings-modal';

    const securityBtn = document.createElement('button');
    securityBtn.type = 'button';
    securityBtn.className = 'menu-icon-btn profile-settings-action-btn';
    securityBtn.title = 'Смена пароля';
    securityBtn.setAttribute('aria-label', 'Смена пароля');
    attachPressedClassEffect(securityBtn, 'icon-tile-pressed');
    securityBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 24 24"><title>Key SVG Icon</title><path fill="currentColor" d="M7 14q-.825 0-1.412-.587T5 12t.588-1.412T7 10t1.413.588T9 12t-.587 1.413T7 14m0 4q-2.5 0-4.25-1.75T1 12t1.75-4.25T7 6q1.675 0 3.038.825T12.2 9H21l3 3l-4.5 4.5l-2-1.5l-2 1.5l-2.125-1.5H12.2q-.8 1.35-2.162 2.175T7 18m0-2q1.4 0 2.463-.85T10.875 13H14l1.45 1.025L17.5 12.5l1.775 1.375L21.15 12l-1-1H10.875q-.35-1.3-1.412-2.15T7 8q-1.65 0-2.825 1.175T3 12t1.175 2.825T7 16"/></svg>
    `;
    securityBtn.onclick = () => {
        overlay.remove();
        state.accountSecurityOriginPage = 'profile';
        state.currentPage = 'accountSecurity';
        render();
    };

    const supportBtn = document.createElement('button');
    supportBtn.type = 'button';
    supportBtn.className = 'menu-icon-btn profile-settings-action-btn';
    supportBtn.title = 'Написать в поддержку';
    supportBtn.setAttribute('aria-label', 'Написать в поддержку');
    attachPressedClassEffect(supportBtn, 'icon-tile-pressed');
    supportBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 24 24"><title>Mail SVG Icon</title><path fill="currentColor" d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h16q.825 0 1.413.588T22 6v12q0 .825-.587 1.413T20 20zm8-7l8-5V6l-8 5l-8-5v2z"/></svg>
    `;
    supportBtn.onclick = () => {
        overlay.remove();
        state.supportOriginPage = 'profile';
        state.currentPage = 'support';
        render();
    };

    modal.append(securityBtn, supportBtn);
    overlay.append(modal);
    document.body.append(overlay);

    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) overlay.remove();
    });
}

function openMenuModal() {
    // удаляем старую модалку если осталась
    const old = document.querySelector('.menu-overlay');
    if (old) old.remove();

    // затемнённый фон
    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay';

    // само модальное окно
    const modal = document.createElement('div');
    modal.className = 'menu-modal';

    // SVG кнопка смены режима
    const modeBtn = document.createElement('button');
    modeBtn.className = 'menu-icon-btn';
    attachPressedClassEffect(modeBtn, 'icon-tile-pressed');
    modeBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="37" height="37" viewBox="0 0 56 56"><title>Arrow-2-squarepath SVG Icon</title><path fill="currentColor" d="M40.131 7.904h-18.27c-1.28 0-2.02.65-1.997 1.795c.022 1.145.718 1.818 1.997 1.818h18.203c2.245 0 3.501 1.19 3.501 3.524v24.375l-3.366-3.59l-2.133-2.11c-.763-.741-1.84-.831-2.603-.068c-.763.763-.718 1.863.045 2.626l7.564 7.519c1.459 1.459 3.097 1.459 4.556 0l7.564-7.519c.785-.763.808-1.863.045-2.626c-.763-.763-1.818-.696-2.582.067l-2.154 2.11l-3.322 3.569V14.862c0-4.646-2.379-6.958-7.048-6.958m-24.24 41.32h18.27c1.28 0 2.02-.65 1.998-1.795c-.023-1.167-.719-1.818-1.998-1.818H15.936c-2.245 0-3.48-1.19-3.48-3.524V17.712l3.345 3.569l2.155 2.132c.763.74 1.818.83 2.604.045c.763-.74.718-1.84-.045-2.604l-7.564-7.541c-1.482-1.437-3.098-1.437-4.58 0L.809 20.854C.9 21.618 0 22.717.763 23.458c.763.786 1.84.696 2.604-.045l2.154-2.132l3.322-3.546v24.532c0 4.646 2.357 6.958 7.048 6.958"></path></svg>
    `;
    modeBtn.title = 'Сменить режим';
    modeBtn.onclick = () => {
        overlay.remove();
        state.currentMode = null;
        state.currentPage = 'modeSelect';
        render();
    };

    const profileBtn = document.createElement('button');
    profileBtn.className = 'menu-icon-btn';
    attachPressedClassEffect(profileBtn, 'icon-tile-pressed');
    profileBtn.title = 'Личный кабинет';
    profileBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><title>Person SVG Icon</title><path fill="currentColor" d="M12 12q-1.65 0-2.825-1.175T8 8t1.175-2.825T12 4t2.825 1.175T16 8t-1.175 2.825T12 12m-8 8v-1.8q0-.85.438-1.55T5.6 15.85q1.55-.775 3.15-1.163T12 14.5q1.65 0 3.25.388t3.15 1.162q.775.4 1.213 1.1T20 18.2V20zm2-2h12v-.8q0-.3-.137-.512t-.363-.288q-1.425-.725-2.787-1.112T12 16.5q-1.65 0-3.012.388T6.5 18.1q-.225.125-.363.3T6 18.8zm6-8.5q.825 0 1.413-.587T14 8t-.587-1.412T12 6t-1.412.588T10 8t.588 1.413T12 11.5m0 8"/></svg>
    `;
    profileBtn.onclick = () => {
        overlay.remove();
        state.profileCabinetEditing = false;
        state.profileOriginPage = state.currentPage;
        state.currentPage = 'profile';
        render();
    };

    // SVG кнопка выхода
    const logoutBtn = document.createElement('button');
    logoutBtn.className = 'menu-icon-btn';
    attachPressedClassEffect(logoutBtn, 'icon-tile-pressed');
    logoutBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="37" height="37" viewBox="0 0 16 16"><title>Box-arrow-left SVG Icon</title><g fill="currentColor" fill-rule="evenodd"><path d="M6 12.5a.5.5 0 0 0 .5.5h8a.5.5 0 0 0 .5-.5v-9a.5.5 0 0 0-.5-.5h-8a.5.5 0 0 0-.5.5v2a.5.5 0 0 1-1 0v-2A1.5 1.5 0 0 1 6.5 2h8A1.5 1.5 0 0 1 16 3.5v9a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 5 12.5v-2a.5.5 0 0 1 1 0z"></path><path d="M.146 8.354a.5.5 0 0 1 0-.708l3-3a.5.5 0 1 1 .708.708L1.707 7.5H10.5a.5.5 0 0 1 0 1H1.707l2.147 2.146a.5.5 0 0 1-.708.708z"></path></g></svg>
    `;
    logoutBtn.title = 'Выйти из аккаунта';
    logoutBtn.onclick = async () => {
        overlay.remove();
        await performExplicitSignOut('Вы вышли.'); return;
        showToast("Вы вышли.");
    };

    modal.append(modeBtn, profileBtn, logoutBtn);
    overlay.append(modal);
    document.body.append(overlay);

    // Закрытие по клику по фону (не по модалке)
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            overlay.remove();
        }
    });
}


// ============================================================
// 📦 Регистрация Service Worker и уведомления
// ============================================================
const isViteDevServer = Boolean(import.meta?.env?.DEV);
const DEV_SW_RESET_FLAG = 'trainingDiary:devSwReset:v1';

async function syncWebServiceWorkerRegistration() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (isCapacitorNativePlatform()) return;

  try {
    if (isViteDevServer || TD_E2E_MODE) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
      try {
        const cacheKeys = await window.caches?.keys?.();
        if (Array.isArray(cacheKeys) && cacheKeys.length) {
          await Promise.all(cacheKeys.map((key) => window.caches.delete(key)));
        }
      } catch (_) {}

      const hasController = Boolean(navigator.serviceWorker.controller);
      if (hasController && !window.sessionStorage?.getItem?.(DEV_SW_RESET_FLAG)) {
        try {
          window.sessionStorage?.setItem?.(DEV_SW_RESET_FLAG, '1');
        } catch (_) {}
        window.location.reload();
        return;
      }
      try {
        window.sessionStorage?.removeItem?.(DEV_SW_RESET_FLAG);
      } catch (_) {}
      console.log('Service Worker disabled in Vite dev mode');
      return;
    }
    await navigator.serviceWorker.register('./sw.js', { scope: './' });
    console.log('Service Worker registered');
    return;
    try {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then(() => console.log('✅ Service Worker зарегистрирован'))
        .catch((err) => console.error('Ошибка регистрации SW', err));
    } catch (err) {
      console.error('Ошибка регистрации SW', err);
    }
  } catch (err) {
    console.error('Service Worker registration failed', err);
  }
}

void syncWebServiceWorkerRegistration();

// =================================================================
// 🔄 ГЛАВНЫЙ РЕНДЕР: Определяет, что показать (ИСПРАВЛЕНО)
// =================================================================
let appViewportBindingsReady = false;
let keyboardBottomNavBindingsReady = false;
let lastKnownKeyboardInsetHeight = 0;
let lastKnownKeyboardViewportShift = 0;
let activeKeyboardShiftHost = null;
let activeKeyboardScrollHost = null;
let rootScrollLockFrameId = 0;
let rootScrollLockTimeoutId = 0;
let rootScrollLockBindingsReady = false;
let rootScrollLockObserver = null;
let lastKnownNativeStatusBarHeight = 0;
let authBootstrapRunId = 0;
let appChromeSyncRevision = 0;
let nativeStatusBarSyncChain = Promise.resolve();
let uiLayerCoordinatorReady = false;

function isSupplementsDetailSubpageActive() {
    return state.currentPage === 'supplements' && Boolean(state.supplementCalendarDetailDate);
}

function getCurrentAppViewPolicy() {
    return deriveAppViewPolicy(state, {
        authenticated: Boolean(userId),
        modeSelected: state.currentMode !== null,
        supplementsTableActive: isSupplementsTableViewActive()
    });
}

function shouldShowNativeStatusBarForCurrentView() {
    return getCurrentAppViewPolicy().nativeStatusBarVisible;
}

function shouldApplyStandaloneTopGapForCurrentView() {
    return getCurrentAppViewPolicy().standaloneTopGap;
}

function syncAppChromeClasses() {
    const docEl = document.documentElement;
    const bodyEl = document.body;
    const isNativePlatform = isCapacitorNativePlatform();
    const shouldShowNativeStatusBar = shouldShowNativeStatusBarForCurrentView();
    const shouldApplyStandaloneTopGap = shouldApplyStandaloneTopGapForCurrentView();

    docEl.classList.toggle('app-capacitor-native', isNativePlatform);
    docEl.classList.toggle('app-native-statusbar-visible', shouldShowNativeStatusBar);
    docEl.classList.toggle('app-native-statusbar-hidden', !shouldShowNativeStatusBar);
    docEl.classList.toggle('app-standalone-top-gap', shouldApplyStandaloneTopGap);

    if (bodyEl) {
        bodyEl.classList.toggle('app-capacitor-native', isNativePlatform);
        bodyEl.classList.toggle('app-native-statusbar-visible', shouldShowNativeStatusBar);
        bodyEl.classList.toggle('app-native-statusbar-hidden', !shouldShowNativeStatusBar);
        bodyEl.classList.toggle('app-standalone-top-gap', shouldApplyStandaloneTopGap);
    }
}

async function syncNativeStatusBarMetrics(StatusBar) {
    if (!StatusBar?.getInfo) return;

    try {
        const info = await StatusBar.getInfo();
        const nextHeight = Number(info?.height || 0);
        if (Number.isFinite(nextHeight) && nextHeight > 0) {
            lastKnownNativeStatusBarHeight = nextHeight;
        }
    } catch (err) {
        console.error('StatusBar.getInfo error:', err);
    }

    const cssHeight = Math.max(0, Math.round(lastKnownNativeStatusBarHeight || 0));
    document.documentElement.style.setProperty('--native-statusbar-height', `${cssHeight}px`);
}

async function applyNativeStatusBarPolicy(syncRevision) {
    try {
        const StatusBar = window.Capacitor?.Plugins?.StatusBar;
        if (!StatusBar || syncRevision !== appChromeSyncRevision) return;

        if (StatusBar.setOverlaysWebView) {
            await StatusBar.setOverlaysWebView({ overlay: true });
        }
        if (syncRevision !== appChromeSyncRevision) return;

        await syncNativeStatusBarMetrics(StatusBar);
        if (syncRevision !== appChromeSyncRevision) return;

        if (shouldShowNativeStatusBarForCurrentView()) {
            if (StatusBar.setStyle) {
                await StatusBar.setStyle({ style: 'LIGHT' });
            }
            if (syncRevision !== appChromeSyncRevision) return;
            await StatusBar.show({ animation: 'NONE' });
        } else {
            await StatusBar.hide({ animation: 'NONE' });
        }

        if (syncRevision === appChromeSyncRevision) {
            await syncNativeStatusBarMetrics(StatusBar);
        }
    } catch (err) {
        console.error('StatusBar error:', err);
    }
}

function syncAppChrome() {
    const syncRevision = ++appChromeSyncRevision;
    syncAppChromeClasses();

    if (!isCapacitorNativePlatform()) {
        if (!lastKnownNativeStatusBarHeight) {
            document.documentElement.style.setProperty('--native-statusbar-height', '0px');
        }
        return Promise.resolve();
    }

    const operation = nativeStatusBarSyncChain
        .catch(() => {})
        .then(() => applyNativeStatusBarPolicy(syncRevision));
    nativeStatusBarSyncChain = operation;
    return operation;
}

function initUiLayerCoordinator() {
    if (uiLayerCoordinatorReady || !document.body) return;
    uiLayerCoordinatorReady = true;
    let syncFrame = 0;

    const syncModalLayerState = () => {
        syncFrame = 0;
        const modalSelectors = [
            '.modal-overlay',
            '.modal-overlay-cicle',
            '.menu-overlay',
            '.media-fullscreen-overlay',
            '.app-media-picker-overlay',
            '.copy-meal-sheet-overlay',
            '.meal-sort-sheet-overlay',
            '.meal-calendar-overlay',
            '.exclusive-session-overlay'
        ].join(',');
        const hasVisibleModal = Array.from(document.querySelectorAll(modalSelectors))
            .some((element) => (
                element.isConnected
                && !element.hidden
                && window.getComputedStyle(element).display !== 'none'
            ));
        document.body.classList.toggle('app-modal-layer-open', hasVisibleModal);
        window.__TD_SET_SCROLL_LOCK__?.('modal', hasVisibleModal);
    };

    const scheduleSync = () => {
        if (syncFrame) return;
        syncFrame = requestAnimationFrame(syncModalLayerState);
    };

    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'hidden', 'style']
    });
    scheduleSync();
}

initUiLayerCoordinator();

let appChromeSyncQueued = false;

export function requestAppChromeSync() {
    if (appChromeSyncQueued) return;
    appChromeSyncQueued = true;

    requestAnimationFrame(() => {
        appChromeSyncQueued = false;
        void syncAppChrome();
        syncTopBarSyncStatusIndicator();
    });
}

function syncAppViewportHeightVar() {
    const layoutHeight = Math.round(
        window.innerHeight ||
        document.documentElement.clientHeight ||
        0
    );
    const visualHeight = Math.round(window.visualViewport?.height || 0);
    const viewportHeight = Math.max(layoutHeight, visualHeight);

    if (!viewportHeight) return;
    document.documentElement.style.setProperty('--app-height', `${viewportHeight}px`);
}

export function requestAppViewportHeightSync() {
    const sync = () => {
        syncAppViewportHeightVar();
        syncBottomNavClearanceVar();
    };

    sync();
    requestAnimationFrame(sync);
    window.setTimeout(sync, 120);
    window.setTimeout(sync, 360);
}

function handleAppMediaPickerReturned() {
    const syncAfterNativePicker = () => {
        requestAppChromeSync();
        requestAppViewportHeightSync();
        scheduleRootScrollLockState();
    };

    syncAfterNativePicker();
    requestAnimationFrame(syncAfterNativePicker);
    window.setTimeout(syncAfterNativePicker, 80);
    window.setTimeout(syncAfterNativePicker, 240);
    window.setTimeout(syncAfterNativePicker, 520);
}

window.addEventListener('app-media-picker-returned', handleAppMediaPickerReturned);

function readCssPxVar(name, fallback = 0) {
    try {
        const raw = getComputedStyle(document.documentElement).getPropertyValue(name);
        const parsed = Number.parseFloat(String(raw || '').trim());
        return Number.isFinite(parsed) ? parsed : fallback;
    } catch (error) {
        return fallback;
    }
}

function syncBottomNavClearanceVar() {
    const nav = document.querySelector('.navigation');
    if (!nav) return;

    const navStyles = window.getComputedStyle?.(nav);
    if (navStyles?.display === 'none' || navStyles?.visibility === 'hidden') return;

    const navRect = nav.getBoundingClientRect();
    const viewportHeight = Math.round(
        window.innerHeight ||
        document.documentElement.clientHeight ||
        0
    );
    const safeBottom = readCssPxVar('--safe-bottom', 0);
    const extraPadding = 16; // небольшой зазор для контента над меню
    const occupiedFromBottom = Number.isFinite(navRect.top)
        ? Math.max(0, viewportHeight - navRect.top)
        : 0;
    const effectiveNavBlock = Math.max(navRect.height || 0, occupiedFromBottom);
    const clearance = Math.max(0, Math.round(effectiveNavBlock + safeBottom + extraPadding));
    if (!clearance) return;
    document.documentElement.style.setProperty('--bottom-nav-occupied', `${Math.max(0, Math.round(effectiveNavBlock))}px`);
    document.documentElement.style.setProperty('--bottom-nav-gap', '10px');
    document.documentElement.style.setProperty('--bottom-nav-clearance', `${clearance}px`);
}

function ensureAppViewportHeightBinding() {
    if (appViewportBindingsReady) return;

    const resyncAppViewportHeight = () => {
        syncAppViewportHeightVar();
        syncBottomNavClearanceVar();
    };
    resyncAppViewportHeight();

    window.addEventListener('resize', resyncAppViewportHeight);
    window.addEventListener('orientationchange', resyncAppViewportHeight);
    window.visualViewport?.addEventListener('resize', resyncAppViewportHeight);
    window.visualViewport?.addEventListener('scroll', resyncAppViewportHeight);

    appViewportBindingsReady = true;
}

function isCapacitorIosPlatform() {
    const platform = String(window.Capacitor?.getPlatform?.() || '').toLowerCase();
    if (platform) return platform === 'ios';
    return isCapacitorNativePlatform() && /iPhone|iPad|iPod/i.test(window.navigator?.userAgent || '');
}

const KEYBOARD_MODAL_HOST_SELECTOR = [
    '.modal-set',
    '.modal-content',
    '.modal-cicle',
    '.modal-edit',
    '.supplement-edit-modal',
    '.supplement-delete-modal'
].join(', ');

const KEYBOARD_SHIFT_HOST_SELECTOR = [
    KEYBOARD_MODAL_HOST_SELECTOR,
    '.create-food-form-scroll-host--keyboard-padding-only',
    // Report creation uses the same keyboard-safe form contract as food forms,
    // but its top bar lives outside the form scroll container.
    '.reports-form-page',
    '.meal-overlay-subpage',
    '.meal-overlay-layer',
    '.modal-overlay-remove-edit',
    '.modal-overlay-edit',
    '.modal-overlay-exercise',
    '.modal-overlay-cicle',
    '.modal-overlay',
    '#auth-screen',
    '#mode-select-screen',
    '.container'
].join(', ');

const KEYBOARD_VIEWPORT_TARGET_SELECTOR = [
    '.modal-set-row',
    '.create-food-row',
].join(', ');

function clearKeyboardShiftHost(host) {
    if (!host) return;
    try {
        host.classList.remove('keyboard-viewport-shift-host');
        host.style.removeProperty('--keyboard-local-shift');
    } catch (_) {}
}

function resolveKeyboardShiftHost(node) {
    return node?.closest?.(KEYBOARD_SHIFT_HOST_SELECTOR) || null;
}

function resolveKeyboardViewportTarget(node) {
    return node?.closest?.(KEYBOARD_VIEWPORT_TARGET_SELECTOR) || node || null;
}

function shouldUseKeyboardPaddingOnlyHost(host) {
    return Boolean(
        host?.classList?.contains('create-food-form-page--keyboard-padding-only')
        || host?.classList?.contains('create-food-form-scroll-host--keyboard-padding-only')
    );
}

function isKeyboardModalHost(host) {
    return Boolean(host?.matches?.(KEYBOARD_MODAL_HOST_SELECTOR));
}

function isKeyboardDockedModalHost(host) {
    return Boolean(host?.classList?.contains('keyboard-docked-modal-host'));
}

function clearKeyboardScrollHost(host) {
    if (!host) return;
    try {
        host.classList.remove('keyboard-scroll-space-host');
        host.style.removeProperty('--keyboard-extra-scroll-space');
        host.style.removeProperty('--keyboard-scroll-space-base');
    } catch (_) {}
}

function setKeyboardScrollHost(host, extraScrollSpacePx = 0) {
    const nextExtra = Math.max(0, Math.round(Number(extraScrollSpacePx) || 0));

    if (activeKeyboardScrollHost && activeKeyboardScrollHost !== host) {
        clearKeyboardScrollHost(activeKeyboardScrollHost);
    }

    if (host && nextExtra > 0) {
        const storedBasePadding = Number.parseFloat(host.style.getPropertyValue('--keyboard-scroll-space-base') || '');
        const storedExtraPadding = Number.parseFloat(host.style.getPropertyValue('--keyboard-extra-scroll-space') || '');
        const computedPaddingBottom = Number.parseFloat(window.getComputedStyle?.(host)?.paddingBottom || '0') || 0;
        const basePadding = Math.max(
            0,
            Math.round(
                Number.isFinite(storedBasePadding)
                    ? storedBasePadding
                    : computedPaddingBottom - (Number.isFinite(storedExtraPadding) ? storedExtraPadding : 0)
            )
        );

        try {
            host.classList.add('keyboard-scroll-space-host');
            host.style.setProperty('--keyboard-extra-scroll-space', `${nextExtra}px`);
            host.style.setProperty('--keyboard-scroll-space-base', `${basePadding}px`);
        } catch (_) {}

        activeKeyboardScrollHost = host;
        return;
    }

    clearKeyboardScrollHost(activeKeyboardScrollHost);
    if (host && host !== activeKeyboardScrollHost) {
        clearKeyboardScrollHost(host);
    }
    activeKeyboardScrollHost = null;
}

function resolveKeyboardScrollHost(node, shiftHost = null) {
    if (shouldUseKeyboardPaddingOnlyHost(shiftHost)) {
        return shiftHost;
    }

    if (isKeyboardModalHost(shiftHost)) {
        return shiftHost;
    }

    let current = node?.parentElement || null;

    while (current && current !== document.body) {
        const styles = window.getComputedStyle?.(current);
        const overflowY = String(styles?.overflowY || '').toLowerCase();
        const canScroll =
            (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
            current.scrollHeight > current.clientHeight + 1;

        if (canScroll) return current;
        current = current.parentElement;
    }

    if (shiftHost?.matches?.('.container')) {
        return document.getElementById('root') || document.scrollingElement || document.documentElement;
    }

    return null;
}

function getKeyboardScrollHostContentBottom(scrollHost) {
    if (!scrollHost) return 0;

    const hostRect = scrollHost.getBoundingClientRect?.();
    const top = Number.isFinite(hostRect?.top) ? hostRect.top : 0;
    const scrollTop = Math.max(0, Number(scrollHost.scrollTop || 0));
    const scrollHeight = Math.max(0, Number(scrollHost.scrollHeight || 0));
    return top + scrollHeight - scrollTop;
}

function setKeyboardViewportShift(host, offsetPx, overlayHeightPx = lastKnownKeyboardInsetHeight) {
    const nextOffset = Math.max(0, Math.round(Number(offsetPx) || 0));
    const nextOverlayHeight = Math.max(0, Math.round(Number(overlayHeightPx) || 0));

    lastKnownKeyboardInsetHeight = nextOverlayHeight;

    if (activeKeyboardShiftHost && activeKeyboardShiftHost !== host) {
        clearKeyboardShiftHost(activeKeyboardShiftHost);
    }

    if (host && nextOffset > 0) {
        try {
            host.classList.add('keyboard-viewport-shift-host');
            host.style.setProperty('--keyboard-local-shift', `${nextOffset}px`);
        } catch (_) {}
        activeKeyboardShiftHost = host;
        lastKnownKeyboardViewportShift = nextOffset;
    } else {
        clearKeyboardShiftHost(activeKeyboardShiftHost);
        if (host && host !== activeKeyboardShiftHost) {
            clearKeyboardShiftHost(host);
        }
        activeKeyboardShiftHost = null;
        lastKnownKeyboardViewportShift = 0;
    }

    document.documentElement.style.setProperty('--keyboard-offset', `${nextOffset}px`);
    document.documentElement.style.setProperty('--keyboard-height', `${nextOverlayHeight}px`);
    document.body?.classList.toggle('app-keyboard-shift-active', nextOffset > 0);
}

function dispatchAppKeyboardViewportChange(visible, keyboardHeight = lastKnownKeyboardInsetHeight) {
    try {
        window.dispatchEvent(new CustomEvent('app-keyboardviewportchange', {
            detail: {
                visible: Boolean(visible),
                keyboardHeight: Math.max(0, Math.round(Number(keyboardHeight) || 0))
            }
        }));
    } catch (_) {}
}

function ensureNativeKeyboardBottomNavBinding() {
    if (keyboardBottomNavBindingsReady) return;
    keyboardBottomNavBindingsReady = true;

    if (!isCapacitorNativePlatform()) return;

    const Keyboard = window.Capacitor?.Plugins?.Keyboard;
    if (!Keyboard?.addListener) return;
    const useManualViewportShift = isCapacitorIosPlatform();
    let keyboardViewportSyncFrameId = 0;
    let keyboardHideFallbackTimer = 0;

    const clearKeyboardHideFallbackTimer = () => {
        if (!keyboardHideFallbackTimer) return;
        window.clearTimeout(keyboardHideFallbackTimer);
        keyboardHideFallbackTimer = 0;
    };

    const setKeyboardVisible = (visible, keyboardHeight = 0) => {
        if (visible) {
            clearKeyboardHideFallbackTimer();
        }
        document.body?.classList.toggle('app-keyboard-visible', Boolean(visible));
        if (useManualViewportShift && visible) {
            const nextKeyboardHeight = Math.max(0, Math.round(Number(keyboardHeight) || 0));
            lastKnownKeyboardInsetHeight = nextKeyboardHeight;
            document.documentElement.style.setProperty('--keyboard-height', `${nextKeyboardHeight}px`);
            dispatchAppKeyboardViewportChange(true, nextKeyboardHeight);
            return;
        }

        if (!visible || lastKnownKeyboardViewportShift || activeKeyboardShiftHost) {
            setKeyboardViewportShift(null, 0, 0);
        }
        if (!visible || activeKeyboardScrollHost) {
            setKeyboardScrollHost(null, 0);
        }
        dispatchAppKeyboardViewportChange(Boolean(visible), visible ? keyboardHeight : 0);
    };

    const scheduleKeyboardHideFallback = () => {
        clearKeyboardHideFallbackTimer();
        keyboardHideFallbackTimer = window.setTimeout(() => {
            keyboardHideFallbackTimer = 0;
            if (getFocusedKeyboardControl()) return;
            setKeyboardVisible(false, 0);
        }, 180);
    };

    const getFocusedKeyboardControl = () => {
        const active = document.activeElement;
        if (!active || active === document.body || active === document.documentElement) return null;
        if (!active.matches?.('input:not([type="hidden"]), textarea, select, [contenteditable="true"]')) return null;
        return active;
    };

    const requestFocusedKeyboardControlViewportSync = (keyboardHeight = lastKnownKeyboardInsetHeight) => {
        if (keyboardViewportSyncFrameId) {
            cancelAnimationFrame(keyboardViewportSyncFrameId);
        }
        keyboardViewportSyncFrameId = requestAnimationFrame(() => {
            keyboardViewportSyncFrameId = 0;
            syncFocusedKeyboardControlViewport(keyboardHeight);
        });
    };

    const syncFocusedKeyboardControlViewport = (keyboardHeight = lastKnownKeyboardInsetHeight) => {
        const active = getFocusedKeyboardControl();
        if (!active || !useManualViewportShift) return;

        const target = resolveKeyboardViewportTarget(active);
        const host = resolveKeyboardShiftHost(active);
        const scrollHost = resolveKeyboardScrollHost(active, host);
        const usePaddingOnlyHost = shouldUseKeyboardPaddingOnlyHost(host);
        const useModalHost = isKeyboardModalHost(host);
        const useDockedModalHost = isKeyboardDockedModalHost(host);
        if (!target || !host) {
            setKeyboardViewportShift(null, 0, keyboardHeight);
            setKeyboardScrollHost(null, 0);
            return;
        }

        const rect = target.getBoundingClientRect();
        const currentShift = host === activeKeyboardShiftHost ? Math.max(0, lastKnownKeyboardViewportShift || 0) : 0;
        const baseBottom = rect.bottom + currentShift;
        const viewportHeight = Math.round(
            window.innerHeight ||
            document.documentElement.clientHeight ||
            0
        );
        const safeKeyboardHeight = Math.max(0, Math.round(Number(keyboardHeight) || 0));

        if (!viewportHeight || !safeKeyboardHeight) {
            setKeyboardViewportShift(host, 0, safeKeyboardHeight);
            setKeyboardScrollHost(null, 0);
            return;
        }

        const keyboardClearance = 14;
        const visibleBottom = Math.max(0, viewportHeight - safeKeyboardHeight - keyboardClearance);

        if (usePaddingOnlyHost) {
            const paddingHost = scrollHost || host;
            const overlap = Math.max(0, Math.round(rect.bottom - visibleBottom));

            setKeyboardViewportShift(null, 0, safeKeyboardHeight);
            setKeyboardScrollHost(paddingHost, safeKeyboardHeight);

            if (paddingHost && overlap > 0) {
                const currentScrollTop = Math.max(0, Number(paddingHost.scrollTop || 0));
                const maxScrollTop = Math.max(
                    0,
                    Number((paddingHost.scrollHeight || 0) - (paddingHost.clientHeight || 0))
                );
                const nextScrollTop = Math.min(maxScrollTop, currentScrollTop + overlap);
                if (Math.abs(nextScrollTop - currentScrollTop) > 1) {
                    paddingHost.scrollTop = nextScrollTop;
                }
            }
            return;
        }

        if (useModalHost) {
            const hostRect = host.getBoundingClientRect();
            const hostBaseBottom = Math.max(
                0,
                (Number.isFinite(hostRect?.bottom) ? hostRect.bottom : 0) + currentShift
            );
            const desiredShift = Math.max(0, Math.max(baseBottom, hostBaseBottom) - visibleBottom);
            const nextShift = Math.min(safeKeyboardHeight, Math.round(desiredShift));

            if (useDockedModalHost) {
                setKeyboardScrollHost(null, 0);
                if (host === activeKeyboardShiftHost && Math.abs(nextShift - currentShift) < 4) {
                    return;
                }
                setKeyboardViewportShift(host, nextShift, safeKeyboardHeight);
                return;
            }

            const modalScrollHost = scrollHost || host;
            const contentBottom = getKeyboardScrollHostContentBottom(modalScrollHost);
            const projectedContentBottom = Math.max(0, contentBottom - nextShift);
            const contentHiddenByKeyboard = Math.max(0, projectedContentBottom - visibleBottom);
            const shouldExposeExtraScroll = contentHiddenByKeyboard > 24;

            setKeyboardScrollHost(
                modalScrollHost,
                shouldExposeExtraScroll ? safeKeyboardHeight + keyboardClearance : 0
            );
            if (host === activeKeyboardShiftHost && Math.abs(nextShift - currentShift) < 4) {
                return;
            }
            setKeyboardViewportShift(host, nextShift, safeKeyboardHeight);

            const projectedTargetBottom = Math.max(0, rect.bottom - nextShift);
            const overlap = Math.max(0, Math.round(projectedTargetBottom - visibleBottom));

            if (modalScrollHost && shouldExposeExtraScroll && overlap > 0) {
                const currentScrollTop = Math.max(0, Number(modalScrollHost.scrollTop || 0));
                const maxScrollTop = Math.max(
                    0,
                    Number((modalScrollHost.scrollHeight || 0) - (modalScrollHost.clientHeight || 0))
                );
                const nextScrollTop = Math.min(maxScrollTop, currentScrollTop + overlap);
                if (Math.abs(nextScrollTop - currentScrollTop) > 1) {
                    modalScrollHost.scrollTop = nextScrollTop;
                }
            }
            return;
        }

        const desiredShift = Math.max(0, baseBottom - visibleBottom);
        const nextShift = Math.min(safeKeyboardHeight, Math.round(desiredShift));

        const contentBottom = getKeyboardScrollHostContentBottom(scrollHost);
        const scrollHostContainsShiftHost = Boolean(
            scrollHost &&
            host &&
            (scrollHost === host || scrollHost.contains?.(host))
        );
        const projectedContentBottom = Math.max(
            0,
            contentBottom - (scrollHostContainsShiftHost ? nextShift : 0)
        );
        const contentHiddenByKeyboard = Math.max(0, projectedContentBottom - visibleBottom);
        const shouldExposeExtraScroll = contentHiddenByKeyboard > 24;

        setKeyboardScrollHost(
            scrollHost,
            shouldExposeExtraScroll ? safeKeyboardHeight + keyboardClearance : 0
        );
        if (host === activeKeyboardShiftHost && Math.abs(nextShift - currentShift) < 4) {
            return;
        }
        setKeyboardViewportShift(host, nextShift, safeKeyboardHeight);
    };

    const scheduleFocusedKeyboardControlViewportSync = (...delays) => {
        delays.forEach((delay) => {
            window.setTimeout(() => {
                requestFocusedKeyboardControlViewportSync();
            }, Math.max(0, Number(delay) || 0));
        });
    };

    const bindKeyboardEvent = (eventName, handler) => {
        try {
            const result = Keyboard.addListener(eventName, handler);
            result?.catch?.(() => {});
        } catch (_) {}
    };

    if (useManualViewportShift && Keyboard.setResizeMode) {
        Promise.resolve(Keyboard.setResizeMode({ mode: 'none' })).catch(() => {});
    }

    const handleKeyboardShow = (info = {}) => {
        const keyboardHeight = Math.max(0, Math.round(Number(info?.keyboardHeight) || 0));
        const active = getFocusedKeyboardControl();
        const activeHost = resolveKeyboardShiftHost(active);
        const useDockedModalHost = isKeyboardDockedModalHost(activeHost);
        setKeyboardVisible(true, keyboardHeight);
        requestFocusedKeyboardControlViewportSync(keyboardHeight);
        if (!useDockedModalHost) {
            scheduleFocusedKeyboardControlViewportSync(120, 260);
        }
    };

    bindKeyboardEvent('keyboardWillShow', handleKeyboardShow);
    bindKeyboardEvent('keyboardDidShow', handleKeyboardShow);
    bindKeyboardEvent('keyboardWillHide', () => {
        clearKeyboardDockedCaretRefresh();
        setKeyboardVisible(false, 0);
    });
    bindKeyboardEvent('keyboardDidHide', () => {
        clearKeyboardDockedCaretRefresh();
        setKeyboardVisible(false, 0);
    });

    document.addEventListener('focusin', (event) => {
        if (!event.target?.matches?.('input:not([type="hidden"]), textarea, select, [contenteditable="true"]')) return;
        clearKeyboardHideFallbackTimer();
        const host = resolveKeyboardShiftHost(event.target);
        const useDockedModalHost = isKeyboardDockedModalHost(host);
        if (document.body?.classList.contains('app-keyboard-visible')) {
            requestFocusedKeyboardControlViewportSync();
            if (!useDockedModalHost) {
                scheduleFocusedKeyboardControlViewportSync(120);
            }
            return;
        }
        if (useDockedModalHost) return;
        scheduleFocusedKeyboardControlViewportSync(40, 180);
    });
    document.addEventListener('focusout', (event) => {
        if (!event.target?.matches?.('input:not([type="hidden"]), textarea, select, [contenteditable="true"]')) return;
        scheduleKeyboardHideFallback();
    });

    window.addEventListener('resize', () => {
        if (!useManualViewportShift || !document.body?.classList.contains('app-keyboard-visible')) return;
        requestFocusedKeyboardControlViewportSync();
    });
    window.addEventListener('pagehide', () => {
        clearKeyboardHideFallbackTimer();
        setKeyboardVisible(false, 0);
    });
}

function syncRootScrollLockState() {
    const root = document.getElementById('root');
    if (!root) return;

    const hasScrollableOverflow = root.scrollHeight > root.clientHeight + 1;
    root.classList.remove('root-no-scroll');

    if (!hasScrollableOverflow) {
        window.scrollTo(0, 0);
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
    }
}

function scheduleRootScrollLockState() {
    if (rootScrollLockFrameId) {
        cancelAnimationFrame(rootScrollLockFrameId);
    }
    if (rootScrollLockTimeoutId) {
        clearTimeout(rootScrollLockTimeoutId);
    }

    rootScrollLockFrameId = requestAnimationFrame(() => {
        rootScrollLockFrameId = requestAnimationFrame(() => {
            rootScrollLockFrameId = 0;
            syncRootScrollLockState();
        });
    });

    rootScrollLockTimeoutId = window.setTimeout(() => {
        rootScrollLockTimeoutId = 0;
        syncRootScrollLockState();
    }, 120);
}

function ensureRootScrollLockBinding() {
    const root = document.getElementById('root');
    if (!root) return;

    if (!rootScrollLockBindingsReady) {
        const resyncRootScrollLock = () => scheduleRootScrollLockState();
        window.addEventListener('resize', resyncRootScrollLock);
        window.addEventListener('orientationchange', resyncRootScrollLock);
        window.addEventListener('load', resyncRootScrollLock);
        rootScrollLockBindingsReady = true;
    }

    if (!rootScrollLockObserver) {
        rootScrollLockObserver = new MutationObserver(() => {
            scheduleRootScrollLockState();
        });
        rootScrollLockObserver.observe(root, {
            childList: true,
            subtree: true,
            characterData: true
        });
    }
}

function hasActiveScrollLockGesture() {
    const hasLiveTrainingReorder = [
        __activeProgramReorder,
        __activeExerciseReorder,
        __activeSetReorder
    ].some((active) => Boolean(
        active?.ghostEl?.isConnected
        && active?.placeholderEl?.isConnected
        && active?.itemEl?.isConnected
        && active?.parentEl?.isConnected
    ));

    return hasLiveTrainingReorder || Boolean(document.querySelector(
        '.meal-reorder-ghost, .supplement-column-drag-chip, '
        + '.supplement-column-drag-dose-overlay, .report-photo-reorder-ghost'
    ));
}

function clearStaleAppScrollLocks(options = {}) {
    if (options.force === true) {
        cancelTransientGestures(options.reason || 'app-lifecycle');
    }

    const hasLiveTrainingReorder = [
        __activeProgramReorder,
        __activeExerciseReorder,
        __activeSetReorder
    ].some((active) => Boolean(
        active?.ghostEl?.isConnected
        && active?.placeholderEl?.isConnected
        && active?.itemEl?.isConnected
        && active?.parentEl?.isConnected
    ));

    if (!hasLiveTrainingReorder) {
        if (__activeProgramReorder || __activeExerciseReorder || __activeSetReorder) {
            cancelActiveTrainingReorders();
        }
        document.querySelectorAll(
            '.program-reorder-ghost, .exercise-reorder-ghost, .set-reorder-ghost, '
            + '.program-reorder-placeholder, .exercise-reorder-placeholder, .set-reorder-placeholder'
        ).forEach((element) => element.remove());
        document.documentElement.classList.remove('program-reorder-lock', 'exercise-reorder-lock');
        document.body.classList.remove('program-reorder-lock', 'exercise-reorder-lock');
    }

    if (options.force !== true && hasActiveScrollLockGesture()) return;

    document.querySelectorAll(
        '.meal-reorder-ghost, .meal-reorder-placeholder, '
        + '.supplement-column-drag-chip, .supplement-column-drag-dose-overlay, '
        + '.report-photo-reorder-ghost, .report-photo-reorder-placeholder'
    ).forEach((element) => element.remove());

    const root = document.getElementById('root');
    root?.classList.remove('root-no-scroll', 'meal-calendar-root-locked');

    const lockClasses = [
        'program-reorder-lock',
        'exercise-reorder-lock',
        'meal-reorder-lock',
        'supplement-column-drag-lock',
        'report-photo-reorder-lock'
    ];
    document.documentElement.classList.remove(...lockClasses);
    document.body.classList.remove(...lockClasses);
}

let initialBootstrapSettled = false;
let bootstrapFallbackShown = false;

function hideInitialLoadingScreen() {
    initialBootstrapSettled = true;
    markStartup('loader-hide-called');
    const loading = document.getElementById('loading-screen');
    if (loading) {
        loading.classList.add('hide');
    }
    finishStartupPerf('loader-hide');
}

function showBootstrapFallbackScreen(user) {
    bootstrapFallbackShown = true;

    try {
        if (user) {
            userId = user.uid;
            state.currentMode = null;
            state.currentPage = 'modeSelect';
            toggleAppVisibility(true);
        } else {
            userId = null;
            clearDurableMutationQueueSession();
            state.currentMode = null;
            state.selectedClientId = null;
            state.currentPage = 'auth';
            state.userProfile = null;
            toggleAppVisibility(false);
        }

        render();
    } catch (fallbackError) {
        console.error('[bootstrap] fallback render failed:', fallbackError);
    } finally {
        hideInitialLoadingScreen();
    }
}

function recoverFromBootstrapError(label, detail, user = auth?.currentUser ?? null) {
    if (initialBootstrapSettled || bootstrapFallbackShown) {
        hideInitialLoadingScreen();
        return;
    }

    console.error(`[bootstrap] ${label} failed:`, detail);
    showBootstrapFallbackScreen(user);
}

function runBootstrapStep(label, fn) {
    try {
        return fn();
    } catch (error) {
        recoverFromBootstrapError(label, error);
        return null;
    }
}

window.addEventListener('error', (event) => {
    recoverFromBootstrapError('window.error', event?.error || event?.message || event);
});

window.addEventListener('unhandledrejection', (event) => {
    recoverFromBootstrapError('window.unhandledrejection', event?.reason || event);
});

runBootstrapStep('ensureAppViewportHeightBinding', ensureAppViewportHeightBinding);
runBootstrapStep('ensureNativeKeyboardBottomNavBinding', ensureNativeKeyboardBottomNavBinding);
runBootstrapStep('scheduleLocalBuildTrialCountdownTick', scheduleLocalBuildTrialCountdownTick);
syncStatusUnsubscribe = subscribeSyncStatus(() => {
    applyAppConnectivityState();
    const syncSnapshot = getAppSyncStatus();
    if (
        getAppNetworkStatus().online !== false
        && !syncSnapshot.hasPendingWrites
        && isSessionWriteSyncAllowed(getCurrentAuthUid())
    ) {
        void schedulePendingMediaUploadFlush();
    }
});
sessionWriteGateUnsubscribe = subscribeSessionWriteGate(() => {
    syncExclusiveSessionWriteGuard();
    scheduleAppSyncDiagnosticsRefresh();
});
durableMutationQueueUnsubscribe = subscribeDurableMutationQueue(() => {
    scheduleAppSyncDiagnosticsRefresh();
    if (
        getAppNetworkStatus().online !== false
        && isSessionWriteSyncAllowed(getCurrentAuthUid())
    ) {
        void schedulePendingMediaUploadFlush({ force: true });
    }
});
pendingMediaQueueUnsubscribe = subscribePendingMediaQueue(({ record } = {}) => {
    scheduleAppSyncDiagnosticsRefresh();
    void armPendingMediaRetryWake();
    const pendingUrl = String(record?.pendingUrl || '').trim();
    if (pendingUrl) {
        schedulePendingMediaRetryUiRefresh(pendingUrl);
    }
});
networkStatusUnsubscribe = subscribeNetworkStatus(() => {
    applyAppConnectivityState();
    const snapshot = getAppNetworkStatus();
    const isOnline = snapshot.online !== false;
    if (isOnline && !exclusiveSessionWasOnline) {
        maybeValidateExclusiveSessionAfterReconnect();
        maybePreloadSelectedCycleAfterReconnect();
    } else if (!isOnline && exclusiveSessionWasOnline && auth.currentUser?.uid) {
        markSessionWriteGateOffline({
            ownerUid: auth.currentUser.uid,
            deviceId: getOrCreateExclusiveSessionDeviceId()
        });
        syncExclusiveSessionWriteGuard();
        void pauseFirestoreNetworkForSessionCheck();
    }
    exclusiveSessionWasOnline = isOnline;
    if (isOnline && isSessionWriteSyncAllowed(getCurrentAuthUid())) {
        void schedulePendingMediaUploadFlush({ force: true });
    }
});
void Promise.resolve()
    .then(() => initNetworkMonitoring())
    .then((cleanup) => {
        if (typeof cleanup === 'function') {
            networkMonitoringCleanup = cleanup;
        }
        applyAppConnectivityState();
    })
    .catch((error) => {
        console.warn('[network] init failed:', error);
        applyAppConnectivityState();
    });
applyAppConnectivityState();

export function render() {
    cancelActiveTrainingReorders();
    if (state.currentPage !== 'actionHistory') {
        actionHistoryPageModule?.teardownActionHistoryPage?.();
    }

    if ((state.currentPage === 'meal' || state.currentPage === 'mealsReport') && !mealPageModule) {
        deferFullRenderUntilPageModuleReady(state.currentPage, loadMealPageModule);
        return;
    }
    if (
        (state.currentPage === 'supplements' || state.currentPage === 'cycleReport')
        && !supplementPageModule
    ) {
        deferFullRenderUntilPageModuleReady(state.currentPage, loadSupplementPageModule);
        return;
    }
    if (state.currentPage === 'reports' && !reportsPageModule) {
        deferFullRenderUntilPageModuleReady(state.currentPage, loadReportsPageModule);
        return;
    }

    if (state.currentPage === 'programDetails' && !isProgramDetailsMediaPreserveRender) {
        renderProgramDetailsPreservingMedia();
        return;
    }

    const root = document.getElementById('root');
    const reportsMediaMap = collectReportsMediaNodesForPreserve();
    const journalRecordMediaMap = collectJournalRecordMediaNodesForPreserve();
    const programDetailsMediaMap = isProgramDetailsMediaPreserveRender
        ? new Map()
        : collectProgramDetailsMediaNodesForPreserve();
    ensureAppViewportHeightBinding();
    ensureNativeKeyboardBottomNavBinding();
    ensureRootScrollLockBinding();
    clearStaleAppScrollLocks();
    cleanupSupplementTransientUi();

    // Сохраняем scrollTop текущего экрана перед перерисовкой.
    if (__lastViewKeyForScrollMemory) {
        try {
            __scrollTopByViewKey.set(__lastViewKeyForScrollMemory, root?.scrollTop ?? 0);
        } catch (_) {}
    }

    if (root?.querySelector('#meal-shell')) {
        destroyMealShellState();
    }
    root.innerHTML = '';
    rememberReportsDetachedMediaNodes(reportsMediaMap);
    rememberJournalRecordDetachedMediaNodes(journalRecordMediaMap);
    rememberProgramDetailsDetachedMediaNodes(programDetailsMediaMap);
    root.classList.remove('root-programs-list-contained-scroll');
    root.classList.remove('root-supplement-day-contained-scroll');

    renderTopBar();
    syncTopBarSyncStatusIndicator();

    removeTrainingDropdown();

    toggleAppVisibility(!!userId);

    if (!userId || state.currentMode === null) {
        void syncAppChrome();
        syncBottomNavAfterRender(state.currentPage);
        scheduleRootScrollLockState();
        return;
    }

    const clientRequiredPages = ['programsInCycle', 'programDetails', 'meal', 'reports', 'supplements', 'journal', 'journalRecordDetails'];
    if (isPersonalMode() && !hasSelectedClient() && clientRequiredPages.includes(state.currentPage)) {
        state.currentPage = 'programs';
    }

    const cycleRequiredPages = ['programsInCycle', 'programDetails', 'meal', 'reports', 'supplements', 'cycleReport', 'mealsReport'];
    if (!hasSelectedCycle() && cycleRequiredPages.includes(state.currentPage)) {
        state.currentPage = 'programs';
    }

    applyPendingAppleHealthSyncReturn();
    root.classList.toggle(
        'root-programs-list-contained-scroll',
        state.currentPage === 'programs' || state.currentPage === 'programsInCycle'
    );
    root.classList.toggle(
        'root-supplement-day-contained-scroll',
        state.currentPage === 'supplements' && isSupplementsDetailSubpageActive()
    );

    if (state.currentPage === 'programs') {
        renderCyclesPage();
    } else if (state.currentPage === 'programsInCycle') {
        renderProgramsInCyclePage();
    } else if (state.currentPage === 'programDetails') {
        renderProgramDetailsPage();
    } else if (state.currentPage === 'journal') {
        renderJournalPage();
        restoreJournalRecordMediaNodes();
    } else if (state.currentPage === 'journalRecordDetails') {
        renderJournalRecordDetails();
        restoreJournalRecordMediaNodes();
    } else if (state.currentPage === 'supplements') {
        renderSupplementsPage();
    } else if (state.currentPage === 'meal') {
        renderMealPage();
    } else if (state.currentPage === 'profile') {
        void renderProfilePage().then(() => {
            if (state.currentPage === 'profile') {
                setupProfileCabinetTopBarTitleSync();
            }
        });
    } else if (state.currentPage === 'syncHistory') {
        void renderSyncHistoryPage();
    } else if (state.currentPage === 'actionHistory') {
        void renderActionHistoryPage();
    } else if (state.currentPage === 'support') {
        renderSupportPage();
    } else if (state.currentPage === 'accountSecurity') {
        renderAccountSecurityPage();
    } else if (state.currentPage === 'reports') {
        renderReportsPage();
        restoreReportsMediaNodes();
    } else if (state.currentPage === 'cycleReport') {
        renderCycleReportPage(state.reportHtmlCache);
        syncBottomNavAfterRender(state.currentPage);
        scheduleRootScrollLockState();
        void syncAppChrome();
        return;
    } else if (state.currentPage === 'mealsReport') {
        renderMealsReportPage(state.reportHtmlCache);
        syncBottomNavAfterRender(state.currentPage);
        scheduleRootScrollLockState();
        void syncAppChrome();
        return;
    } else if (state.currentPage === 'modeSelect') {
        syncBottomNavAfterRender(state.currentPage);
        scheduleRootScrollLockState();
        void syncAppChrome();
        return;
    }

    syncBottomNavAfterRender(state.currentPage);
    scheduleRootScrollLockState();

    void syncAppChrome();

    // Восстанавливаем scrollTop для нового экрана (или сбрасываем в 0).
    const nextKey = getScrollMemoryViewKey();
    const nextTop = __scrollTopByViewKey.has(nextKey) ? (__scrollTopByViewKey.get(nextKey) ?? 0) : 0;
    requestAnimationFrame(() => {
        try {
            const el = document.getElementById('root');
            if (el) el.scrollTop = nextTop;
        } catch (_) {}
    });

    __lastViewKeyForScrollMemory = nextKey;
}
window.render = render;

function wakeDurableMutationsAfterForeground() {
    const ownerUid = getCurrentAuthUid();
    if (!ownerUid || !isSessionWriteSyncAllowed(ownerUid)) return;
    void replayDurableFirestoreMutations({
        firestore: db,
        ownerUid,
        adoptLegacy: false
    }).catch((error) => {
        console.warn('[durable-mutations] foreground retry wake failed:', error);
    });
}

let pendingMediaForegroundMaintenanceAt = 0;

function wakePendingMediaAfterForeground() {
    const ownerUid = getCurrentAuthUid();
    if (!ownerUid || !isSessionWriteSyncAllowed(ownerUid)) return;

    const now = Date.now();
    const shouldRunMaintenance = now - pendingMediaForegroundMaintenanceAt >= 5 * 60_000;
    if (shouldRunMaintenance) {
        pendingMediaForegroundMaintenanceAt = now;
        void scheduleMediaCacheMaintenance({
            ownerUid,
            activeCycleId: state.selectedCycleId,
            validCycleIds: (state.cycles || []).map((item) => item?.id).filter(Boolean),
            reconcile: true
        });
        void Promise.resolve()
            .then(() => recoverInterruptedPendingMediaUploads({ ownerUid }))
            .then(() => pruneStalePendingMediaDrafts({ ownerUid }))
            .catch((error) => {
                console.warn('[pending-media-queue] foreground maintenance failed:', error);
            })
            .finally(() => {
                void schedulePendingMediaUploadFlush();
            });
    } else {
        void schedulePendingMediaUploadFlush();
    }
    void armPendingMediaRetryWake();
}

function resetLifecycleInteractionState(reason) {
    cancelActiveTrainingReorders();
    clearStaleAppScrollLocks({ force: true, reason });
    recoverMealPageAfterForeground();
    scheduleRootScrollLockState();
    requestAppViewportHeightSync();
    requestAppChromeSync();
}

function handleAppBackgrounded(source = 'unknown') {
    if (!appBackgroundedAt) appBackgroundedAt = Date.now();
    clearKeyboardHideFallbackTimer();
    setKeyboardVisible(false, 0);
    cancelActiveTrainingReorders();
    clearStaleAppScrollLocks({ force: true, reason: `background-${source}` });
}

async function recoverForegroundConnectivity(source, backgroundDurationMs) {
    const wasOnline = getAppNetworkStatus().online !== false;
    const networkSnapshot = await refreshNetworkStatus(`foreground-${source}`);
    state.networkStatus = networkSnapshot;
    applyAppConnectivityState();

    const user = auth.currentUser;
    if (!user?.uid || userId !== user.uid) return;

    if (networkSnapshot.online === false) {
        markSessionWriteGateOffline({
            ownerUid: user.uid,
            deviceId: getOrCreateExclusiveSessionDeviceId()
        });
        syncExclusiveSessionWriteGuard();
        await pauseFirestoreNetworkForSessionCheck();
        return;
    }

    const shouldRevalidate = (
        backgroundDurationMs >= 1_000
        || !isSessionWriteSyncAllowed(user.uid)
    );
    if (shouldRevalidate) {
        await ensureExclusiveSessionValidation(user, {
            reason: 'foreground',
            force: wasOnline,
            claimIfMissing: true,
            adoptLegacy: true
        });
    } else if (isSessionWriteSyncAllowed(user.uid)) {
        await resumeFirestoreNetworkForVerifiedSession(user.uid);
    }

    if (!isSessionWriteSyncAllowed(user.uid)) return;

    await resumeFirestoreNetworkForVerifiedSession(user.uid);
    attachExclusiveSessionListener(user);
    if (!shouldRevalidate) {
        await releaseVerifiedSessionQueues(user, {
            adoptLegacy: false,
            retryNow: true
        });
    }
    maybePreloadSelectedCycleAfterReconnect();
    wakeDurableMutationsAfterForeground();
    wakePendingMediaAfterForeground();
}

function recoverAppAfterForeground(source = 'unknown') {
    const backgroundStartedAt = appBackgroundedAt;
    const backgroundDurationMs = backgroundStartedAt
        ? Math.max(0, Date.now() - backgroundStartedAt)
        : 0;
    appBackgroundedAt = 0;

    resetLifecycleInteractionState(`foreground-${source}`);

    if (!backgroundStartedAt) {
        wakeDurableMutationsAfterForeground();
        wakePendingMediaAfterForeground();
        return foregroundRecoveryPromise || Promise.resolve();
    }
    if (foregroundRecoveryPromise) return foregroundRecoveryPromise;

    foregroundRecoveryPromise = recoverForegroundConnectivity(source, backgroundDurationMs)
        .catch((error) => {
            console.warn('[lifecycle] foreground recovery failed:', error);
        })
        .finally(() => {
            foregroundRecoveryPromise = null;
            scheduleRootScrollLockState();
            requestAppChromeSync();
        });
    return foregroundRecoveryPromise;
}

window.addEventListener('pageshow', () => {
    void recoverAppAfterForeground('pageshow');
});
window.addEventListener('focus', () => {
    void recoverAppAfterForeground('focus');
});
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        void recoverAppAfterForeground('visibility');
    } else {
        handleAppBackgrounded('visibility');
    }
});

window.addEventListener('pagehide', () => {
    handleAppBackgrounded('pagehide');
});

runBootstrapStep('initBottomNav', initBottomNav);
void Promise.resolve()
    .then(() => installCapacitorAppleHealthReturnListener())
    .catch((error) => {
        console.error('[bootstrap] installCapacitorAppleHealthReturnListener failed:', error);
        hideInitialLoadingScreen();
    });
void Promise.resolve()
    .then(() => installCapacitorAppLifecycleListener())
    .catch((error) => {
        console.warn('[bootstrap] installCapacitorAppLifecycleListener failed:', error);
    });

async function hideStatusBarEverywhere() {
    try {
        const StatusBar = window.Capacitor?.Plugins?.StatusBar;
        if (!StatusBar) return;
        if (StatusBar.setOverlaysWebView) {
            await StatusBar.setOverlaysWebView({ overlay: true });
        }
        await StatusBar.hide({ animation: 'NONE' });
    } catch (err) {
        console.error('StatusBar error:', err);
    }
}

window.hideStatusBarEverywhere = hideStatusBarEverywhere;

// =================================================================
// 🔑 АУТЕНТИФИКАЦИЯ
// =================================================================
// ... (Код аутентификации без изменений) ...

// 🔥 Переключение между режимами Вход/Регистрация
let isLoginMode = true;
const authToggleBtn = document.getElementById('auth-toggle-btn');
const authLoginBtn = document.getElementById('auth-login-btn');
const authForgotPasswordBtn = document.getElementById('auth-forgot-password-btn');
const authScreenEl = document.getElementById('auth-screen');
const AUTH_LOGIN_FIELD_IDS = ['auth-email', 'auth-password'];
const AUTH_REGISTER_FIELD_IDS = ['auth-first-name', 'auth-last-name', 'auth-patronymic', 'auth-birth-date', 'auth-email', 'auth-password'];
let isAuthSubmitPending = false;

function getAuthSubmitButtonIdleLabel() {
    return isLoginMode ? 'Войти' : 'Зарегистрироваться';
}

function getAuthSubmitButtonPendingLabel() {
    return isLoginMode ? 'Входим...' : 'Создаем аккаунт...';
}

function setAuthSubmitPendingState(isPending) {
    isAuthSubmitPending = isPending === true;

    if (authLoginBtn) {
        authLoginBtn.disabled = isAuthSubmitPending;
        authLoginBtn.textContent = isAuthSubmitPending
            ? getAuthSubmitButtonPendingLabel()
            : getAuthSubmitButtonIdleLabel();
        authLoginBtn.setAttribute('aria-busy', isAuthSubmitPending ? 'true' : 'false');
    }

    if (authToggleBtn) {
        authToggleBtn.disabled = isAuthSubmitPending;
    }

    if (authForgotPasswordBtn) {
        authForgotPasswordBtn.disabled = isAuthSubmitPending;
    }
}

function getAuthFieldIdsInOrder() {
    return isLoginMode ? AUTH_LOGIN_FIELD_IDS : AUTH_REGISTER_FIELD_IDS;
}

function getVisibleAuthFields() {
    return getAuthFieldIdsInOrder()
        .map((fieldId) => document.getElementById(fieldId))
        .filter((field) => field && !field.disabled && field.offsetParent !== null);
}

function blurActiveAuthField() {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return;
    if (!authScreenEl?.contains(active)) return;
    active.blur();
    if (document.activeElement instanceof HTMLElement && authScreenEl.contains(document.activeElement)) {
        document.activeElement.blur();
    }
    const keyboardPlugin = window.Capacitor?.Plugins?.Keyboard;
    if (typeof keyboardPlugin?.hide === 'function') {
        Promise.resolve(keyboardPlugin.hide()).catch(() => {});
    }
}

function focusAuthFieldByIndex(index) {
    const field = getVisibleAuthFields()[index];
    if (!field) return false;
    field.focus();
    return true;
}

function updateAuthKeyboardHints() {
    const fields = getVisibleAuthFields();
    fields.forEach((field, index) => {
        const isLast = index === fields.length - 1;
        field.setAttribute('enterkeyhint', isLast ? 'go' : 'next');
        if (field.id === 'auth-email') {
            field.setAttribute('autocapitalize', 'none');
            field.setAttribute('autocorrect', 'off');
            field.setAttribute('spellcheck', 'false');
        }
    });
}

function openPasswordResetModal(initialEmail = '') {
    const old = document.querySelector('.password-reset-overlay');
    if (old) old.remove();

    const overlay = createElement('div', 'modal-overlay-cicle modal-overlay-cicle--sheet password-reset-overlay');
    const modal = createElement('div', 'modal-cicle password-reset-modal');
    const title = createElement('h3', 'modal-cicle__title', 'Восстановление пароля');
    const hint = createElement(
        'p',
        'modal-cicle__hint muted',
        'Укажите email аккаунта. Если аккаунт существует, Firebase отправит письмо со ссылкой для смены пароля.'
    );
    const emailInput = createElement('input', 'modal-input password-reset-input');
    emailInput.type = 'email';
    emailInput.placeholder = 'you@example.com';
    emailInput.autocomplete = 'email';
    emailInput.value = normalizeAuthEmail(initialEmail);
    emailInput.setAttribute('autocapitalize', 'none');
    emailInput.setAttribute('autocorrect', 'off');
    emailInput.setAttribute('spellcheck', 'false');

    const controls = createElement('div', 'modal-controls password-reset-controls');
    const cancelBtn = createElement('button', 'btn btn-outline modal-button-press-ready', 'Отмена');
    const sendBtn = createElement('button', 'btn btn-primary modal-button-press-ready', 'Отправить письмо');
    cancelBtn.type = 'button';
    sendBtn.type = 'button';

    const close = () => overlay.remove();
    cancelBtn.addEventListener('click', close);
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
    });
    modal.addEventListener('click', (event) => event.stopPropagation());

    const setPending = (pending) => {
        sendBtn.disabled = Boolean(pending);
        cancelBtn.disabled = Boolean(pending);
        sendBtn.textContent = pending ? 'Отправляю...' : 'Отправить письмо';
        sendBtn.setAttribute('aria-busy', pending ? 'true' : 'false');
    };

    const submit = async () => {
        const email = normalizeAuthEmail(emailInput.value);
        if (!email) {
            showToast('Укажите email');
            emailInput.focus();
            return;
        }
        if (isOfflineModeActive()) {
            showToast('Для восстановления пароля нужен интернет');
            return;
        }

        setPending(true);
        try {
            await sendPasswordResetLink(email);
            showToast('Если аккаунт с таким email существует, письмо отправлено');
            close();
        } catch (error) {
            console.error('[auth] password reset failed:', error);
            if (error?.code === 'auth/user-not-found') {
                showToast('Если аккаунт с таким email существует, письмо отправлено');
                close();
                return;
            }
            showToast(getAuthActionErrorMessage(error, 'Не удалось отправить письмо'));
            setPending(false);
        }
    };

    sendBtn.addEventListener('click', () => {
        void submit();
    });
    emailInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        void submit();
    });

    controls.append(cancelBtn, sendBtn);
    modal.append(title, hint, emailInput, controls);
    overlay.append(modal);
    document.body.append(overlay);
    setTimeout(() => emailInput.focus(), 60);
}

async function submitEmailPasswordLogin(email, password) {
    let settleSessionReady = () => {};
    const sessionReadyPromise = new Promise((resolve) => {
        settleSessionReady = resolve;
    });
    const loginAttempt = {
        mode: 'email-password-login',
        startedAt: Date.now(),
        sessionReadyPromise,
        settleSessionReady
    };
    pendingExclusiveSessionLoginAttempt = loginAttempt;

    try {
        const cred = await signInWithEmailAndPassword(auth, email, password);
        const sessionClaim = await ensureExclusiveSessionClaim(cred.user, {
            reason: 'login',
            forceTokenRefresh: true,
            ignoreOfflineGuard: true,
            adoptLegacy: true
        });
        const sessionReady = (
            !sessionClaim?.error
            && auth.currentUser?.uid === cred.user.uid
            && isSessionWriteSyncAllowed(cred.user.uid)
        );
        loginAttempt.settleSessionReady({
            ok: sessionReady,
            uid: cred.user.uid,
            error: sessionClaim?.error || ''
        });
        if (!sessionReady || sessionClaim?.error === 'stale_session') {
            return { ok: false, cancelled: true };
        }
        showToast('Вход выполнен успешно!');
        return { ok: true };
    } catch (error) {
        loginAttempt.settleSessionReady({
            ok: false,
            error: error?.code || error?.message || String(error || 'unknown')
        });
        if (error?.code === 'exclusive_session_takeover_cancelled' || error?.message === 'exclusive_session_takeover_cancelled') {
            return { ok: false, cancelled: true };
        }
        throw error;
    } finally {
        loginAttempt.settleSessionReady({ ok: false, error: 'login-finished-without-session' });
        if (pendingExclusiveSessionLoginAttempt === loginAttempt) {
            pendingExclusiveSessionLoginAttempt = null;
        }
    }
}

async function submitRegistrationFlow(email, password, messages = {}) {
    const firstName = document.getElementById('auth-first-name')?.value?.trim() || '';
    const lastName = document.getElementById('auth-last-name')?.value?.trim() || '';
    const patronymic = document.getElementById('auth-patronymic')?.value?.trim() || '';
    const birthDate = document.getElementById('auth-birth-date')?.value || '';

    if (!firstName || !lastName || !patronymic || !birthDate) {
        showToast(messages.fillProfile || 'Заполните имя, фамилию, отчество и дату рождения.');
        return;
    }
    if (!email || !password) {
        showToast(messages.missingCredentials || 'Укажите email и пароль.');
        return;
    }

    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await ensureExclusiveSessionClaim(cred.user, {
        reason: 'register',
        forceTokenRefresh: true,
        ignoreOfflineGuard: true,
        adoptLegacy: true
    });
    if (auth.currentUser?.uid !== cred.user.uid) {
        return;
    }

    const code = await createUserProfileAndAssignCode(cred.user.uid, {
        firstName,
        lastName,
        patronymic,
        birthDate
    });
    await refreshUserProfileFromServer();
    render();
    showPostRegistrationModal(code);
}

async function handleAuthSubmit() {
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    try {
        if (isLoginMode) {
            await submitEmailPasswordLogin(email, password); return;
            showToast('Вход выполнен успешно!');
        } else {
            const firstName = document.getElementById('auth-first-name')?.value?.trim() || '';
            const lastName = document.getElementById('auth-last-name')?.value?.trim() || '';
            const patronymic = document.getElementById('auth-patronymic')?.value?.trim() || '';
            const birthDate = document.getElementById('auth-birth-date')?.value || '';

            if (!firstName || !lastName || !patronymic || !birthDate) {
                showToast('Заполните имя, фамилию, отчество и дату рождения.');
                return;
            }
            if (!email || !password) {
                showToast('Укажите email и пароль.');
                return;
            }

            const cred = await createUserWithEmailAndPassword(auth, email, password);
            await ensureExclusiveSessionClaim(cred.user, {
                reason: 'register',
                forceTokenRefresh: true,
                ignoreOfflineGuard: true,
                adoptLegacy: true
            });
            if (auth.currentUser?.uid !== cred.user.uid) {
                return;
            }
            const code = await createUserProfileAndAssignCode(cred.user.uid, {
                firstName,
                lastName,
                patronymic,
                birthDate
            });
            await refreshUserProfileFromServer();
            render();
            showPostRegistrationModal(code);
        }
    } catch (error) {
        console.error("Ошибка аутентификации:", error);
        showToast('Ошибка: ' + (error.message.includes('auth/invalid-credential') ? 'Неверный email или пароль.' : error.message));
    }
}

async function handleAuthSubmitWithPending() {
    if (isAuthSubmitPending) return;

    const email = document.getElementById('auth-email')?.value?.trim() || '';
    const password = document.getElementById('auth-password')?.value || '';

    let keepPendingUntilBootstrap = false;
    setAuthSubmitPendingState(true);
    try {
        if (isLoginMode) {
            const loginResult = await submitEmailPasswordLogin(email, password);
            if (loginResult?.cancelled) {
                return;
            }
            keepPendingUntilBootstrap = true;
            return;
        }

        await submitRegistrationFlow(email, password);
        keepPendingUntilBootstrap = true;
    } catch (error) {
        if (error?.code === 'exclusive_session_takeover_cancelled' || error?.message === 'exclusive_session_takeover_cancelled') {
            return;
        }
        console.error("Ошибка аутентификации:", error);
        showToast('Ошибка: ' + (error.message.includes('auth/invalid-credential') ? 'Неверный email или пароль.' : error.message));
    } finally {
        if (!keepPendingUntilBootstrap) {
            setAuthSubmitPendingState(false);
        }
    }
}

if (authToggleBtn && authLoginBtn) {
    authToggleBtn.addEventListener('click', () => {
        isLoginMode = !isLoginMode;
        authLoginBtn.innerText = isLoginMode ? 'Войти' : 'Зарегистрироваться';
        authToggleBtn.innerText = isLoginMode ? 'Зарегистрироваться' : 'Войти';
        const titleEl = document.querySelector('.auth-box__title') || document.querySelector('.auth-box h3');
        if (titleEl) titleEl.textContent = isLoginMode ? 'Вход в Дневник' : 'Регистрация';
        syncAuthRegisterFieldsVisibility(isLoginMode);
        updateAuthKeyboardHints();
    });

    syncAuthRegisterFieldsVisibility(isLoginMode);
    updateAuthKeyboardHints();

    authLoginBtn.addEventListener('click', (event) => {
        event.preventDefault();
        if (isAuthSubmitPending) return;
        void handleAuthSubmitWithPending();
    });

    authForgotPasswordBtn?.addEventListener('click', (event) => {
        event.preventDefault();
        if (isAuthSubmitPending) return;
        openPasswordResetModal(document.getElementById('auth-email')?.value || '');
    });

    authScreenEl?.addEventListener('pointerdown', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('input, textarea, select')) return;
        blurActiveAuthField();
    }, true);

    authScreenEl?.addEventListener('touchstart', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('input, textarea, select')) return;
        blurActiveAuthField();
    }, true);

    authScreenEl?.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('input, textarea, select')) return;
        blurActiveAuthField();
    }, true);

    authScreenEl?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (!target.matches('input, textarea, select')) return;
        if (!authScreenEl.contains(target)) return;

        const fields = getVisibleAuthFields();
        const currentIndex = fields.indexOf(target);
        if (currentIndex === -1) return;

        event.preventDefault();
        const nextIndex = currentIndex + 1;
        if (focusAuthFieldByIndex(nextIndex)) return;

        blurActiveAuthField();
        authLoginBtn.click();
    });
    setAuthSubmitPendingState(false);
}


// ======================================================================
// 🖱️ ОБРАБОТЧИКИ КЛИКОВ (нижняя навигация — ./nav/bottom-nav.js)
// =================================================================

// 🔥 ОБРАБОТЧИК: СОБСТВЕННЫЕ ТРЕНИРОВКИ
const selectOwnModeBtn = document.getElementById('select-own-mode');
attachPressedClassEffect(selectOwnModeBtn, 'list-card-pressed');
selectOwnModeBtn?.addEventListener('click', () => {
    resetModeScopedState();
    state.currentMode = 'own';
    state.currentPage = 'programs';

    setupDynamicListeners();
    render();
});

// 🔥 ОБРАБОТЧИК: ПЕРСОНАЛЬНЫЕ (ТРЕНЕР)
const selectPersonalModeBtn = document.getElementById('select-personal-mode');
attachPressedClassEffect(selectPersonalModeBtn, 'list-card-pressed');
selectPersonalModeBtn?.addEventListener('click', () => {
    resetModeScopedState();
    state.currentMode = 'personal';
    state.currentPage = 'programs';

    setupDynamicListeners();
    render();
});

// 🔥 ВЫХОД (Logout)
document.getElementById('mode-logout-btn')?.addEventListener('click', async () => {
    try {
        await performExplicitSignOut(); state.currentMode = null; state.selectedClientId = null; state.selectedCycleId = null; state.selectedJournalCategory = null; state.selectedJournalProgram = null; return;
        state.currentMode = null;
        state.selectedClientId = null;
        state.selectedCycleId = null;
        state.selectedJournalCategory = null;
        state.selectedJournalProgram = null;
        showToast('Вы вышли из системы.');
    } catch (error) {
        console.error("Ошибка при выходе:", error);
        showToast('Ошибка при выходе.');
    }
});


// =================================================================
// 🚀 ГЛАВНАЯ ТОЧКА ВХОДА (Проверка авторизации)
// =================================================================
// ... (Код onAuthStateChanged без изменений) ...

markStartup('auth-listener-registered');
onAuthStateChanged(auth, async (user) => {
    if (isExclusiveSessionReauthEvent(user)) {
        const uid = user.uid;
        clearExclusiveSessionReauthEventMarker(uid);
        markStartup('auth-session-token-refresh-skipped', {
            runId: authBootstrapRunId,
            uid
        });
        return;
    }

    const bootstrapRunId = ++authBootstrapRunId;
    const loading = document.getElementById('loading-screen');
    markStartup('auth-state-changed-start', {
        runId: bootstrapRunId,
        hasUser: Boolean(user)
    });
    markStartup('auth-restored', {
        runId: bootstrapRunId,
        hasUser: Boolean(user)
    });
    setStartupLoadingStatus(user ? 'Вход найден. Открываем приложение...' : 'Открываем экран входа...');

    // Пока грузится — показываем лоадер
    bootstrapFallbackShown = false;
    initialBootstrapSettled = false;

    if (loading) {
        loading.classList.remove('hide');
        markStartup('loader-shown', { runId: bootstrapRunId });
    }

    try {

    if (user && exclusiveSessionSignOutPromise) {
        setStartupLoadingStatus('Р’С‹РїРѕР»РЅСЏРµРј РІС‹С…РѕРґ РёР· Р°РєРєР°СѓРЅС‚Р°...');
        return;
    }

    unsubscribeAll();
    teardownExclusiveSessionListener();

    if (user) {
        await pauseFirestoreNetworkForSessionCheck({ keepOnlineOnlyReads: true });
        beginSessionWriteCheck({
            ownerUid: user.uid,
            deviceId: getOrCreateExclusiveSessionDeviceId(),
            online: getAppNetworkStatus().online !== false
        });
        clearExclusiveSessionReadOnly();
        userId = user.uid;
        console.log('🔑 Пользователь вошёл:', userId);

        setStartupLoadingStatus('Подготавливаем сессию...');
        markStartup('session-meta-start', { runId: bootstrapRunId });
        await ensureExclusiveSessionMeta(user).catch((error) => {
            console.warn('[session] initial token bootstrap failed:', error);
            return null;
        });
        markStartup('session-meta-end', { runId: bootstrapRunId });

        const pendingLoginAttempt = pendingExclusiveSessionLoginAttempt;
        if (pendingLoginAttempt?.sessionReadyPromise) {
            setStartupLoadingStatus('Подтверждаем сессию...');
            const sessionReady = await pendingLoginAttempt.sessionReadyPromise;
            if (
                bootstrapRunId !== authBootstrapRunId
                || auth.currentUser?.uid !== user.uid
            ) {
                return;
            }
            if (!sessionReady?.ok || !isSessionWriteSyncAllowed(user.uid)) {
                throw new Error(sessionReady?.error || 'exclusive_session_login_not_ready');
            }
        }

        if (isSessionWriteSyncAllowed(user.uid)) {
            await resumeFirestoreNetworkForVerifiedSession(user.uid);
            attachExclusiveSessionListener(user);
            void releaseVerifiedSessionQueues(user, { adoptLegacy: false });
        } else if (!pendingExclusiveSessionLoginAttempt) {
            attachExclusiveSessionListener(user);
            startBootstrapExclusiveSessionValidationInBackground(user, bootstrapRunId);
        }

        setStartupLoadingStatus('Загружаем профиль из кеша...');
        markStartup('profile-cache-start', { runId: bootstrapRunId });
        await loadUserProfileFromCache(user.uid);
        markStartup('profile-cache-end', { runId: bootstrapRunId });
        if (!isOfflineModeActive()) {
            const profileRefreshUid = user.uid;
            void refreshUserProfileFromServer().then(() => {
                if (auth.currentUser?.uid === profileRefreshUid && userId === profileRefreshUid) {
                    render();
                }
            }).catch((e) => {
                console.warn('Профиль не загружен:', e);
            });
        }

        // Если режим ещё не выбран — показываем выбор режима
        if (state.currentMode === null) {
            state.currentPage = 'modeSelect';
            toggleAppVisibility(true);
        } else {
            setStartupLoadingStatus('Подключаем данные из кеша...');
            markStartup('dynamic-listeners-start', {
                runId: bootstrapRunId,
                mode: state.currentMode,
                page: state.currentPage
            });
            setupDynamicListeners();
            markStartup('dynamic-listeners-end', {
                runId: bootstrapRunId,
                mode: state.currentMode,
                page: state.currentPage
            });
        }

    } else {
        await pauseFirestoreNetworkForSessionCheck();
        setStartupLoadingStatus('Готовим экран входа...');
        markStartup('auth-no-user', { runId: bootstrapRunId });
        userId = null;
        clearDurableMutationQueueSession();
        clearSessionWriteGate({ removeLease: false });
        clearExclusiveSessionReadOnly();
        clearExclusiveSessionRuntime();
        state.currentMode = null;
        state.selectedClientId = null;
        state.currentPage = 'auth';
        state.userProfile = null;
        toggleAppVisibility(false);
    }

    setStartupLoadingStatus('Готовим экран...');
    markStartup('first-render-start', {
        runId: bootstrapRunId,
        page: state.currentPage,
        mode: state.currentMode
    });

    // Первичный рендер
    render();

    // ❗ Даем приложению дорендериться → и скрываем загрузку
    markStartup('first-render-end', {
        runId: bootstrapRunId,
        page: state.currentPage,
        mode: state.currentMode
    });
    requestAnimationFrame(() => {
        markStartup('first-frame-after-render', {
            runId: bootstrapRunId,
            page: state.currentPage,
            mode: state.currentMode
        });
    });
    if (!user) {
        showPendingExclusiveSessionNotice();
    }
    } catch (error) {
        setStartupLoadingStatus('Не удалось завершить старт. Показываем запасной экран...');
        console.error('[bootstrap] onAuthStateChanged failed:', error);
        showBootstrapFallbackScreen(user);
    } finally {
        if (bootstrapRunId === authBootstrapRunId) {
            setStartupLoadingStatus(user ? 'Открываем приложение...' : 'Открываем вход...');
            markStartup('loader-hide-scheduled', { runId: bootstrapRunId, delayMs: 100 });
            window.setTimeout(() => {
                if (bootstrapRunId !== authBootstrapRunId) return;
                setAuthSubmitPendingState(false);
                hideInitialLoadingScreen();
                scheduleRootScrollLockState();
            }, 100); // можно увеличить если захочешь плавности
        }
    }
});

