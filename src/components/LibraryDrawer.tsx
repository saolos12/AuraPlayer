import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import clsx from 'clsx';
import {
  APP_VERSION,
  BACKGROUND_STYLES,
  type AppConfig,
  type BackgroundStyle,
  type CompanionState,
  type DrawerTab,
  type LanServerInfo,
  type ProviderStatus,
  type Track,
  type TrackSource,
  type UnifiedFeedResult,
  type UpdateInfo,
} from '../types';
import {
  bridgeGetLanInfo,
  bridgeHasAudioPermission,
  bridgeHasCompanionPermission,
  bridgeOpenCompanionSettings,
  bridgeOpenExternalUrl,
  bridgeRegenerateLanPin,
  bridgeRequestAudioPermission,
  bridgeScanAndroidLocal,
} from '../platform/bridge';
import { formatTime, friendlyAppName, resolveMediaSrc } from '../utils/format';
import { IconClose, IconDisc, IconFolder, IconPlay, IconPlus, IconSearch, IconTrash } from './Icons';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  isAndroid: boolean;
  config: AppConfig;
  onSaveConfig: (cfg: AppConfig) => Promise<void>;
  localLibrary: Track[];
  onRefreshLocalLibrary: (tracks: Track[]) => void;
  companion: CompanionState;
  companionMode: boolean;
  onToggleCompanionMode: (enabled: boolean) => void;
  lanRemoteMode: boolean;
  lanError?: string | null;
  onConnectLanRemote: (host: string, pin: string) => void;
  onDisconnectLanRemote: () => void;
  onPlayTrack: (track: Track, list?: Track[]) => void;
  onEnqueueTrack: (track: Track) => void;
  onChangeBackgroundStyle: (style: BackgroundStyle) => void;
  updateInfo: UpdateInfo | null;
  updateChecking: boolean;
  updateError: string | null;
  onCheckUpdate: () => void;
  onOpenApiKeyOnboarding: () => void;
  feedRefreshKey: number;
}

const SOURCE_FILTERS: { id: 'all' | TrackSource; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'audius', label: 'Audius' },
  { id: 'internet_archive', label: 'Archive FLAC' },
  { id: 'radio_browser', label: 'Radio Live' },
  { id: 'jamendo', label: 'Jamendo' },
];

