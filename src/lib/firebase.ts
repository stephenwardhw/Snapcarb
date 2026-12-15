import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

// In-memory session markers only (persistent session lives in an HttpOnly cookie backed by PostgreSQL user_sessions)
let inMemoryLocalToken: string | null = null;
let hasCookieSession = false;

export function setLocalSessionToken(token: string | null): void {
  inMemoryLocalToken = token;
}

export function getLocalSessionToken(): string | null {
  return inMemoryLocalToken;
}

export function setHasCookieSession(active: boolean): void {
  hasCookieSession = active;
}

export function getHasCookieSession(): boolean {
  return hasCookieSession;
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export const logOut = async () => {
  if (inMemoryLocalToken || hasCookieSession) {
    try {
      const headers: Record<string, string> = {
        'X-Requested-With': 'SnapCarb',
      };
      if (inMemoryLocalToken) {
        headers['Authorization'] = `Bearer ${inMemoryLocalToken}`;
      }
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
    } catch {
      // ignore network error on sign-out
    }
    inMemoryLocalToken = null;
    hasCookieSession = false;
  }
  if (auth.currentUser) {
    await signOut(auth);
  }
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'SnapCarb');

  if (inMemoryLocalToken) {
    headers.set('Authorization', `Bearer ${inMemoryLocalToken}`);
  } else if (!hasCookieSession) {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User must be signed in.');
    }
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(input, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  if (res.status === 401 && !inMemoryLocalToken && hasCookieSession) {
    hasCookieSession = false;
  }

  return res;
}
