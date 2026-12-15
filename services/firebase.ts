import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      !String(firebaseConfig.apiKey).includes('your_') &&
      !String(firebaseConfig.projectId).includes('your-project')
  );
}

let app: firebase.app.App | null = null;
if (isFirebaseClientConfigured()) {
  app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
}

export const auth = app ? app.auth() : null;
export const googleProvider = new firebase.auth.GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export interface GoogleSignInResult {
  idToken: string;
  email: string;
  name: string;
}

export async function signInWithGoogleFirebase(): Promise<GoogleSignInResult> {
  if (Capacitor.isNativePlatform()) {
    let nativeRes: Awaited<ReturnType<typeof FirebaseAuthentication.signInWithGoogle>>;
    try {
      nativeRes = await FirebaseAuthentication.signInWithGoogle();
    } catch (primaryErr: any) {
      const msg = String(primaryErr?.message || primaryErr || '').toLowerCase();
      const userCancelled =
        (msg.includes('cancel') && !msg.includes('credential')) ||
        msg.includes('dismissed') ||
        msg.includes('12501');
      if (userCancelled) {
        throw primaryErr;
      }
      // Fallback to standard Google Play Services sign-in for older Android / unsupported Credential Manager devices
      nativeRes = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: false });
    }
    let firebaseIdToken = '';
    try {
      const tokenRes = await FirebaseAuthentication.getIdToken({ forceRefresh: true });
      firebaseIdToken = tokenRes?.token || '';
    } catch (_) {}

    let fallbackEmail = nativeRes?.user?.email || '';
    let fallbackName = nativeRes?.user?.displayName || '';

    if (!firebaseIdToken && auth && nativeRes?.credential?.idToken) {
      const credential = firebase.auth.GoogleAuthProvider.credential(nativeRes.credential.idToken);
      const userCred = await auth.signInWithCredential(credential);
      firebaseIdToken = (await userCred.user?.getIdToken(true)) || '';
      fallbackEmail = userCred.user?.email || fallbackEmail;
      fallbackName = userCred.user?.displayName || fallbackName;
    }

    if (!firebaseIdToken) {
      throw new Error('Failed to retrieve Firebase ID token from Google Sign-In on Android.');
    }

    return {
      idToken: firebaseIdToken,
      email: fallbackEmail,
      name: fallbackName,
    };
  }

  if (!auth || !isFirebaseClientConfigured()) {
    throw new Error(
      'Firebase is not configured. Add VITE_FIREBASE_* keys to your root .env.local and rebuild.'
    );
  }

  const popupRes = await auth.signInWithPopup(googleProvider);
  const firebaseIdToken = await popupRes.user?.getIdToken(true);
  if (!firebaseIdToken) {
    throw new Error('Failed to retrieve Firebase ID token from Google Sign-In.');
  }

  return {
    idToken: firebaseIdToken,
    email: popupRes.user?.email || '',
    name: popupRes.user?.displayName || '',
  };
}

export async function signOutFirebase(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await FirebaseAuthentication.signOut();
    }
    if (auth) {
      await auth.signOut();
    }
  } catch (_) {}
}