export function LibraryDrawer({
  isOpen,
  onClose,
  isAndroid,
  config,
  onSaveConfig,
  localLibrary,
  onRefreshLocalLibrary,
  companion,
  companionMode,
  onToggleCompanionMode,
  lanRemoteMode,
  lanError,
  onConnectLanRemote,
  onDisconnectLanRemote,
  onPlayTrack,
  onEnqueueTrack,
  onChangeBackgroundStyle,
  updateInfo,
  updateChecking,
  updateError,
  onCheckUpdate,
  onOpenApiKeyOnboarding,
  feedRefreshKey,
}: Props) {
  const [tab, setTab] = useState<DrawerTab>('explore');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | TrackSource>('all');
  const [feedTracks, setFeedTracks] = useState<Track[]>([]);
  const [statuses, setStatuses] = useState<ProviderStatus[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [archiveTracks, setArchiveTracks] = useState<{ title: string; tracks: Track[] } | null>(null);
  const [localFilter, setLocalFilter] = useState('');
  const [scanning, setScanning] = useState(false);

  // OpenSubsonic state
  const [subUrl, setSubUrl] = useState(config.subsonic.url);
  const [subUser, setSubUser] = useState(config.subsonic.username);
  const [subPass, setSubPass] = useState(config.subsonic.password);
  const [subQuery, setSubQuery] = useState('');
  const [subStatus, setSubStatus] = useState<string | null>(null);
  const [subTracks, setSubTracks] = useState<Track[]>([]);
  const [subLoading, setSubLoading] = useState(false);

  // Settings draft
  const [jamendoId, setJamendoId] = useState(config.jamendoClientId);
  const [ytApiKey, setYtApiKey] = useState(config.youtubeApiKey || '');
  const [showYtKey, setShowYtKey] = useState(false);
  const [transLang, setTransLang] = useState(config.translationLang || 'es');
  const [lanInfo, setLanInfo] = useState<LanServerInfo | null>(null);
  const [lanHost, setLanHost] = useState(config.lanTargetHost || '');
  const [lanPinInput, setLanPinInput] = useState(config.lanTargetPin || '');

  useEffect(() => {
    setSubUrl(config.subsonic.url);
    setSubUser(config.subsonic.username);
    setSubPass(config.subsonic.password);
    setJamendoId(config.jamendoClientId);
    setYtApiKey(config.youtubeApiKey || '');
    setTransLang(config.translationLang || 'es');
    setLanHost(config.lanTargetHost || '');
    setLanPinInput(config.lanTargetPin || '');
  }, [config]);

  useEffect(() => {
    if (isOpen && tab === 'settings' && !isAndroid) {
      void bridgeGetLanInfo().then(setLanInfo).catch(() => {});
    }
  }, [isOpen, tab, isAndroid]);

  useEffect(() => {
    if (!config.enableFreeLibraries && filter !== 'all' && filter !== 'youtube') {
      setFilter('all');
    }
  }, [config.enableFreeLibraries, filter]);

  useEffect(() => {
    if (isOpen && tab === 'explore' && feedTracks.length === 0 && !loadingFeed) {
      void loadFeatured();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, tab]);

  useEffect(() => {
    if (feedRefreshKey > 0) {
      setTab('explore');
      void loadFeatured();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedRefreshKey]);

  const loadFeatured = async () => {
    setLoadingFeed(true);
    setArchiveTracks(null);
    try {
      const res = await invoke<UnifiedFeedResult>('fetch_unified_featured');
      setFeedTracks(res.tracks);
      setStatuses(res.statuses);
    } catch {
      setStatuses([{ provider: 'Red', count: 0, error: 'Error consultando proveedores.' }]);
    } finally {
      setLoadingFeed(false);
    }
  };

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoadingFeed(true);
    setArchiveTracks(null);
    try {
      const res = await invoke<UnifiedFeedResult>('fetch_unified_search', { query });
      setFeedTracks(res.tracks);
      setStatuses(res.statuses);
    } finally {
      setLoadingFeed(false);
    }
  };

  const handleTrackClick = async (t: Track, list: Track[]) => {
    if (t.source === 'internet_archive' && !t.streamUrl && t.archiveIdentifier) {
      setLoadingFeed(true);
      try {
        const items = await invoke<Track[]>('resolve_archive_tracks', {
          identifier: t.archiveIdentifier,
        });
        setArchiveTracks({ title: t.title, tracks: items });
      } catch (err) {
        setStatuses((prev) => [
          ...prev.filter((s) => s.provider !== 'Archive'),
          { provider: 'Archive', count: 0, error: String(err) },
        ]);
      } finally {
        setLoadingFeed(false);
      }
      return;
    }
    onPlayTrack(t, list);
  };

  const handleAddFolder = async () => {
    if (isAndroid) {
      if (!bridgeHasAudioPermission()) {
        bridgeRequestAudioPermission();
        return;
      }
      setScanning(true);
      try {
        const tracks = bridgeScanAndroidLocal();
        onRefreshLocalLibrary(tracks);
      } finally {
        setScanning(false);
      }
      return;
    }
    const selected = await open({ directory: true, multiple: false, title: 'Selecciona tu carpeta de música' });
    if (!selected || Array.isArray(selected)) return;
    setScanning(true);
    try {
      const tracks = await invoke<Track[]>('add_and_scan_folder', { folder: selected });
      onRefreshLocalLibrary(tracks);
    } finally {
      setScanning(false);
    }
  };

  const handleRemoveFolder = async (folder: string) => {
    setScanning(true);
    try {
      const tracks = await invoke<Track[]>('remove_folder', { folder });
      onRefreshLocalLibrary(tracks);
    } finally {
      setScanning(false);
    }
  };

  const handleRescan = async () => {
    setScanning(true);
    try {
      const tracks = await invoke<Track[]>('rescan_library');
      onRefreshLocalLibrary(tracks);
    } finally {
      setScanning(false);
    }
  };

  const handleTestSubsonic = async () => {
    setSubLoading(true);
    setSubStatus(null);
    try {
      const msg = await invoke<string>('test_subsonic', {
        config: { url: subUrl, username: subUser, password: subPass },
      });
      await onSaveConfig({
        ...config,
        subsonic: { url: subUrl, username: subUser, password: subPass },
      });
      setSubStatus(msg);
      const list = await invoke<Track[]>('browse_subsonic', { query: '' });
      setSubTracks(list);
    } catch (err) {
      setSubStatus(`Error: ${String(err)}`);
    } finally {
      setSubLoading(false);
    }
  };

  const handleSearchSubsonic = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubLoading(true);
    try {
      const list = await invoke<Track[]>('browse_subsonic', { query: subQuery });
      setSubTracks(list);
      setSubStatus(`${list.length} pistas encontradas`);
    } catch (err) {
      setSubStatus(`Error: ${String(err)}`);
    } finally {
      setSubLoading(false);
    }
  };

  const filteredFeed = feedTracks.filter((t) => filter === 'all' || t.source === filter);
  const filteredLocal = localLibrary.filter((t) => {
    const q = localFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      t.album.toLowerCase().includes(q)
    );
  });

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 flex">
      <button
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px] cursor-default"
        onClick={onClose}
        aria-label="Cerrar biblioteca"
      />

      <aside
        className={clsx(
          'relative z-10 w-full max-w-[540px] h-full bg-[#0f0f14] border-r border-white/[0.09] flex flex-col shadow-2xl',
          isAndroid && 'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]'
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/[0.07]">
          <h2 className="font-display text-[17px] font-semibold tracking-tight text-white">
            Explorar y Biblioteca
          </h2>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-md text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Cerrar"
          >
            <IconClose size={15} />
          </button>
        </div>

        {/* Navigation tabs */}
        <div className="flex items-center gap-1 px-4 py-2.5 border-b border-white/[0.06]">
          {(
            [
              ['explore', 'Explorar'],
              ['local', `Local (${localLibrary.length})`],
              ['subsonic', 'Subsonic'],
              ['settings', 'Ajustes'],
            ] as [DrawerTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={clsx(
                'px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                tab === id
                  ? 'bg-white/14 text-white'
                  : 'text-white/55 hover:text-white hover:bg-white/6'
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto aura-scroll px-5 py-4">
          {tab === 'explore' && (
            <div className="flex flex-col gap-4">
              <form onSubmit={runSearch} className="relative flex items-center">
                <IconSearch size={15} className="absolute left-3 text-white/42 pointer-events-none" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    config.enableFreeLibraries
                      ? 'Buscar en YouTube y bibliotecas abiertas...'
                      : 'Buscar canciones o artistas en YouTube...'
                  }
                  className="w-full h-9 pl-9 pr-20 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/25"
                />
                <button
                  type="submit"
                  className="absolute right-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-white/14 hover:bg-white/22 text-white cursor-pointer"
                >
                  Buscar
                </button>
              </form>

              {config.enableFreeLibraries && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {SOURCE_FILTERS.map((sf) => (
                    <button
                      key={sf.id}
                      onClick={() => setFilter(sf.id)}
                      className={clsx(
                        'px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer',
                        filter === sf.id
                          ? 'bg-white text-black'
                          : 'bg-white/[0.06] text-white/62 hover:text-white hover:bg-white/12'
                      )}
                    >
                      {sf.label}
                    </button>
                  ))}
                </div>
              )}

              {statuses.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-white/48">
                  {statuses.map((s) => (
                    <span key={s.provider} title={s.error || undefined}>
                      {s.provider}: {s.error ? (s.error.includes('Client ID') ? 'opcional' : s.error.includes('Configura') ? 'sin clave' : 'error') : `${s.count}`}
                    </span>
                  ))}
                </div>
              )}

              {archiveTracks && (
                <div className="border border-white/[0.09] rounded-lg p-3 bg-white/[0.03]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[12px] font-semibold text-white truncate pr-2">
                      {archiveTracks.title}
                    </span>
                    <button
                      onClick={() => setArchiveTracks(null)}
                      className="text-[11px] text-white/55 hover:text-white cursor-pointer shrink-0"
                    >
                      Volver
                    </button>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {archiveTracks.tracks.map((t) => (
                      <TrackRow
                        key={t.id}
                        track={t}
                        onPlay={() => onPlayTrack(t, archiveTracks.tracks)}
                        onEnqueue={() => onEnqueueTrack(t)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {loadingFeed ? (
                <div className="py-12 text-center text-[13px] text-white/50">
                  {config.enableFreeLibraries ? 'Consultando catálogos...' : 'Consultando YouTube...'}
                </div>
              ) : (!config.enableFreeLibraries || filter === 'youtube') && !config.youtubeApiKey.trim() ? (
                <div className="py-10 px-4 text-center flex flex-col items-center gap-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                  <p className="text-[13px] text-white/80 max-w-xs leading-relaxed">
                    Configura tu API Key gratuita de <strong>YouTube Data API v3</strong> para buscar y reproducir música en AuraPlayer.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenApiKeyOnboarding}
                    className="px-4 py-2 rounded-lg bg-white text-black text-[12.5px] font-semibold hover:bg-white/90 cursor-pointer"
                  >
                    Generar / pegar API Key
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('settings')}
                    className="text-[11.5px] text-white/55 hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    Activar bibliotecas gratuitas opcionales
                  </button>
                </div>
              ) : !archiveTracks && filteredFeed.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-white/48">
                  Sin resultados para este filtro. Prueba otra búsqueda o pulsa «Todos».
                </div>
              ) : (
                !archiveTracks && (
                  <div className="flex flex-col gap-0.5">
                    {filteredFeed.map((t) => (
                      <TrackRow
                        key={t.id}
                        track={t}
                        onPlay={() => void handleTrackClick(t, filteredFeed)}
                        onEnqueue={t.streamUrl ? () => onEnqueueTrack(t) : undefined}
                      />
                    ))}
                  </div>
                )
              )}
            </div>
          )}

          {tab === 'local' && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleAddFolder()}
                  disabled={scanning}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <IconFolder size={14} />
                  <span>{isAndroid ? (scanning ? 'Escaneando...' : 'Escanear música') : 'Agregar carpeta'}</span>
                </button>
                {!isAndroid && config.localFolders.length > 0 && (
                  <button
                    onClick={() => void handleRescan()}
                    disabled={scanning}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.08] text-white/85 text-[12px] font-medium hover:bg-white/14 cursor-pointer disabled:opacity-50"
                  >
                    {scanning ? 'Escaneando...' : 'Reescanear'}
                  </button>
                )}
              </div>

              {config.localFolders.length > 0 && (
                <div className="flex flex-col gap-1 border-b border-white/[0.07] pb-3">
                  {config.localFolders.map((f) => (
                    <div key={f} className="flex items-center justify-between text-[12px] text-white/62 gap-2">
                      <span className="truncate selectable">{f}</span>
                      <button
                        onClick={() => void handleRemoveFolder(f)}
                        className="text-white/40 hover:text-red-300 cursor-pointer shrink-0"
                        aria-label="Quitar carpeta"
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {localLibrary.length > 0 && (
                <div className="relative flex items-center">
                  <IconSearch size={14} className="absolute left-3 text-white/40 pointer-events-none" />
                  <input
                    value={localFilter}
                    onChange={(e) => setLocalFilter(e.target.value)}
                    placeholder="Filtrar tu biblioteca local..."
                    className="w-full h-8 pl-8 pr-3 rounded-lg bg-white/[0.06] border border-white/[0.08] text-[12px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/25"
                  />
                </div>
              )}

              {filteredLocal.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-white/48">
                  {localLibrary.length === 0
                    ? 'Aún no hay carpetas agregadas. Añade una carpeta con FLAC, WAV, ALAC, MP3 u OGG.'
                    : 'Ninguna pista coincide con el filtro.'}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {filteredLocal.map((t) => (
                    <TrackRow
                      key={t.id}
                      track={t}
                      onPlay={() => onPlayTrack(t, filteredLocal)}
                      onEnqueue={() => onEnqueueTrack(t)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'subsonic' && (
            <div className="flex flex-col gap-4">
              <p className="text-[12px] text-white/55 leading-relaxed">
                Conecta tu servidor personal Navidrome, Jellyfin (plugin OpenSubsonic) o Funkwhale para hacer streaming FLAC sin anuncios entre PC y móvil.
              </p>
              <div className="flex flex-col gap-2.5">
                <input
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder="https://musica.tuservidor.local"
                  className="h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/25 selectable"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={subUser}
                    onChange={(e) => setSubUser(e.target.value)}
                    placeholder="Usuario"
                    className="h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/25 selectable"
                  />
                  <input
                    type="password"
                    value={subPass}
                    onChange={(e) => setSubPass(e.target.value)}
                    placeholder="Contraseña"
                    className="h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/25 selectable"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => void handleTestSubsonic()}
                    disabled={subLoading}
                    className="px-3.5 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 cursor-pointer disabled:opacity-50"
                  >
                    {subLoading ? 'Conectando...' : 'Conectar y guardar'}
                  </button>
                  {subStatus && (
                    <span className="text-[12px] text-white/65 truncate">{subStatus}</span>
                  )}
                </div>
              </div>

              {subTracks.length > 0 && (
                <>
                  <form onSubmit={handleSearchSubsonic} className="relative flex items-center mt-2">
                    <IconSearch size={14} className="absolute left-3 text-white/40 pointer-events-none" />
                    <input
                      value={subQuery}
                      onChange={(e) => setSubQuery(e.target.value)}
                      placeholder="Buscar en tu servidor OpenSubsonic..."
                      className="w-full h-8 pl-8 pr-3 rounded-lg bg-white/[0.06] border border-white/[0.08] text-[12px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/25"
                    />
                  </form>
                  <div className="flex flex-col gap-0.5">
                    {subTracks.map((t) => (
                      <TrackRow
                        key={t.id}
                        track={t}
                        onPlay={() => onPlayTrack(t, subTracks)}
                        onEnqueue={() => onEnqueueTrack(t)}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="flex flex-col divide-y divide-white/[0.07]">
              {/* Companion SMTC / NotificationListener */}
              <div className="pb-4 flex flex-col gap-2.5">
                <ToggleRow
                  label={isAndroid ? 'Modo Acompañante Android' : 'Modo Acompañante Universal (SMTC)'}
                  desc={
                    companion.available
                      ? `Detectado: ${friendlyAppName(companion.appId)} — ${companion.title}`
                      : isAndroid
                      ? 'Lee Spotify, Tidal, SpatialFlow o YouTube en segundo plano.'
                      : 'Detecta automáticamente Spotify, Tidal, navegador o VLC con FFT Loopback en RAM.'
                  }
                  checked={companionMode}
                  onChange={(v) => {
                    if (isAndroid && v && !bridgeHasCompanionPermission()) {
                      bridgeOpenCompanionSettings();
                      return;
                    }
                    onToggleCompanionMode(v);
                  }}
                />
                {isAndroid && !bridgeHasCompanionPermission() && (
                  <button
                    onClick={bridgeOpenCompanionSettings}
                    className="self-start px-3 py-1.5 rounded-lg bg-white/[0.08] text-white/85 text-[12px] font-medium hover:bg-white/14 cursor-pointer"
                  >
                    Conceder acceso a notificaciones
                  </button>
                )}
              </div>

              {/* LAN Remote Server (PC) / Client (Android & PC) */}
              <div className="py-4 flex flex-col gap-3">
                {!isAndroid && (
                  <>
                    <ToggleRow
                      label="Servidor Control Remoto LAN (Wi-Fi)"
                      desc="Permite ver portada/letras y controlar tu PC desde AuraPlayer Android."
                      checked={config.lanRemoteEnabled}
                      onChange={async (v) => {
                        await onSaveConfig({ ...config, lanRemoteEnabled: v });
                        setLanInfo(await bridgeGetLanInfo());
                      }}
                    />
                    {config.lanRemoteEnabled && lanInfo && (
                      <div className="flex flex-col gap-1.5 text-[12px] text-white/70 bg-white/[0.04] rounded-lg px-3 py-2.5 border border-white/[0.07]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-white/50">Dirección:</span>
                          <span className="tabular-nums font-medium selectable">
                            {lanInfo.localIps.length > 0
                              ? `${lanInfo.localIps[0]}:${lanInfo.port}`
                              : `Puerto ${lanInfo.port}`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-white/50">PIN:</span>
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums font-bold text-white tracking-widest selectable">
                              {lanInfo.pin}
                            </span>
                            <button
                              onClick={async () => setLanInfo(await bridgeRegenerateLanPin())}
                              className="text-[11px] text-white/60 hover:text-white underline cursor-pointer"
                            >
                              Regenerar
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex flex-col gap-2">
                  <span className="text-[13px] font-medium text-white">Control Remoto PC (Wi-Fi)</span>
                  <div className="grid grid-cols-[1fr_92px] gap-2">
                    <input
                      value={lanHost}
                      onChange={(e) => setLanHost(e.target.value)}
                      placeholder="192.168.1.50"
                      className="h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/35 selectable"
                    />
                    <input
                      value={lanPinInput}
                      onChange={(e) => setLanPinInput(e.target.value)}
                      placeholder="PIN"
                      maxLength={8}
                      className="h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white text-center tabular-nums placeholder:text-white/35 selectable"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    {lanRemoteMode ? (
                      <button
                        onClick={onDisconnectLanRemote}
                        className="px-3 py-1.5 rounded-lg bg-white/14 hover:bg-white/22 text-[12px] font-medium text-white cursor-pointer"
                      >
                        Desconectar PC Remoto
                      </button>
                    ) : (
                      <button
                        onClick={() => onConnectLanRemote(lanHost.trim(), lanPinInput.trim())}
                        className="px-3 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 cursor-pointer"
                      >
                        Conectar al PC
                      </button>
                    )}
                    {lanError && <span className="text-[11.5px] text-red-300/90 truncate">{lanError}</span>}
                  </div>
                </div>
              </div>

              {/* Audio */}
              <div className="py-4 flex flex-col gap-3">
                <ToggleRow
                  label="Normalización LUFS (-14)"
                  desc="Equilibra volumen entre álbumes con limitador soft-knee."
                  checked={config.lufsEnabled}
                  onChange={(v) => void onSaveConfig({ ...config, lufsEnabled: v })}
                />
                <ToggleRow
                  label="Modo WASAPI Exclusivo (referencia)"
                  desc="Etiqueta la sesión de salida en modo exclusivo bit-direct."
                  checked={config.exclusiveMode}
                  onChange={(v) => void onSaveConfig({ ...config, exclusiveMode: v })}
                />
              </div>

              {/* Visuals */}
              <div className="py-4 flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[13px] font-medium text-white">Estilo de fondo reactivo</span>
                    <span className="text-[11px] text-white/48">
                      Recrea los colores de la portada activa con transición fluida.
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-lg bg-white/[0.06] border border-white/[0.08]">
                    {BACKGROUND_STYLES.map((style) => {
                      const active = (config.backgroundStyle || 'silk') === style.id;
                      return (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => onChangeBackgroundStyle(style.id)}
                          aria-pressed={active}
                          className={clsx(
                            'py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                            active
                              ? 'bg-white text-black font-semibold'
                              : 'text-white/70 hover:text-white hover:bg-white/[0.08]'
                          )}
                        >
                          {style.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <ToggleRow
                  label="Portadas Ultra-HD (hasta 3000×3000)"
                  desc="Mejora en segundo plano vía iTunes Artwork y Cover Art Archive."
                  checked={config.ultraHdCovers}
                  onChange={(v) => void onSaveConfig({ ...config, ultraHdCovers: v })}
                />
                <ToggleRow
                  label="Portadas animadas locales"
                  desc="Reproduce canvas.mp4 / cover.mp4 si existe junto al álbum."
                  checked={config.animatedCovers}
                  onChange={(v) => void onSaveConfig({ ...config, animatedCovers: v })}
                />
              </div>

              {/* Language + Jamendo */}
              <div className="pt-4 flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium text-white">Idioma de traducción de letras</span>
                  <select
                    value={transLang}
                    onChange={(e) => {
                      setTransLang(e.target.value);
                      void onSaveConfig({ ...config, translationLang: e.target.value });
                    }}
                    className="h-9 px-2.5 rounded-lg bg-[#1a1a22] border border-white/[0.1] text-[13px] text-white"
                  >
                    <option value="es">Español</option>
                    <option value="en">English</option>
                    <option value="pt">Português</option>
                    <option value="fr">Français</option>
                    <option value="ja">日本語</option>
                  </select>
                </label>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium text-white">API Key de YouTube Data API v3 (gratuita)</span>
                  <span className="text-[11px] text-white/48">
                    Se guarda solo en tu dispositivo. Restríngela en Google Cloud únicamente a YouTube Data API v3.
                  </span>
                  <div className="flex gap-2">
                    <input
                      type={showYtKey ? 'text' : 'password'}
                      value={ytApiKey}
                      onChange={(e) => setYtApiKey(e.target.value)}
                      placeholder="AIzaSy..."
                      autoComplete="off"
                      spellCheck={false}
                      className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/35 selectable"
                    />
                    <button
                      type="button"
                      onClick={() => setShowYtKey((s) => !s)}
                      className="px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/14 text-[11.5px] font-medium text-white/75 hover:text-white cursor-pointer shrink-0"
                    >
                      {showYtKey ? 'Ocultar' : 'Mostrar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void onSaveConfig({ ...config, youtubeApiKey: ytApiKey.trim() }).then(() => void loadFeatured());
                      }}
                      className="px-3 rounded-lg bg-white/14 hover:bg-white/22 text-[12px] font-medium text-white cursor-pointer shrink-0"
                    >
                      Guardar
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 mt-0.5">
                    <button
                      type="button"
                      onClick={onOpenApiKeyOnboarding}
                      className="text-[11.5px] text-white/85 hover:text-white underline underline-offset-2 cursor-pointer"
                    >
                      Abrir asistente interactivo
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void bridgeOpenExternalUrl(
                          'https://github.com/saolos12/AuraPlayer/blob/main/docs/YOUTUBE_API_KEY_TUTORIAL.md'
                        ).catch(() => {})
                      }
                      className="text-[11.5px] text-white/60 hover:text-white underline underline-offset-2 cursor-pointer"
                    >
                      Ver tutorial paso a paso
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-white/[0.07]">
                  <ToggleRow
                    label="Bibliotecas abiertas gratuitas (opcional)"
                    desc="Habilita Audius, Internet Archive FLAC, Radio Browser y Jamendo en Explorar."
                    checked={Boolean(config.enableFreeLibraries)}
                    onChange={(v) => {
                      void onSaveConfig({ ...config, enableFreeLibraries: v }).then(() => void loadFeatured());
                    }}
                  />
                </div>

                {config.enableFreeLibraries && (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13px] font-medium text-white">Client ID de Jamendo (opcional)</span>
                    <span className="text-[11px] text-white/48">
                      Añade un Client ID gratuito de devportal.jamendo.com para sumar Jamendo a Explorar.
                    </span>
                    <div className="flex gap-2">
                      <input
                        value={jamendoId}
                        onChange={(e) => setJamendoId(e.target.value)}
                        placeholder="Ej. 56d30c95"
                        className="flex-1 h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[13px] text-white placeholder:text-white/35 selectable"
                      />
                      <button
                        onClick={() => void onSaveConfig({ ...config, jamendoClientId: jamendoId.trim() })}
                        className="px-3 rounded-lg bg-white/14 hover:bg-white/22 text-[12px] font-medium text-white cursor-pointer"
                      >
                        Guardar
                      </button>
                    </div>
                  </label>
                )}

                <div className="pt-3 mt-1 border-t border-white/[0.07] flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-white">Actualizaciones</span>
                    <span className="text-[11.5px] text-white/55 tabular-nums">
                      v{updateInfo?.currentVersion || APP_VERSION}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onCheckUpdate}
                      disabled={updateChecking}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/14 text-[12px] font-medium text-white cursor-pointer disabled:opacity-50"
                    >
                      {updateChecking ? 'Buscando...' : 'Buscar actualizaciones'}
                    </button>
                    {updateInfo?.updateAvailable && (
                      <button
                        type="button"
                        onClick={() => void bridgeOpenExternalUrl(updateInfo.downloadUrl).catch(() => {})}
                        className="px-3 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 cursor-pointer"
                      >
                        Descargar v{updateInfo.latestVersion}
                      </button>
                    )}
                    {updateInfo && !updateInfo.updateAvailable && !updateError && (
                      <span className="text-[11.5px] text-white/55">Al día</span>
                    )}
                    {updateError && (
                      <span className="text-[11.5px] text-red-300/90 truncate">{updateError}</span>
                    )}
                  </div>
                </div>

                <div className="pt-2 text-[11px] text-white/40 leading-relaxed">
                  Atajos: Espacio play/pausa · L letras · Q cola · S señal · E / Ctrl+K biblioteca · M mini-player · F pantalla completa · Flechas seek/volumen
                </div>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function TrackRow({
  track,
  onPlay,
  onEnqueue,
}: {
  track: Track;
  onPlay: () => void;
  onEnqueue?: () => void;
}) {
  const art = resolveMediaSrc(track.artworkUrl);
  return (
    <div className="group flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-white/[0.07] transition-colors">
      <button onClick={onPlay} className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer">
        <div className="relative w-10 h-10 rounded-md overflow-hidden shrink-0 bg-white/[0.06] flex items-center justify-center">
          {art ? (
            <img src={art} alt="" className="w-full h-full object-cover" loading="lazy" />
          ) : (
            <IconDisc size={18} className="text-white/30" />
          )}
          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
            <IconPlay size={14} className="text-white ml-0.5" />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-white/92 truncate">{track.title}</div>
          <div className="text-[11px] text-white/50 truncate">
            {track.artist} · {track.providerLabel}
            {track.formatInfo?.lossless ? ' · Lossless' : ''}
          </div>
        </div>
      </button>
      <div className="flex items-center gap-2 shrink-0">
        {onEnqueue && (
          <button
            onClick={onEnqueue}
            className="opacity-0 group-hover:opacity-100 w-7 h-7 flex items-center justify-center rounded-md text-white/60 hover:text-white hover:bg-white/12 transition-all cursor-pointer"
            title="Añadir a la cola"
            aria-label="Añadir a la cola"
          >
            <IconPlus size={14} />
          </button>
        )}
        <span className="text-[11px] text-white/40 tabular-nums w-9 text-right">
          {track.isLive ? 'LIVE' : track.durationMs > 0 ? formatTime(track.durationMs) : ''}
        </span>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  desc,
  checked,
  onChange,
}: {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-4 cursor-pointer">
      <div>
        <div className="text-[13px] font-medium text-white/92">{label}</div>
        <div className="text-[11.5px] text-white/48 mt-0.5 leading-snug">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx(
          'relative shrink-0 mt-0.5 w-9 h-5 rounded-full transition-colors cursor-pointer',
          checked ? 'bg-white' : 'bg-white/18'
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 w-4 h-4 rounded-full transition-transform',
            checked ? 'translate-x-[18px] bg-[#0d0d11]' : 'translate-x-0.5 bg-white/85'
          )}
        />
      </button>
    </label>
  );
}
