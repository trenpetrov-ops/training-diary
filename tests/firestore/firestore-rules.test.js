import fs from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';

// Keep the Rules Unit Testing clients in the same isolated project as both emulators.
// This is required for Storage Rules that read linked-trainer access from Firestore.
const PROJECT_ID = 'demo-training-diary-rules';
const APP_ID = PROJECT_ID;
let testEnv;

function userPath(uid, suffix = '') {
    return `artifacts/${APP_ID}/users/${uid}${suffix ? `/${suffix}` : ''}`;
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
});

afterAll(async () => {
    await testEnv.cleanup();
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

        const trainerDb = testEnv.authenticatedContext('trainer').firestore();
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
        const strangerDb = testEnv.authenticatedContext('stranger').firestore();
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

        const trainerDb = testEnv.authenticatedContext('trainer').firestore();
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
        const ownerDb = testEnv.authenticatedContext('owner').firestore();
        const ticketRef = doc(ownerDb, userPath('owner', 'supportTickets/ticket-1'));
        await assertSucceeds(setDoc(ticketRef, {
            status: 'new',
            message: 'Подробное описание ошибки',
            attachments: [],
            user: { uid: 'owner' }
        }));
        await assertFails(updateDoc(ticketRef, { status: 'closed' }));
    });

    it('rejects malformed or foreign support tickets', async () => {
        const ownerDb = testEnv.authenticatedContext('owner').firestore();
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
        const ownerDb = testEnv.authenticatedContext('owner').firestore();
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
});

describe('storage rules', () => {
    const imageBytes = new Uint8Array([137, 80, 78, 71]);

    it('allows an owner but denies an unrelated user', async () => {
        const ownerStorage = testEnv.authenticatedContext('owner').storage();
        const strangerStorage = testEnv.authenticatedContext('stranger').storage();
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

        const trainerStorage = testEnv.authenticatedContext('trainer').storage();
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

        const trainerStorage = testEnv.authenticatedContext('trainer').storage();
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
});
