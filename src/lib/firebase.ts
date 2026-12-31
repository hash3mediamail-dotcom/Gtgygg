import { registerPlugin } from '@capacitor/core';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithCredential,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { isNativeAndroidApp } from './platform';

interface NativeGoogleAuthPlugin {
  signIn(options: { serverClientId: string }): Promise<{
    idToken: string;
    email?: string;
    displayName?: string;
    photoUrl?: string;
  }>;
  signOut(): Promise<void>;
}

const NativeGoogleAuth = registerPlugin<NativeGoogleAuthPlugin>('NativeGoogleAuth');

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Auto-detect long-polling so Cloud Firestore connects reliably inside sandboxed
// iframes, Android Chrome/WebViews, and proxies where WebChannel streaming fails.
export const db: Firestore = (() => {
  const dbId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
      ? firebaseConfig.firestoreDatabaseId
      : undefined;
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
      },
      dbId
    );
  } catch {
    return dbId ? getFirestore(app, dbId) : getFirestore(app);
  }
})();

// Prefer browserLocalPersistence (localStorage) before IndexedDB to prevent
// Firebase "DB_TIMEOUT (auth/internal-error)" on Android Chrome & WebViews.
export const auth: Auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: [
        browserLocalPersistence,
        browserSessionPersistence,
        indexedDBLocalPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
})();

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export { firebaseConfig };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    const message = error instanceof Error ? error.message : String(error);
    if (code === 'permission-denied' || code === 'unauthenticated') {
      return;
    }
    if (code === 'unavailable' || message.toLowerCase().includes('the client is offline')) {
      console.warn('Firestore backend temporarily unreachable; operating in offline mode.');
      return;
    }
    console.warn('Firestore connection check warning:', message);
  }
}

export async function signInWithGooglePopup(): Promise<{
  firebaseUser: FirebaseUser | null;
  idToken: string;
}> {
  // Always ensure fast localStorage persistence so Android Chrome IndexedDB won't time out
  await setPersistence(auth, browserLocalPersistence).catch(() => {});

  // Inside the Android APK, launch the native Android Google account chooser directly
  // so users pick an email already signed into their phone without opening a web page.
  if (isNativeAndroidApp()) {
    const nativeRes = await NativeGoogleAuth.signIn({
      serverClientId: firebaseConfig.oAuthClientId,
    });
    try {
      const credential = GoogleAuthProvider.credential(nativeRes.idToken);
      const userCred = await signInWithCredential(auth, credential);
      const fbIdToken = await userCred.user.getIdToken();
      return { firebaseUser: userCred.user, idToken: fbIdToken };
    } catch {
      return { firebaseUser: auth.currentUser, idToken: nativeRes.idToken };
    }
  }

  try {
    const credential = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    const idToken = await credential.user.getIdToken();
    return { firebaseUser: credential.user, idToken };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    // Automatic one-time retry on transient DB_TIMEOUT / auth/internal-error
    if (raw.includes('DB_TIMEOUT') || raw.includes('auth/internal-error')) {
      await new Promise((r) => setTimeout(r, 400));
      await setPersistence(auth, browserSessionPersistence).catch(() => {});
      const credential = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
      const idToken = await credential.user.getIdToken();
      return { firebaseUser: credential.user, idToken };
    }
    throw err;
  }
}

export async function getActiveFirebaseIdToken(timeoutMs = 1500): Promise<string | null> {
  try {
    if (auth.currentUser && auth.currentUser.emailVerified) {
      return await auth.currentUser.getIdToken();
    }
    return await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => {
        unsub();
        resolve(null);
      }, timeoutMs);
      const unsub = onAuthStateChanged(auth, async (fbUser) => {
        clearTimeout(timer);
        unsub();
        if (fbUser && fbUser.emailVerified) {
          try {
            resolve(await fbUser.getIdToken());
          } catch {
            resolve(null);
          }
        } else {
          resolve(null);
        }
      });
    });
  } catch {
    return null;
  }
}

export async function signOutFirebase(): Promise<void> {
  if (isNativeAndroidApp()) {
    await NativeGoogleAuth.signOut().catch(() => {});
  }
  if (auth.currentUser) {
    await firebaseSignOut(auth);
  }
}
