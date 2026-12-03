import fs from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { deleteObject, ref, uploadBytes } from 'firebase/storage';

// Keep the Rules Unit Testing clients in the same isolated project as both emulators.
// This is required for Storage Rules that read linked-trainer access from Firestore.
const PROJECT_ID = 'demo-training-diary-rules';
const APP_ID = PROJECT_ID;
let testEnv;

function userPath(uid, suffix = '') {
    return `artifacts/${APP_ID}/users/${uid}${suffix ? `/${suffix}` : ''}`;
}

function sessionDeviceHash(uid) {
    return `test-device-hash-${uid}`;
}

function authenticatedUser(uid, overrides = {}) {
    return testEnv.authenticatedContext(uid, {
        tdSessionVersion: overrides.sessionVersion ?? 1,
        tdSessionDeviceHash: overrides.deviceHash ?? sessionDeviceHash(uid)
    });
}

async function seedActiveSession(uid, options = {}) {
    const version = options.version ?? 1;
    const deviceHash = options.deviceHash ?? sessionDeviceHash(uid);
    await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        await Promise.all([
            setDoc(doc(db, userPath(uid, 'private/authSession')), {
                version,
                activeDeviceHash: deviceHash,
                activeDeviceId: `device-${uid}`
            }),
            setDoc(doc(
                db,
                `artifacts/training-diary-51f0f/users/${uid}/private/authSession`
            ), {
                version,
                activeDeviceHash: deviceHash,
                activeDeviceId: `device-${uid}`
            })
        ]);
    });
}

beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        firestore: {
            rules: await fs.readFile(new URL('../../firestore.rules', import.meta.url), 'utf8')
        },
        storage: {
            rules: await fs.readFile(new URL('../../storage.rules', import.meta.url), 'utf8')
        }
    });
});

beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.clearStorage();
    await Promise.all(
        ['owner', 'client', 'trainer', 'stranger'].map((uid) => seedActiveSession(uid))
    );
});

afterAll(async () => {
    await testEnv.cleanup();
});

describe('exclusive session write rules', () => {
    it('allows reads but blocks writes from a revoked session version', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(doc(context.firestore(), userPath('owner', 'cycles/cycle-1')), {
                name: 'Current'
            });
        });

        const staleDb = authenticatedUser('owner', {
            sessionVersion: 0,
            deviceHash: 'stale-device'
        }).firestore();
        const cycleRef = doc(staleDb, userPath('owner', 'cycles/cycle-1'));
        await assertSucceeds(getDoc(cycleRef));
        await assertFails(updateDoc(cycleRef, { name: 'Stale overwrite' }));
    });

    it('does not let an app client rewrite the server session document', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        await assertFails(updateDoc(
            doc(ownerDb, userPath('owner', 'private/authSession')),
            { version: 99 }
        ));
    });

    it('blocks Storage uploads from a stale session token', async () => {
        const staleStorage = authenticatedUser('owner', {
            sessionVersion: 2,
            deviceHash: 'old-device-hash'
        }).storage();
        await assertFails(uploadBytes(
            ref(staleStorage, 'users/owner/reports/stale.png'),
            new Uint8Array([137, 80, 78, 71]),
            { contentType: 'image/png' }
        ));
    });
});

describe('private action history rules', () => {
    it('allows the active owner to read and write private activity documents', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        const activityRef = doc(
            ownerDb,
            userPath('owner', 'private/activity_test-owner')
        );

        await assertSucceeds(setDoc(activityRef, {
            schemaVersion: 1,
            ownerUid: 'owner',
            title: 'Изменён вес в подходе',
            state: 'done',
            createdAt: 1_000,
            updatedAt: 1_000
        }));
        await assertSucceeds(getDoc(activityRef));
    });

    it('blocks another user from reading or writing owner action history', async () => {
        const strangerDb = authenticatedUser('stranger').firestore();
        const activityRef = doc(
            strangerDb,
            userPath('owner', 'private/activity_test-stranger')
        );

        await assertFails(getDoc(activityRef));
        await assertFails(setDoc(activityRef, {
            ownerUid: 'owner',
            title: 'Поддельная запись'
        }));
    });

    it('blocks an action-history write from a stale owner session', async () => {
        const staleDb = authenticatedUser('owner', {
            sessionVersion: 2,
            deviceHash: 'stale-device'
        }).firestore();

        await assertFails(setDoc(
            doc(staleDb, userPath('owner', 'private/activity_test-stale')),
            {
                ownerUid: 'owner',
                title: 'Запись старой сессии'
            }
        ));
    });
});

