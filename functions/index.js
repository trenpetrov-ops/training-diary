const admin = require('firebase-admin');
const { FieldPath, FieldValue } = require('firebase-admin/firestore');
const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentDeleted, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onObjectDeleted, onObjectFinalized } = require('firebase-functions/v2/storage');
const { defineSecret } = require('firebase-functions/params');
const crypto = require('crypto');
const {
  collectStorageAssets,
  mediaAssetId,
  mediaAssetRetentionDecision,
  normalizeStoragePath,
  storageOwnerUid
} = require('./media-assets');
const {
  selectSupplementStructureCheckpoint
} = require('./supplement-structure');
const {
  MEAL_SEARCH_INDEX_VERSION,
  buildGlobalFoodSearchIndexPatch
} = require('./meal-search-index');

// Local dev: load functions/.env if present
try {
  // eslint-disable-next-line global-require
  require('dotenv').config();
} catch (_) {
  // ignore
}

admin.initializeApp();

// FatSecret OAuth 1.0 (server-to-server signed requests)
// Store these in Firebase secrets:
// - FATSECRET_CONSUMER_KEY
// - FATSECRET_CONSUMER_SECRET
const FATSECRET_CONSUMER_KEY = defineSecret('FATSECRET_CONSUMER_KEY');
const FATSECRET_CONSUMER_SECRET = defineSecret('FATSECRET_CONSUMER_SECRET');

const FATSECRET_ENDPOINT = 'https://platform.fatsecret.com/rest/server.api';
const APP_ARTIFACT_ID = admin.app().options.projectId || process.env.GCLOUD_PROJECT || 'training-diary-51f0f';
const MEDIA_STORAGE_BUCKET = process.env.MEDIA_STORAGE_BUCKET
  || admin.app().options.storageBucket
  || 'training-diary-51f0f.firebasestorage.app';
const MEDIA_ASSET_COLLECTION = 'mediaAssets';
const MEDIA_ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const MEDIA_REFERENCE_PATH_LIMIT = 250;
const MEDIA_SCAN_CONCURRENCY = 10;
const MEDIA_CONTAINER_COLLECTIONS = new Set(['clients', 'cycles']);
const SUPPLEMENT_STRUCTURE_COMPACTION_THRESHOLD = 80;
const SUPPLEMENT_STRUCTURE_COMPACTION_BATCH_SIZE = 120;
const SUPPLEMENT_STRUCTURE_CHECKPOINT_LIMIT = 25;
const GLOBAL_FOOD_SEARCH_MIGRATION_ID = `globalFoodSearchTokensV${MEAL_SEARCH_INDEX_VERSION}`;
const GLOBAL_FOOD_SEARCH_BATCH_SIZE = 400;
const GLOBAL_FOOD_SEARCH_MAX_PAGES_PER_RUN = 20;

const DAILY_LIMIT = 5000;
const PER_USER_DAILY_LIMIT = 250;
const QUOTA_DOC_PREFIX = 'fatsecret_basic';
const fatSecretResponseCache = new Map();

function utcDayKey(d = new Date()) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function nextUtcMidnightIso(d = new Date()) {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return new Date(t).toISOString();
}

function rfc3986Encode(str) {
  return encodeURIComponent(str)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function buildOauth1Params(consumerKey) {
  return {
    oauth_consumer_key: consumerKey,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_version: '1.0'
  };
}

function normalizeAndSortParams(params) {
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [String(k), String(v)]);

  // Sort by encoded key then encoded value (lexicographically)
  entries.sort((a, b) => {
    const ak = rfc3986Encode(a[0]);
    const bk = rfc3986Encode(b[0]);
    if (ak < bk) return -1;
    if (ak > bk) return 1;
    const av = rfc3986Encode(a[1]);
    const bv = rfc3986Encode(b[1]);
    if (av < bv) return -1;
    if (av > bv) return 1;
    return 0;
  });

  return entries;
}

function buildSignatureBaseString(httpMethod, url, params) {
  const normalizedPairs = normalizeAndSortParams(params)
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join('&');

  return [
    httpMethod.toUpperCase(),
    rfc3986Encode(url),
    rfc3986Encode(normalizedPairs)
  ].join('&');
}

function signHmacSha1(baseString, consumerSecret, accessSecret = '') {
  const key = `${rfc3986Encode(consumerSecret)}&${rfc3986Encode(accessSecret)}`;
  return crypto.createHmac('sha1', key).update(baseString).digest('base64');
}

