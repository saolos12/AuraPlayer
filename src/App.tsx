import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { LogicalPosition, LogicalSize, getCurrentWindow } from '@tauri-apps/api/window';
import { ApiKeyOnboardingModal } from './components/ApiKeyOnboardingModal';
import { AuthGateModal } from './components/AuthGateModal';
import { BottomPlayerBar } from './components/BottomPlayerBar';
import { FluidCanvas } from './components/FluidCanvas';
import { HomeLibraryView } from './components/HomeLibraryView';
import { IconDisc, IconHome, IconLyrics, IconPlaylist } from './components/Icons';
import { LibraryDrawer } from './components/LibraryDrawer';
import { MiniPlayer } from './components/MiniPlayer';
import { PlayerStage } from './components/PlayerStage';
import { PlaylistPickerModal, type PlaylistPickerTarget } from './components/PlaylistPickerModal';
import { TitleBar } from './components/TitleBar';
import { UpdateBanner } from './components/UpdateBanner';
import { YouTubeEmbedPlayer, type YouTubeCommand } from './components/YouTubeEmbedPlayer';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import {
  bridgeCheckAppUpdate,
  bridgeCompanionControl,
  bridgeGetAndroidCompanionState,
  bridgeGetAndroidPlaybackState,
  bridgeGetAudioSessionId,
  bridgeHasVisualizerPermission,
  bridgeLanFetchState,
  bridgeLanSendControl,
  bridgePlayTrack,
  bridgeRequestVisualizerPermission,
  bridgeScanAndroidLocal,
  bridgeSeek,
  bridgeSetCompanionMode,
  bridgeSetSystemVisualizerActive,
  bridgeSetVolume,
  bridgeStopAndroidWebMedia,
  bridgeSyncAndroidWebMedia,
  bridgeSyncDesktopMedia,
  bridgeTogglePlay,
  isAndroidApp,
} from './platform/bridge';
import {
  pullAndMergeCloud,
  pushCloudSnapshot,
  subscribeCloudAuth,
  type CloudUser,
} from './services/cloudSync';
import { isFirebaseConfigured } from './services/firebaseConfig';
import type {
  AppConfig,
  AppView,
  ArtworkResolution,
  BackgroundStyle,
  CompanionState,
  HomeSection,
  LanRemoteState,
  LyricsPayload,
  PaletteColors,
  PlaybackState,
  PlaylistImportResult,
  ReactivityLevel,
  RepeatMode,
  SidePanelTab,
  SpectrumFrame,
  Track,
  UpdateInfo,
  UserLibraryData,
  YtSlotRect,
} from './types';
import { DEFAULT_PALETTE } from './types';
import { friendlyAppName, resolveMediaSrc } from './utils/format';

const DEFAULT_CONFIG: AppConfig = {
  localFolders: [],
  subsonic: { url: '', username: '', password: '' },
  jamendoClientId: '',
  youtubeApiKey: '',
  lufsEnabled: true,
  exclusiveMode: false,
  ultraHdCovers: true,
  animatedCovers: true,
  companionAutoSwitch: false,
  lyricsOffsetMs: 0,
  translationLang: 'es',
  volume: 0.85,
  lanRemoteEnabled: true,
  lanPin: '',
  lanTargetHost: '',
  lanTargetPin: '',
  backgroundStyle: 'silk',
  reactivityLevel: 'dynamic',
  enableFreeLibraries: false,
  closeToTray: true,
};

const EMPTY_USER_DATA: UserLibraryData = {
  playlists: [],
  favorites: [],
  history: [],
};

const EMPTY_SPECTRUM: SpectrumFrame = {
  bands: new Array(48).fill(0),
  bass: 0,
  mid: 0,
  treble: 0,
  energy: 0,
};

const EMPTY_COMPANION: CompanionState = {
  available: false,
  appId: '',
  title: '',
  artist: '',
  album: '',
  isPlaying: false,
  positionMs: 0,
  durationMs: 0,
  artworkUrl: null,
};

