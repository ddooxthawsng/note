import { initializeApp, type FirebaseApp } from 'firebase/app'
import { getAuth, type Auth } from 'firebase/auth'
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  type Firestore,
} from 'firebase/firestore'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

/** True once real keys are present in .env.local. */
export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId,
)

function initFirestoreDb(firebaseApp: FirebaseApp): { db: Firestore; persistent: boolean } {
  try {
    return {
      db: initializeFirestore(firebaseApp, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      }),
      persistent: true,
    }
  } catch {
    try {
      return {
        db: initializeFirestore(firebaseApp, {
          localCache: persistentLocalCache({
            tabManager: persistentSingleTabManager({}),
          }),
        }),
        persistent: true,
      }
    } catch {
      return { db: getFirestore(firebaseApp), persistent: false }
    }
  }
}

let app: FirebaseApp | undefined
let auth: Auth | undefined
let db: Firestore | undefined
let isOfflinePersistenceEnabled = false
if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig)
  auth = getAuth(app)
  const initialized = initFirestoreDb(app)
  db = initialized.db
  isOfflinePersistenceEnabled = initialized.persistent
} else {
  // eslint-disable-next-line no-console
  console.warn(
    '[Tool] Firebase not configured. Fill VITE_FIREBASE_* in .env.local to enable auth & data.',
  )
}

export { app, auth, db, isOfflinePersistenceEnabled }
