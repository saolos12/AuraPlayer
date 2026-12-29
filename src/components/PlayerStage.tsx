import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import clsx from 'clsx';
import type {
  AudioFormatInfo,
  LyricsPayload,
  RepeatMode,
  SidePanelTab,
  SpectrumFrame,
  Track,
  YtSlotRect,
} from '../types';
import { formatTechnicalBadge, formatTime } from '../utils/format';
import {
  IconDisc,
  IconHeart,
  IconHome,
  IconLibrary,
  IconLyrics,
  IconNext,
  IconPause,
  IconPlay,
  IconPlaylist,
  IconPlus,
  IconPrev,
  IconQueue,
  IconRepeat,
  IconShuffle,
  IconSpectrum,
  IconVolume,
} from './Icons';
import { LyricsPanel } from './LyricsPanel';
import { QueuePanel } from './QueuePanel';
import { SpectrumInfoPanel } from './SpectrumInfoPanel';

interface Props {
  title: string;
  artist: string;
  album: string;
  artworkSrc: string | null;
  animatedSrc: string | null;
  isLive: boolean;
  isPlaying: boolean;
  buffering: boolean;
  error?: string | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  shuffle: boolean;
  repeat: RepeatMode;
  lufsEnabled: boolean;
  exclusiveMode: boolean;
  companionMode: boolean;
  companionAppName: string;
  lanRemoteMode: boolean;
  isAndroid: boolean;
  audioSessionId: number;
  formatInfo?: AudioFormatInfo | null;
  deepColorRgb: [number, number, number];
  accentHex: string;
  panelTab: SidePanelTab;
  onChangePanel: (tab: SidePanelTab) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolume: (v: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLufs: () => void;
  onOpenDrawer: () => void;
  lyrics: LyricsPayload | null;
  lyricsLoading: boolean;
  lyricsOffsetMs: number;
  onChangeLyricsOffset: (delta: number) => void;
  onResetLyricsOffset: () => void;
  showTranslation: boolean;
  translating: boolean;
  translations: string[];
  onToggleTranslation: () => void;
  queue: Track[];
  currentQueueIndex: number;
  onPlayQueueAt: (idx: number) => void;
  onMoveQueue: (from: number, to: number) => void;
  onRemoveQueue: (idx: number) => void;
  onClearQueue: () => void;
  spectrumRef: MutableRefObject<SpectrumFrame>;
  hasTrack: boolean;
  currentTrack?: Track | null;
  isYouTubeTrack: boolean;
  ytViewMode: 'cover' | 'video';
  onSelectCoverMode: () => void;
  onSelectVideoMode: () => void;
  onYtSlotRectChange: (rect: YtSlotRect | null) => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onOpenPlaylistPicker: () => void;
  onGoHome: () => void;
  onGoPlaylists: () => void;
}

export function PlayerStage(props: Props) {
  const {
    title,
    artist,
    album,
    artworkSrc,
    animatedSrc,
    isLive,
    isPlaying,
    buffering,
    error,
    positionMs,
    durationMs,
    volume,
    shuffle,
    repeat,
    lufsEnabled,
    exclusiveMode,
    companionMode,
    companionAppName,
    lanRemoteMode,
    isAndroid,
    audioSessionId,
    formatInfo,
    deepColorRgb,
    accentHex,
    panelTab,
    onChangePanel,
    onTogglePlay,
    onPrev,
    onNext,
    onSeek,
    onVolume,
    onToggleShuffle,
    onCycleRepeat,
    onToggleLufs,
    onOpenDrawer,
    hasTrack,
    isYouTubeTrack,
    ytViewMode,
    onSelectCoverMode,
    onSelectVideoMode,
    onYtSlotRectChange,
    isFavorite,
    onToggleFavorite,
    onOpenPlaylistPicker,
    onGoHome,
    onGoPlaylists,
  } = props;

  const isVideoVisible = isYouTubeTrack && ytViewMode === 'video';

  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [mutedPrev, setMutedPrev] = useState(0.8);
  const [draggingSeek, setDraggingSeek] = useState<number | null>(null);
  const artRef = useRef<HTMLDivElement | null>(null);
  const coverSlotDesktopRef = useRef<HTMLDivElement | null>(null);
  const coverSlotMobileRef = useRef<HTMLButtonElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isYouTubeTrack) {
      onYtSlotRectChange(null);
      return;
    }
    const measure = () => {
      const candidates: Array<{ el: HTMLElement | null; r: number }> = [
        { el: coverSlotDesktopRef.current, r: 16 },
        { el: coverSlotMobileRef.current, r: 16 },
      ];
      for (const c of candidates) {
        if (!c.el) continue;
        const rect = c.el.getBoundingClientRect();
        if (rect.width >= 100 && rect.height >= 100) {
          onYtSlotRectChange({
            top: Math.round(rect.top),
            left: Math.round(rect.left),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            borderRadius: c.r,
          });
          return;
        }
      }
      onYtSlotRectChange(null);
    };

