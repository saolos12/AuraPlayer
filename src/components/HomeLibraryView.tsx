import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import clsx from 'clsx';
import {
  APP_VERSION,
  BACKGROUND_STYLES,
  type AppConfig,
  type BackgroundStyle,
  type HomeSection,
  type ProviderStatus,
  type Track,
  type TrackSource,
  type UnifiedFeedResult,
  type UpdateInfo,
  type UserLibraryData,
  type UserPlaylist,
} from '../types';
import { bridgeOpenExternalUrl } from '../platform/bridge';
import { formatTime, resolveMediaSrc } from '../utils/format';
import {
  IconDisc,
  IconHeart,
  IconHome,
  IconPlay,
  IconPlaylist,
  IconPlus,
  IconSearch,
  IconSettings,
  IconShuffle,
  IconTrash,
} from './Icons';

interface Props {
  isAndroid: boolean;
  config: AppConfig;
  userData: UserLibraryData;
  localLibrary: Track[];
  currentTrackId?: string;
  hasTrack: boolean;
  accentHex: string;
  section: HomeSection;
  onChangeSection: (s: HomeSection) => void;
  onSaveConfig: (cfg: AppConfig) => Promise<void>;
  onChangeBackgroundStyle: (style: BackgroundStyle) => void;
  onPlayTrack: (track: Track, list?: Track[]) => void;
  onEnqueueTrack: (track: Track) => void;
  onToggleFavorite: (track: Track) => void;
  onOpenPlaylistPicker: (track: Track) => void;
  onCreatePlaylist: (name: string, description: string) => Promise<void>;
  onRenamePlaylist: (id: string, name: string, description: string) => Promise<void>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onRemoveFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onOpenFullLibrary: () => void;
  onOpenApiKeyOnboarding: () => void;
  updateInfo: UpdateInfo | null;
  updateChecking: boolean;
  updateError: string | null;
  onCheckUpdate: () => void;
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

function greetingText(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Buenos días';
  if (h < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export function HomeLibraryView({
  isAndroid,
  config,
  userData,
  localLibrary,
  currentTrackId,
  hasTrack,
  accentHex,
  section,
  onChangeSection,
  onSaveConfig,
  onChangeBackgroundStyle,
  onPlayTrack,
  onEnqueueTrack,
  onToggleFavorite,
  onOpenPlaylistPicker,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onRemoveFromPlaylist,
  onOpenFullLibrary,
  onOpenApiKeyOnboarding,
  updateInfo,
  updateChecking,
  updateError,
  onCheckUpdate,
  feedRefreshKey,
}: Props) {
  const [query, setQuery] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [filter, setFilter] = useState<'all' | TrackSource>('all');
  const [feedTracks, setFeedTracks] = useState<Track[]>([]);
  const [statuses, setStatuses] = useState<ProviderStatus[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);

  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [newPlName, setNewPlName] = useState('');
  const [newPlDesc, setNewPlDesc] = useState('');
  const [editingPl, setEditingPl] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  const favIds = useMemo(() => new Set(userData.favorites.map((t) => t.id)), [userData.favorites]);

  const mostPlayed = useMemo(
    () =>
      [...userData.history]
        .sort((a, b) => b.playCount - a.playCount || b.lastPlayedAt - a.lastPlayedAt)
        .slice(0, 12),
    [userData.history]
  );

  const recentlyPlayed = useMemo(() => userData.history.slice(0, 12), [userData.history]);

  const selectedPlaylist: UserPlaylist | null = useMemo(
    () => userData.playlists.find((p) => p.id === selectedPlaylistId) || null,
    [userData.playlists, selectedPlaylistId]
  );

  const loadFeatured = async () => {
    setLoadingFeed(true);
    setSearchMode(false);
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

  const ytKeyReady = config.youtubeApiKey.trim();
  useEffect(() => {
    if (ytKeyReady || config.enableFreeLibraries) {
      void loadFeatured();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedRefreshKey, config.enableFreeLibraries, ytKeyReady]);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) {
      await loadFeatured();
      return;
    }
    setLoadingFeed(true);
    setSearchMode(true);
    try {
      const res = await invoke<UnifiedFeedResult>('fetch_unified_search', { query: q });
      setFeedTracks(res.tracks);
      setStatuses(res.statuses);
    } finally {
      setLoadingFeed(false);
    }
  };

  const filteredFeed = useMemo(
    () => feedTracks.filter((t) => filter === 'all' || t.source === filter),
    [feedTracks, filter]
  );

  const navItems: { id: HomeSection; label: string; icon: JSX.Element }[] = [
    { id: 'home', label: 'Inicio', icon: <IconHome size={16} /> },
    { id: 'favorites', label: `Favoritos`, icon: <IconHeart size={16} filled={section === 'favorites'} /> },
    { id: 'playlists', label: 'Playlists', icon: <IconPlaylist size={16} /> },
    { id: 'local', label: 'Local / Subsonic', icon: <IconDisc size={16} /> },
    { id: 'settings', label: 'Ajustes', icon: <IconSettings size={16} /> },
  ];

  const bottomPad = hasTrack
    ? isAndroid
      ? 'pb-[148px]'
      : 'pb-[86px]'
    : isAndroid
    ? 'pb-[82px]'
    : 'pb-8';

  const handlePlayShuffled = (list: Track[]) => {
    if (list.length === 0) return;
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    onPlayTrack(copy[0], copy);
  };

  const handleCreatePlaylistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlName.trim()) return;
    await onCreatePlaylist(newPlName.trim(), newPlDesc.trim());
    setNewPlName('');
    setNewPlDesc('');
  };

  return (
    <div
      className={clsx(
        'relative z-10 w-full h-full flex min-h-0 overflow-hidden',
        isAndroid ? 'pt-[calc(env(safe-area-inset-top)+52px)]' : 'pt-[42px]'
      )}
    >
      {/* Desktop sidebar rail */}
      <aside className="hidden lg:flex flex-col w-[224px] shrink-0 border-r border-white/[0.07] bg-black/25 px-3 py-4 gap-1">
        <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/40">
          Tu biblioteca
        </div>
        {navItems.map((item) => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onChangeSection(item.id);
                if (item.id !== 'playlists') setSelectedPlaylistId(null);
              }}
              className={clsx(
                'flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer text-left',
                active
                  ? 'bg-white/14 text-white'
                  : 'text-white/62 hover:text-white hover:bg-white/[0.07]'
              )}
            >
              <span style={active ? { color: accentHex } : undefined}>{item.icon}</span>
              <span className="truncate">{item.label}</span>
              {item.id === 'favorites' && userData.favorites.length > 0 && (
                <span className="ml-auto text-[11px] text-white/45 tabular-nums">
                  {userData.favorites.length}
                </span>
              )}
              {item.id === 'playlists' && userData.playlists.length > 0 && (
                <span className="ml-auto text-[11px] text-white/45 tabular-nums">
                  {userData.playlists.length}
                </span>
              )}
            </button>
          );
        })}

        {userData.playlists.length > 0 && (
          <div className="mt-4 pt-3 border-t border-white/[0.07] flex-1 min-h-0 flex flex-col">
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/40">
              Playlists
            </div>
            <div className="flex-1 overflow-y-auto aura-scroll flex flex-col gap-0.5">
              {userData.playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    onChangeSection('playlists');
                    setSelectedPlaylistId(pl.id);
                    setEditingPl(false);
                  }}
                  className={clsx(
                    'px-3 py-1.5 rounded-md text-[12.5px] text-left truncate transition-colors cursor-pointer',
                    section === 'playlists' && selectedPlaylistId === pl.id
                      ? 'bg-white/12 text-white font-medium'
                      : 'text-white/58 hover:text-white hover:bg-white/[0.06]'
                  )}
                >
                  {pl.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Main scrollable content */}
      <div className={clsx('flex-1 min-w-0 min-h-0 overflow-y-auto aura-scroll px-4 sm:px-7 py-4', bottomPad)}>
        {/* Mobile top section pills */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-3 mb-2">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeSection(item.id);
                  if (item.id !== 'playlists') setSelectedPlaylistId(null);
                }}
                className={clsx(
                  'px-3 py-1.5 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors',
                  active ? 'bg-white text-black font-semibold' : 'bg-white/[0.07] text-white/70'
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* HOME */}
        {section === 'home' && (
          <div className="max-w-[1120px] flex flex-col gap-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.025em] text-white">
                  {greetingText()}
                </h1>
                <p className="text-[12.5px] text-white/52 mt-0.5">
                  Tu biblioteca, más escuchados y música en un solo lugar.
                </p>
              </div>
              <form onSubmit={(e) => void runSearch(e)} className="relative flex items-center w-full sm:max-w-[380px]">
                <IconSearch size={15} className="absolute left-3 text-white/45 pointer-events-none" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    config.enableFreeLibraries
                      ? 'Buscar música o artistas...'
                      : 'Buscar en YouTube...'
                  }
                  className="w-full h-10 pl-9 pr-20 rounded-xl bg-white/[0.07] border border-white/[0.1] text-[13px] text-white placeholder:text-white/40 focus:outline-none focus:border-white/28"
                />
                <button
                  type="submit"
                  className="absolute right-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold bg-white text-black hover:bg-white/90 cursor-pointer"
                >
                  Buscar
                </button>
              </form>
            </div>

            {config.enableFreeLibraries && (
              <div className="flex flex-wrap items-center gap-1.5 -mt-3">
                {SOURCE_FILTERS.map((sf) => (
                  <button
                    key={sf.id}
                    type="button"
                    onClick={() => setFilter(sf.id)}
                    className={clsx(
                      'px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer',
                      filter === sf.id ? 'bg-white text-black' : 'bg-white/[0.06] text-white/65 hover:text-white'
                    )}
                  >
                    {sf.label}
                  </button>
                ))}
              </div>
            )}

            {searchMode ? (
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-[18px] font-semibold text-white">
                    Resultados para «{query}»
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      void loadFeatured();
                    }}
                    className="text-[12px] text-white/60 hover:text-white underline cursor-pointer"
                  >
                    Volver a Inicio
                  </button>
                </div>
                {loadingFeed ? (
                  <p className="text-[13px] text-white/50 py-8">Buscando...</p>
                ) : filteredFeed.length === 0 ? (
                  <p className="text-[13px] text-white/50 py-8">
                    Sin resultados. Prueba con otro artista o canción.
                  </p>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {filteredFeed.map((t) => (
                      <HomeTrackRow
                        key={t.id}
                        track={t}
                        isActive={t.id === currentTrackId}
                        isFavorite={favIds.has(t.id)}
                        accentHex={accentHex}
                        onPlay={() => onPlayTrack(t, filteredFeed)}
                        onToggleFavorite={() => onToggleFavorite(t)}
                        onAddToPlaylist={() => onOpenPlaylistPicker(t)}
                        onEnqueue={() => onEnqueueTrack(t)}
                      />
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                {/* Quick access grid */}
                {(userData.favorites.length > 0 || userData.playlists.length > 0) && (
                  <section className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onChangeSection('favorites')}
                      className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.06] transition-colors cursor-pointer text-left"
                    >
                      <div
                        className="w-12 h-12 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: 'rgba(255,255,255,0.12)', color: accentHex }}
                      >
                        <IconHeart size={20} filled />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-white truncate">Favoritos</div>
                        <div className="text-[11px] text-white/50 tabular-nums">
                          {userData.favorites.length} pistas
                        </div>
                      </div>
                    </button>
                    {userData.playlists.slice(0, 5).map((pl) => {
                      const cover = resolveMediaSrc(pl.tracks[0]?.artworkUrl);
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => {
                            onChangeSection('playlists');
                            setSelectedPlaylistId(pl.id);
                          }}
                          className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.06] transition-colors cursor-pointer text-left"
                        >
                          <div className="w-12 h-12 rounded-lg overflow-hidden bg-white/[0.08] flex items-center justify-center shrink-0">
                            {cover ? (
                              <img src={cover} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <IconPlaylist size={18} className="text-white/55" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-semibold text-white truncate">{pl.name}</div>
                            <div className="text-[11px] text-white/50 tabular-nums">
                              {pl.tracks.length} {pl.tracks.length === 1 ? 'pista' : 'pistas'}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </section>
                )}

                {/* Most Played */}
                {mostPlayed.length > 0 && (
                  <section className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-[18px] font-semibold tracking-tight text-white">
                        Más escuchados
                      </h2>
                      <span className="text-[11.5px] text-white/45">Según tu historial</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {mostPlayed.slice(0, 6).map((entry) => (
                        <HomeTrackRow
                          key={entry.track.id}
                          track={entry.track}
                          subtitleExtra={`${entry.playCount} ${entry.playCount === 1 ? 'reproducción' : 'reproducciones'}`}
                          isActive={entry.track.id === currentTrackId}
                          isFavorite={favIds.has(entry.track.id)}
                          accentHex={accentHex}
                          onPlay={() =>
                            onPlayTrack(
                              entry.track,
                              mostPlayed.map((e) => e.track)
                            )
                          }
                          onToggleFavorite={() => onToggleFavorite(entry.track)}
                          onAddToPlaylist={() => onOpenPlaylistPicker(entry.track)}
                          onEnqueue={() => onEnqueueTrack(entry.track)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {/* Recently Played horizontal shelf */}
                {recentlyPlayed.length > 0 && (
                  <section className="flex flex-col gap-2.5">
                    <h2 className="font-display text-[18px] font-semibold tracking-tight text-white">
                      Escuchados recientemente
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3">
                      {recentlyPlayed.slice(0, 6).map((entry) => {
                        const art = resolveMediaSrc(entry.track.artworkUrl);
                        return (
                          <button
                            key={entry.track.id}
                            type="button"
                            onClick={() =>
                              onPlayTrack(
                                entry.track,
                                recentlyPlayed.map((e) => e.track)
                              )
                            }
                            className="group p-2.5 rounded-xl bg-white/[0.045] hover:bg-white/[0.1] border border-white/[0.06] transition-colors text-left cursor-pointer"
                          >
                            <div className="relative aspect-square rounded-lg overflow-hidden bg-white/[0.06] mb-2">
                              {art ? (
                                <img src={art} alt="" className="w-full h-full object-cover" loading="lazy" />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-white/30">
                                  <IconDisc size={26} />
                                </div>
                              )}
                            </div>
                            <div className="text-[12.5px] font-semibold text-white truncate">
                              {entry.track.title}
                            </div>
                            <div className="text-[11px] text-white/52 truncate mt-0.5">
                              {entry.track.artist}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Featured YouTube / Open feed */}
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-[18px] font-semibold tracking-tight text-white">
                      Tendencias {config.enableFreeLibraries ? 'y catálogos' : 'en YouTube'}
                    </h2>
                    {statuses.some((s) => s.count > 0) && (
                      <button
                        type="button"
                        onClick={() => void loadFeatured()}
                        className="text-[11.5px] text-white/55 hover:text-white cursor-pointer"
                      >
                        Actualizar
                      </button>
                    )}
                  </div>

                  {!config.youtubeApiKey.trim() && !config.enableFreeLibraries ? (
                    <div className="p-6 rounded-2xl bg-white/[0.05] border border-white/[0.09] flex flex-col items-start gap-3">
                      <h3 className="font-display text-[17px] font-bold text-white">
                        Conecta tu API Key gratuita de YouTube
                      </h3>
                      <p className="text-[13px] text-white/62 max-w-md leading-relaxed">
                        Busca y reproduce millones de canciones con portadas Ultra-HD y letras sincronizadas. Sin anuncios ni suscripción adicional.
                      </p>
                      <button
                        type="button"
                        onClick={onOpenApiKeyOnboarding}
                        className="px-4 py-2 rounded-lg bg-white text-black text-[13px] font-semibold hover:bg-white/90 cursor-pointer"
                      >
                        Generar / pegar API Key
                      </button>
                    </div>
                  ) : loadingFeed ? (
                    <p className="text-[13px] text-white/50 py-6">Cargando recomendaciones...</p>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {filteredFeed.map((t) => (
                        <HomeTrackRow
                          key={t.id}
                          track={t}
                          isActive={t.id === currentTrackId}
                          isFavorite={favIds.has(t.id)}
                          accentHex={accentHex}
                          onPlay={() => onPlayTrack(t, filteredFeed)}
                          onToggleFavorite={() => onToggleFavorite(t)}
                          onAddToPlaylist={() => onOpenPlaylistPicker(t)}
                          onEnqueue={() => onEnqueueTrack(t)}
                        />
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {/* FAVORITES */}
        {section === 'favorites' && (
          <div className="max-w-[960px] flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-[26px] font-bold text-white tracking-tight">
                  Favoritos
                </h1>
                <p className="text-[12.5px] text-white/52 tabular-nums">
                  {userData.favorites.length} {userData.favorites.length === 1 ? 'pista guardada' : 'pistas guardadas'}
                </p>
              </div>
              {userData.favorites.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPlayTrack(userData.favorites[0], userData.favorites)}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-black text-[12.5px] font-semibold hover:bg-white/90 cursor-pointer"
                  >
                    <IconPlay size={14} />
                    <span>Reproducir</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePlayShuffled(userData.favorites)}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.1] text-white text-[12.5px] font-medium hover:bg-white/[0.16] cursor-pointer"
                  >
                    <IconShuffle size={14} />
                    <span>Aleatorio</span>
                  </button>
                </div>
              )}
            </div>

            {userData.favorites.length === 0 ? (
              <p className="text-[13px] text-white/50 py-10">
                Pulsa el corazón en cualquier canción para guardarla aquí.
              </p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {userData.favorites.map((t) => (
                  <HomeTrackRow
                    key={t.id}
                    track={t}
                    isActive={t.id === currentTrackId}
                    isFavorite
                    accentHex={accentHex}
                    onPlay={() => onPlayTrack(t, userData.favorites)}
                    onToggleFavorite={() => onToggleFavorite(t)}
                    onAddToPlaylist={() => onOpenPlaylistPicker(t)}
                    onEnqueue={() => onEnqueueTrack(t)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* PLAYLISTS */}
        {section === 'playlists' && (
          <div className="max-w-[960px] flex flex-col gap-5">
            {selectedPlaylist ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlaylistId(null);
                        setEditingPl(false);
                      }}
                      className="text-[12px] text-white/55 hover:text-white underline cursor-pointer mb-2"
                    >
                      Volver a playlists
                    </button>
                    {editingPl ? (
                      <form
                        className="flex flex-col gap-2 max-w-md"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!editName.trim()) return;
                          await onRenamePlaylist(selectedPlaylist.id, editName.trim(), editDesc.trim());
                          setEditingPl(false);
                        }}
                      >
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="h-9 px-3 rounded-lg bg-white/[0.08] border border-white/[0.15] text-[14px] text-white"
                        />
                        <input
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          placeholder="Descripción (opcional)"
                          className="h-8 px-3 rounded-lg bg-white/[0.06] border border-white/[0.1] text-[12.5px] text-white"
                        />
                        <div className="flex gap-2">
                          <button type="submit" className="px-3 py-1 rounded-md bg-white text-black text-[12px] font-semibold cursor-pointer">
                            Guardar
                          </button>
                          <button type="button" onClick={() => setEditingPl(false)} className="px-3 py-1 rounded-md bg-white/[0.08] text-white text-[12px] cursor-pointer">
                            Cancelar
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <h1 className="font-display text-[26px] font-bold text-white tracking-tight truncate">
                          {selectedPlaylist.name}
                        </h1>
                        {selectedPlaylist.description && (
                          <p className="text-[13px] text-white/58 mt-0.5">{selectedPlaylist.description}</p>
                        )}
                        <p className="text-[12px] text-white/45 mt-1 tabular-nums">
                          {selectedPlaylist.tracks.length} {selectedPlaylist.tracks.length === 1 ? 'pista' : 'pistas'}
                        </p>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedPlaylist.tracks.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => onPlayTrack(selectedPlaylist.tracks[0], selectedPlaylist.tracks)}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-black text-[12.5px] font-semibold hover:bg-white/90 cursor-pointer"
                        >
                          <IconPlay size={14} />
                          <span>Reproducir</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePlayShuffled(selectedPlaylist.tracks)}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/[0.1] text-white text-[12.5px] font-medium hover:bg-white/[0.16] cursor-pointer"
                        >
                          <IconShuffle size={14} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditName(selectedPlaylist.name);
                        setEditDesc(selectedPlaylist.description);
                        setEditingPl(true);
                      }}
                      className="px-3 py-2 rounded-lg bg-white/[0.08] text-white/80 text-[12px] font-medium hover:bg-white/[0.14] cursor-pointer"
                    >
                      Renombrar
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeletePlaylist(selectedPlaylist.id);
                        setSelectedPlaylistId(null);
                      }}
                      className="px-3 py-2 rounded-lg bg-red-500/18 text-red-200 text-[12px] font-medium hover:bg-red-500/28 cursor-pointer"
                    >
                      Eliminar
                    </button>
                  </div>
                </div>

                {selectedPlaylist.tracks.length === 0 ? (
                  <p className="text-[13px] text-white/50 py-10">
                    Esta playlist está vacía. Usa el botón «+» en cualquier canción para agregarla.
                  </p>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {selectedPlaylist.tracks.map((t) => (
                      <HomeTrackRow
                        key={t.id}
                        track={t}
                        isActive={t.id === currentTrackId}
                        isFavorite={favIds.has(t.id)}
                        accentHex={accentHex}
                        onPlay={() => onPlayTrack(t, selectedPlaylist.tracks)}
                        onToggleFavorite={() => onToggleFavorite(t)}
                        onEnqueue={() => onEnqueueTrack(t)}
                        onRemove={() => void onRemoveFromPlaylist(selectedPlaylist.id, t.id)}
                      />
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <h1 className="font-display text-[26px] font-bold text-white tracking-tight">
                  Playlists
                </h1>
                <form
                  onSubmit={(e) => void handleCreatePlaylistSubmit(e)}
                  className="flex flex-col sm:flex-row gap-2 max-w-xl"
                >
                  <input
                    value={newPlName}
                    onChange={(e) => setNewPlName(e.target.value)}
                    placeholder="Nombre de la nueva playlist"
                    className="flex-1 h-9 px-3 rounded-lg bg-white/[0.07] border border-white/[0.1] text-[13px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/25"
                  />
                  <input
                    value={newPlDesc}
                    onChange={(e) => setNewPlDesc(e.target.value)}
                    placeholder="Descripción (opcional)"
                    className="flex-1 h-9 px-3 rounded-lg bg-white/[0.06] border border-white/[0.08] text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/25"
                  />
                  <button
                    type="submit"
                    disabled={!newPlName.trim()}
                    className="px-4 h-9 rounded-lg bg-white text-black text-[12.5px] font-semibold hover:bg-white/90 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <IconPlus size={14} />
                    <span>Crear</span>
                  </button>
                </form>

                {userData.playlists.length === 0 ? (
                  <p className="text-[13px] text-white/50 py-8">
                    Crea tu primera playlist arriba para organizar tus canciones favoritas.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
                    {userData.playlists.map((pl) => {
                      const art = resolveMediaSrc(pl.tracks[0]?.artworkUrl);
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => setSelectedPlaylistId(pl.id)}
                          className="p-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] transition-colors text-left cursor-pointer"
                        >
                          <div className="aspect-square rounded-lg overflow-hidden bg-white/[0.07] mb-2.5 flex items-center justify-center">
                            {art ? (
                              <img src={art} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <IconPlaylist size={28} className="text-white/40" />
                            )}
                          </div>
                          <div className="text-[13.5px] font-semibold text-white truncate">{pl.name}</div>
                          <div className="text-[11.5px] text-white/50 mt-0.5 tabular-nums">
                            {pl.tracks.length} {pl.tracks.length === 1 ? 'pista' : 'pistas'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* LOCAL / SUBSONIC */}
        {section === 'local' && (
          <div className="max-w-[900px] flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-[26px] font-bold text-white tracking-tight">
                  Local y Subsonic
                </h1>
                <p className="text-[12.5px] text-white/52 mt-0.5">
                  {localLibrary.length} pistas locales indexadas.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenFullLibrary}
                className="px-4 py-2 rounded-lg bg-white text-black text-[12.5px] font-semibold hover:bg-white/90 cursor-pointer"
              >
                Administrar carpetas y Subsonic
              </button>
            </div>
            {localLibrary.length === 0 ? (
              <p className="text-[13px] text-white/50 py-8">
                Aún no tienes música local escaneada. Pulsa «Administrar carpetas y Subsonic» para agregar carpetas FLAC/WAV/MP3 o tu servidor Navidrome.
              </p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {localLibrary.map((t) => (
                  <HomeTrackRow
                    key={t.id}
                    track={t}
                    isActive={t.id === currentTrackId}
                    isFavorite={favIds.has(t.id)}
                    accentHex={accentHex}
                    onPlay={() => onPlayTrack(t, localLibrary)}
                    onToggleFavorite={() => onToggleFavorite(t)}
                    onAddToPlaylist={() => onOpenPlaylistPicker(t)}
                    onEnqueue={() => onEnqueueTrack(t)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* SETTINGS */}
        {section === 'settings' && (
          <div className="max-w-[720px] flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <h1 className="font-display text-[26px] font-bold text-white tracking-tight">
                Ajustes rápidos
              </h1>
              <button
                type="button"
                onClick={onOpenFullLibrary}
                className="text-[12px] text-white/65 hover:text-white underline cursor-pointer"
              >
                Abrir todos los ajustes
              </button>
            </div>

            <div className="p-4 rounded-xl bg-white/[0.045] border border-white/[0.08] flex flex-col gap-3">
              <span className="text-[13px] font-semibold text-white">Estilo de fondo reactivo</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {BACKGROUND_STYLES.map((style) => {
                  const active = (config.backgroundStyle || 'silk') === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => onChangeBackgroundStyle(style.id)}
                      className={clsx(
                        'py-2 rounded-lg text-[12px] font-medium transition-colors cursor-pointer',
                        active ? 'bg-white text-black font-semibold' : 'bg-white/[0.06] text-white/75 hover:bg-white/[0.12]'
                      )}
                    >
                      {style.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white/[0.045] border border-white/[0.08] flex flex-col gap-3">
              <SettingToggle
                label="Bibliotecas abiertas gratuitas (opcional)"
                desc="Habilita Audius, Internet Archive FLAC, Radio Browser y Jamendo en Inicio."
                checked={Boolean(config.enableFreeLibraries)}
                onChange={(v) => void onSaveConfig({ ...config, enableFreeLibraries: v })}
              />
              {!isAndroid && (
                <SettingToggle
                  label="Segundo plano en bandeja del sistema (PC)"
                  desc="Al cerrar la ventana, AuraPlayer sigue sonando oculto en el área de notificación."
                  checked={config.closeToTray !== false}
                  onChange={(v) => void onSaveConfig({ ...config, closeToTray: v })}
                />
              )}
              <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenApiKeyOnboarding}
                  className="px-3.5 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 cursor-pointer"
                >
                  Configurar API Key de YouTube
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void bridgeOpenExternalUrl(
                      'https://github.com/saolos12/AuraPlayer/blob/main/docs/YOUTUBE_API_KEY_TUTORIAL.md'
                    ).catch(() => {})
                  }
                  className="px-3 py-1.5 rounded-lg bg-white/[0.08] text-white/80 text-[12px] hover:bg-white/[0.14] cursor-pointer"
                >
                  Ver tutorial
                </button>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white/[0.045] border border-white/[0.08] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-white">Actualizaciones</span>
                <span className="text-[11.5px] text-white/55 tabular-nums">
                  v{updateInfo?.currentVersion || APP_VERSION}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onCheckUpdate}
                  disabled={updateChecking}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-white cursor-pointer disabled:opacity-50"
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
                  <span className="text-[11.5px] text-red-300/90">{updateError}</span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function HomeTrackRow({
  track,
  subtitleExtra,
  isActive,
  isFavorite,
  accentHex,
  onPlay,
  onToggleFavorite,
  onAddToPlaylist,
  onEnqueue,
  onRemove,
}: {
  track: Track;
  subtitleExtra?: string;
  isActive: boolean;
  isFavorite: boolean;
  accentHex: string;
  onPlay: () => void;
  onToggleFavorite: () => void;
  onAddToPlaylist?: () => void;
  onEnqueue?: () => void;
  onRemove?: () => void;
}) {
  const art = resolveMediaSrc(track.artworkUrl);
  return (
    <div
      className={clsx(
        'group flex items-center gap-2.5 px-2.5 py-2 rounded-xl transition-colors',
        isActive ? 'bg-white/[0.11]' : 'hover:bg-white/[0.07]'
      )}
    >
      <button type="button" onClick={onPlay} className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer">
        <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-white/[0.06] flex items-center justify-center">
          {art ? (
            <img src={art} alt="" className="w-full h-full object-cover" loading="lazy" />
          ) : (
            <IconDisc size={18} className="text-white/30" />
          )}
        </div>
        <div className="min-w-0">
          <div
            className="text-[13.5px] font-medium truncate"
            style={isActive ? { color: accentHex } : undefined}
          >
            {track.title}
          </div>
          <div className="text-[11.5px] text-white/52 truncate">
            {track.artist}
            {subtitleExtra ? ` · ${subtitleExtra}` : ` · ${track.providerLabel}`}
          </div>
        </div>
      </button>

      <span className="hidden sm:inline text-[11px] text-white/40 tabular-nums shrink-0 mr-1">
        {track.isLive ? 'LIVE' : track.durationMs > 0 ? formatTime(track.durationMs) : ''}
      </span>

      <button
        type="button"
        onClick={onToggleFavorite}
        className="w-8 h-8 flex items-center justify-center rounded-md text-white/55 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
        style={isFavorite ? { color: accentHex } : undefined}
        title={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
        aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
      >
        <IconHeart size={15} filled={isFavorite} />
      </button>

      {onAddToPlaylist && (
        <button
          type="button"
          onClick={onAddToPlaylist}
          className="w-8 h-8 flex items-center justify-center rounded-md text-white/55 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          title="Agregar a playlist"
          aria-label="Agregar a playlist"
        >
          <IconPlus size={15} />
        </button>
      )}

      {onEnqueue && (
        <button
          type="button"
          onClick={onEnqueue}
          className="hidden sm:flex w-8 h-8 items-center justify-center rounded-md text-white/45 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          title="Añadir a la cola"
          aria-label="Añadir a la cola"
        >
          <IconPlaylist size={14} />
        </button>
      )}

      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="w-8 h-8 flex items-center justify-center rounded-md text-white/45 hover:text-red-300 hover:bg-red-500/15 cursor-pointer shrink-0"
          title="Quitar de la playlist"
          aria-label="Quitar de la playlist"
        >
          <IconTrash size={14} />
        </button>
      )}
    </div>
  );
}

function SettingToggle({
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
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-white">{label}</div>
        <div className="text-[11.5px] text-white/50 mt-0.5 leading-snug">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx(
          'relative w-10 h-5.5 rounded-full transition-colors cursor-pointer shrink-0 mt-0.5',
          checked ? 'bg-white' : 'bg-white/18'
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 w-4.5 h-4.5 rounded-full transition-transform',
            checked ? 'left-5 bg-black' : 'left-0.5 bg-white/85'
          )}
        />
      </button>
    </div>
  );
}
