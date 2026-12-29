import { invoke } from '@tauri-apps/api/core';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { bridgeOpenExternalUrl } from '../platform/bridge';
import type {
  AppConfig,
  PlayHistoryEntry,
  Track,
  UserLibraryData,
  UserPlaylist,
} from '../types';
import {
  GOOGLE_WEB_CLIENT_ID,
  getFirebaseAuth,
  getFirebaseDb,
  isFirebaseConfigured,
} from './firebaseConfig';

export interface CloudUser {
  uid: string;
  email: string;
}

export interface SyncedSettings {
  backgroundStyle: AppConfig['backgroundStyle'];
  reactivityLevel: AppConfig['reactivityLevel'];
  youtubeApiKey: string;
  ultraHdCovers: boolean;
  animatedCovers: boolean;
  lufsEnabled: boolean;
  lyricsOffsetMs: number;
  translationLang: string;
  enableFreeLibraries: boolean;
  closeToTray: boolean;
}

const MAX_SYNC_HISTORY = 200;

function sanitizeForFirestore<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (v === undefined ? null : v))
  ) as T;
}

export function extractSyncedSettings(cfg: AppConfig): SyncedSettings {
  return {
    backgroundStyle: cfg.backgroundStyle,
    reactivityLevel: cfg.reactivityLevel,
    youtubeApiKey: cfg.youtubeApiKey ?? '',
    ultraHdCovers: cfg.ultraHdCovers,
    animatedCovers: cfg.animatedCovers,
    lufsEnabled: cfg.lufsEnabled,
    lyricsOffsetMs: cfg.lyricsOffsetMs,
    translationLang: cfg.translationLang,
    enableFreeLibraries: cfg.enableFreeLibraries,
    closeToTray: cfg.closeToTray,
  };
}

export function mergeUserLibraryData(
  local: UserLibraryData,
  remote: Partial<UserLibraryData> | null | undefined
): UserLibraryData {
  if (!remote) return local;

  // 1. Playlists: merge by id, newest updatedAt wins (tie-breaker: more tracks).
  const plMap = new Map<string, UserPlaylist>();
  for (const pl of local.playlists ?? []) {
    if (pl && pl.id) plMap.set(pl.id, pl);
  }
  for (const rpl of remote.playlists ?? []) {
    if (!rpl || !rpl.id) continue;
    const cur = plMap.get(rpl.id);
    if (!cur) {
      plMap.set(rpl.id, rpl);
    } else if (
      (rpl.updatedAt ?? 0) > (cur.updatedAt ?? 0) ||
      ((rpl.updatedAt ?? 0) === (cur.updatedAt ?? 0) &&
        (rpl.tracks?.length ?? 0) > (cur.tracks?.length ?? 0))
    ) {
      plMap.set(rpl.id, rpl);
    }
  }
  const playlists = Array.from(plMap.values()).sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
  );

  // 2. Favorites: union preserving order without duplicate track IDs.
  const favSeen = new Set<string>();
  const favorites: Track[] = [];
  for (const t of [...(local.favorites ?? []), ...(remote.favorites ?? [])]) {
    if (!t || !t.id || favSeen.has(t.id)) continue;
    favSeen.add(t.id);
    favorites.push(t);
  }

  // 3. History: merge by track.id keeping max playCount and latest lastPlayedAt.
  const histMap = new Map<string, PlayHistoryEntry>();
  for (const entry of [...(local.history ?? []), ...(remote.history ?? [])]) {
    if (!entry?.track?.id) continue;
    const id = entry.track.id;
    const prev = histMap.get(id);
    if (!prev) {
      histMap.set(id, {
        track: entry.track,
        playCount: entry.playCount ?? 1,
        lastPlayedAt: entry.lastPlayedAt ?? 0,
      });
    } else {
      const latestTrack =
        (entry.lastPlayedAt ?? 0) >= (prev.lastPlayedAt ?? 0) ? entry.track : prev.track;
      histMap.set(id, {
        track: latestTrack,
        playCount: Math.max(prev.playCount, entry.playCount ?? 1),
        lastPlayedAt: Math.max(prev.lastPlayedAt, entry.lastPlayedAt ?? 0),
      });
    }
  }
  const history = Array.from(histMap.values())
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, MAX_SYNC_HISTORY);

  return { playlists, favorites, history };
}

export function mergeSyncedSettings(
  local: AppConfig,
  remote: Partial<SyncedSettings> | null | undefined,
  localUpdatedAt: number,
  remoteUpdatedAt: number
): AppConfig {
  if (!remote) return local;
  const pickRemote = remoteUpdatedAt > localUpdatedAt;
  const base: AppConfig = pickRemote
    ? {
        ...local,
        backgroundStyle: remote.backgroundStyle ?? local.backgroundStyle,
        reactivityLevel: remote.reactivityLevel ?? local.reactivityLevel,
        ultraHdCovers: remote.ultraHdCovers ?? local.ultraHdCovers,
        animatedCovers: remote.animatedCovers ?? local.animatedCovers,
        lufsEnabled: remote.lufsEnabled ?? local.lufsEnabled,
        lyricsOffsetMs: remote.lyricsOffsetMs ?? local.lyricsOffsetMs,
        translationLang: remote.translationLang ?? local.translationLang,
        enableFreeLibraries: remote.enableFreeLibraries ?? local.enableFreeLibraries,
        closeToTray: remote.closeToTray ?? local.closeToTray,
      }
    : { ...local };

  // Never overwrite a non-empty YouTube API key with an empty string.
  const localKey = (local.youtubeApiKey ?? '').trim();
  const remoteKey = (remote.youtubeApiKey ?? '').trim();
  if (pickRemote && remoteKey) {
    base.youtubeApiKey = remoteKey;
  } else if (!localKey && remoteKey) {
    base.youtubeApiKey = remoteKey;
  } else {
    base.youtubeApiKey = localKey;
  }

  return base;
}

