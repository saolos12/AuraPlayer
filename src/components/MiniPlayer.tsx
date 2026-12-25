import { IconDisc, IconMaximize, IconNext, IconPause, IconPlay, IconPrev } from './Icons';

interface Props {
  title: string;
  artist: string;
  artworkSrc: string | null;
  currentLyric: string;
  isPlaying: boolean;
  progress: number;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExpand: () => void;
}

export function MiniPlayer({
  title,
  artist,
  artworkSrc,
  currentLyric,
  isPlaying,
  progress,
  onTogglePlay,
  onPrev,
  onNext,
  onExpand,
}: Props) {
  return (
    <div
      data-tauri-drag-region
      className="relative z-20 w-full h-full flex flex-col justify-between bg-black/55 backdrop-blur-xl px-3 py-2.5"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1" data-tauri-drag-region>
        <div className="w-14 h-14 rounded-lg overflow-hidden shrink-0 bg-white/6 flex items-center justify-center shadow-lg">
          {artworkSrc ? (
            <img src={artworkSrc} alt="" className="w-full h-full object-cover" />
          ) : (
            <IconDisc size={26} className="text-white/35" />
          )}
        </div>

        <div className="min-w-0 flex-1" data-tauri-drag-region>
          <div className="font-display text-[13px] font-semibold text-white truncate">
            {title || 'Sin reproducción'}
          </div>
          <div className="text-[11px] text-white/55 truncate">
            {artist || 'AuraPlayer'}
          </div>
          {currentLyric && (
            <div
              className="text-[11px] font-medium truncate mt-0.5"
              style={{ color: 'var(--aura-accent)' }}
            >
              {currentLyric}
            </div>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={onPrev}
            className="w-7 h-7 flex items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Anterior"
          >
            <IconPrev size={15} />
          </button>
          <button
            onClick={onTogglePlay}
            className="w-8 h-8 flex items-center justify-center rounded-full bg-white text-black hover:scale-105 transition-transform cursor-pointer"
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
          >
            {isPlaying ? <IconPause size={15} /> : <IconPlay size={15} className="ml-0.5" />}
          </button>
          <button
            onClick={onNext}
            className="w-7 h-7 flex items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Siguiente"
          >
            <IconNext size={15} />
          </button>
          <button
            onClick={onExpand}
            className="ml-1 w-7 h-7 flex items-center justify-center rounded-md text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="Expandir ventana (M)"
            aria-label="Expandir"
          >
            <IconMaximize size={11} />
          </button>
        </div>
      </div>

      <div className="w-full h-[2px] rounded-full bg-white/12 overflow-hidden mt-1.5">
        <div
          className="h-full transition-[width] duration-150"
          style={{
            width: `${Math.max(0, Math.min(100, progress * 100))}%`,
            background: 'var(--aura-accent)',
          }}
        />
      </div>
    </div>
  );
}