export default function App() {
  const isAndroid = useMemo(() => isAndroidApp(), []);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [localLibrary, setLocalLibrary] = useState<Track[]>([]);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIdx, setQueueIdx] = useState<number>(-1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');

  const [playback, setPlayback] = useState<PlaybackState>({
    track: null,
    isPlaying: false,
    positionMs: 0,
    durationMs: 0,
    volume: 0.85,
    lufsEnabled: true,
    exclusiveMode: false,
    companionMode: false,
    formatInfo: null,
    buffering: false,
    error: null,
  });

  const [companion, setCompanion] = useState<CompanionState>(EMPTY_COMPANION);
  const [companionMode, setCompanionMode] = useState(false);
  const [audioSessionId, setAudioSessionId] = useState(0);

  // LAN Remote client state (Android or secondary PC controlling main PC)
  const [lanRemoteMode, setLanRemoteMode] = useState(false);
  const [lanRemoteState, setLanRemoteState] = useState<LanRemoteState | null>(null);
  const [lanError, setLanError] = useState<string | null>(null);
  const [lanConn, setLanConn] = useState<{ host: string; pin: string }>({ host: '', pin: '' });
  const [ytCommand, setYtCommand] = useState<YouTubeCommand | null>(null);
  const [ytActiveVideoId, setYtActiveVideoId] = useState<string | null>(null);
  const [ytSlotRect, setYtSlotRect] = useState<YtSlotRect | null>(null);
  const [ytViewMode, setYtViewMode] = useState<'cover' | 'video'>('cover');
  const ytActiveRef = useRef(false);
  const ytTriedIdsRef = useRef<Set<string>>(new Set());
  const ytFallbackQueueRef = useRef<string[]>([]);
  const ytSearchedFallbackRef = useRef(false);

  const [palette, setPalette] = useState<PaletteColors>(DEFAULT_PALETTE);
  const [ultraHdArt, setUltraHdArt] = useState<string | null>(null);
  const [animatedArt, setAnimatedArt] = useState<string | null>(null);

  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsOffsetMs, setLyricsOffsetMs] = useState(0);
  const [showTranslation, setShowTranslation] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translations, setTranslations] = useState<string[]>([]);

  // Default to Home/Library-first launch; user opens full PlayerStage via bar or button.
  const [appView, setAppView] = useState<AppView>('home');
  const [homeSection, setHomeSection] = useState<HomeSection>('home');
  const [userData, setUserData] = useState<UserLibraryData>(EMPTY_USER_DATA);
  const [playlistPickerTarget, setPlaylistPickerTarget] = useState<PlaylistPickerTarget | null>(null);
  // Default to Portada on mobile, 50/50 Lyrics split on desktop
  const [panelTab, setPanelTab] = useState<SidePanelTab>(() => (isAndroidApp() ? 'hidden' : 'lyrics'));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMiniPlayer, setIsMiniPlayer] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [feedRefreshKey, setFeedRefreshKey] = useState(0);
  const [visualizerPermGranted, setVisualizerPermGranted] = useState<boolean>(() =>
    bridgeHasVisualizerPermission()
  );
  const [cloudUser, setCloudUser] = useState<CloudUser | null>(null);
  const [authResolved, setAuthResolved] = useState<boolean>(() => !isFirebaseConfigured());
  const [cloudHydrated, setCloudHydrated] = useState<boolean>(() => !isFirebaseConfigured());
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<number | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const configUpdatedAtRef = useRef<number>(0);
  const cloudHydratedUidRef = useRef<string | null>(null);
  const suppressCloudPushRef = useRef(false);
  const userDataRef = useRef<UserLibraryData>(EMPTY_USER_DATA);
  const configRef = useRef<AppConfig>(DEFAULT_CONFIG);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string>(() => {
    try {
      return window.localStorage.getItem('aura_dismissed_update') || '';
    } catch {
      return '';
    }
  });

  const spectrumRef = useRef<SpectrumFrame>(EMPTY_SPECTRUM);
  const prevWinBoundsRef = useRef<{ w: number; h: number; x: number; y: number } | null>(null);
  const hideChromeTimerRef = useRef<number | null>(null);
  const lastMetaKeyRef = useRef<string>('');
  const metaReqIdRef = useRef<number>(0);
  const activeDurMsRef = useRef<number>(0);
  const activeNativeArtRef = useRef<string | null>(null);
  const activeLocalPathRef = useRef<string | null>(null);
  const activeIsLiveRef = useRef<boolean>(false);
  const queueRef = useRef<Track[]>([]);
  const queueIdxRef = useRef<number>(-1);
  const shuffleRef = useRef(false);
  const repeatRef = useRef<RepeatMode>('off');

  queueRef.current = queue;
  queueIdxRef.current = queueIdx;
  shuffleRef.current = shuffle;
  repeatRef.current = repeat;
  userDataRef.current = userData;
  configRef.current = config;

  useEffect(() => {
    document.documentElement.style.setProperty('--aura-accent', palette.accentHex);
  }, [palette.accentHex]);

  // Initial load
  useEffect(() => {
    void (async () => {
      try {
        const cfg = await invoke<AppConfig>('get_config');
        setConfig(cfg);
        setLyricsOffsetMs(cfg.lyricsOffsetMs || 0);
        setLanConn({ host: cfg.lanTargetHost || '', pin: cfg.lanTargetPin || '' });

        if (isAndroid) {
          const lib = bridgeScanAndroidLocal();
          if (lib.length > 0) setLocalLibrary(lib);
          const pb = bridgeGetAndroidPlaybackState();
          if (pb) {
            setPlayback({
              ...pb,
              volume: Number.isFinite(pb.volume) ? pb.volume : cfg.volume || 0.85,
            });
          } else {
            setPlayback((prev) => ({
              ...prev,
              volume: Number.isFinite(cfg.volume) ? cfg.volume : 0.85,
            }));
          }
          const comp = bridgeGetAndroidCompanionState();
          if (comp) setCompanion(comp);
          setAudioSessionId(bridgeGetAudioSessionId());
          const ud = await invoke<UserLibraryData>('get_user_library_data').catch(() => EMPTY_USER_DATA);
          setUserData(ud);
        } else {
          const [lib, pb, comp, ud] = await Promise.all([
            invoke<Track[]>('get_local_library'),
            invoke<PlaybackState>('get_playback_state'),
            invoke<CompanionState>('get_companion_state'),
            invoke<UserLibraryData>('get_user_library_data').catch(() => EMPTY_USER_DATA),
          ]);
          setLocalLibrary(lib);
          setPlayback(pb);
          setCompanion(comp);
          setUserData(ud);
        }
        setConfigLoaded(true);
      } catch {
        setConfigLoaded(true);
      }
    })();
  }, [isAndroid]);

  // Listen to Android Visualizer runtime permission result.
  useEffect(() => {
    if (!isAndroid) return;
    const onVisPerm = (ev: Event) => {
      const granted = Boolean((ev as CustomEvent<{ granted?: boolean }>).detail?.granted);
      setVisualizerPermGranted(granted);
    };
    window.addEventListener('aura-android-visualizer-perm', onVisPerm);
    return () => window.removeEventListener('aura-android-visualizer-perm', onVisPerm);
  }, [isAndroid]);

  // Enable Android SystemVisualizer only while YouTube audio is actively playing with permission.
  useEffect(() => {
    if (!isAndroid) return;
    const shouldRun =
      visualizerPermGranted &&
      playback.isPlaying &&
      !companionMode &&
      !lanRemoteMode &&
      playback.track?.source === 'youtube';
    bridgeSetSystemVisualizerActive(shouldRun);
    return () => {
      if (shouldRun) bridgeSetSystemVisualizerActive(false);
    };
  }, [isAndroid, visualizerPermGranted, playback.isPlaying, playback.track?.source, companionMode, lanRemoteMode]);

  // Subscribe to Firebase Auth and perform initial smart merge upon login.
  useEffect(() => {
    return subscribeCloudAuth((user) => {
      setCloudUser(user);
      setAuthResolved(true);
      if (!user) {
        cloudHydratedUidRef.current = null;
        setCloudHydrated(!isFirebaseConfigured());
        setCloudSyncError(null);
      }
    });
  }, []);

  const performCloudMergeSync = useCallback(async (uid: string) => {
    setCloudSyncing(true);
    setCloudSyncError(null);
    suppressCloudPushRef.current = true;
    try {
      const res = await pullAndMergeCloud(
        uid,
        userDataRef.current,
        configRef.current,
        configUpdatedAtRef.current
      );
      const savedLib = await invoke<UserLibraryData>('replace_user_library_data', {
        data: res.library,
      });
      const savedCfg = await invoke<AppConfig>('save_app_config', { config: res.config });
      setUserData(savedLib);
      setConfig(savedCfg);
      setLyricsOffsetMs(savedCfg.lyricsOffsetMs || 0);
      configUpdatedAtRef.current = res.syncedAt;
      setCloudLastSyncedAt(res.syncedAt);
      setFeedRefreshKey((k) => k + 1);
    } catch (err) {
      setCloudSyncError((err as Error)?.message || 'Error al sincronizar con la nube.');
    } finally {
      setCloudSyncing(false);
      setCloudHydrated(true);
      window.setTimeout(() => {
        suppressCloudPushRef.current = false;
      }, 250);
    }
  }, []);

  useEffect(() => {
    if (!cloudUser || !configLoaded) return;
    if (cloudHydratedUidRef.current === cloudUser.uid) return;
    cloudHydratedUidRef.current = cloudUser.uid;
    setCloudHydrated(false);
    void performCloudMergeSync(cloudUser.uid);
  }, [cloudUser, configLoaded, performCloudMergeSync]);

  const firebaseEnabled = isFirebaseConfigured();
  const needsAuthGate = firebaseEnabled && (!authResolved || !cloudUser || !cloudHydrated);
  const missingApiKey = !(config.youtubeApiKey || '').trim();
  const apiKeyGateOpen = !needsAuthGate && configLoaded && missingApiKey;

  // Debounced auto-push of library + settings whenever changed while logged in.
  useEffect(() => {
    if (!cloudUser || cloudHydratedUidRef.current !== cloudUser.uid || suppressCloudPushRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      setCloudSyncing(true);
      setCloudSyncError(null);
      void pushCloudSnapshot(cloudUser.uid, userDataRef.current, configRef.current)
        .then((ts) => setCloudLastSyncedAt(ts))
        .catch((err) => setCloudSyncError((err as Error)?.message || 'Error al guardar en la nube.'))
        .finally(() => setCloudSyncing(false));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [cloudUser, userData, config]);

  const playTrack = useCallback(
    async (track: Track, list?: Track[]) => {
      setCompanionMode(false);
      setLanRemoteMode(false);
      void invoke<UserLibraryData>('record_track_play', { track })
        .then(setUserData)
        .catch(() => {});
      if (list && list.length > 0) {
        setQueue(list);
        const foundIdx = list.findIndex((x) => x.id === track.id);
        setQueueIdx(foundIdx >= 0 ? foundIdx : 0);
      } else if (queueRef.current.length === 0) {
        setQueue([track]);
        setQueueIdx(0);
      }
      setPlayback((prev) => ({
        ...prev,
        track,
        buffering: true,
        error: null,
        companionMode: false,
        positionMs: 0,
        durationMs: track.durationMs,
      }));
      if (track.source === 'youtube' && track.youtubeVideoId) {
        ytActiveRef.current = true;
        ytTriedIdsRef.current = new Set([track.youtubeVideoId]);
        ytFallbackQueueRef.current = [];
        ytSearchedFallbackRef.current = false;
        setYtActiveVideoId(track.youtubeVideoId);
        if (!isAndroid) {
          void invoke('set_loopback_active', { enabled: true }).catch(() => {});
        }
        setPlayback((prev) => ({
          ...prev,
          track,
          isPlaying: true,
          buffering: true,
          error: null,
          formatInfo: track.formatInfo ?? null,
        }));
        return;
      }
      ytActiveRef.current = false;
      setYtActiveVideoId(null);
      setYtSlotRect(null);
      if (isAndroid) {
        bridgeStopAndroidWebMedia();
      } else {
        void invoke('set_loopback_active', { enabled: false }).catch(() => {});
      }
      try {
        await bridgePlayTrack(track);
        if (isAndroid) setAudioSessionId(bridgeGetAudioSessionId());
      } catch (err) {
        setPlayback((prev) => ({ ...prev, buffering: false, error: String(err) }));
      }
    },
    [isAndroid]
  );

  const handleNext = useCallback(() => {
    if (lanRemoteMode) {
      void bridgeLanSendControl(lanConn.host, lanConn.pin, 'next').catch(() => {});
      return;
    }
    if (companionMode) {
      void bridgeCompanionControl('next');
      return;
    }
    const q = queueRef.current;
    if (q.length === 0) return;
    let nextIdx = queueIdxRef.current + 1;
    if (shuffleRef.current && q.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * q.length);
      } while (nextIdx === queueIdxRef.current);
    } else if (nextIdx >= q.length) {
      if (repeatRef.current === 'all') nextIdx = 0;
      else return;
    }
    setQueueIdx(nextIdx);
    void playTrack(q[nextIdx]);
  }, [lanRemoteMode, lanConn, companionMode, playTrack]);

  const handlePrev = useCallback(() => {
    if (lanRemoteMode) {
      void bridgeLanSendControl(lanConn.host, lanConn.pin, 'prev').catch(() => {});
      return;
    }
    if (companionMode) {
      void bridgeCompanionControl('prev');
      return;
    }
    if (playback.positionMs > 4000) {
      void bridgeSeek(0);
      return;
    }
    const q = queueRef.current;
    if (q.length === 0) return;
    const prevIdx = queueIdxRef.current > 0 ? queueIdxRef.current - 1 : q.length - 1;
    setQueueIdx(prevIdx);
    void playTrack(q[prevIdx]);
  }, [lanRemoteMode, lanConn, companionMode, playback.positionMs, playTrack]);

  // Listen to native events (desktop Tauri + Android WebView CustomEvents)
  useEffect(() => {
    const onAndroidState = (ev: Event) => {
      if (ytActiveRef.current) return;
      const detail = (ev as CustomEvent<PlaybackState>).detail;
      if (detail) setPlayback(detail);
      setAudioSessionId(bridgeGetAudioSessionId());
    };
    const onAndroidSpec = (ev: Event) => {
      const detail = (ev as CustomEvent<SpectrumFrame>).detail;
      if (detail) spectrumRef.current = detail;
    };
    const onAndroidComp = (ev: Event) => {
      const detail = (ev as CustomEvent<CompanionState>).detail;
      if (detail) setCompanion(detail);
    };
    const onAndroidEnded = () => {
      if (repeatRef.current === 'one') {
        const cur = queueRef.current[queueIdxRef.current];
        if (cur) {
          void playTrack(cur);
          return;
        }
      }
      handleNext();
    };

    if (isAndroid) {
      window.addEventListener('aura-android-state', onAndroidState);
      window.addEventListener('aura-android-spectrum', onAndroidSpec);
      window.addEventListener('aura-android-companion', onAndroidComp);
      window.addEventListener('aura-android-ended', onAndroidEnded);
      return () => {
        window.removeEventListener('aura-android-state', onAndroidState);
        window.removeEventListener('aura-android-spectrum', onAndroidSpec);
        window.removeEventListener('aura-android-companion', onAndroidComp);
        window.removeEventListener('aura-android-ended', onAndroidEnded);
      };
    }

    let unlistenState: (() => void) | undefined;
    let unlistenSpec: (() => void) | undefined;
    let unlistenEnd: (() => void) | undefined;
    let unlistenComp: (() => void) | undefined;
    let unlistenLanNav: (() => void) | undefined;

    void (async () => {
      unlistenState = await listen<PlaybackState>('audio:state', (e) => {
        if (ytActiveRef.current) return;
        setPlayback(e.payload);
      });
      unlistenSpec = await listen<SpectrumFrame>('audio:spectrum', (e) => {
        spectrumRef.current = e.payload;
      });
      unlistenEnd = await listen('audio:track-ended', onAndroidEnded);
      unlistenComp = await listen<CompanionState>('companion:update', (e) => setCompanion(e.payload));
      unlistenLanNav = await listen<string>('lan:queue-nav', (e) => {
        if (e.payload === 'next') handleNext();
        else if (e.payload === 'prev') handlePrev();
      });
    })();

    return () => {
      unlistenState?.();
      unlistenSpec?.();
      unlistenEnd?.();
      unlistenComp?.();
      unlistenLanNav?.();
    };
  }, [isAndroid, handleNext, handlePrev, playTrack]);

  // Poll PC LAN Remote state when connected
  useEffect(() => {
    if (!lanRemoteMode || !lanConn.host) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const st = await bridgeLanFetchState(lanConn.host, lanConn.pin);
        if (!cancelled) {
          setLanRemoteState(st);
          setLanError(null);
        }
      } catch (err) {
        if (!cancelled) setLanError(String(err));
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 550);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [lanRemoteMode, lanConn]);

  const handleCheckUpdate = useCallback(
    async (manual = false) => {
      setUpdateChecking(true);
      if (manual) setUpdateError(null);
      try {
        const info = await bridgeCheckAppUpdate(isAndroid);
        setUpdateInfo(info);
        setUpdateError(null);
        if (manual && info.updateAvailable) {
          setDismissedUpdateVersion('');
          try {
            window.localStorage.removeItem('aura_dismissed_update');
          } catch {
            // ignore storage failure
          }
        }
      } catch (err) {
        if (manual) setUpdateError(String(err));
      } finally {
        setUpdateChecking(false);
      }
    },
    [isAndroid]
  );

  // Silently check GitHub Releases for updates 2.5s after launch and every 6 hours.
  useEffect(() => {
    const t = window.setTimeout(() => void handleCheckUpdate(false), 2500);
    const interval = window.setInterval(() => void handleCheckUpdate(false), 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(interval);
    };
  }, [handleCheckUpdate]);

  const handleDismissUpdate = useCallback((version: string) => {
    setDismissedUpdateVersion(version);
    try {
      window.localStorage.setItem('aura_dismissed_update', version);
    } catch {
      // ignore storage failure
    }
  }, []);

  const handleSaveConfig = useCallback(async (cfg: AppConfig) => {
    configUpdatedAtRef.current = Date.now();
    const saved = await invoke<AppConfig>('save_app_config', { config: cfg });
    setConfig(saved);
  }, []);

  const handleChangeBackgroundStyle = useCallback(
    (style: BackgroundStyle) => {
      configUpdatedAtRef.current = Date.now();
      setConfig((prev) => {
        const next = { ...prev, backgroundStyle: style };
        void invoke<AppConfig>('save_app_config', { config: next })
          .then((saved) => setConfig(saved))
          .catch(() => {});
        return next;
      });
    },
    []
  );

  const handleChangeReactivityLevel = useCallback((level: ReactivityLevel) => {
    configUpdatedAtRef.current = Date.now();
    setConfig((prev) => {
      const next = { ...prev, reactivityLevel: level };
      void invoke<AppConfig>('save_app_config', { config: next })
        .then((saved) => setConfig(saved))
        .catch(() => {});
      return next;
    });
  }, []);

  const handleConnectLanRemote = useCallback(
    async (host: string, pin: string) => {
      setLanError(null);
      try {
        ytActiveRef.current = false;
        const st = await bridgeLanFetchState(host, pin);
        setLanConn({ host, pin });
        setLanRemoteState(st);
        setCompanionMode(false);
        setLanRemoteMode(true);
        await handleSaveConfig({ ...config, lanTargetHost: host, lanTargetPin: pin });
        setDrawerOpen(false);
      } catch (err) {
        setLanError(String(err));
      }
    },
    [config, handleSaveConfig]
  );

  // Determine active display state (LAN Remote > Companion > Local/Streaming)
  const effectivePb = lanRemoteMode && lanRemoteState ? lanRemoteState.playback : playback;
  const effectiveComp = lanRemoteMode && lanRemoteState ? lanRemoteState.companion : companion;
  const effectiveCompMode = lanRemoteMode && lanRemoteState ? lanRemoteState.companionMode : companionMode;

  const activeTitle = effectiveCompMode ? effectiveComp.title : effectivePb.track?.title || '';
  const activeArtist = effectiveCompMode ? effectiveComp.artist : effectivePb.track?.artist || '';
  const activeAlbum = effectiveCompMode ? effectiveComp.album : effectivePb.track?.album || '';
  const activeDurMs = effectiveCompMode
    ? effectiveComp.durationMs
    : effectivePb.durationMs || effectivePb.track?.durationMs || 0;
  const activePosMs = effectiveCompMode ? effectiveComp.positionMs : effectivePb.positionMs;
  const activePlaying = effectiveCompMode ? effectiveComp.isPlaying : effectivePb.isPlaying;
  const activeIsLive = !effectiveCompMode && Boolean(effectivePb.track?.isLive);
  const activeLocalPath = effectiveCompMode || lanRemoteMode ? null : effectivePb.track?.localPath || null;
  const activeNativeArt = effectiveCompMode ? effectiveComp.artworkUrl || null : effectivePb.track?.artworkUrl || null;
  const activeTrackId = effectiveCompMode ? effectiveComp.appId : effectivePb.track?.id || '';
  const hasTrack = effectiveCompMode ? effectiveComp.available : Boolean(effectivePb.track);

  activeDurMsRef.current = activeDurMs;
  activeNativeArtRef.current = activeNativeArt;
  activeLocalPathRef.current = activeLocalPath;
  activeIsLiveRef.current = activeIsLive;

  const metaKey = hasTrack
    ? `${lanRemoteMode ? 'r' : effectiveCompMode ? 'c' : 'i'}|${activeTrackId}|${activeArtist}|${activeTitle}|${activeAlbum}`
    : '';

  useEffect(() => {
    if (metaKey === lastMetaKeyRef.current) return;
    lastMetaKeyRef.current = metaKey;
    const reqId = ++metaReqIdRef.current;

    setUltraHdArt(null);
    setAnimatedArt(null);
    setLyrics(null);
    setTranslations([]);
    setShowTranslation(false);

    if (!metaKey) {
      setPalette(DEFAULT_PALETTE);
      setLyricsLoading(false);
      return;
    }

    setLyricsLoading(true);
    const nativeArt = activeNativeArtRef.current;
    const localPath = activeLocalPathRef.current;
    const durMs = activeDurMsRef.current;
    const isLive = activeIsLiveRef.current;

    void invoke<ArtworkResolution>('resolve_artwork', {
      title: activeTitle,
      artist: activeArtist,
      artworkUrl: nativeArt,
      localPath,
    })
      .then((res) => {
        if (reqId !== metaReqIdRef.current) return;
        setPalette(res.palette);
        if (res.ultraHdUrl) setUltraHdArt(res.ultraHdUrl);
        if (res.animatedUrl) setAnimatedArt(res.animatedUrl);
      })
      .catch(() => {});

    if (!isLive) {
      void invoke<LyricsPayload | null>('get_lyrics', {
        title: activeTitle,
        artist: activeArtist,
        album: activeAlbum,
        durationMs: durMs,
        localPath,
      })
        .then((res) => {
          if (reqId !== metaReqIdRef.current) return;
          setLyrics(res);
        })
        .finally(() => {
          if (reqId === metaReqIdRef.current) {
            setLyricsLoading(false);
            // Warm lyrics-cache for the next track in queue so skip/auto-advance feels instant.
            const nextTrack = queueRef.current[queueIdxRef.current + 1];
            if (nextTrack && !nextTrack.isLive && nextTrack.title.trim()) {
              void invoke('get_lyrics', {
                title: nextTrack.title,
                artist: nextTrack.artist,
                album: nextTrack.album,
                durationMs: nextTrack.durationMs,
                localPath: nextTrack.localPath || null,
              }).catch(() => {});
            }
          }
        });
    } else {
      setLyricsLoading(false);
    }
  }, [metaKey, activeTitle, activeArtist, activeAlbum]);

  // Smooth position interpolation for companion / LAN remote modes
  const [interpPosMs, setInterpPosMs] = useState(0);
  useEffect(() => {
    const needsInterp = effectiveCompMode || lanRemoteMode;
    if (!needsInterp || !activePlaying) {
      setInterpPosMs(activePosMs);
      return;
    }
    const base = activePosMs;
    const started = performance.now();
    setInterpPosMs(base);
    const id = window.setInterval(() => {
      setInterpPosMs(Math.min(activeDurMs || Number.MAX_SAFE_INTEGER, base + (performance.now() - started)));
    }, 80);
    return () => window.clearInterval(id);
  }, [effectiveCompMode, lanRemoteMode, activePlaying, activePosMs, activeDurMs]);

  const displayedPosMs = effectiveCompMode || lanRemoteMode ? interpPosMs : activePosMs;

  useEffect(() => {
    if (isAndroid || !isFullscreen) {
      setChromeVisible(true);
      if (hideChromeTimerRef.current) window.clearTimeout(hideChromeTimerRef.current);
      return;
    }
    const bump = () => {
      setChromeVisible(true);
      if (hideChromeTimerRef.current) window.clearTimeout(hideChromeTimerRef.current);
      hideChromeTimerRef.current = window.setTimeout(() => setChromeVisible(false), 3800);
    };
    bump();
    window.addEventListener('pointermove', bump);
    return () => {
      window.removeEventListener('pointermove', bump);
      if (hideChromeTimerRef.current) window.clearTimeout(hideChromeTimerRef.current);
    };
  }, [isAndroid, isFullscreen]);

  const handleTogglePlay = useCallback(() => {
    if (lanRemoteMode) {
      void bridgeLanSendControl(lanConn.host, lanConn.pin, 'toggle').catch(() => {});
    } else if (companionMode) {
      void bridgeCompanionControl('toggle');
    } else if (playback.track?.source === 'youtube') {
      const next = !playback.isPlaying;
      setYtCommand({ type: next ? 'play' : 'pause', nonce: Date.now() });
      setPlayback((prev) => ({ ...prev, isPlaying: next }));
    } else if (playback.track) {
      void bridgeTogglePlay(playback.isPlaying);
    } else if (localLibrary.length > 0) {
      void playTrack(localLibrary[0], localLibrary);
    } else {
      setDrawerOpen(true);
    }
  }, [lanRemoteMode, lanConn, companionMode, playback.track, playback.isPlaying, localLibrary, playTrack]);

  const handleSeek = useCallback(
    (ms: number) => {
      const clamped = Math.max(0, Math.min(activeDurMs || ms, Math.round(ms)));
      if (lanRemoteMode) {
        void bridgeLanSendControl(lanConn.host, lanConn.pin, 'seek', clamped).catch(() => {});
      } else if (companionMode) {
        void bridgeCompanionControl('seek', clamped);
      } else if (playback.track?.source === 'youtube') {
        setYtCommand({ type: 'seek', value: clamped, nonce: Date.now() });
        setPlayback((prev) => ({ ...prev, positionMs: clamped }));
      } else {
        void bridgeSeek(clamped);
      }
    },
    [lanRemoteMode, lanConn, companionMode, activeDurMs, playback.track?.source]
  );

  const handleVolume = useCallback(
    (v: number) => {
      const clamped = Math.max(0, Math.min(1, v));
      if (lanRemoteMode) {
        void bridgeLanSendControl(lanConn.host, lanConn.pin, 'volume', clamped).catch(() => {});
        return;
      }
      setPlayback((prev) => ({ ...prev, volume: clamped }));
      if (ytActiveRef.current) {
        setYtCommand({ type: 'volume', value: clamped, nonce: Date.now() });
        return;
      }
      void bridgeSetVolume(clamped);
    },
    [lanRemoteMode, lanConn]
  );

  const handleToggleLufs = useCallback(() => {
    const next = !playback.lufsEnabled;
    setPlayback((prev) => ({ ...prev, lufsEnabled: next }));
    void invoke('set_lufs', { enabled: next });
  }, [playback.lufsEnabled]);

  const handleToggleCompanionMode = useCallback((enabled: boolean) => {
    if (enabled) {
      ytActiveRef.current = false;
      setYtActiveVideoId(null);
      setYtSlotRect(null);
    }
    setLanRemoteMode(false);
    setCompanionMode(enabled);
    void bridgeSetCompanionMode(enabled);
  }, []);

  const handleOpenYouTubeCompanion = useCallback(
    async (videoId: string) => {
      const url = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
      try {
        await invoke('open_external_url', { url });
      } catch {
        window.open(url, '_blank', 'noreferrer');
      }
      handleToggleCompanionMode(true);
    },
    [handleToggleCompanionMode]
  );

  const handleYouTubeError = useCallback(
    async (msg: string, code: number) => {
      const curTrack = playback.track;
      if ((code === 101 || code === 150) && curTrack && ytTriedIdsRef.current.size < 3) {
        let nextId = ytFallbackQueueRef.current.shift();
        if (!nextId && !ytSearchedFallbackRef.current) {
          ytSearchedFallbackRef.current = true;
          try {
            const ids = await invoke<string[]>('youtube_fallback_ids', {
              artist: curTrack.artist,
              title: curTrack.title,
              excludeId: ytActiveVideoId || curTrack.youtubeVideoId || '',
            });
            const fresh = ids.filter((id) => !ytTriedIdsRef.current.has(id));
            ytFallbackQueueRef.current = fresh;
            nextId = ytFallbackQueueRef.current.shift();
          } catch {
            // Fall through to error message
          }
        }
        if (nextId) {
          ytTriedIdsRef.current.add(nextId);
          setYtActiveVideoId(nextId);
          setPlayback((prev) => ({ ...prev, error: null, buffering: true, isPlaying: true }));
          return;
        }
      }
      setPlayback((prev) => ({
        ...prev,
        error: `${msg} Pulsa «Portada» arriba para abrirla en YouTube Music con portada y letras aquí.`,
        isPlaying: false,
        buffering: false,
      }));
    },
    [playback.track, ytActiveVideoId]
  );

  const handleToggleFullscreen = useCallback(async () => {
    if (isAndroid || isMiniPlayer) return;
    const win = getCurrentWindow();
    const cur = await win.isFullscreen();
    await win.setFullscreen(!cur);
    setIsFullscreen(!cur);
  }, [isAndroid, isMiniPlayer]);

  const handleToggleMiniPlayer = useCallback(async () => {
    if (isAndroid) return;
    const win = getCurrentWindow();
    if (!isMiniPlayer) {
      if (isFullscreen) {
        await win.setFullscreen(false);
        setIsFullscreen(false);
      }
      if (await win.isMaximized()) {
        await win.unmaximize();
      }
      const size = await win.outerSize();
      const pos = await win.outerPosition();
      const dpr = window.devicePixelRatio || 1;
      prevWinBoundsRef.current = {
        w: size.width / dpr,
        h: size.height / dpr,
        x: pos.x / dpr,
        y: pos.y / dpr,
      };
      setDrawerOpen(false);
      setIsMiniPlayer(true);
      await win.setAlwaysOnTop(true);
      await win.setSize(new LogicalSize(420, 112));
    } else {
      setIsMiniPlayer(false);
      await win.setAlwaysOnTop(false);
      const prev = prevWinBoundsRef.current;
      await win.setSize(new LogicalSize(prev ? Math.max(820, prev.w) : 1380, prev ? Math.max(540, prev.h) : 860));
      if (prev) {
        await win.setPosition(new LogicalPosition(prev.x, prev.y));
      }
    }
  }, [isAndroid, isMiniPlayer, isFullscreen]);

  const handleToggleTranslation = useCallback(async () => {
    if (!lyrics?.synced) return;
    if (showTranslation) {
      setShowTranslation(false);
      return;
    }
    setShowTranslation(true);
    if (translations.length > 0 || translating) return;
    const texts = lyrics.lines.filter((l) => !l.isInterlude).map((l) => l.text);
    if (texts.length === 0) return;
    setTranslating(true);
    try {
      const tr = await invoke<string[]>('translate_lyrics_lines', {
        lines: texts,
        targetLang: config.translationLang || 'es',
      });
      setTranslations(tr);
    } finally {
      setTranslating(false);
    }
  }, [lyrics, showTranslation, translations.length, translating, config.translationLang]);

  useKeyboardShortcuts({
    onTogglePlay: handleTogglePlay,
    onToggleLyrics: () => setPanelTab((p) => (p === 'lyrics' ? 'hidden' : 'lyrics')),
    onToggleQueue: () => setPanelTab((p) => (p === 'queue' ? 'hidden' : 'queue')),
    onToggleSpectrum: () => setPanelTab((p) => (p === 'spectrum' ? 'hidden' : 'spectrum')),
    onToggleDrawer: () => setDrawerOpen((o) => !o),
    onToggleFullscreen: () => void handleToggleFullscreen(),
    onToggleMiniPlayer: () => void handleToggleMiniPlayer(),
    onSeekRelative: (d) => handleSeek(displayedPosMs + d),
    onVolumeRelative: (d) => handleVolume(effectivePb.volume + d),
    onEscape: () => {
      if (drawerOpen) setDrawerOpen(false);
      else if (isFullscreen) void handleToggleFullscreen();
    },
  });

  const artworkSrc = useMemo(() => resolveMediaSrc(ultraHdArt || activeNativeArt), [ultraHdArt, activeNativeArt]);
  const animatedSrc = useMemo(
    () => (config.animatedCovers ? resolveMediaSrc(animatedArt || effectivePb.track?.animatedArtworkUrl) : null),
    [config.animatedCovers, animatedArt, effectivePb.track?.animatedArtworkUrl]
  );

  const currentLyricText = useMemo(() => {
    if (!lyrics?.synced || !lyrics.lines.length) return '';
    const eff = displayedPosMs + lyricsOffsetMs;
    let found = '';
    for (const l of lyrics.lines) {
      if (eff >= l.startMs) found = l.isInterlude ? 'Instrumental' : l.text;
      else break;
    }
    return found;
  }, [lyrics, displayedPosMs, lyricsOffsetMs]);

  const companionAppName = friendlyAppName(effectiveComp.appId);
  const sourceLabel = lanRemoteMode
    ? 'PC Remoto'
    : effectiveCompMode
    ? `Acompañando ${companionAppName}`
    : effectivePb.track?.providerLabel || '';

  const handleToggleFavorite = useCallback((track: Track) => {
    void invoke<UserLibraryData>('toggle_favorite_track', { track })
      .then(setUserData)
      .catch(() => {});
  }, []);

  const handleCreatePlaylist = useCallback(async (name: string, description: string) => {
    const next = await invoke<UserLibraryData>('create_playlist', { name, description });
    setUserData(next);
  }, []);

  const handleRenamePlaylist = useCallback(async (playlistId: string, name: string, description: string) => {
    const next = await invoke<UserLibraryData>('rename_playlist', { playlistId, name, description });
    setUserData(next);
  }, []);

  const handleDeletePlaylist = useCallback(async (playlistId: string) => {
    const next = await invoke<UserLibraryData>('delete_playlist', { playlistId });
    setUserData(next);
  }, []);

  const handleAddTracksToPlaylist = useCallback(async (playlistId: string, tracks: Track[]) => {
    const res = await invoke<PlaylistImportResult>('add_tracks_to_playlist', {
      playlistId,
      tracks,
    });
    setUserData(res.userData);
  }, []);

  const handleCreatePlaylistAndAdd = useCallback(
    async (name: string, description: string, tracks: Track[]) => {
      const afterCreate = await invoke<UserLibraryData>('create_playlist', { name, description });
      const created = afterCreate.playlists[0];
      if (created) {
        const res = await invoke<PlaylistImportResult>('add_tracks_to_playlist', {
          playlistId: created.id,
          tracks,
        });
        setUserData(res.userData);
      } else {
        setUserData(afterCreate);
      }
    },
    []
  );

  const handleRemoveFromPlaylist = useCallback(async (playlistId: string, trackId: string) => {
    const next = await invoke<UserLibraryData>('remove_track_from_playlist', { playlistId, trackId });
    setUserData(next);
  }, []);

  const handleImportYouTubePlaylist = useCallback(async (idOrUrl: string): Promise<PlaylistImportResult> => {
    const res = await invoke<PlaylistImportResult>('import_youtube_playlist', { idOrUrl });
    setUserData(res.userData);
    return res;
  }, []);

  const handleRefreshYouTubePlaylist = useCallback(async (playlistId: string): Promise<PlaylistImportResult> => {
    const res = await invoke<PlaylistImportResult>('refresh_youtube_playlist', { playlistId });
    setUserData(res.userData);
    return res;
  }, []);

  const handleSignedOut = useCallback(async (clearLocal: boolean) => {
    if (clearLocal) {
      const cleared = await invoke<UserLibraryData>('replace_user_library_data', {
        data: EMPTY_USER_DATA,
      });
      setUserData(cleared);
    }
    setCloudLastSyncedAt(null);
    setCloudSyncError(null);
  }, []);

  const backgroundStyle: BackgroundStyle = config.backgroundStyle || 'silk';
  const reactivityLevel: ReactivityLevel = config.reactivityLevel || 'dynamic';
  const currentIsFavorite = Boolean(
    effectivePb.track && userData.favorites.some((t) => t.id === effectivePb.track?.id)
  );

  // Keep Android foreground MediaSession notification & Windows tray/taskbar synchronized.
  useEffect(() => {
    if (!hasTrack) {
      if (isAndroid) bridgeStopAndroidWebMedia();
      else void bridgeSyncDesktopMedia('', '', false);
      return;
    }
    if (isAndroid && playback.track?.source === 'youtube' && !companionMode && !lanRemoteMode) {
      bridgeSyncAndroidWebMedia(
        activeTitle,
        activeArtist,
        artworkSrc || '',
        activePlaying,
        displayedPosMs,
        activeDurMs
      );
    } else if (!isAndroid) {
      void bridgeSyncDesktopMedia(activeTitle, activeArtist, activePlaying);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAndroid, hasTrack, activeTitle, activeArtist, artworkSrc, activePlaying, activeDurMs, playback.track?.source, companionMode, lanRemoteMode]);

  // Wire Web MediaSession API for Windows 11 flyout & hardware/Bluetooth media keys.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      if (hasTrack) {
        ms.metadata = new MediaMetadata({
          title: activeTitle,
          artist: activeArtist,
          album: activeAlbum,
          artwork: artworkSrc ? [{ src: artworkSrc, sizes: '512x512', type: 'image/jpeg' }] : [],
        });
        ms.playbackState = activePlaying ? 'playing' : 'paused';
      } else {
        ms.playbackState = 'none';
      }
      ms.setActionHandler('play', () => {
        if (!activePlaying) handleTogglePlay();
      });
      ms.setActionHandler('pause', () => {
        if (activePlaying) handleTogglePlay();
      });
      ms.setActionHandler('previoustrack', handlePrev);
      ms.setActionHandler('nexttrack', handleNext);
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') handleSeek(details.seekTime * 1000);
      });
    } catch {
      // Ignore unsupported mediaSession handlers
    }
  }, [hasTrack, activeTitle, activeArtist, activeAlbum, artworkSrc, activePlaying, handleTogglePlay, handlePrev, handleNext, handleSeek]);

  // Wire desktop tray / Windows taskbar thumbnail buttons & Android lockscreen/notification actions.
  useEffect(() => {
    const handleAction = (action: string, posMs?: number) => {
      if (action === 'toggle') handleTogglePlay();
      else if (action === 'play') {
        if (!activePlaying) handleTogglePlay();
      } else if (action === 'pause') {
        if (activePlaying) handleTogglePlay();
      } else if (action === 'next') handleNext();
      else if (action === 'prev') handlePrev();
      else if (action === 'seek' && typeof posMs === 'number') handleSeek(posMs);
      else if (action === 'mini') void handleToggleMiniPlayer();
    };

    if (isAndroid) {
      const onMediaAction = (ev: Event) => {
        const d = (ev as CustomEvent<{ action?: string; positionMs?: number }>).detail;
        if (d?.action) handleAction(d.action, d.positionMs);
      };
      window.addEventListener('aura-android-media-action', onMediaAction);
      return () => window.removeEventListener('aura-android-media-action', onMediaAction);
    }

    let unlistenTray: (() => void) | undefined;
    void (async () => {
      unlistenTray = await listen<string>('tray:action', (e) => {
        if (typeof e.payload === 'string') handleAction(e.payload);
      });
    })();
    return () => unlistenTray?.();
  }, [isAndroid, activePlaying, handleTogglePlay, handleNext, handlePrev, handleSeek, handleToggleMiniPlayer]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#09090c]">
      <FluidCanvas
        palette={palette}
        isPlaying={activePlaying}
        spectrumRef={spectrumRef}
        backgroundStyle={backgroundStyle}
        reactivityLevel={reactivityLevel}
      />

      {!isAndroid && isMiniPlayer ? (
        <MiniPlayer
          title={activeTitle}
          artist={activeArtist}
          artworkSrc={artworkSrc}
          currentLyric={currentLyricText}
          isPlaying={activePlaying}
          progress={activeDurMs > 0 ? displayedPosMs / activeDurMs : 0}
          onTogglePlay={handleTogglePlay}
          onPrev={handlePrev}
          onNext={handleNext}
          onExpand={() => void handleToggleMiniPlayer()}
        />
      ) : (
        <>
          <TitleBar
            visible={chromeVisible}
            isAndroid={isAndroid}
            sourceLabel={sourceLabel}
            appView={appView}
            hasTrack={hasTrack}
            onChangeAppView={setAppView}
            backgroundStyle={backgroundStyle}
            onChangeBackgroundStyle={handleChangeBackgroundStyle}
            companionAvailable={effectiveComp.available}
            companionAppName={companionAppName}
            companionMode={effectiveCompMode}
            lanRemoteMode={lanRemoteMode}
            onToggleCompanion={() => handleToggleCompanionMode(!companionMode)}
            onExitLanRemote={() => setLanRemoteMode(false)}
            onOpenDrawer={() => setDrawerOpen(true)}
            onToggleMiniPlayer={() => void handleToggleMiniPlayer()}
            onToggleFullscreen={() => void handleToggleFullscreen()}
            isFullscreen={isFullscreen}
          />

          {appView === 'home' ? (
            <>
              <HomeLibraryView
                isAndroid={isAndroid}
                config={config}
                userData={userData}
                localLibrary={localLibrary}
                currentTrackId={effectivePb.track?.id}
                hasTrack={hasTrack}
                accentHex={palette.accentHex}
                section={homeSection}
                onChangeSection={setHomeSection}
                onSaveConfig={handleSaveConfig}
                onChangeBackgroundStyle={handleChangeBackgroundStyle}
                onChangeReactivityLevel={handleChangeReactivityLevel}
                onPlayTrack={(t, list) => void playTrack(t, list)}
                onEnqueueTrack={(t) => setQueue((q) => [...q, t])}
                onToggleFavorite={handleToggleFavorite}
                onOpenPlaylistPicker={(tracks, label, subtitle) =>
                  setPlaylistPickerTarget({ tracks, label, subtitle })
                }
                onCreatePlaylist={handleCreatePlaylist}
                onRenamePlaylist={handleRenamePlaylist}
                onDeletePlaylist={handleDeletePlaylist}
                onRemoveFromPlaylist={handleRemoveFromPlaylist}
                onImportYouTubePlaylist={handleImportYouTubePlaylist}
                onRefreshYouTubePlaylist={handleRefreshYouTubePlaylist}
                visualizerPermGranted={visualizerPermGranted}
                onRequestVisualizerPermission={() => bridgeRequestVisualizerPermission()}
                cloudUser={cloudUser}
                cloudSyncing={cloudSyncing}
                cloudLastSyncedAt={cloudLastSyncedAt}
                cloudSyncError={cloudSyncError}
                onCloudSyncNow={() =>
                  cloudUser ? performCloudMergeSync(cloudUser.uid) : Promise.resolve()
                }
                onCloudSignedOut={handleSignedOut}
                onOpenFullLibrary={() => setDrawerOpen(true)}
                onOpenApiKeyOnboarding={() => setOnboardingOpen(true)}
                updateInfo={updateInfo}
                updateChecking={updateChecking}
                updateError={updateError}
                onCheckUpdate={() => void handleCheckUpdate(true)}
                feedRefreshKey={feedRefreshKey}
              />

              {hasTrack && (
                <BottomPlayerBar
                  title={activeTitle}
                  artist={activeArtist}
                  artworkSrc={artworkSrc}
                  isPlaying={activePlaying}
                  progress={activeDurMs > 0 ? displayedPosMs / activeDurMs : 0}
                  isFavorite={currentIsFavorite}
                  accentHex={palette.accentHex}
                  isAndroid={isAndroid}
                  onExpand={() => setAppView('player')}
                  onToggleFavorite={() => effectivePb.track && handleToggleFavorite(effectivePb.track)}
                  onPrev={handlePrev}
                  onTogglePlay={handleTogglePlay}
                  onNext={handleNext}
                />
              )}

              {/* Mobile bottom nav inside Home view */}
              <nav
                className="lg:hidden fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around bg-[#0b0b0f]/92 backdrop-blur-lg border-t border-white/[0.08] pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]"
                aria-label="Navegación principal"
              >
                <button
                  onClick={() => setHomeSection('home')}
                  className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium"
                  style={{ color: homeSection === 'home' ? palette.accentHex : 'rgba(255,255,255,0.52)' }}
                >
                  <IconHome size={18} />
                  <span>Inicio</span>
                </button>
                <button
                  onClick={() => setHomeSection('playlists')}
                  className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium"
                  style={{ color: homeSection === 'playlists' ? palette.accentHex : 'rgba(255,255,255,0.52)' }}
                >
                  <IconPlaylist size={18} />
                  <span>Playlists</span>
                </button>
                <button
                  onClick={() => setAppView('player')}
                  className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium text-white/55"
                >
                  <IconDisc size={18} />
                  <span>Reproductor</span>
                </button>
                <button
                  onClick={() => {
                    setPanelTab('lyrics');
                    setAppView('player');
                  }}
                  className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium text-white/55"
                >
                  <IconLyrics size={18} />
                  <span>Letras</span>
                </button>
              </nav>
            </>
          ) : (
            <PlayerStage
              title={activeTitle}
              artist={activeArtist}
              album={activeAlbum}
              artworkSrc={artworkSrc}
              animatedSrc={animatedSrc}
              isLive={activeIsLive}
              isPlaying={activePlaying}
              buffering={effectivePb.buffering}
              error={lanRemoteMode ? lanError : effectivePb.error}
              positionMs={displayedPosMs}
              durationMs={activeDurMs}
              volume={effectivePb.volume}
              shuffle={shuffle}
              repeat={repeat}
              lufsEnabled={effectivePb.lufsEnabled}
              exclusiveMode={config.exclusiveMode}
              companionMode={effectiveCompMode}
              companionAppName={companionAppName}
              lanRemoteMode={lanRemoteMode}
              isAndroid={isAndroid}
              audioSessionId={audioSessionId}
              formatInfo={effectivePb.formatInfo || effectivePb.track?.formatInfo}
              deepColorRgb={palette.colors[1]}
              accentHex={palette.accentHex}
              panelTab={panelTab}
              onChangePanel={setPanelTab}
              onTogglePlay={handleTogglePlay}
              onPrev={handlePrev}
              onNext={handleNext}
              onSeek={handleSeek}
              onVolume={handleVolume}
              onToggleShuffle={() => setShuffle((s) => !s)}
              onCycleRepeat={() => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))}
              onToggleLufs={handleToggleLufs}
              onOpenDrawer={() => setDrawerOpen(true)}
              lyrics={lyrics}
              lyricsLoading={lyricsLoading}
              lyricsOffsetMs={lyricsOffsetMs}
              onChangeLyricsOffset={(d) => setLyricsOffsetMs((o) => o + d)}
              onResetLyricsOffset={() => setLyricsOffsetMs(0)}
              showTranslation={showTranslation}
              translating={translating}
              translations={translations}
              onToggleTranslation={() => void handleToggleTranslation()}
              queue={queue}
              currentQueueIndex={queueIdx}
              onPlayQueueAt={(idx) => {
                const t = queue[idx];
                if (t) {
                  setQueueIdx(idx);
                  void playTrack(t);
                }
              }}
              onMoveQueue={(from, to) => {
                if (to < 0 || to >= queue.length) return;
                const copy = [...queue];
                const [moved] = copy.splice(from, 1);
                copy.splice(to, 0, moved);
                setQueue(copy);
                if (queueIdx === from) setQueueIdx(to);
                else if (from < queueIdx && to >= queueIdx) setQueueIdx(queueIdx - 1);
                else if (from > queueIdx && to <= queueIdx) setQueueIdx(queueIdx + 1);
              }}
              onRemoveQueue={(idx) => {
                const copy = queue.filter((_, i) => i !== idx);
                setQueue(copy);
                if (idx < queueIdx) setQueueIdx(queueIdx - 1);
                else if (idx === queueIdx) setQueueIdx(-1);
              }}
              onClearQueue={() => {
                setQueue([]);
                setQueueIdx(-1);
              }}
              spectrumRef={spectrumRef}
              hasTrack={hasTrack}
              currentTrack={effectivePb.track}
              isYouTubeTrack={
                !lanRemoteMode &&
                !companionMode &&
                playback.track?.source === 'youtube' &&
                Boolean(ytActiveVideoId || playback.track?.youtubeVideoId)
              }
              ytViewMode={ytViewMode}
              onSelectCoverMode={() => setYtViewMode('cover')}
              onSelectVideoMode={() => setYtViewMode('video')}
              onYtSlotRectChange={setYtSlotRect}
              isFavorite={currentIsFavorite}
              onToggleFavorite={() => effectivePb.track && handleToggleFavorite(effectivePb.track)}
              onOpenPlaylistPicker={() =>
                effectivePb.track &&
                setPlaylistPickerTarget({
                  label: effectivePb.track.title,
                  subtitle: effectivePb.track.artist,
                  tracks: [effectivePb.track],
                })
              }
              onGoHome={() => {
                setHomeSection('home');
                setAppView('home');
              }}
              onGoPlaylists={() => {
                setHomeSection('playlists');
                setAppView('home');
              }}
            />
          )}

          <LibraryDrawer
            isOpen={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            isAndroid={isAndroid}
            config={config}
            onSaveConfig={handleSaveConfig}
            localLibrary={localLibrary}
            onRefreshLocalLibrary={setLocalLibrary}
            companion={companion}
            companionMode={companionMode}
            onToggleCompanionMode={handleToggleCompanionMode}
            lanRemoteMode={lanRemoteMode}
            lanError={lanError}
            onConnectLanRemote={(h, p) => void handleConnectLanRemote(h, p)}
            onDisconnectLanRemote={() => setLanRemoteMode(false)}
            onPlayTrack={(t, list) => {
              void playTrack(t, list);
              setDrawerOpen(false);
            }}
            onEnqueueTrack={(t) => setQueue((q) => [...q, t])}
            onChangeBackgroundStyle={handleChangeBackgroundStyle}
            updateInfo={updateInfo}
            updateChecking={updateChecking}
            updateError={updateError}
            onCheckUpdate={() => void handleCheckUpdate(true)}
            onOpenApiKeyOnboarding={() => {
              setDrawerOpen(false);
              setOnboardingOpen(true);
            }}
            feedRefreshKey={feedRefreshKey}
          />

          <PlaylistPickerModal
            target={playlistPickerTarget}
            playlists={userData.playlists}
            onClose={() => setPlaylistPickerTarget(null)}
            onAddToPlaylist={handleAddTracksToPlaylist}
            onCreateAndAdd={handleCreatePlaylistAndAdd}
          />

          <ApiKeyOnboardingModal
            isOpen={apiKeyGateOpen || (!needsAuthGate && onboardingOpen)}
            required={apiKeyGateOpen}
            initialKey={config.youtubeApiKey || ''}
            onSaveApiKey={async (key) => {
              await handleSaveConfig({ ...config, youtubeApiKey: key });
            }}
            onSuccess={() => {
              setOnboardingOpen(false);
              setFeedRefreshKey((k) => k + 1);
            }}
            onSkip={() => {
              if (!apiKeyGateOpen) setOnboardingOpen(false);
            }}
          />

          {needsAuthGate && (
            <AuthGateModal
              loading={!authResolved || (Boolean(cloudUser) && !cloudHydrated)}
              loadingLabel={
                !authResolved
                  ? 'Verificando sesión...'
                  : 'Sincronizando tu biblioteca y ajustes...'
              }
            />
          )}

          {updateInfo?.updateAvailable && dismissedUpdateVersion !== updateInfo.latestVersion && (
            <UpdateBanner
              info={updateInfo}
              isAndroid={isAndroid}
              onDismiss={() => handleDismissUpdate(updateInfo.latestVersion)}
            />
          )}

          {!lanRemoteMode && !companionMode && playback.track?.source === 'youtube' && (ytActiveVideoId || playback.track.youtubeVideoId) && (
            <YouTubeEmbedPlayer
              videoId={ytActiveVideoId || playback.track.youtubeVideoId!}
              command={ytCommand}
              volume={
                isAndroid
                  ? 1
                  : Number.isFinite(playback.volume)
                  ? playback.volume
                  : config.volume || 0.85
              }
              visible={appView === 'player' && ytViewMode === 'video' && !drawerOpen}
              targetRect={ytSlotRect}
              onProgress={(pos, dur) => {
                setPlayback((prev) =>
                  prev.track?.source === 'youtube'
                    ? { ...prev, positionMs: pos, durationMs: dur > 0 ? dur : prev.durationMs }
                    : prev
                );
              }}
              onPlayingChange={(playing) => {
                setPlayback((prev) =>
                  prev.track?.source === 'youtube' ? { ...prev, isPlaying: playing } : prev
                );
              }}
              onBufferingChange={(buffering) => {
                setPlayback((prev) =>
                  prev.track?.source === 'youtube' ? { ...prev, buffering } : prev
                );
              }}
              onEnded={() => {
                if (repeatRef.current === 'one' && playback.track) {
                  setYtCommand({ type: 'seek', value: 0, nonce: Date.now() });
                  setTimeout(() => setYtCommand({ type: 'play', nonce: Date.now() }), 60);
                  setPlayback((prev) => ({ ...prev, isPlaying: true, positionMs: 0 }));
                } else {
                  handleNext();
                }
              }}
              onError={(msg, code) => void handleYouTubeError(msg, code)}
            />
          )}
        </>
      )}
    </div>
  );
}