function toCloudUser(user: User | null): CloudUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email ?? '',
  };
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Correo o contraseña incorrectos.';
    case 'auth/email-already-in-use':
      return 'Ya existe una cuenta con ese correo.';
    case 'auth/weak-password':
      return 'La contraseña debe tener al menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'El correo no tiene un formato válido.';
    case 'auth/network-request-failed':
      return 'Sin conexión para contactar Firebase.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos. Espera un momento e inténtalo de nuevo.';
    default:
      return (err as Error)?.message || 'No se pudo completar la operación.';
  }
}

export function subscribeCloudAuth(cb: (user: CloudUser | null) => void): () => void {
  if (!isFirebaseConfigured()) {
    cb(null);
    return () => {};
  }
  const auth = getFirebaseAuth();
  if (!auth) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (u) => cb(toCloudUser(u)));
}

export async function cloudSignIn(email: string, password: string): Promise<CloudUser> {
  const auth = getFirebaseAuth();
  if (!auth) throw new Error('Firebase no está configurado en esta compilación.');
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return { uid: cred.user.uid, email: cred.user.email ?? email.trim() };
}

export async function cloudSignUp(email: string, password: string): Promise<CloudUser> {
  const auth = getFirebaseAuth();
  if (!auth) throw new Error('Firebase no está configurado en esta compilación.');
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  return { uid: cred.user.uid, email: cred.user.email ?? email.trim() };
}

export async function cloudResetPassword(email: string): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) throw new Error('Firebase no está configurado en esta compilación.');
  await sendPasswordResetEmail(auth, email.trim());
}

export async function cloudSignOut(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  await signOut(auth);
}

export async function cloudSignInWithGoogle(): Promise<CloudUser> {
  const auth = getFirebaseAuth();
  if (!auth) throw new Error('Firebase no está configurado en esta compilación.');
  const clientId = GOOGLE_WEB_CLIENT_ID.trim();
  if (!clientId) throw new Error('Falta GOOGLE_WEB_CLIENT_ID para iniciar sesión con Google.');

  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: 'http://127.0.0.1:47925/oauth/google/callback',
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce,
    prompt: 'select_account',
  });
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;

  const waitPromise = invoke<string>('wait_google_oauth_token');
  await new Promise((r) => window.setTimeout(r, 150));
  await bridgeOpenExternalUrl(authUrl);

  const idToken = await waitPromise;
  const cred = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  return { uid: cred.user.uid, email: cred.user.email ?? '' };
}

export async function pushCloudSnapshot(
  uid: string,
  library: UserLibraryData,
  config: AppConfig
): Promise<number> {
  const db = getFirebaseDb();
  if (!db) throw new Error('Firebase no está configurado.');
  const now = Date.now();
  const libRef = doc(db, 'users', uid, 'sync', 'library');
  const setRef = doc(db, 'users', uid, 'sync', 'settings');

  await Promise.all([
    setDoc(
      libRef,
      sanitizeForFirestore({
        playlists: library.playlists,
        favorites: library.favorites,
        history: library.history.slice(0, MAX_SYNC_HISTORY),
        updatedAt: now,
      })
    ),
    setDoc(
      setRef,
      sanitizeForFirestore({
        ...extractSyncedSettings(config),
        updatedAt: now,
      })
    ),
  ]);
  return now;
}

export async function pullAndMergeCloud(
  uid: string,
  localLibrary: UserLibraryData,
  localConfig: AppConfig,
  localConfigUpdatedAt: number
): Promise<{
  library: UserLibraryData;
  config: AppConfig;
  syncedAt: number;
}> {
  const db = getFirebaseDb();
  if (!db) throw new Error('Firebase no está configurado.');

  const libRef = doc(db, 'users', uid, 'sync', 'library');
  const setRef = doc(db, 'users', uid, 'sync', 'settings');

  const [libSnap, setSnap] = await Promise.all([getDoc(libRef), getDoc(setRef)]);

  const remoteLib = libSnap.exists()
    ? (libSnap.data() as Partial<UserLibraryData> & { updatedAt?: number })
    : null;
  const remoteSettings = setSnap.exists()
    ? (setSnap.data() as Partial<SyncedSettings> & { updatedAt?: number })
    : null;

  const mergedLibrary = mergeUserLibraryData(localLibrary, remoteLib);
  const mergedConfig = mergeSyncedSettings(
    localConfig,
    remoteSettings,
    localConfigUpdatedAt,
    remoteSettings?.updatedAt ?? 0
  );

  const syncedAt = await pushCloudSnapshot(uid, mergedLibrary, mergedConfig);
  return {
    library: mergedLibrary,
    config: mergedConfig,
    syncedAt,
  };
}
