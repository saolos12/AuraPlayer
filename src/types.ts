export type TrackSource =
  | 'local'
  | 'audius'
  | 'internet_archive'
  | 'radio_browser'
  | 'open_subsonic'
  | 'jamendo'
  | 'youtube'
  | 'companion';

export interface AudioFormatInfo {
  codec: string;
  sampleRate: number;
  bitDepth?: number | null;
  bitrateKbps?: number | null;
  channels: number;
  lossless: boolean;
  outputMode: string;
  lufsGainDb: number;
  outputDevice: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  source: TrackSource;
  streamUrl?: string | null;
  localPath?: string | null;
  artworkUrl?: string | null;
  animatedArtworkUrl?: string | null;
  formatInfo?: AudioFormatInfo | null;
  isLive: boolean;
  providerLabel: string;
  archiveIdentifier?: string | null;
  youtubeVideoId?: string | null;
}

export interface PaletteColors {
  colors: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
  accentHex: string;
}

export interface ArtworkResolution {
  artworkUrl?: string | null;
  ultraHdUrl?: string | null;
  animatedUrl?: string | null;
  palette: PaletteColors;
  source: string;
}

export interface PlaybackState {
  track?: Track | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  lufsEnabled: boolean;
  exclusiveMode: boolean;
  companionMode: boolean;
  formatInfo?: AudioFormatInfo | null;
  buffering: boolean;
  error?: string | null;
}

export interface SpectrumFrame {
  bands: number[];
  bass: number;
  mid: number;
  treble: number;
  energy: number;
}

export interface LyricWord {
  startMs: number;
  endMs: number;
  text: string;
}

export interface LyricLine {
  startMs: number;
  endMs: number;
  text: string;
  words: LyricWord[];
  translation?: string | null;
  isInterlude: boolean;
}

export interface LyricsPayload {
  source: string;
  synced: boolean;
  wordSynced: boolean;
  lines: LyricLine[];
  plainText?: string | null;
}

export interface SubsonicConfig {
  url: string;
  username: string;
  password: string;
}

export const APP_VERSION = '0.3.0';

export type BackgroundStyle =
  | 'silk'
  | 'magma'
  | 'crystal'
  | 'aurora'
  | 'nebula'
  | 'ocean'
  | 'eclipse'
  | 'velvet';

export const BACKGROUND_STYLES: { id: BackgroundStyle; label: string }[] = [
  { id: 'silk', label: 'Seda' },
  { id: 'magma', label: 'Magma' },
  { id: 'crystal', label: 'Cristal' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'nebula', label: 'Nebulosa' },
  { id: 'ocean', label: 'Océano' },
  { id: 'eclipse', label: 'Eclipse' },
  { id: 'velvet', label: 'Terciopelo' },
];

export type ReactivityLevel = 'subtle' | 'dynamic' | 'intense';

export const REACTIVITY_LEVELS: { id: ReactivityLevel; label: string; desc: string }[] = [
  { id: 'subtle', label: 'Sutil', desc: 'Pulso suave y elegante' },
  { id: 'dynamic', label: 'Dinámico', desc: 'Equilibrio con detección de beats' },
  { id: 'intense', label: 'Intenso', desc: 'Máxima respuesta a graves y energía' },
];

export interface AppConfig {
  localFolders: string[];
  subsonic: SubsonicConfig;
  jamendoClientId: string;
  youtubeApiKey: string;
  lufsEnabled: boolean;
  exclusiveMode: boolean;
  ultraHdCovers: boolean;
  animatedCovers: boolean;
  companionAutoSwitch: boolean;
  lyricsOffsetMs: number;
  translationLang: string;
  volume: number;
  lanRemoteEnabled: boolean;
  lanPin: string;
  lanTargetHost: string;
  lanTargetPin: string;
  backgroundStyle: BackgroundStyle;
  reactivityLevel: ReactivityLevel;
  enableFreeLibraries: boolean;
  closeToTray: boolean;
}

export interface LanServerInfo {
  enabled: boolean;
  localIps: string[];
  port: number;
  pin: string;
}

export interface LanRemoteState {
  host: string;
  playback: PlaybackState;
  companion: CompanionState;
  companionMode: boolean;
}

export interface CompanionState {
  available: boolean;
  appId: string;
  title: string;
  artist: string;
  album: string;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  artworkUrl?: string | null;
}

export interface ProviderStatus {
  provider: string;
  count: number;
  error?: string | null;
}

export interface UnifiedFeedResult {
  tracks: Track[];
  statuses: ProviderStatus[];
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  downloadUrl: string;
  publishedAt?: string | null;
}

export interface PlayHistoryEntry {
  track: Track;
  playCount: number;
  lastPlayedAt: number;
}

export interface UserPlaylist {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  tracks: Track[];
  coverUrl?: string | null;
  sourcePlaylistId?: string | null;
  sourceLabel?: string | null;
}

export interface YouTubePlaylistSummary {
  id: string;
  title: string;
  channelTitle: string;
  thumbnailUrl?: string | null;
  itemCount: number;
}

export interface YouTubePlaylistDetails {
  playlist: YouTubePlaylistSummary;
  tracks: Track[];
}

export interface PlaylistImportResult {
  userData: UserLibraryData;
  playlistId: string;
  importedCount: number;
}

export interface UserLibraryData {
  playlists: UserPlaylist[];
  favorites: Track[];
  history: PlayHistoryEntry[];
}

export type AppView = 'home' | 'player';
export type HomeSection = 'home' | 'favorites' | 'playlists' | 'local' | 'settings';

export type SidePanelTab = 'lyrics' | 'queue' | 'spectrum' | 'hidden';
export type DrawerTab = 'explore' | 'local' | 'subsonic' | 'settings';
export type RepeatMode = 'off' | 'all' | 'one';

export interface YtSlotRect {
  top: number;
  left: number;
  width: number;
  height: number;
  borderRadius: number;
}

export const DEFAULT_PALETTE: PaletteColors = {
  colors: [
    [0.055, 0.055, 0.075],
    [0.145, 0.125, 0.105],
    [0.245, 0.195, 0.145],
    [0.095, 0.105, 0.135],
  ],
  accentHex: '#d8b98a',
};