describe('manual Apple Health rules', () => {
    function manualHealthPayload(overrides = {}) {
        return {
            date: '2026-07-31',
            steps: 8400,
            activeKcal: 640,
            restingKcal: 1780,
            totalBurned: 2420,
            exerciseMinutes: 0,
            distanceKm: 0,
            heartRateAvg: 0,
            standHours: null,
            source: 'manual',
            importSchemaVersion: 2,
            updatedAt: serverTimestamp(),
            ...overrides
        };
    }

    it('allows the active owner to save validated manual activity data', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        await assertSucceeds(setDoc(
            doc(ownerDb, userPath('owner', 'healthDaily/2026-07-31')),
            manualHealthPayload()
        ));
    });

    it('allows a validated replacement to clean stale import fields', async () => {
        const healthPath = userPath('owner', 'healthDaily/2026-07-31');
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(doc(context.firestore(), healthPath), {
                ...manualHealthPayload({
                    source: 'apple_shortcuts',
                    importRequestId: 'legacy-import',
                    importStartedAt: 1_000,
                    legacyUnexpectedField: true
                }),
                updatedAt: new Date('2026-07-31T10:00:00.000Z')
            });
        });

        const ownerDb = authenticatedUser('owner').firestore();
        await assertSucceeds(setDoc(
            doc(ownerDb, healthPath),
            manualHealthPayload({ activeKcal: 700, totalBurned: 2480 })
        ));
        const stored = (await getDoc(doc(ownerDb, healthPath))).data();
        expect(stored?.source).toBe('manual');
        expect(stored?.activeKcal).toBe(700);
        expect(stored).not.toHaveProperty('legacyUnexpectedField');
        expect(stored).not.toHaveProperty('importRequestId');
    });

    it('blocks foreign, malformed and forged Apple Health writes', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        const strangerDb = authenticatedUser('stranger').firestore();
        const healthPath = userPath('owner', 'healthDaily/2026-07-31');

        await assertFails(setDoc(doc(strangerDb, healthPath), manualHealthPayload()));
        await assertFails(setDoc(
            doc(ownerDb, healthPath),
            manualHealthPayload({ source: 'apple_shortcuts' })
        ));
        await assertFails(setDoc(
            doc(ownerDb, healthPath),
            manualHealthPayload({ steps: -1 })
        ));
        await assertFails(setDoc(
            doc(ownerDb, healthPath),
            manualHealthPayload({ unexpectedField: true })
        ));
    });
});

describe('cycle access rules', () => {
    it('limits a linked trainer to allowed cycles', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            const db = context.firestore();
            await setDoc(doc(db, userPath('client', 'cycles/allowed')), { name: 'Allowed' });
            await setDoc(doc(db, userPath('client', 'cycles/denied')), { name: 'Denied' });
            await setDoc(doc(db, userPath('client', 'linkedTrainers/trainer')), {
                active: true,
                fullCycleAccess: false,
                mealLibraryAccess: false,
                allowedCycleIds: ['allowed']
            });
        });

        const trainerDb = authenticatedUser('trainer').firestore();
        await assertSucceeds(getDoc(doc(trainerDb, userPath('client', 'cycles/allowed'))));
        await assertFails(getDoc(doc(trainerDb, userPath('client', 'cycles/denied'))));
    });

    it('denies unrelated users', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(
                doc(context.firestore(), userPath('owner', 'cycles/private-cycle')),
                { name: 'Private' }
            );
        });
        const strangerDb = authenticatedUser('stranger').firestore();
        await assertFails(getDoc(doc(strangerDb, userPath('owner', 'cycles/private-cycle'))));
    });

    it('allows a linked trainer to write only an allowed cycle', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            const db = context.firestore();
            await setDoc(doc(db, userPath('client', 'cycles/allowed')), { name: 'Allowed' });
            await setDoc(doc(db, userPath('client', 'cycles/denied')), { name: 'Denied' });
            await setDoc(doc(db, userPath('client', 'linkedTrainers/trainer')), {
                active: true,
                fullCycleAccess: false,
                mealLibraryAccess: false,
                allowedCycleIds: ['allowed']
            });
        });

        const trainerDb = authenticatedUser('trainer').firestore();
        await assertSucceeds(updateDoc(
            doc(trainerDb, userPath('client', 'cycles/allowed')),
            { name: 'Updated by trainer' }
        ));
        await assertFails(updateDoc(
            doc(trainerDb, userPath('client', 'cycles/denied')),
            { name: 'Must fail' }
        ));
    });
});