function toFormBody(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

async function checkAndIncrementQuota(uid, cost = 1) {
  const db = admin.firestore();
  const day = utcDayKey();
  const docId = `${QUOTA_DOC_PREFIX}_${day}`;
  const globalRef = db.collection('apiQuotas').doc(docId);
  const userRef = globalRef.collection('users').doc(String(uid));

  return await db.runTransaction(async (tx) => {
    const [globalSnap, userSnap] = await Promise.all([
      tx.get(globalRef),
      tx.get(userRef)
    ]);
    const used = Number(globalSnap.exists ? globalSnap.data()?.usedCalls : 0) || 0;
    const userUsed = Number(userSnap.exists ? userSnap.data()?.usedCalls : 0) || 0;

    if (used + cost > DAILY_LIMIT || userUsed + cost > PER_USER_DAILY_LIMIT) {
      return {
        allowed: false,
        usedCalls: used,
        dailyLimit: DAILY_LIMIT,
        userUsedCalls: userUsed,
        userDailyLimit: PER_USER_DAILY_LIMIT,
        resetAt: nextUtcMidnightIso()
      };
    }

    tx.set(globalRef, {
      usedCalls: used + cost,
      dailyLimit: DAILY_LIMIT,
      day,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.set(userRef, {
      uid,
      usedCalls: userUsed + cost,
      dailyLimit: PER_USER_DAILY_LIMIT,
      day,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return {
      allowed: true,
      usedCalls: used + cost,
      dailyLimit: DAILY_LIMIT,
      userUsedCalls: userUsed + cost,
      userDailyLimit: PER_USER_DAILY_LIMIT,
      resetAt: nextUtcMidnightIso()
    };
  });
}

function readCachedFatSecretResponse(key) {
  const cached = fatSecretResponseCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    fatSecretResponseCache.delete(key);
    return null;
  }
  return cached.value;
}

function cacheFatSecretResponse(key, value, ttlMs) {
  if (fatSecretResponseCache.size >= 300) {
    const oldestKey = fatSecretResponseCache.keys().next().value;
    if (oldestKey) fatSecretResponseCache.delete(oldestKey);
  }
  fatSecretResponseCache.set(key, {
    value,
    expiresAt: Date.now() + Math.max(1000, Number(ttlMs) || 0)
  });
}

async function fatsecretCall({ methodName, extraParams, consumerKey, consumerSecret }) {
  const oauthParams = buildOauth1Params(consumerKey);
  const params = {
    method: methodName,
    format: 'json',
    ...extraParams,
    ...oauthParams
  };

  const baseString = buildSignatureBaseString('POST', FATSECRET_ENDPOINT, params);
  const signature = signHmacSha1(baseString, consumerSecret);
  params.oauth_signature = signature;

  const res = await fetch(FATSECRET_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: toFormBody(params)
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (_) {
    json = null;
  }

  if (!res.ok) {
    const err = new Error(`FatSecret HTTP ${res.status}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }

  if (json?.error) {
    const err = new Error(json.error?.message || 'FatSecret error');
    err.status = 400;
    err.code = json.error?.code;
    err.body = json;
    throw err;
  }

  return json;
}

function jsonResponse(res, status, payload) {
  res.set('cache-control', 'no-store');
  res.status(status).json(payload);
}

function getFatSecretConsumerCreds() {
  const key = FATSECRET_CONSUMER_KEY.value() || process.env.FATSECRET_CONSUMER_KEY || '';
  const secret = FATSECRET_CONSUMER_SECRET.value() || process.env.FATSECRET_CONSUMER_SECRET || '';
  return { key: String(key).trim(), secret: String(secret).trim() };
}

function withCors(req, res) {
  // Hosting rewrite makes this same-origin, but keep CORS safe for local dev.
  res.set('access-control-allow-origin', '*');
  res.set('access-control-allow-methods', 'POST, OPTIONS');
  res.set('access-control-allow-headers', 'content-type, authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return true;
  }
  return false;
}

function readBearerToken(req) {
  const authHeader = String(req.headers.authorization || '');
  const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  return tokenMatch?.[1]?.trim() || '';
}

async function requireFirebaseUser(req, res) {
  const token = readBearerToken(req);
  if (!token) {
    jsonResponse(res, 401, { ok: false, error: 'missing_token' });
    return null;
  }
  try {
    return await admin.auth().verifyIdToken(token);
  } catch (error) {
    console.warn('[api-auth] invalid Firebase token:', error?.code || error);
    jsonResponse(res, 401, { ok: false, error: 'invalid_token' });
    return null;
  }
}

function normalizeSessionString(value, maxLength = 160) {
  return String(value || '').trim().slice(0, maxLength);
}

function getUserAuthSessionRef(uid) {
  return admin
    .firestore()
    .doc(`artifacts/${APP_ARTIFACT_ID}/users/${uid}/private/authSession`);
}

function hashSessionDeviceId(deviceId) {
  const normalized = normalizeSessionString(deviceId, 160);
  return normalized
    ? crypto.createHash('sha256').update(normalized, 'utf8').digest('hex')
    : '';
}

function readSessionTokenVersion(decoded) {
  const value = Number(decoded?.tdSessionVersion || 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function readSessionTokenDeviceHash(decoded) {
  return normalizeSessionString(decoded?.tdSessionDeviceHash, 80);
}

async function createExclusiveSessionCustomToken(uid, version, deviceHash) {
  return admin.auth().createCustomToken(uid, {
    tdSessionVersion: version,
    tdSessionDeviceHash: deviceHash
  });
}

function isIsoDayString(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '').trim());
}

function normalizeImportedDayString(value) {
  const raw = String(value || '').trim();
  if (!isIsoDayString(raw)) return '';

  const [yearRaw, monthRaw, dayRaw] = raw.split('-');
  let year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);

  if (year >= 2400 && year <= 2700) {
    year -= 543;
  }

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return '';

  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return '';
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function timingSafeHexEqual(leftHex, rightHex) {
  try {
    const left = Buffer.from(String(leftHex || ''), 'hex');
    const right = Buffer.from(String(rightHex || ''), 'hex');
    if (!left.length || !right.length || left.length !== right.length) return false;
    return crypto.timingSafeEqual(left, right);
  } catch (_) {
    return false;
  }
}

function parseImportedMetricNumber(value) {
  if (typeof value === 'number') return value;
  const raw = String(value ?? '').trim();
  if (!raw) return NaN;
  const compact = raw
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/[^\d,.\-+]/g, '');
  if (!compact) return NaN;

  const commaIndex = compact.lastIndexOf(',');
  const dotIndex = compact.lastIndexOf('.');
  let normalized = compact;
  if (commaIndex >= 0 && dotIndex >= 0) {
    const decimalSeparator = commaIndex > dotIndex ? ',' : '.';
    const groupingSeparator = decimalSeparator === ',' ? /\./g : /,/g;
    normalized = compact.replace(groupingSeparator, '').replace(decimalSeparator, '.');
  } else if (commaIndex >= 0) {
    normalized = compact.replace(',', '.');
  }
  return Number(normalized);
}

function toWholeMetric(value, { nullable = false } = {}) {
  const numeric = parseImportedMetricNumber(value);
  if (!Number.isFinite(numeric) || numeric < 0) return nullable ? null : 0;
  return Math.round(numeric);
}

function toDecimalMetric(value, { nullable = false, precision = 2, mode = 'round' } = {}) {
  const numeric = parseImportedMetricNumber(value);
  if (!Number.isFinite(numeric) || numeric < 0) return nullable ? null : 0;
  const factor = 10 ** precision;
  if (mode === 'floor') {
    return Math.floor(numeric * factor) / factor;
  }
  return Math.round(numeric * factor) / factor;
}

function extractUidFromPrivateDocPath(path) {
  const parts = String(path || '').split('/');
  const usersIndex = parts.indexOf('users');
  if (usersIndex === -1 || !parts[usersIndex + 1]) return '';
  return String(parts[usersIndex + 1] || '').trim();
}

function resolveIncomingTokenHash(token) {
  const normalized = String(token || '').trim();
  if (/^[a-f0-9]{64}$/i.test(normalized)) {
    return normalized.toLowerCase();
  }
  return sha256Hex(normalized);
}

exports.appleHealthImport = onRequest(
  {
    region: 'us-central1'
  },
  async (req, res) => {
    if (withCors(req, res)) return;
    if (req.method !== 'POST') {
      return jsonResponse(res, 405, { ok: false, error: 'method_not_allowed' });
    }

    try {
      let uid = String(req.body?.uid || '').trim();
      const debugMode = req.body?.debug === true || req.query?.debug === '1' || String(req.headers['x-apple-health-debug'] || '') === '1';
      const rawDate = String(req.body?.date || '').trim();
      const date = normalizeImportedDayString(rawDate);
      const metrics = req.body?.metrics && typeof req.body.metrics === 'object' ? req.body.metrics : {};
      const importRequestId = String(req.body?.requestId || '').trim().slice(0, 160);
      const rawImportStartedAt = Number(req.body?.startedAt || 0);
      const importStartedAt = Number.isFinite(rawImportStartedAt) && rawImportStartedAt > 0
        ? Math.round(rawImportStartedAt)
        : 0;
      const authHeader = String(req.headers.authorization || '');
      const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      const token = tokenMatch?.[1]?.trim() || '';

      if (!date) {
        return jsonResponse(res, 400, { ok: false, error: 'invalid_date' });
      }
      if (!token) {
        return jsonResponse(res, 401, { ok: false, error: 'missing_token' });
      }

      const db = admin.firestore();
      const incomingHash = resolveIncomingTokenHash(token);
      const debug = debugMode ? {
        appArtifactId: APP_ARTIFACT_ID,
        providedUid: uid || null,
        tokenLength: token.length,
        incomingHash,
        rawDate,
        normalizedDate: date
      } : null;

      if (!uid) {
        let resolvedUid = '';
        const tokenMapRef = db.doc(`artifacts/${APP_ARTIFACT_ID}/appleHealthImportTokens/${incomingHash}`);
        const tokenMapSnap = await tokenMapRef.get();
        if (debug) {
          debug.tokenMapPath = tokenMapRef.path;
          debug.tokenMapExists = tokenMapSnap.exists;
          debug.tokenMapUid = tokenMapSnap.exists ? String(tokenMapSnap.data()?.uid || '') : '';
        }
        if (tokenMapSnap.exists) {
          resolvedUid = String(tokenMapSnap.data()?.uid || '').trim();
        }

        if (!resolvedUid) {
          try {
            const tokenQuery = await db
              .collectionGroup('private')
              .where('tokenHash', '==', incomingHash)
              .limit(1)
              .get();

            if (debug) {
              debug.privateMatchCount = tokenQuery.size;
              debug.privateMatchPath = tokenQuery.empty ? '' : String(tokenQuery.docs[0]?.ref?.path || '');
            }

            if (!tokenQuery.empty) {
              resolvedUid = extractUidFromPrivateDocPath(tokenQuery.docs[0]?.ref?.path);
              if (resolvedUid) {
                await tokenMapRef.set({
                  uid: resolvedUid,
                  source: 'server_repair',
                  updatedAt: FieldValue.serverTimestamp()
                }, { merge: true });
              }
            }
          } catch (repairError) {
            console.warn('appleHealthImport token repair failed', repairError);
          }
        }

        if (!resolvedUid) {
          return jsonResponse(res, 403, debug ? { ok: false, error: 'invalid_token', debug } : { ok: false, error: 'invalid_token' });
        }

        uid = resolvedUid;
        if (!uid) {
          return jsonResponse(res, 500, debug ? { ok: false, error: 'uid_resolution_failed', debug } : { ok: false, error: 'uid_resolution_failed' });
        }
      } else {
        const tokenRef = db.doc(`artifacts/${APP_ARTIFACT_ID}/users/${uid}/private/appleHealthImport`);
        const tokenSnap = await tokenRef.get();
        const tokenHash = String(tokenSnap.data()?.tokenHash || '').trim();
        if (debug) {
          debug.directTokenRefPath = tokenRef.path;
          debug.directTokenHash = tokenHash;
        }
        if (!tokenHash) {
          return jsonResponse(res, 403, debug ? { ok: false, error: 'token_not_configured', debug } : { ok: false, error: 'token_not_configured' });
        }

        if (!timingSafeHexEqual(incomingHash, tokenHash)) {
          return jsonResponse(res, 403, debug ? { ok: false, error: 'invalid_token', debug } : { ok: false, error: 'invalid_token' });
        }
      }

      const activeKcal = toDecimalMetric(metrics.activeKcal, { precision: 1, mode: 'floor' });
      const restingKcal = toDecimalMetric(metrics.restingKcal, { precision: 1, mode: 'floor' });
      const explicitTotalBurned = toDecimalMetric(metrics.totalBurned, {
        nullable: true,
        precision: 1,
        mode: 'floor'
      });
      const payload = {
        date,
        steps: toWholeMetric(metrics.steps),
        activeKcal,
        restingKcal,
        totalBurned: explicitTotalBurned ?? Math.round((activeKcal + restingKcal) * 10) / 10,
        exerciseMinutes: toWholeMetric(metrics.exerciseMinutes),
        distanceKm: toDecimalMetric(metrics.distanceKm, { precision: 2 }),
        heartRateAvg: toWholeMetric(metrics.heartRateAvg),
        standHours: toWholeMetric(metrics.standHours, { nullable: true }),
        source: 'apple_shortcuts',
        importSchemaVersion: 2,
        importRequestId: importRequestId || null,
        importStartedAt: importStartedAt || null,
        importedAt: FieldValue.serverTimestamp(),
        // A Shortcut import is not a successor of an older queued write. Do
        // not retain stale reconciliation metadata from a manual correction.
        __tdSync: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp()
      };

      const healthRef = db.doc(`artifacts/${APP_ARTIFACT_ID}/users/${uid}/healthDaily/${date}`);
      await healthRef.set(payload, { merge: true });

      return jsonResponse(res, 200, {
        ok: true,
        date,
        requestId: importRequestId || null
      });
    } catch (error) {
      console.error('appleHealthImport failed', error);
      return jsonResponse(res, 500, {
        ok: false,
        error: 'internal_error'
      });
    }
  }
);

exports.claimExclusiveSession = onRequest(
  {
    region: 'us-central1'
  },
  async (req, res) => {
    if (withCors(req, res)) return;
    if (req.method !== 'POST') {
      return jsonResponse(res, 405, { ok: false, error: 'method_not_allowed' });
    }

    try {
      const token = readBearerToken(req);
      if (!token) {
        return jsonResponse(res, 401, { ok: false, error: 'missing_token' });
      }

      const decoded = await admin.auth().verifyIdToken(token);
      const uid = normalizeSessionString(decoded?.uid, 128);
      const authTime = Number(decoded?.auth_time || 0);
      const deviceId = normalizeSessionString(req.body?.deviceId, 160);
      const platform = normalizeSessionString(req.body?.platform, 80);
      const deviceLabel = normalizeSessionString(req.body?.deviceLabel, 120);
      const previewOnly = req.body?.previewOnly === true;
      const takeoverConfirmed = req.body?.takeoverConfirmed === true;
      const deviceHash = hashSessionDeviceId(deviceId);

      if (!uid || !Number.isFinite(authTime) || authTime <= 0) {
        return jsonResponse(res, 401, { ok: false, error: 'invalid_token' });
      }
      if (!deviceId) {
        return jsonResponse(res, 400, { ok: false, error: 'missing_device_id' });
      }

      const sessionRef = getUserAuthSessionRef(uid);
      const claimResult = await admin.firestore().runTransaction(async (tx) => {
        const snap = await tx.get(sessionRef);
        const current = snap.exists ? (snap.data() || {}) : {};
        const currentMinAuthTime = Number(current.minAuthTime || 0);
        const currentDeviceId = normalizeSessionString(current.activeDeviceId, 160);
        const currentDeviceHash = normalizeSessionString(current.activeDeviceHash, 80)
          || hashSessionDeviceId(currentDeviceId);

        if (currentMinAuthTime > authTime) {
          return {
            ok: false,
            error: 'stale_session',
            activeDeviceId: currentDeviceId || null,
            activeDeviceHash: currentDeviceHash || null,
            activeDeviceLabel: normalizeSessionString(current.deviceLabel, 120) || null,
            minAuthTime: currentMinAuthTime || 0
          };
        }

        const currentDeviceLabel = normalizeSessionString(current.deviceLabel, 120);
        const wouldTakeOver = Boolean(currentDeviceId && currentDeviceId !== deviceId);

        if (previewOnly) {
          return {
            ok: true,
            previewOnly: true,
            wouldTakeOver,
            activeDeviceId: currentDeviceId || null,
            activeDeviceHash: currentDeviceHash || null,
            activeDeviceLabel: currentDeviceLabel || null,
            minAuthTime: currentMinAuthTime || 0,
            version: Number(current.version || 0) || 0
          };
        }

        if (wouldTakeOver && !takeoverConfirmed) {
          return {
            ok: false,
            error: 'takeover_confirmation_required',
            activeDeviceId: currentDeviceId || null,
            activeDeviceLabel: currentDeviceLabel || null,
            minAuthTime: currentMinAuthTime || 0
          };
        }

        const sameDevice = Boolean(currentDeviceId && currentDeviceId === deviceId);
        const currentVersion = Math.max(0, Number(current.version || 0) || 0);
        const version = sameDevice && currentVersion > 0
          ? currentVersion
          : Math.max(1, currentVersion + 1);
        const tookOver = wouldTakeOver;
        const payload = {
          activeDeviceId: deviceId,
          activeDeviceHash: deviceHash,
          minAuthTime: sameDevice
            ? Math.max(currentMinAuthTime, authTime)
            : authTime,
          version,
          lastSeenAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        };
        if (!sameDevice) {
          payload.claimedAt = FieldValue.serverTimestamp();
        }

        if (!snap.exists) {
          payload.createdAt = FieldValue.serverTimestamp();
        }
        if (platform) {
          payload.platform = platform;
        }
        if (deviceLabel) {
          payload.deviceLabel = deviceLabel;
        }

        tx.set(sessionRef, payload, { merge: true });

        return {
          ok: true,
          deviceId,
          authTime,
          version,
          deviceHash,
          tookOver,
          previousDeviceId: tookOver ? currentDeviceId : null,
          requiresSessionToken: (
            readSessionTokenVersion(decoded) !== version
            || readSessionTokenDeviceHash(decoded) !== deviceHash
          )
        };
      });

      if (!claimResult.ok) {
        return jsonResponse(res, 409, claimResult);
      }

      if (claimResult.requiresSessionToken) {
        claimResult.reauthCustomToken = await createExclusiveSessionCustomToken(
          uid,
          claimResult.version,
          claimResult.deviceHash
        );
      }
      delete claimResult.requiresSessionToken;
      claimResult.serverNowMs = Date.now();

      return jsonResponse(res, 200, claimResult);
    } catch (error) {
      if (String(error?.code || '').startsWith('auth/')) {
        return jsonResponse(res, 401, { ok: false, error: 'invalid_token' });
      }
      console.error('claimExclusiveSession failed', error);
      return jsonResponse(res, 500, { ok: false, error: 'internal_error' });
    }
  }
);

exports.validateExclusiveSession = onRequest(
  {
    region: 'us-central1'
  },
  async (req, res) => {
    if (withCors(req, res)) return;
    if (req.method !== 'POST') {
      return jsonResponse(res, 405, { ok: false, error: 'method_not_allowed' });
    }

    try {
      const token = readBearerToken(req);
      if (!token) {
        return jsonResponse(res, 401, { ok: false, error: 'missing_token' });
      }
      const decoded = await admin.auth().verifyIdToken(token);
      const uid = normalizeSessionString(decoded?.uid, 128);
      const authTime = Number(decoded?.auth_time || 0);
      const deviceId = normalizeSessionString(req.body?.deviceId, 160);
      const deviceHash = hashSessionDeviceId(deviceId);
      if (!uid || !deviceId || !deviceHash || !Number.isFinite(authTime) || authTime <= 0) {
        return jsonResponse(res, 401, { ok: false, error: 'invalid_session_identity' });
      }

      const sessionRef = getUserAuthSessionRef(uid);
      const snapshot = await sessionRef.get();
      if (!snapshot.exists) {
        return jsonResponse(res, 409, { ok: false, error: 'session_unclaimed' });
      }
      const session = snapshot.data() || {};
      const activeDeviceId = normalizeSessionString(session.activeDeviceId, 160);
      const activeDeviceHash = normalizeSessionString(session.activeDeviceHash, 80)
        || hashSessionDeviceId(activeDeviceId);
      const minAuthTime = Number(session.minAuthTime || 0);
      const version = Math.max(0, Number(session.version || 0) || 0);

      if (
        !activeDeviceId
        || activeDeviceId !== deviceId
        || activeDeviceHash !== deviceHash
        || minAuthTime > authTime
      ) {
        return jsonResponse(res, 409, {
          ok: false,
          error: 'stale_session',
          activeDeviceLabel: normalizeSessionString(session.deviceLabel, 120) || null,
          minAuthTime,
          version
        });
      }
      if (!version) {
        return jsonResponse(res, 409, { ok: false, error: 'session_unversioned' });
      }

      const tokenVersion = readSessionTokenVersion(decoded);
      const tokenDeviceHash = readSessionTokenDeviceHash(decoded);
      const requiresSessionToken = (
        tokenVersion !== version
        || tokenDeviceHash !== deviceHash
      );
      const payload = {
        ok: true,
        deviceId,
        deviceHash,
        version,
        authTime,
        serverNowMs: Date.now(),
        reauthCustomToken: requiresSessionToken
          ? await createExclusiveSessionCustomToken(uid, version, deviceHash)
          : null
      };

      await sessionRef.set({
        activeDeviceHash: deviceHash,
        lastSeenAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      return jsonResponse(res, 200, payload);
    } catch (error) {
      if (String(error?.code || '').startsWith('auth/')) {
        return jsonResponse(res, 401, { ok: false, error: 'invalid_token' });
      }
      console.error('validateExclusiveSession failed', error);
      return jsonResponse(res, 500, { ok: false, error: 'internal_error' });
    }
  }
);

exports.releaseExclusiveSession = onRequest(
  {
    region: 'us-central1'
  },
  async (req, res) => {
    if (withCors(req, res)) return;
    if (req.method !== 'POST') {
      return jsonResponse(res, 405, { ok: false, error: 'method_not_allowed' });
    }

    try {
      const token = readBearerToken(req);
      if (!token) {
        return jsonResponse(res, 401, { ok: false, error: 'missing_token' });
      }
      const decoded = await admin.auth().verifyIdToken(token);
      const uid = normalizeSessionString(decoded?.uid, 128);
      const deviceId = normalizeSessionString(req.body?.deviceId, 160);
      const deviceHash = hashSessionDeviceId(deviceId);
      if (!uid || !deviceId || !deviceHash) {
        return jsonResponse(res, 400, { ok: false, error: 'invalid_session_identity' });
      }

      const sessionRef = getUserAuthSessionRef(uid);
      const result = await admin.firestore().runTransaction(async (tx) => {
        const snapshot = await tx.get(sessionRef);
        if (!snapshot.exists) return { ok: true, released: false };
        const session = snapshot.data() || {};
        const activeDeviceId = normalizeSessionString(session.activeDeviceId, 160);
        const activeDeviceHash = normalizeSessionString(session.activeDeviceHash, 80)
          || hashSessionDeviceId(activeDeviceId);
        if (activeDeviceId !== deviceId || activeDeviceHash !== deviceHash) {
          return { ok: true, released: false };
        }

        tx.set(sessionRef, {
          activeDeviceId: FieldValue.delete(),
          activeDeviceHash: FieldValue.delete(),
          deviceLabel: FieldValue.delete(),
          platform: FieldValue.delete(),
          signedOutAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        return { ok: true, released: true };
      });

      return jsonResponse(res, 200, result);
    } catch (error) {
      if (String(error?.code || '').startsWith('auth/')) {
        return jsonResponse(res, 401, { ok: false, error: 'invalid_token' });
      }
      console.error('releaseExclusiveSession failed', error);
      return jsonResponse(res, 500, { ok: false, error: 'internal_error' });
    }
  }
);

exports.fatsecretSearch = onRequest(
  {
    region: 'us-central1',
    secrets: [FATSECRET_CONSUMER_KEY, FATSECRET_CONSUMER_SECRET]
  },
  async (req, res) => {
    if (withCors(req, res)) return;
    if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' });
    const user = await requireFirebaseUser(req, res);
    if (!user) return;

    const q = String(req.body?.q || '').trim();
    const page = Math.max(0, Number(req.body?.page || 0) || 0);
    const maxResults = Math.min(50, Math.max(1, Number(req.body?.maxResults || 20) || 20));

    if (q.length < 2) {
      return jsonResponse(res, 200, { items: [], meta: { query: q, page, maxResults } });
    }

    const creds = getFatSecretConsumerCreds();
    if (!creds.key || !creds.secret) {
      return jsonResponse(res, 500, {
        error: 'missing_fatsecret_credentials',
        message: 'FatSecret ключи не настроены на сервере.'
      });
    }

    const cacheKey = `search:${q.toLocaleLowerCase('en-US')}:${page}:${maxResults}`;
    const cachedResponse = readCachedFatSecretResponse(cacheKey);
    if (cachedResponse) {
      return jsonResponse(res, 200, { ...cachedResponse, cached: true, quota: null });
    }

    const quota = await checkAndIncrementQuota(user.uid, 1);
    if (!quota.allowed) {
      return jsonResponse(res, 429, {
        error: 'quota_exhausted',
        message: 'Сегодня лимит запросов к базе исчерпан. Попробуйте снова завтра.',
        quota
      });
    }

    try {
      const json = await fatsecretCall({
        methodName: 'foods.search',
        extraParams: {
          search_expression: q,
          page_number: page,
          max_results: maxResults
        },
        consumerKey: creds.key,
        consumerSecret: creds.secret
      });

      const foods = json?.foods?.food;
      const list = Array.isArray(foods) ? foods : (foods ? [foods] : []);
      const totalResults = Number(json?.foods?.total_results ?? 0) || 0;

      const responseData = {
        items: list.map((f) => ({
          id: f.food_id,
          name: f.food_name,
          description: f.food_description,
          brand: f.brand_name || null,
          type: f.food_type || null,
          url: f.food_url || null
        })),
        meta: { query: q, page, maxResults, totalResults }
      };
      cacheFatSecretResponse(cacheKey, responseData, 5 * 60 * 1000);
      return jsonResponse(res, 200, { ...responseData, quota });
    } catch (e) {
      console.error('fatsecretSearch error', e);
      return jsonResponse(res, 502, {
        error: 'upstream_error',
        message: 'Не удалось получить данные из базы. Попробуйте позже.',
        details: e?.code ? { code: e.code } : undefined
      });
    }
  }
);

exports.fatsecretFoodGet = onRequest(
  {
    region: 'us-central1',
    secrets: [FATSECRET_CONSUMER_KEY, FATSECRET_CONSUMER_SECRET]
  },
  async (req, res) => {
    if (withCors(req, res)) return;
    if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' });
    const user = await requireFirebaseUser(req, res);
    if (!user) return;

    const foodId = String(req.body?.foodId || '').trim();
    if (!foodId) return jsonResponse(res, 400, { error: 'bad_request', message: 'foodId is required' });

    const creds = getFatSecretConsumerCreds();
    if (!creds.key || !creds.secret) {
      return jsonResponse(res, 500, {
        error: 'missing_fatsecret_credentials',
        message: 'FatSecret ключи не настроены на сервере.'
      });
    }

    const cacheKey = `food:${foodId}`;
    const cachedFood = readCachedFatSecretResponse(cacheKey);
    if (cachedFood) {
      return jsonResponse(res, 200, { food: cachedFood, cached: true });
    }

    const quota = await checkAndIncrementQuota(user.uid, 1);
    if (!quota.allowed) {
      return jsonResponse(res, 429, {
        error: 'quota_exhausted',
        message: 'Сегодня лимит запросов к базе исчерпан. Попробуйте снова завтра.',
        quota
      });
    }

    try {
      const json = await fatsecretCall({
        methodName: 'food.get.v2',
        extraParams: { food_id: foodId },
        consumerKey: creds.key,
        consumerSecret: creds.secret
      });

      const food = json?.food;
      cacheFatSecretResponse(cacheKey, food, 60 * 60 * 1000);
      return jsonResponse(res, 200, { food, quota });
    } catch (e) {
      console.error('fatsecretFoodGet error', e);
      return jsonResponse(res, 502, {
        error: 'upstream_error',
        message: 'Не удалось получить детали продукта. Попробуйте позже.',
        details: e?.code ? { code: e.code } : undefined
      });
    }
  }
);

function globalFoodCatalogRef(appId = APP_ARTIFACT_ID) {
  return admin.firestore().collection(`artifacts/${appId}/globalFoodCatalog`);
}

function globalFoodSearchMigrationRef(appId = APP_ARTIFACT_ID) {
  return admin.firestore().doc(
    `artifacts/${appId}/systemMigrations/${GLOBAL_FOOD_SEARCH_MIGRATION_ID}`
  );
}

async function runGlobalFoodSearchIndexMigration({
  appId = APP_ARTIFACT_ID,
  batchSize = GLOBAL_FOOD_SEARCH_BATCH_SIZE,
  maxPages = GLOBAL_FOOD_SEARCH_MAX_PAGES_PER_RUN
} = {}) {
  const db = admin.firestore();
  const catalog = globalFoodCatalogRef(appId);
  const migrationRef = globalFoodSearchMigrationRef(appId);
  const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || 1, 450));
  const safeMaxPages = Math.max(1, Number(maxPages) || 1);
  const initialSnapshot = await migrationRef.get();
  const initialState = initialSnapshot.exists ? initialSnapshot.data() || {} : {};

  if (
    initialState.status === 'completed'
    && Number(initialState.searchTokensVersion || 0) === MEAL_SEARCH_INDEX_VERSION
  ) {
    return {
      status: 'completed',
      scanned: Number(initialState.scanned || 0),
      updated: Number(initialState.updated || 0),
      skipped: true
    };
  }

  let scanned = Number(initialState.scanned || 0);
  let updated = Number(initialState.updated || 0);
  let pagesProcessed = Number(initialState.pagesProcessed || 0);
  let lastDocumentId = String(initialState.lastDocumentId || '');
  let hasStartedAt = Boolean(initialState.startedAt);

  try {
    for (let page = 0; page < safeMaxPages; page += 1) {
      let pageQuery = catalog
        .orderBy(FieldPath.documentId())
        .limit(safeBatchSize);
      if (lastDocumentId) {
        pageQuery = pageQuery.startAfter(lastDocumentId);
      }

      const pageSnapshot = await pageQuery.get();
      if (pageSnapshot.empty) {
        const completedPatch = {
          migrationId: GLOBAL_FOOD_SEARCH_MIGRATION_ID,
          searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
          status: 'completed',
          scanned,
          updated,
          pagesProcessed,
          completedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          lastError: FieldValue.delete()
        };
        if (!hasStartedAt) {
          completedPatch.startedAt = FieldValue.serverTimestamp();
        }
        await migrationRef.set(completedPatch, { merge: true });
        return { status: 'completed', scanned, updated, skipped: false };
      }

      const batch = db.batch();
      let pageUpdated = 0;
      pageSnapshot.docs.forEach((snapshot) => {
        const patch = buildGlobalFoodSearchIndexPatch(snapshot.data() || {});
        if (!Object.keys(patch).length) return;
        batch.update(snapshot.ref, patch);
        pageUpdated += 1;
      });

      const reachedEnd = pageSnapshot.size < safeBatchSize;
      const nextLastDocumentId = pageSnapshot.docs[pageSnapshot.docs.length - 1].id;
      const nextScanned = scanned + pageSnapshot.size;
      const nextUpdated = updated + pageUpdated;
      const nextPagesProcessed = pagesProcessed + 1;

      const progressPatch = {
        migrationId: GLOBAL_FOOD_SEARCH_MIGRATION_ID,
        searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
        status: reachedEnd ? 'completed' : 'running',
        scanned: nextScanned,
        updated: nextUpdated,
        pagesProcessed: nextPagesProcessed,
        lastDocumentId: nextLastDocumentId,
        updatedAt: FieldValue.serverTimestamp(),
        lastError: FieldValue.delete()
      };
      if (!hasStartedAt) {
        progressPatch.startedAt = FieldValue.serverTimestamp();
      }
      if (reachedEnd) {
        progressPatch.completedAt = FieldValue.serverTimestamp();
      }
      batch.set(migrationRef, progressPatch, { merge: true });
      await batch.commit();
      lastDocumentId = nextLastDocumentId;
      scanned = nextScanned;
      updated = nextUpdated;
      pagesProcessed = nextPagesProcessed;
      hasStartedAt = true;

      if (reachedEnd) {
        return { status: 'completed', scanned, updated, skipped: false };
      }
    }

    return {
      status: 'running',
      scanned,
      updated,
      lastDocumentId,
      skipped: false
    };
  } catch (error) {
    try {
      await migrationRef.set({
        migrationId: GLOBAL_FOOD_SEARCH_MIGRATION_ID,
        searchTokensVersion: MEAL_SEARCH_INDEX_VERSION,
        status: 'error',
        scanned,
        updated,
        pagesProcessed,
        lastDocumentId,
        lastError: String(error?.message || error || 'unknown_error').slice(0, 500),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    } catch (stateError) {
      console.error('global food search migration state write failed', stateError);
    }
    throw error;
  }
}

// Keeps products created by older installed builds compatible with the current search schema.
exports.ensureGlobalFoodSearchIndex = onDocumentWritten(
  'artifacts/{appId}/globalFoodCatalog/{foodId}',
  async (event) => {
    const snapshot = event.data?.after;
    if (!snapshot?.exists) return;
    const patch = buildGlobalFoodSearchIndexPatch(snapshot.data() || {});
    if (!Object.keys(patch).length) return;
    await snapshot.ref.update(patch);
  }
);

// Temporary resumable migration. Remove the schedule after the state document becomes completed.
exports.migrateGlobalFoodSearchIndex = onSchedule(
  {
    schedule: 'every 30 minutes',
    timeZone: 'UTC',
    region: 'us-central1',
    timeoutSeconds: 540,
    memory: '512MiB',
    maxInstances: 1,
    retryCount: 2
  },
  async () => {
    const result = await runGlobalFoodSearchIndexMigration();
    console.info('global food search index migration', result);
  }
);

function mediaAssetRegistry(ownerUid) {
  return admin.firestore().collection(
    `artifacts/${APP_ARTIFACT_ID}/users/${ownerUid}/${MEDIA_ASSET_COLLECTION}`
  );
}

function timestampMillis(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  const numeric = Number(value || 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function mediaErrorCode(error) {
  return Number(error?.code || error?.statusCode || 0);
}

function isStorageNotFound(error) {
  return mediaErrorCode(error) === 404;
}

function isStoragePreconditionFailure(error) {
  return mediaErrorCode(error) === 409 || mediaErrorCode(error) === 412;
}

function collectSnapshotMediaReferences(snapshot, bucketName, referenceMap) {
  if (!snapshot?.exists) return;
  const assets = collectStorageAssets(snapshot.data(), bucketName);
  assets.forEach((asset) => {
    const entry = referenceMap.get(asset.assetId) || {
      asset,
      referencePaths: new Set()
    };
    entry.referencePaths.add(snapshot.ref.path);
    referenceMap.set(asset.assetId, entry);
  });
}

async function collectAllMediaReferences(bucketName) {
  const usersCollection = admin.firestore().collection(
    `artifacts/${APP_ARTIFACT_ID}/users`
  );
  const userDocuments = await usersCollection.listDocuments();
  const referenceMap = new Map();
  const queue = userDocuments.map((ref) => ({
    ref,
    snapshot: null,
    scanChildren: true
  }));
  let scannedDocuments = 0;

  while (queue.length) {
    const chunk = queue.splice(0, MEDIA_SCAN_CONCURRENCY);
    const scanned = await Promise.all(chunk.map(async ({ ref, snapshot, scanChildren }) => {
      const documentSnapshot = snapshot || await ref.get();
      if (!scanChildren) {
        return { documentSnapshot, childSnapshots: [] };
      }

      const childCollections = await ref.listCollections();
      const childSnapshots = await Promise.all(
        childCollections
          .filter((collection) => collection.id !== MEDIA_ASSET_COLLECTION)
          .map(async (collection) => ({
            collectionId: collection.id,
            snapshot: await collection.get()
          }))
      );
      return { documentSnapshot, childSnapshots };
    }));

    scanned.forEach(({ documentSnapshot, childSnapshots }) => {
      scannedDocuments += documentSnapshot.exists ? 1 : 0;
      collectSnapshotMediaReferences(documentSnapshot, bucketName, referenceMap);
      childSnapshots.forEach(({ collectionId, snapshot }) => {
        snapshot.docs.forEach((documentSnapshot) => {
          queue.push({
            ref: documentSnapshot.ref,
            snapshot: documentSnapshot,
            scanChildren: MEDIA_CONTAINER_COLLECTIONS.has(collectionId)
          });
        });
      });
    });
  }

  return { referenceMap, scannedDocuments };
}

function storageFileData(file, ownerUid, nowTimestamp) {
  const storagePath = normalizeStoragePath(file.name);
  const metadata = file.metadata || {};
  const pathParts = storagePath.split('/');
  return {
    assetId: mediaAssetId(file.bucket.name, storagePath),
    ownerUid,
    bucket: file.bucket.name,
    storagePath,
    folder: pathParts[2] || '',
    fileName: pathParts[pathParts.length - 1] || '',
    contentType: String(metadata.contentType || ''),
    size: Number(metadata.size || 0) || 0,
    storageGeneration: String(metadata.generation || ''),
    uploaderUid: String(metadata.metadata?.uploaderUid || ''),
    cycleId: String(metadata.metadata?.cycleId || ''),
    lastScannedAt: nowTimestamp,
    updatedAt: FieldValue.serverTimestamp()
  };
}

async function deleteOrphanedStorageFile(file) {
  const generation = String(file.metadata?.generation || '');
  const options = generation ? { ifGenerationMatch: generation } : undefined;
  try {
    await file.delete(options);
    return { deleted: true, missing: false, replaced: false, error: '' };
  } catch (error) {
    if (isStorageNotFound(error)) {
      return { deleted: true, missing: true, replaced: false, error: '' };
    }
    if (isStoragePreconditionFailure(error)) {
      return { deleted: false, missing: false, replaced: true, error: '' };
    }
    return {
      deleted: false,
      missing: false,
      replaced: false,
      error: String(error?.message || error || 'storage_delete_failed').slice(0, 500)
    };
  }
}

async function reconcileOwnerMediaAssets({
  ownerUid,
  files,
  references,
  nowMs,
  confirmReference
}) {
  const registry = mediaAssetRegistry(ownerUid);
  const existingSnapshot = await registry.get();
  const existingById = new Map(
    existingSnapshot.docs.map((snapshot) => [snapshot.id, snapshot.data() || {}])
  );
  const filesById = new Map();
  const nowTimestamp = admin.firestore.Timestamp.fromMillis(nowMs);
  const bulkWriter = admin.firestore().bulkWriter();
  const stats = {
    active: 0,
    orphaned: 0,
    deleted: 0,
    missing: 0,
    deleteErrors: 0
  };

  files.forEach((file) => {
    const assetId = mediaAssetId(file.bucket.name, file.name);
    filesById.set(assetId, file);
  });

  for (const [assetId, file] of filesById.entries()) {
    const existing = existingById.get(assetId) || {};
    const referenceEntry = references.get(assetId);
    const referencePaths = Array.from(referenceEntry?.referencePaths || []).sort();
    const referenceCount = referencePaths.length;
    const ref = registry.doc(assetId);
    const baseData = storageFileData(file, ownerUid, nowTimestamp);
    const firstSeenAt = existing.firstSeenAt || nowTimestamp;

    if (referenceCount > 0) {
      bulkWriter.set(ref, {
        ...baseData,
        firstSeenAt,
        status: 'active',
        referenceCount,
        referencePaths: referencePaths.slice(0, MEDIA_REFERENCE_PATH_LIMIT),
        referencesTruncated: referenceCount > MEDIA_REFERENCE_PATH_LIMIT,
        lastReferencedAt: nowTimestamp,
        orphanedAt: null,
        deleteAfter: null,
        deletedAt: null,
        lastError: null
      }, { merge: true });
      stats.active += 1;
      continue;
    }

    const retention = mediaAssetRetentionDecision({
      referenceCount,
      orphanedAtMs: timestampMillis(existing.orphanedAt),
      nowMs,
      graceMs: MEDIA_ORPHAN_GRACE_MS
    });
    if (retention.action === 'keep') {
      bulkWriter.set(ref, {
        ...baseData,
        firstSeenAt,
        status: 'orphaned',
        referenceCount: 0,
        referencePaths: [],
        referencesTruncated: false,
        orphanedAt: admin.firestore.Timestamp.fromMillis(retention.orphanedAtMs),
        deleteAfter: admin.firestore.Timestamp.fromMillis(retention.deleteAfterMs),
        deletedAt: null,
        lastError: null
      }, { merge: true });
      stats.orphaned += 1;
      continue;
    }

    const confirmedReferenceEntry = typeof confirmReference === 'function'
      ? await confirmReference(assetId)
      : null;
    const confirmedReferencePaths = Array.from(
      confirmedReferenceEntry?.referencePaths || []
    ).sort();
    if (confirmedReferencePaths.length > 0) {
      bulkWriter.set(ref, {
        ...baseData,
        firstSeenAt,
        status: 'active',
        referenceCount: confirmedReferencePaths.length,
        referencePaths: confirmedReferencePaths.slice(0, MEDIA_REFERENCE_PATH_LIMIT),
        referencesTruncated: confirmedReferencePaths.length > MEDIA_REFERENCE_PATH_LIMIT,
        lastReferencedAt: nowTimestamp,
        orphanedAt: null,
        deleteAfter: null,
        deletedAt: null,
        lastError: null
      }, { merge: true });
      stats.active += 1;
      continue;
    }

    const deletion = await deleteOrphanedStorageFile(file);
    if (deletion.replaced) {
      // A newer generation now exists at this path. Its finalize event owns the registry update.
      stats.orphaned += 1;
    } else if (deletion.deleted) {
      bulkWriter.set(ref, {
        ...baseData,
        firstSeenAt,
        status: 'deleted',
        referenceCount: 0,
        referencePaths: [],
        referencesTruncated: false,
        deletedAt: nowTimestamp,
        lastError: null
      }, { merge: true });
      stats.deleted += 1;
    } else {
      bulkWriter.set(ref, {
        ...baseData,
        firstSeenAt,
        status: 'delete_error',
        referenceCount: 0,
        referencePaths: [],
        referencesTruncated: false,
        orphanedAt: admin.firestore.Timestamp.fromMillis(retention.orphanedAtMs),
        deleteAfter: admin.firestore.Timestamp.fromMillis(retention.deleteAfterMs),
        lastError: deletion.error
      }, { merge: true });
      stats.deleteErrors += 1;
    }
  }

  const missingAssetIds = new Set([
    ...references.keys(),
    ...existingById.keys()
  ]);
  filesById.forEach((_, assetId) => missingAssetIds.delete(assetId));

  missingAssetIds.forEach((assetId) => {
    const existing = existingById.get(assetId) || {};
    const referenceEntry = references.get(assetId);
    const referencePaths = Array.from(referenceEntry?.referencePaths || []).sort();
    const referenceCount = referencePaths.length;
    const asset = referenceEntry?.asset || {};
    bulkWriter.set(registry.doc(assetId), {
      assetId,
      ownerUid,
      bucket: String(asset.bucket || existing.bucket || ''),
      storagePath: String(asset.storagePath || existing.storagePath || ''),
      firstSeenAt: existing.firstSeenAt || nowTimestamp,
      status: referenceCount > 0 ? 'missing' : 'deleted',
      referenceCount,
      referencePaths: referencePaths.slice(0, MEDIA_REFERENCE_PATH_LIMIT),
      referencesTruncated: referenceCount > MEDIA_REFERENCE_PATH_LIMIT,
      lastScannedAt: nowTimestamp,
      deletedAt: existing.deletedAt || nowTimestamp,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    if (referenceCount > 0) stats.missing += 1;
  });

  await bulkWriter.close();
  return stats;
}

async function reconcileAllMediaAssets() {
  const bucket = admin.storage().bucket(MEDIA_STORAGE_BUCKET);
  const [{ referenceMap, scannedDocuments }, [files]] = await Promise.all([
    collectAllMediaReferences(bucket.name),
    bucket.getFiles({ prefix: 'users/' })
  ]);
  const filesByOwner = new Map();
  const referencesByOwner = new Map();

  files.forEach((file) => {
    if (!file.name || file.name.endsWith('/')) return;
    const ownerUid = storageOwnerUid(file.name);
    if (!ownerUid) return;
    const ownerFiles = filesByOwner.get(ownerUid) || [];
    ownerFiles.push(file);
    filesByOwner.set(ownerUid, ownerFiles);
  });

  referenceMap.forEach((entry, assetId) => {
    const ownerUid = entry.asset.ownerUid;
    if (!ownerUid) return;
    const ownerReferences = referencesByOwner.get(ownerUid) || new Map();
    ownerReferences.set(assetId, entry);
    referencesByOwner.set(ownerUid, ownerReferences);
  });

  const ownerUids = new Set([
    ...filesByOwner.keys(),
    ...referencesByOwner.keys()
  ]);
  const totals = {
    owners: ownerUids.size,
    files: files.length,
    scannedDocuments,
    active: 0,
    orphaned: 0,
    deleted: 0,
    missing: 0,
    deleteErrors: 0
  };
  const nowMs = Date.now();
  let confirmationReferenceMapPromise = null;
  const confirmReference = async (assetId) => {
    if (!confirmationReferenceMapPromise) {
      confirmationReferenceMapPromise = collectAllMediaReferences(bucket.name)
        .then(({ referenceMap: confirmedReferenceMap }) => confirmedReferenceMap);
    }
    const confirmedReferenceMap = await confirmationReferenceMapPromise;
    return confirmedReferenceMap.get(assetId) || null;
  };

  for (const ownerUid of ownerUids) {
    const stats = await reconcileOwnerMediaAssets({
      ownerUid,
      files: filesByOwner.get(ownerUid) || [],
      references: referencesByOwner.get(ownerUid) || new Map(),
      nowMs,
      confirmReference
    });
    Object.keys(stats).forEach((key) => {
      totals[key] += stats[key];
    });
  }

  console.log('Media asset reconciliation completed', totals);
  if (totals.deleteErrors > 0) {
    console.error('Media asset reconciliation has pending delete errors', totals);
  }
  return totals;
}

exports.registerUploadedMediaAsset = onObjectFinalized(
  {
    bucket: MEDIA_STORAGE_BUCKET,
    region: 'us-central1',
    timeoutSeconds: 60,
    memory: '256MiB',
    maxInstances: 10
  },
  async (event) => {
    const object = event.data;
    const storagePath = normalizeStoragePath(object?.name);
    const bucketName = String(object?.bucket || '');
    const ownerUid = storageOwnerUid(storagePath);
    if (!ownerUid || !bucketName) return;

    const assetId = mediaAssetId(bucketName, storagePath);
    const ref = mediaAssetRegistry(ownerUid).doc(assetId);
    const nowTimestamp = admin.firestore.Timestamp.now();
    await admin.firestore().runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const existing = snapshot.exists ? snapshot.data() || {} : {};
      const referenceCount = Number(existing.referenceCount || 0);
      const orphanedAt = existing.orphanedAt || nowTimestamp;
      transaction.set(ref, {
        assetId,
        ownerUid,
        bucket: bucketName,
        storagePath,
        folder: storagePath.split('/')[2] || '',
        fileName: storagePath.split('/').pop() || '',
        contentType: String(object.contentType || ''),
        size: Number(object.size || 0) || 0,
        storageGeneration: String(object.generation || ''),
        uploaderUid: String(object.metadata?.uploaderUid || ''),
        cycleId: String(object.metadata?.cycleId || ''),
        firstSeenAt: existing.firstSeenAt || nowTimestamp,
        status: referenceCount > 0 ? 'active' : 'pending',
        referenceCount,
        referencePaths: Array.isArray(existing.referencePaths) ? existing.referencePaths : [],
        referencesTruncated: existing.referencesTruncated === true,
        orphanedAt: referenceCount > 0 ? null : orphanedAt,
        deleteAfter: referenceCount > 0
          ? null
          : admin.firestore.Timestamp.fromMillis(
            timestampMillis(orphanedAt) + MEDIA_ORPHAN_GRACE_MS
          ),
        deletedAt: null,
        lastError: null,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    });
  }
);

exports.markDeletedMediaAsset = onObjectDeleted(
  {
    bucket: MEDIA_STORAGE_BUCKET,
    region: 'us-central1',
    timeoutSeconds: 60,
    memory: '256MiB',
    maxInstances: 10
  },
  async (event) => {
    const object = event.data;
    const storagePath = normalizeStoragePath(object?.name);
    const bucketName = String(object?.bucket || '');
    const ownerUid = storageOwnerUid(storagePath);
    if (!ownerUid || !bucketName) return;

    const assetId = mediaAssetId(bucketName, storagePath);
    const ref = mediaAssetRegistry(ownerUid).doc(assetId);
    await admin.firestore().runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const existing = snapshot.exists ? snapshot.data() || {} : {};
      const registeredGeneration = String(existing.storageGeneration || '');
      const deletedGeneration = String(object.generation || '');
      if (
        registeredGeneration
        && deletedGeneration
        && registeredGeneration !== deletedGeneration
      ) {
        return;
      }

      const referenceCount = Number(existing.referenceCount || 0);
      transaction.set(ref, {
        assetId,
        ownerUid,
        bucket: bucketName,
        storagePath,
        status: referenceCount > 0 ? 'missing' : 'deleted',
        deletedAt: admin.firestore.Timestamp.now(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    });
  }
);

exports.reconcileMediaAssetRegistry = onSchedule(
  {
    schedule: '17 3 * * *',
    timeZone: 'UTC',
    region: 'us-central1',
    timeoutSeconds: 540,
    memory: '1GiB',
    maxInstances: 1,
    retryCount: 2
  },
  async () => {
    const totals = await reconcileAllMediaAssets();
    if (totals.deleteErrors > 0) {
      throw new Error(`media_asset_delete_errors:${totals.deleteErrors}`);
    }
  }
);

async function deleteJournalRecordsForCycle(appId, userId, cycleId) {
  const journal = admin.firestore().collection(
    `artifacts/${appId}/users/${userId}/journal`
  );
  const snapshot = await journal.where('cycleId', '==', cycleId).get();
  if (snapshot.empty) return 0;

  const bulkWriter = admin.firestore().bulkWriter();
  snapshot.docs.forEach((item) => bulkWriter.delete(item.ref));
  await bulkWriter.close();
  return snapshot.size;
}

exports.cleanupDeletedUserCycle = onDocumentDeleted(
  'artifacts/{appId}/users/{userId}/cycles/{cycleId}',
  async (event) => {
    const deletedRef = event.data?.ref;
    if (!deletedRef) return;
    await Promise.all([
      admin.firestore().recursiveDelete(deletedRef),
      deleteJournalRecordsForCycle(
        event.params.appId,
        event.params.userId,
        event.params.cycleId
      )
    ]);
  }
);

exports.cleanupDeletedManualClient = onDocumentDeleted(
  'artifacts/{appId}/users/{trainerUid}/clients/{clientId}',
  async (event) => {
    const deletedRef = event.data?.ref;
    if (!deletedRef) return;
    await admin.firestore().recursiveDelete(deletedRef);
  }
);

exports.cleanupDeletedManualClientCycle = onDocumentDeleted(
  'artifacts/{appId}/users/{trainerUid}/clients/{clientId}/cycles/{cycleId}',
  async (event) => {
    const deletedRef = event.data?.ref;
    if (!deletedRef) return;

    const clientJournal = admin.firestore().collection(
      `artifacts/${event.params.appId}/users/${event.params.trainerUid}/clients/${event.params.clientId}/journal`
    );
    const journalSnapshot = await clientJournal.where('cycleId', '==', event.params.cycleId).get();
    const bulkWriter = admin.firestore().bulkWriter();
    journalSnapshot.docs.forEach((item) => bulkWriter.delete(item.ref));

    await Promise.all([
      admin.firestore().recursiveDelete(deletedRef),
      bulkWriter.close()
    ]);
  }
);

function supplementWriterScore(entry) {
  const serverMs = typeof entry?.updatedAt?.toMillis === 'function'
    ? entry.updatedAt.toMillis()
    : Number(entry?.updatedAt || 0);
  const clientMs = Number(entry?.clientUpdatedAt || 0);
  if (serverMs > 0 && clientMs > 0) {
    const skew = 5 * 60 * 1000;
    return Math.max(serverMs - skew, Math.min(clientMs, serverMs + skew));
  }
  return clientMs || serverMs || 0;
}

async function compactSupplementDoseWriters(documentRef) {
  if (!documentRef) return;
  await admin.firestore().runTransaction(async (tx) => {
    const snapshot = await tx.get(documentRef);
    if (!snapshot.exists) return;
    const cells = snapshot.data()?.cells;
    if (!cells || typeof cells !== 'object') return;

    const patch = {};
    Object.entries(cells).forEach(([cellKey, cell]) => {
      const writers = cell?.writers;
      if (!writers || typeof writers !== 'object') return;
      const entries = Object.entries(writers);
      if (entries.length <= 3) return;
      entries.sort((a, b) => {
        const scoreDiff = supplementWriterScore(b[1]) - supplementWriterScore(a[1]);
        return scoreDiff || String(b[0]).localeCompare(String(a[0]));
      });
      patch[`cells.${cellKey}.writers`] = Object.fromEntries(entries.slice(0, 3));
    });

    if (Object.keys(patch).length) {
      tx.update(documentRef, patch);
    }
  });
}

async function compactSupplementStructureOperations(documentRef) {
  if (!documentRef) return;
  const collectionRef = documentRef.parent;
  const baseRef = collectionRef.doc('structure_base_v3');
  const legacySnapshotRef = collectionRef.doc('structure_server_compacted');

  await admin.firestore().runTransaction(async (tx) => {
    const [baseSnapshot, operationSnapshot, checkpointSnapshot] = await Promise.all([
      tx.get(baseRef),
      tx.get(
        collectionRef
          .where('kind', '==', 'structure-op-v3')
          .orderBy('updatedAt', 'asc')
          .orderBy(FieldPath.documentId(), 'asc')
          .limit(SUPPLEMENT_STRUCTURE_COMPACTION_BATCH_SIZE + 1)
      ),
      tx.get(
        collectionRef
          .where('kind', '==', 'structure-checkpoint-v3')
          .limit(SUPPLEMENT_STRUCTURE_CHECKPOINT_LIMIT)
      )
    ]);
    const currentBase = baseSnapshot.exists ? baseSnapshot.data() : {};
    const hasPersistedConflicts = Array.isArray(currentBase?.replayState?.conflicts)
      && currentBase.replayState.conflicts.length > 0;
    const hasCheckpointConflicts = checkpointSnapshot.docs.some((item) => (
      Array.isArray(item.data()?.conflicts)
      && item.data().conflicts.length > 0
    ));
    const minimumOperationCount = hasPersistedConflicts || hasCheckpointConflicts
      ? 1
      : SUPPLEMENT_STRUCTURE_COMPACTION_THRESHOLD;
    if (operationSnapshot.size < minimumOperationCount) {
      return;
    }

    const selection = selectSupplementStructureCheckpoint({
      operations: operationSnapshot.docs.map((item) => ({
        id: item.id,
        ...item.data()
      })),
      checkpoints: checkpointSnapshot.docs.map((item) => ({
        id: item.id,
        ...item.data()
      })),
      baseGeneration: Number(currentBase?.generation || 0),
      minimumOperationCount
    });
    if (!selection) return;

    const nextGeneration = Number(currentBase?.generation || 0) + 1;
    const serverTimestamp = FieldValue.serverTimestamp();
    const compactedPlan = selection.checkpoint.plan;
    tx.set(baseRef, {
      kind: 'structure-base-v3',
      schemaVersion: 3,
      generation: nextGeneration,
      plan: compactedPlan,
      replayState: selection.checkpoint.replayState || {},
      compactedOperationIds: selection.operationIds,
      updatedAt: serverTimestamp
    }, { merge: false });
    // Old installed builds still read structure-v2, so keep one materialized fallback.
    tx.set(legacySnapshotRef, {
      kind: 'structure-v2',
      plan: compactedPlan,
      clientUpdatedAt: Date.now(),
      updatedAt: serverTimestamp
    }, { merge: false });
    operationSnapshot.docs.forEach((item) => {
      const operationId = String(item.data()?.operationId || item.id || '').trim();
      if (selection.operationIdSet.has(operationId)) {
        tx.delete(item.ref);
      }
    });
    checkpointSnapshot.docs.forEach((item) => {
      if (Number(item.data()?.baseGeneration || 0) === Number(currentBase?.generation || 0)) {
        tx.delete(item.ref);
      }
    });
  });
}

function supplementStructureConflictDocumentId(conflictKey) {
  return `structure_conflict_${crypto
    .createHash('sha256')
    .update(String(conflictKey || ''), 'utf8')
    .digest('hex')
    .slice(0, 40)}`;
}

async function syncSupplementStructureConflictDocuments(baseSnapshot) {
  if (!baseSnapshot?.exists || baseSnapshot.data()?.kind !== 'structure-base-v3') return;
  const collectionRef = baseSnapshot.ref.parent;
  await admin.firestore().runTransaction(async (tx) => {
    const [currentBaseSnapshot, existingSnapshot] = await Promise.all([
      tx.get(baseSnapshot.ref),
      tx.get(collectionRef.where('kind', '==', 'structure-conflict-v3'))
    ]);
    if (
      !currentBaseSnapshot.exists
      || currentBaseSnapshot.data()?.kind !== 'structure-base-v3'
    ) {
      return;
    }

    const baseData = currentBaseSnapshot.data() || {};
    const conflicts = Array.isArray(baseData.replayState?.conflicts)
      ? baseData.replayState.conflicts.filter((conflict) => conflict?.key)
      : [];
    const activeDocumentIds = new Set();
    const serverTimestamp = FieldValue.serverTimestamp();

    conflicts.forEach((conflict) => {
      const conflictKey = String(conflict.key || '').trim();
      if (!conflictKey) return;
      const documentId = supplementStructureConflictDocumentId(conflictKey);
      activeDocumentIds.add(documentId);
      tx.set(collectionRef.doc(documentId), {
        kind: 'structure-conflict-v3',
        schemaVersion: 4,
        status: 'open',
        conflictKey,
        conflict,
        baseGeneration: Math.max(0, Number(baseData.generation || 0)),
        updatedAt: serverTimestamp
      }, { merge: false });
    });

    existingSnapshot.docs.forEach((snapshot) => {
      if (!activeDocumentIds.has(snapshot.id)) {
        tx.delete(snapshot.ref);
      }
    });
  });
}

exports.compactUserSupplementDoseWriters = onDocumentWritten(
  'artifacts/{appId}/users/{userId}/cycles/{cycleId}/supplements/{dayId}',
  async (event) => compactSupplementDoseWriters(event.data?.after?.ref)
);

exports.compactManualClientSupplementDoseWriters = onDocumentWritten(
  'artifacts/{appId}/users/{trainerUid}/clients/{clientId}/cycles/{cycleId}/supplements/{dayId}',
  async (event) => compactSupplementDoseWriters(event.data?.after?.ref)
);

exports.compactUserSupplementStructureOperations = onDocumentWritten(
  'artifacts/{appId}/users/{userId}/cycles/{cycleId}/supplements/{docId}',
  async (event) => {
    const snapshot = event.data?.after;
    const kind = snapshot?.exists ? snapshot.data()?.kind : '';
    if (kind === 'structure-base-v3') {
      await syncSupplementStructureConflictDocuments(snapshot);
      return;
    }
    if (!['structure-op-v3', 'structure-checkpoint-v3'].includes(kind)) return;
    await compactSupplementStructureOperations(snapshot.ref);
  }
);

exports.compactManualClientSupplementStructureOperations = onDocumentWritten(
  'artifacts/{appId}/users/{trainerUid}/clients/{clientId}/cycles/{cycleId}/supplements/{docId}',
  async (event) => {
    const snapshot = event.data?.after;
    const kind = snapshot?.exists ? snapshot.data()?.kind : '';
    if (kind === 'structure-base-v3') {
      await syncSupplementStructureConflictDocuments(snapshot);
      return;
    }
    if (!['structure-op-v3', 'structure-checkpoint-v3'].includes(kind)) return;
    await compactSupplementStructureOperations(snapshot.ref);
  }
);

