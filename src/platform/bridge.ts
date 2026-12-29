import { invoke } from '@tauri-apps/api/core';
import type { CompanionState, LanRemoteState, LanServerInfo, PlaybackState, Track, UpdateInfo } from '../types';

interface AuraAndroidBridge {
  isAndroid: () => boolean;
  playTrack: (trackJson: string) => void;
  togglePlay: () => void;
  seek: (ms: number) => void;
  setVolume: (vol: number) => void;
  scanLocalAudio: () => string;
  hasAudioPermission: () => boolean;
  requestAudioPermission: () => void;
  hasCompanionPermission: () => boolean;
  openCompanionSettings: () => void;
  setCompanionMode: (enabled: boolean) => void;
  companionControl: (action: string, seekMs: number) => void;
  getAudioSessionId: () => number;
  getPlaybackState: () => string;
  getCompanionState: () => string;
  openExternalUrl?: (url: string) => void;
  logInfo?: (msg: string) => void;
  syncWebMedia?: (
    title: string,
    artist: string,
    artworkUrl: string,
    isPlaying: boolean,
    positionMs: number,
    durationMs: number
  ) => void;
  stopWebMedia?: () => void;
  hasVisualizerPermission?: () => boolean;
  requestVisualizerPermission?: () => void;
  setSystemVisualizerActive?: (enabled: boolean) => void;
}

function getAndroidBridge(): AuraAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { __AURA_ANDROID__?: AuraAndroidBridge }).__AURA_ANDROID__;
  return b && typeof b.isAndroid === 'function' && b.isAndroid() ? b : null;
}

export function isAndroidApp(): boolean {
  return getAndroidBridge() !== null;
}

export async function bridgePlayTrack(track: Track): Promise<void> {
  const android = getAndroidBridge();
  if (android) {
    let resolved = track;
    if (track.source === 'internet_archive' && !track.streamUrl && track.archiveIdentifier) {
      const items = await invoke<Track[]>('resolve_archive_tracks', {
        identifier: track.archiveIdentifier,
      });
      if (items.length > 0) resolved = items[0];
    }
    android.playTrack(JSON.stringify(resolved));
    return;
  }
  await invoke('play_track', { track });
}

export async function bridgeTogglePlay(isPlaying: boolean): Promise<void> {
  const android = getAndroidBridge();
  if (android) {
    android.togglePlay();
    return;
  }
  await invoke('toggle_play', { isPlaying });
}

export async function bridgeSeek(positionMs: number): Promise<void> {
  const android = getAndroidBridge();
  if (android) {
    android.seek(Math.round(positionMs));
    return;
  }
  await invoke('seek_track', { positionMs: Math.round(positionMs) });
}

export async function bridgeSetVolume(volume: number): Promise<void> {
  const android = getAndroidBridge();
  if (android) {
    android.setVolume(volume);
    return;
  }
  await invoke('set_volume', { volume });
}

export function bridgeScanAndroidLocal(): Track[] {
  const android = getAndroidBridge();
  if (!android) return [];
  try {
    const raw = android.scanLocalAudio();
    const parsed = JSON.parse(raw) as Track[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function bridgeHasAudioPermission(): boolean {
  return getAndroidBridge()?.hasAudioPermission() ?? true;
}

export function bridgeRequestAudioPermission(): void {
  getAndroidBridge()?.requestAudioPermission();
}

export function bridgeHasCompanionPermission(): boolean {
  return getAndroidBridge()?.hasCompanionPermission() ?? true;
}

export function bridgeOpenCompanionSettings(): void {
  getAndroidBridge()?.openCompanionSettings();
}

export async function bridgeSetCompanionMode(enabled: boolean): Promise<void> {
  const android = getAndroidBridge();
  if (android) {
    android.setCompanionMode(enabled);
    return;
  }
  await invoke('set_companion_mode', { enabled });
}

export async function bridgeCompanionControl(action: string, seekMs?: number | null): Promise<void> {
  const android = getAndroidBridge();
  if (android) {
    android.companionControl(action, Math.round(seekMs ?? 0));
    return;
  }
  await invoke('companion_control', { action, seekMs: seekMs ?? null });
}

export function bridgeGetAudioSessionId(): number {
  return getAndroidBridge()?.getAudioSessionId() ?? 0;
}

export function bridgeGetAndroidPlaybackState(): PlaybackState | null {
  const android = getAndroidBridge();
  if (!android) return null;
  try {
    const parsed = JSON.parse(android.getPlaybackState()) as Partial<PlaybackState>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.volume !== 'number' || !Number.isFinite(parsed.volume)) {
      return null;
    }
    return parsed as PlaybackState;
  } catch {
    return null;
  }
}

export function bridgeGetAndroidCompanionState(): CompanionState | null {
  const android = getAndroidBridge();
  if (!android) return null;
  try {
    const parsed = JSON.parse(android.getCompanionState()) as Partial<CompanionState>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.available !== 'boolean') {
      return null;
    }
    return parsed as CompanionState;
  } catch {
    return null;
  }
}

export async function bridgeGetLanInfo(): Promise<LanServerInfo> {
  return invoke<LanServerInfo>('get_lan_info');
}

export async function bridgeRegenerateLanPin(): Promise<LanServerInfo> {
  return invoke<LanServerInfo>('regenerate_lan_pin');
}

export async function bridgeLanFetchState(host: string, pin: string): Promise<LanRemoteState> {
  return invoke<LanRemoteState>('lan_fetch_state', { host, pin });
}

export async function bridgeLanSendControl(
  host: string,
  pin: string,
  action: 'toggle' | 'next' | 'prev' | 'seek' | 'volume',
  value?: number
): Promise<void> {
  await invoke('lan_send_control', { host, pin, action, value: value ?? null });
}

export async function bridgeCheckAppUpdate(isAndroid: boolean): Promise<UpdateInfo> {
  return invoke<UpdateInfo>('check_app_update', {
    platform: isAndroid ? 'android' : 'windows',
  });
}

export async function bridgeOpenExternalUrl(url: string): Promise<void> {
  const android = getAndroidBridge();
  if (android?.openExternalUrl) {
    android.openExternalUrl(url);
    return;
  }
  await invoke('open_external_url', { url });
}

export function bridgeLogInfo(msg: string): void {
  getAndroidBridge()?.logInfo?.(msg);
}

export function bridgeSyncAndroidWebMedia(
  title: string,
  artist: string,
  artworkUrl: string,
  isPlaying: boolean,
  positionMs: number,
  durationMs: number
): void {
  getAndroidBridge()?.syncWebMedia?.(
    title,
    artist,
    artworkUrl,
    isPlaying,
    Math.max(0, Math.round(positionMs)),
    Math.max(0, Math.round(durationMs))
  );
}

export function bridgeStopAndroidWebMedia(): void {
  getAndroidBridge()?.stopWebMedia?.();
}

export function bridgeHasVisualizerPermission(): boolean {
  const android = getAndroidBridge();
  if (!android) return true;
  return android.hasVisualizerPermission?.() ?? false;
}

export function bridgeRequestVisualizerPermission(): void {
  getAndroidBridge()?.requestVisualizerPermission?.();
}

export function bridgeSetSystemVisualizerActive(enabled: boolean): void {
  getAndroidBridge()?.setSystemVisualizerActive?.(enabled);
}

export async function bridgeSyncDesktopMedia(
  title: string,
  artist: string,
  isPlaying: boolean
): Promise<void> {
  if (isAndroidApp()) return;
  await invoke('sync_desktop_media_state', { title, artist, isPlaying }).catch(() => {});
}