describe('support and global catalog rules', () => {
    it('allows creating a valid own ticket but not rewriting its status', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        const ticketRef = doc(ownerDb, userPath('owner', 'supportTickets/ticket-1'));
        await assertSucceeds(setDoc(ticketRef, {
            status: 'new',
            message: 'Подробное описание ошибки',
            attachments: [],
            user: { uid: 'owner' },
            __tdSync: {
                schemaVersion: 1,
                operationId: 'ticket-op',
                mutationAt: 1000,
                sessionVersion: 1,
                clockTrusted: true
            }
        }));
        await assertFails(updateDoc(ticketRef, { status: 'closed' }));
    });

    it('rejects malformed or foreign support tickets', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        await assertFails(setDoc(
            doc(ownerDb, userPath('owner', 'supportTickets/short-message')),
            {
                status: 'new',
                message: 'short',
                attachments: [],
                user: { uid: 'owner' }
            }
        ));
        await assertFails(setDoc(
            doc(ownerDb, userPath('owner', 'supportTickets/foreign-user')),
            {
                status: 'new',
                message: 'Detailed support request',
                attachments: [],
                user: { uid: 'another-user' }
            }
        ));
    });

    it('requires the deterministic document id for barcode products', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        const payload = {
            name: 'Product',
            nameLower: 'product',
            createdByUid: 'owner',
            createdAt: 1,
            barcode: '12345678'
        };
        await assertFails(setDoc(
            doc(ownerDb, `artifacts/${APP_ID}/globalFoodCatalog/random-id`),
            payload
        ));
        await assertSucceeds(setDoc(
            doc(ownerDb, `artifacts/${APP_ID}/globalFoodCatalog/barcode_12345678`),
            payload
        ));
    });

    it('keeps server migration progress hidden from app clients', async () => {
        const migrationPath = `artifacts/${APP_ID}/systemMigrations/globalFoodSearchTokensV1`;
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(doc(context.firestore(), migrationPath), {
                status: 'running',
                scanned: 100
            });
        });

        const ownerDb = authenticatedUser('owner').firestore();
        await assertFails(getDoc(doc(ownerDb, migrationPath)));
        await assertFails(setDoc(doc(ownerDb, migrationPath), {
            status: 'completed'
        }));
    });
});

describe('media asset registry rules', () => {
    it('keeps the server registry hidden and immutable for app clients', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(
                doc(context.firestore(), userPath('owner', 'mediaAssets/asset-1')),
                {
                    storagePath: 'users/owner/reports/photo.jpg',
                    referenceCount: 1,
                    status: 'active'
                }
            );
        });

        const ownerDb = authenticatedUser('owner').firestore();
        const strangerDb = authenticatedUser('stranger').firestore();
        const registryRef = doc(ownerDb, userPath('owner', 'mediaAssets/asset-1'));

        await assertFails(getDoc(registryRef));
        await assertFails(updateDoc(registryRef, { referenceCount: 0 }));
        await assertFails(setDoc(
            doc(ownerDb, userPath('owner', 'mediaAssets/client-created')),
            { status: 'active', referenceCount: 99 }
        ));
        await assertFails(getDoc(
            doc(strangerDb, userPath('owner', 'mediaAssets/asset-1'))
        ));
    });
});

describe('supplement structure operation rules', () => {
    it('allows an immutable operation and rejects rewriting or deleting it', async () => {
        const ownerDb = authenticatedUser('owner').firestore();
        const operationRef = doc(
            ownerDb,
            userPath('owner', 'cycles/cycle-1/supplements/structure_op_test')
        );
        const operation = {
            kind: 'structure-op-v3',
            schemaVersion: 3,
            operationId: 'test',
            deviceId: 'phone',
            clientUpdatedAt: 1000,
            updatedAt: 1000,
            changes: {
                entities: { upserts: [], deletes: [] },
                days: { upserts: [], deletes: [] },
                merges: { upserts: [], deletes: [] }
            },
            __tdSync: {
                schemaVersion: 1,
                operationId: 'structure-op',
                mutationAt: 1000,
                sessionVersion: 1,
                clockTrusted: true
            }
        };

        await assertSucceeds(setDoc(operationRef, operation));
        await assertSucceeds(setDoc(operationRef, {
            ...operation,
            updatedAt: 1100
        }));
        await assertFails(updateDoc(operationRef, {
            changes: {
                entities: {
                    upserts: [{ id: 'changed', fields: {} }],
                    deletes: []
                },
                days: { upserts: [], deletes: [] },
                merges: { upserts: [], deletes: [] }
            }
        }));
        await assertFails(deleteDoc(operationRef));
    });

    it('keeps compacted bases and open conflicts server-managed', async () => {
        const basePath = userPath(
            'owner',
            'cycles/cycle-1/supplements/structure_base_v3'
        );
        const conflictPath = userPath(
            'owner',
            'cycles/cycle-1/supplements/structure_conflict_test'
        );
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await Promise.all([
                setDoc(doc(context.firestore(), basePath), {
                    kind: 'structure-base-v3',
                    generation: 1,
                    plan: { supplements: [], data: [], doseMerges: [] }
                }),
                setDoc(doc(context.firestore(), conflictPath), {
                    kind: 'structure-conflict-v3',
                    conflictKey: 'supplement:test:name',
                    status: 'open'
                })
            ]);
        });

        const ownerDb = authenticatedUser('owner').firestore();
        await assertFails(updateDoc(doc(ownerDb, basePath), { generation: 99 }));
        await assertFails(deleteDoc(doc(ownerDb, conflictPath)));
        await assertFails(setDoc(
            doc(ownerDb, userPath(
                'owner',
                'cycles/cycle-1/supplements/structure_conflict_fake'
            )),
            {
                kind: 'structure-conflict-v3',
                conflictKey: 'fake'
            }
        ));
    });
});