    const raf1 = requestAnimationFrame(() => requestAnimationFrame(measure));
    const t1 = window.setTimeout(measure, 340);
    const t2 = window.setTimeout(measure, 540);
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    if (coverSlotDesktopRef.current) ro.observe(coverSlotDesktopRef.current);
    if (coverSlotMobileRef.current) ro.observe(coverSlotMobileRef.current);

    return () => {
      cancelAnimationFrame(raf1);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      ro.disconnect();
    };
  }, [isYouTubeTrack, ytViewMode, panelTab, onYtSlotRectChange]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isAndroid) return;
    const el = artRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(rect.width, 1) - 0.5;
    const ny = (e.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
    setTilt({ rx: -ny * 5.2, ry: nx * 5.2 });
  };

  const resetTilt = () => setTilt({ rx: 0, ry: 0 });

  // Horizontal swipe gesture on mobile to morph Portada <-> Letras
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
    if (Math.abs(dx) < 64) return;
    if (dx < 0 && panelTab === 'hidden') {
      onChangePanel('lyrics');
    } else if (dx > 0 && panelTab !== 'hidden') {
      onChangePanel('hidden');
    }
  };

  const shownPos = draggingSeek ?? positionMs;
  const progress = durationMs > 0 ? Math.max(0, Math.min(1, shownPos / durationMs)) : 0;
  const techBadge = hasTrack
    ? lanRemoteMode
      ? `PC Remoto · ${formatTechnicalBadge(formatInfo, isLive, companionMode) || 'En línea'}`
      : formatTechnicalBadge(formatInfo, isLive, companionMode)
    : '';
  const shadowColor = `rgba(${Math.round(deepColorRgb[0] * 255)}, ${Math.round(
    deepColorRgb[1] * 255
  )}, ${Math.round(deepColorRgb[2] * 255)}, 0.58)`;

  const panelOpen = panelTab !== 'hidden';
  const toggleTab = (tab: Exclude<SidePanelTab, 'hidden'>) => {
    onChangePanel(panelTab === tab ? 'hidden' : tab);
  };

  const rightPanelContent = (
    <>
      {panelTab === 'lyrics' && (
        <LyricsPanel
          lyrics={props.lyrics}
          loading={props.lyricsLoading}
          positionMs={positionMs}
          isPlaying={isPlaying && !buffering}
          offsetMs={props.lyricsOffsetMs}
          onChangeOffset={props.onChangeLyricsOffset}
          onResetOffset={props.onResetLyricsOffset}
          onSeek={onSeek}
          showTranslation={props.showTranslation}
          translating={props.translating}
          translations={props.translations}
          onToggleTranslation={props.onToggleTranslation}
          hasTrack={hasTrack}
        />
      )}
      {panelTab === 'queue' && (
        <QueuePanel
          queue={props.queue}
          currentIndex={props.currentQueueIndex}
          onPlayAt={props.onPlayQueueAt}
          onMove={props.onMoveQueue}
          onRemove={props.onRemoveQueue}
          onClear={props.onClearQueue}
        />
      )}
      {panelTab === 'spectrum' && (
        <SpectrumInfoPanel
          spectrumRef={props.spectrumRef}
          formatInfo={formatInfo}
          track={props.currentTrack}
          lufsEnabled={lufsEnabled}
          exclusiveMode={exclusiveMode}
          companionMode={companionMode}
          companionAppName={companionAppName}
          accentHex={accentHex}
          isAndroid={isAndroid}
          audioSessionId={audioSessionId}
          lanRemoteMode={lanRemoteMode}
        />
      )}
    </>
  );

  return (
    <main
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className={clsx(
        'relative z-10 w-full h-full flex min-h-0',
        isAndroid ? 'pt-[54px] pb-[64px]' : 'pt-[42px]'
      )}
    >
      {/* Desktop 50/50 split layout (lg+) */}
      <div
        className={clsx(
          'hidden lg:grid flex-1 min-w-0 min-h-0 transition-[grid-template-columns] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          panelOpen ? 'grid-cols-[minmax(360px,46%)_1fr]' : 'grid-cols-1'
        )}
      >
        <section
          className={clsx(
            'flex flex-col items-center justify-center px-12 py-4 min-h-0',
            !panelOpen && 'max-w-[680px] w-full mx-auto'
          )}
        >
          {isYouTubeTrack && (
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-white/[0.08] border border-white/[0.08] mb-3.5"
              role="group"
              aria-label="Modo visual"
            >
              <button
                onClick={onSelectCoverMode}
                className={clsx(
                  'px-3.5 py-1 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                  ytViewMode === 'cover' ? 'bg-white text-[#0b0b0e]' : 'text-white/65 hover:text-white'
                )}
              >
                Portada
              </button>
              <button
                onClick={onSelectVideoMode}
                className={clsx(
                  'px-3.5 py-1 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                  ytViewMode === 'video' ? 'bg-white text-[#0b0b0e]' : 'text-white/65 hover:text-white'
                )}
              >
                Video
              </button>
            </div>
          )}

          <div
            ref={artRef}
            onPointerMove={handlePointerMove}
            onPointerLeave={resetTilt}
            className="relative w-full flex items-center justify-center mb-7"
            style={{ perspective: '1000px' }}
          >
            {isPlaying && !isVideoVisible && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full blur-[64px]"
                style={{
                  width: panelOpen ? 'min(390px,35vw,42vh)' : 'min(430px,56vw,48vh)',
                  height: panelOpen ? 'min(390px,35vw,42vh)' : 'min(430px,56vw,48vh)',
                  background: `radial-gradient(circle, ${accentHex} 0%, transparent 72%)`,
                  opacity: 'clamp(0.14, calc(0.14 + var(--aura-bass, 0) * 0.22 + var(--aura-beat, 0) * 0.26), 0.62)',
                  transform: 'scale(calc(0.98 + var(--aura-bass, 0) * 0.09 + var(--aura-beat, 0) * 0.13))',
                  willChange: 'transform, opacity',
                }}
              />
            )}
            <div
              ref={coverSlotDesktopRef}
              className={clsx(
                'relative z-10 overflow-hidden transition-all duration-300 ease-out',
                isVideoVisible ? 'bg-transparent' : 'bg-[#0d0d12]',
                isVideoVisible
                  ? 'aspect-video rounded-[16px] w-[min(460px,40vw)] max-w-full'
                  : panelOpen
                  ? 'aspect-square rounded-[18px] w-[min(420px,38vw,46vh)] max-w-full'
                  : 'aspect-square rounded-[18px] w-[min(460px,62vw,52vh)] max-w-full'
              )}
              style={{
                transform: `rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) scale(${
                  isPlaying ? 1 : 0.965
                })`,
                boxShadow: `0 32px 76px -18px ${shadowColor}, 0 18px 40px -16px rgba(0,0,0,0.75)`,
              }}
            >
              {animatedSrc ? (
                <video
                  src={animatedSrc}
                  autoPlay
                  loop
                  muted
                  playsInline
                  poster={artworkSrc || undefined}
                  className="w-full h-full object-cover"
                />
              ) : artworkSrc ? (
                <img
                  src={artworkSrc}
                  alt={title ? `Portada de ${title}` : 'Portada'}
                  fetchPriority="high"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-white/28">
                  <IconDisc size={76} />
                  <span className="text-[12px] tracking-wide text-white/38">AuraPlayer</span>
                </div>
              )}

              {buffering && (
                <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                  <span className="text-[12px] font-medium text-white/90 tracking-wide">
                    Cargando stream...
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className={clsx('w-full flex flex-col gap-1', panelOpen ? 'max-w-[420px]' : 'max-w-[460px]')}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="font-display text-[25px] font-bold tracking-[-0.025em] text-white leading-tight truncate">
                  {hasTrack ? title : 'Listo para escuchar'}
                </h1>
                <p className="text-[15px] text-white/62 truncate mt-0.5">
                  {hasTrack
                    ? `${artist}${album && album !== artist ? ` — ${album}` : ''}`
                    : 'Abre Biblioteca para elegir FLAC local, streaming abierto o acompañante.'}
                </p>
              </div>
              {hasTrack ? (
                <div className="flex items-center gap-1 shrink-0 mt-1">
                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    className="w-8 h-8 flex items-center justify-center rounded-full text-white/62 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    style={isFavorite ? { color: accentHex } : undefined}
                    title={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                    aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                  >
                    <IconHeart size={17} filled={isFavorite} />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenPlaylistPicker}
                    className="w-8 h-8 flex items-center justify-center rounded-full text-white/62 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    title="Agregar a playlist"
                    aria-label="Agregar a playlist"
                  >
                    <IconPlus size={17} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={onOpenDrawer}
                  className="shrink-0 mt-1 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 transition-colors cursor-pointer"
                >
                  <IconLibrary size={14} />
                  <span>Explorar</span>
                </button>
              )}
            </div>

            {error && (
              <p className="text-[12px] text-red-300/90 mt-1 truncate" title={error}>
                {error}
              </p>
            )}

            <div className="flex items-center justify-between gap-2 mt-2 h-5">
              {techBadge ? (
                <span className="text-[11px] font-semibold tracking-[0.06em] uppercase text-white/58 tabular-nums truncate">
                  {techBadge}
                </span>
              ) : (
                <span />
              )}
              {hasTrack && !companionMode && !isAndroid && (
                <button
                  onClick={onToggleLufs}
                  className={clsx(
                    'text-[10.5px] font-semibold tracking-[0.06em] uppercase transition-colors cursor-pointer',
                    lufsEnabled ? 'text-white/82' : 'text-white/38 hover:text-white/65'
                  )}
                  title="Alternar normalización LUFS -14"
                >
                  {lufsEnabled ? 'LUFS -14' : 'Bit-Direct'}
                </button>
              )}
            </div>

            {/* Seek bar */}
            <div className="mt-3">
              <div className="relative h-4 flex items-center">
                <div className="w-full h-[3.5px] rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: isLive ? '100%' : `${progress * 100}%`,
                      background: isLive ? 'var(--aura-accent)' : 'rgba(255,255,255,0.92)',
                      opacity: isLive ? 0.65 : 1,
                    }}
                  />
                </div>
                {!isLive && (
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, durationMs)}
                    value={Math.min(shownPos, Math.max(1, durationMs))}
                    onChange={(e) => setDraggingSeek(Number(e.target.value))}
                    onMouseUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setDraggingSeek(null);
                      onSeek(val);
                    }}
                    className="aura-range absolute inset-0 w-full h-full m-0"
                    aria-label="Posición de reproducción"
                    disabled={!hasTrack || durationMs <= 0}
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-white/48 tabular-nums -mt-0.5">
                <span>{isLive ? 'En directo' : formatTime(shownPos)}</span>
                <span>{isLive ? 'Radio' : formatTime(durationMs)}</span>
              </div>
            </div>

            {/* Transport */}
            <div className="flex items-center justify-between mt-3">
              <button
                onClick={onToggleShuffle}
                className={clsx(
                  'w-9 h-9 flex items-center justify-center rounded-full transition-colors cursor-pointer',
                  shuffle ? 'text-white' : 'text-white/48 hover:text-white/85'
                )}
                style={shuffle ? { color: accentHex } : undefined}
                title="Aleatorio"
                aria-label="Aleatorio"
                disabled={companionMode || lanRemoteMode}
              >
                <IconShuffle size={16} />
              </button>

              <div className="flex items-center gap-3">
                <button
                  onClick={onPrev}
                  className="w-10 h-10 flex items-center justify-center rounded-full text-white/82 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  aria-label="Anterior"
                >
                  <IconPrev size={22} />
                </button>
                <button
                  onClick={onTogglePlay}
                  className="w-14 h-14 flex items-center justify-center rounded-full bg-white text-[#0b0b0e] hover:scale-[1.04] active:scale-[0.98] transition-transform cursor-pointer shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
                  aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                >
                  {isPlaying ? <IconPause size={24} /> : <IconPlay size={24} className="ml-0.5" />}
                </button>
                <button
                  onClick={onNext}
                  className="w-10 h-10 flex items-center justify-center rounded-full text-white/82 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  aria-label="Siguiente"
                >
                  <IconNext size={22} />
                </button>
              </div>

              <button
                onClick={onCycleRepeat}
                className={clsx(
                  'relative w-9 h-9 flex items-center justify-center rounded-full transition-colors cursor-pointer',
                  repeat !== 'off' ? 'text-white' : 'text-white/48 hover:text-white/85'
                )}
                style={repeat !== 'off' ? { color: accentHex } : undefined}
                title={repeat === 'one' ? 'Repetir pista' : repeat === 'all' ? 'Repetir cola' : 'Sin repetición'}
                aria-label="Repetir"
                disabled={companionMode || lanRemoteMode}
              >
                <IconRepeat size={16} />
                {repeat === 'one' && <span className="absolute -bottom-0.5 text-[8.5px] font-bold">1</span>}
              </button>
            </div>

            {/* Volume + panel switcher */}
            <div className="flex items-center justify-between gap-4 mt-4 pt-3 border-t border-white/[0.06]">
              <div className="flex items-center gap-2 flex-1 max-w-[165px]">
                <button
                  onClick={() => {
                    if (volume > 0.01) {
                      setMutedPrev(volume);
                      onVolume(0);
                    } else {
                      onVolume(mutedPrev || 0.7);
                    }
                  }}
                  className="text-white/60 hover:text-white transition-colors cursor-pointer"
                  aria-label={volume <= 0.01 ? 'Activar sonido' : 'Silenciar'}
                >
                  <IconVolume size={16} muted={volume <= 0.01} />
                </button>
                <div className="relative flex-1 h-4 flex items-center">
                  <div className="w-full h-[3px] rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-white/80 rounded-full"
                      style={{ width: `${Math.max(0, Math.min(100, volume * 100))}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={(e) => onVolume(Number(e.target.value))}
                    className="aura-range aura-range-always absolute inset-0 w-full h-full m-0"
                    aria-label="Volumen"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1" role="tablist" aria-label="Panel lateral">
                <button
                  role="tab"
                  aria-selected={panelTab === 'lyrics'}
                  onClick={() => toggleTab('lyrics')}
                  className={clsx(
                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                    panelTab === 'lyrics' ? 'bg-white/16 text-white' : 'text-white/55 hover:text-white hover:bg-white/8'
                  )}
                  title="Letras (L)"
                >
                  <IconLyrics size={14} />
                  <span>Letras</span>
                </button>
                <button
                  role="tab"
                  aria-selected={panelTab === 'queue'}
                  onClick={() => toggleTab('queue')}
                  className={clsx(
                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                    panelTab === 'queue' ? 'bg-white/16 text-white' : 'text-white/55 hover:text-white hover:bg-white/8'
                  )}
                  title="Cola (Q)"
                >
                  <IconQueue size={14} />
                  <span>Cola</span>
                </button>
                <button
                  role="tab"
                  aria-selected={panelTab === 'spectrum'}
                  onClick={() => toggleTab('spectrum')}
                  className={clsx(
                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer',
                    panelTab === 'spectrum' ? 'bg-white/16 text-white' : 'text-white/55 hover:text-white hover:bg-white/8'
                  )}
                  title="Espectro y señal (S)"
                >
                  <IconSpectrum size={14} />
                  <span>Señal</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {panelOpen && (
          <section className="flex flex-col min-w-0 min-h-0 border-l border-white/[0.06] overflow-hidden">
            {rightPanelContent}
          </section>
        )}
      </div>

      {/* Mobile / Narrow morphing view (< lg): continuous morph Portada <-> Letras/Cola/Señal */}
      <div className="lg:hidden flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden px-5 pt-2 pb-2">
        {/* Morphing artwork header bar when panel is open */}
        <div
          className={clsx(
            'flex items-center transition-all duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]',
            panelOpen ? 'flex-row gap-3 py-2 shrink-0 border-b border-white/[0.07]' : 'flex-col justify-center flex-1 gap-5'
          )}
        >
          {!panelOpen && isYouTubeTrack && (
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-white/[0.08] border border-white/[0.08]"
              role="group"
              aria-label="Modo visual"
            >
              <button
                onClick={onSelectCoverMode}
                className={clsx(
                  'px-3.5 py-1 rounded-md text-[12px] font-medium transition-colors',
                  ytViewMode === 'cover' ? 'bg-white text-[#0b0b0e]' : 'text-white/65'
                )}
              >
                Portada
              </button>
              <button
                onClick={onSelectVideoMode}
                className={clsx(
                  'px-3.5 py-1 rounded-md text-[12px] font-medium transition-colors',
                  ytViewMode === 'video' ? 'bg-white text-[#0b0b0e]' : 'text-white/65'
                )}
              >
                Video
              </button>
            </div>
          )}

          <div className="relative flex items-center justify-center shrink-0">
            {isPlaying && !panelOpen && !isVideoVisible && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full blur-[50px]"
                style={{
                  width: 'min(300px,74vw,38vh)',
                  height: 'min(300px,74vw,38vh)',
                  background: `radial-gradient(circle, ${accentHex} 0%, transparent 72%)`,
                  opacity: 'clamp(0.14, calc(0.14 + var(--aura-bass, 0) * 0.22 + var(--aura-beat, 0) * 0.26), 0.62)',
                  transform: 'scale(calc(0.98 + var(--aura-bass, 0) * 0.09 + var(--aura-beat, 0) * 0.13))',
                  willChange: 'transform, opacity',
                }}
              />
            )}
            <button
              ref={coverSlotMobileRef}
              onClick={() => panelOpen && onChangePanel('hidden')}
              className={clsx(
                'relative z-10 overflow-hidden shrink-0 transition-all duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isVideoVisible ? 'bg-transparent' : 'bg-[#0d0d12]',
                panelOpen
                  ? 'w-12 h-12 rounded-lg cursor-pointer'
                  : isVideoVisible
                  ? 'w-[min(360px,90vw)] aspect-video rounded-[16px]'
                  : 'w-[min(320px,78vw,40vh)] aspect-square rounded-[18px]'
              )}
              style={{
                boxShadow: panelOpen
                  ? '0 6px 18px rgba(0,0,0,0.45)'
                  : `0 24px 60px -16px ${shadowColor}, 0 14px 30px -14px rgba(0,0,0,0.72)`,
              }}
              aria-label={panelOpen ? 'Volver a portada' : 'Portada'}
            >
              {animatedSrc && !panelOpen ? (
                <video
                  src={animatedSrc}
                  autoPlay
                  loop
                  muted
                  playsInline
                  poster={artworkSrc || undefined}
                  className="w-full h-full object-cover"
                />
              ) : artworkSrc ? (
                <img src={artworkSrc} alt="" fetchPriority="high" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-white/30">
                  <IconDisc size={panelOpen ? 24 : 58} />
                </div>
              )}
            </button>
          </div>

          <div className={clsx('min-w-0', panelOpen ? 'flex-1' : 'w-full max-w-[340px] flex items-start justify-between gap-2')}>
            <div className="min-w-0 flex-1">
              <h1
                className={clsx(
                  'font-display font-bold tracking-[-0.02em] text-white truncate',
                  panelOpen ? 'text-[15px]' : 'text-[22px]'
                )}
              >
                {hasTrack ? title : 'Listo para escuchar'}
              </h1>
              <p className={clsx('text-white/60 truncate', panelOpen ? 'text-[12px]' : 'text-[14px] mt-0.5')}>
                {hasTrack ? artist : 'Abre Inicio para elegir tu música'}
              </p>
              {!panelOpen && techBadge && (
                <div className="text-[10.5px] font-semibold tracking-[0.06em] uppercase text-white/52 tabular-nums mt-2 truncate">
                  {techBadge}
                </div>
              )}
            </div>
            {!panelOpen && hasTrack && (
              <div className="flex items-center gap-1 shrink-0 pt-1">
                <button
                  type="button"
                  onClick={onToggleFavorite}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-white/65"
                  style={isFavorite ? { color: accentHex } : undefined}
                  aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                >
                  <IconHeart size={18} filled={isFavorite} />
                </button>
                <button
                  type="button"
                  onClick={onOpenPlaylistPicker}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-white/65"
                  aria-label="Agregar a playlist"
                >
                  <IconPlus size={18} />
                </button>
              </div>
            )}
          </div>

          {panelOpen && (
            <button
              onClick={onTogglePlay}
              className="w-10 h-10 shrink-0 flex items-center justify-center rounded-full bg-white text-[#0b0b0e] cursor-pointer"
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isPlaying ? <IconPause size={17} /> : <IconPlay size={17} className="ml-0.5" />}
            </button>
          )}
        </div>

        {/* Full mobile controls when on Portada view */}
        {!panelOpen && (
          <div className="w-full max-w-[340px] mx-auto pb-4 flex flex-col gap-3">
            {error && <p className="text-[12px] text-red-300/90 text-center truncate">{error}</p>}
            <div>
              <div className="relative h-5 flex items-center">
                <div className="w-full h-[3.5px] rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: isLive ? '100%' : `${progress * 100}%`,
                      background: isLive ? 'var(--aura-accent)' : 'rgba(255,255,255,0.92)',
                    }}
                  />
                </div>
                {!isLive && (
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, durationMs)}
                    value={Math.min(shownPos, Math.max(1, durationMs))}
                    onChange={(e) => setDraggingSeek(Number(e.target.value))}
                    onTouchEnd={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setDraggingSeek(null);
                      onSeek(val);
                    }}
                    onMouseUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setDraggingSeek(null);
                      onSeek(val);
                    }}
                    className="aura-range aura-range-always absolute inset-0 w-full h-full m-0"
                    aria-label="Posición de reproducción"
                    disabled={!hasTrack || durationMs <= 0}
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-white/48 tabular-nums">
                <span>{isLive ? 'En directo' : formatTime(shownPos)}</span>
                <span>{isLive ? 'Radio' : formatTime(durationMs)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <button
                onClick={onToggleShuffle}
                className="w-10 h-10 flex items-center justify-center rounded-full text-white/55"
                style={shuffle ? { color: accentHex } : undefined}
                disabled={companionMode || lanRemoteMode}
                aria-label="Aleatorio"
              >
                <IconShuffle size={17} />
              </button>
              <div className="flex items-center gap-4">
                <button
                  onClick={onPrev}
                  className="w-11 h-11 flex items-center justify-center rounded-full text-white/85"
                  aria-label="Anterior"
                >
                  <IconPrev size={24} />
                </button>
                <button
                  onClick={onTogglePlay}
                  className="w-16 h-16 flex items-center justify-center rounded-full bg-white text-[#0b0b0e] shadow-xl"
                  aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                >
                  {isPlaying ? <IconPause size={26} /> : <IconPlay size={26} className="ml-0.5" />}
                </button>
                <button
                  onClick={onNext}
                  className="w-11 h-11 flex items-center justify-center rounded-full text-white/85"
                  aria-label="Siguiente"
                >
                  <IconNext size={24} />
                </button>
              </div>
              <button
                onClick={onCycleRepeat}
                className="w-10 h-10 flex items-center justify-center rounded-full text-white/55"
                style={repeat !== 'off' ? { color: accentHex } : undefined}
                disabled={companionMode || lanRemoteMode}
                aria-label="Repetir"
              >
                <IconRepeat size={17} />
              </button>
            </div>
          </div>
        )}

        {/* Active mobile tab content */}
        {panelOpen && <div className="flex-1 min-h-0 overflow-hidden">{rightPanelContent}</div>}
      </div>

      {/* Mobile bottom touch navigation bar */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-20 flex items-center justify-around bg-[#0b0b0f]/86 backdrop-blur-lg border-t border-white/[0.08] pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]"
        aria-label="Navegación móvil"
      >
        <button
          onClick={onGoHome}
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium text-white/52"
        >
          <IconHome size={18} />
          <span>Inicio</span>
        </button>
        <button
          onClick={() => onChangePanel('hidden')}
          className={clsx(
            'flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium transition-colors',
            panelTab === 'hidden' ? 'text-white' : 'text-white/52'
          )}
          style={panelTab === 'hidden' ? { color: accentHex } : undefined}
        >
          <IconDisc size={18} />
          <span>Portada</span>
        </button>
        <button
          onClick={() => onChangePanel('lyrics')}
          className={clsx(
            'flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium transition-colors',
            panelTab === 'lyrics' ? 'text-white' : 'text-white/52'
          )}
          style={panelTab === 'lyrics' ? { color: accentHex } : undefined}
        >
          <IconLyrics size={18} />
          <span>Letras</span>
        </button>
        <button
          onClick={onGoPlaylists}
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10.5px] font-medium text-white/52"
        >
          <IconPlaylist size={18} />
          <span>Playlists</span>
        </button>
      </nav>
    </main>
  );
}