describe('storage rules', () => {
    const imageBytes = new Uint8Array([137, 80, 78, 71]);

    it('allows an owner but denies an unrelated user', async () => {
        const ownerStorage = authenticatedUser('owner').storage();
        const strangerStorage = authenticatedUser('stranger').storage();
        await assertSucceeds(uploadBytes(
            ref(ownerStorage, 'users/owner/reports/photo.png'),
            imageBytes,
            { contentType: 'image/png' }
        ));
        await assertFails(uploadBytes(
            ref(strangerStorage, 'users/owner/reports/foreign.png'),
            imageBytes,
            { contentType: 'image/png' }
        ));
    });

    it('allows an active linked trainer to upload client media', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(
                doc(
                    context.firestore(),
                    'artifacts/training-diary-51f0f/users/client/linkedTrainers/trainer'
                ),
                {
                    active: true,
                    fullCycleAccess: false,
                    allowedCycleIds: ['cycle-1']
                }
            );
        });

        const trainerStorage = authenticatedUser('trainer').storage();
        await assertSucceeds(uploadBytes(
            ref(trainerStorage, 'users/client/programs/exercise.png'),
            imageBytes,
            {
                contentType: 'image/png',
                customMetadata: {
                    uploaderUid: 'trainer',
                    ownerUid: 'client',
                    cycleId: 'cycle-1'
                }
            }
        ));
    });

    it('denies a linked trainer media from a cycle outside allowedCycleIds', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(
                doc(
                    context.firestore(),
                    'artifacts/training-diary-51f0f/users/client/linkedTrainers/trainer'
                ),
                {
                    active: true,
                    fullCycleAccess: false,
                    allowedCycleIds: ['cycle-1']
                }
            );
        });

        const trainerStorage = authenticatedUser('trainer').storage();
        await assertFails(uploadBytes(
            ref(trainerStorage, 'users/client/programs/denied.png'),
            imageBytes,
            {
                contentType: 'image/png',
                customMetadata: {
                    uploaderUid: 'trainer',
                    ownerUid: 'client',
                    cycleId: 'cycle-2'
                }
            }
        ));
    });

    it('denies physical deletion to both the owner and an active trainer', async () => {
        await testEnv.withSecurityRulesDisabled(async (context) => {
            await setDoc(
                doc(
                    context.firestore(),
                    'artifacts/training-diary-51f0f/users/client/linkedTrainers/trainer'
                ),
                {
                    active: true,
                    fullCycleAccess: false,
                    allowedCycleIds: ['cycle-1']
                }
            );
        });

        const ownerStorage = authenticatedUser('client').storage();
        const trainerStorage = authenticatedUser('trainer').storage();
        const objectPath = 'users/client/programs/server-managed-delete.png';
        await assertSucceeds(uploadBytes(
            ref(ownerStorage, objectPath),
            imageBytes,
            {
                contentType: 'image/png',
                customMetadata: {
                    uploaderUid: 'client',
                    ownerUid: 'client',
                    cycleId: 'cycle-1'
                }
            }
        ));

        await assertFails(deleteObject(ref(ownerStorage, objectPath)));
        await assertFails(deleteObject(ref(trainerStorage, objectPath)));
    });

    it('keeps existing media immutable for app clients', async () => {
        const ownerStorage = authenticatedUser('owner').storage();
        const objectRef = ref(ownerStorage, 'users/owner/reports/immutable.png');
        await assertSucceeds(uploadBytes(
            objectRef,
            imageBytes,
            { contentType: 'image/png' }
        ));
        await assertFails(uploadBytes(
            objectRef,
            new Uint8Array([1, 2, 3, 4]),
            { contentType: 'image/png' }
        ));
    });
});
