import clsx from 'clsx';
import { IconDisc, IconHeart, IconNext, IconPause, IconPlay, IconPrev } from './Icons';

interface Props {
  title: string;
  artist: string;
  artworkSrc: string | null;
  isPlaying: boolean;
  progress: number;
  isFavorite: boolean;
  accentHex: string;
  isAndroid: boolean;
  onExpand: () => void;
  onToggleFavorite: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
}

export function BottomPlayerBar({
  title,
  artist,
  artworkSrc,
  isPlaying,
  progress,
  isFavorite,
  accentHex,
  isAndroid,
  onExpand,
  onToggleFavorite,
  onPrev,
  onTogglePlay,
  onNext,
}: Props) {
  return (
    <div
      className={clsx(
        'fixed left-0 right-0 z-30 bg-[#0d0d13]/95 backdrop-blur-md border-t border-white/[0.09]',
        isAndroid ? 'bottom-[calc(58px+env(safe-area-inset-bottom))]' : 'bottom-0'
      )}
    >
      {/* Thin top progress rail */}
      <div className="w-full h-[2px] bg-white/10">
        <div
          className="h-full transition-[width] duration-150 ease-linear"
          style={{
            width: `${Math.max(0, Math.min(100, progress * 100))}%`,
            background: accentHex,
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 h-[66px]">
        <button
          type="button"
          onClick={onExpand}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
          title="Abrir reproductor completo"
        >
          <div className="w-11 h-11 rounded-lg overflow-hidden bg-white/[0.07] shrink-0 flex items-center justify-center">
            {artworkSrc ? (
              <img src={artworkSrc} alt="" className="w-full h-full object-cover" />
            ) : (
              <IconDisc size={20} className="text-white/35" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-white truncate leading-tight">
              {title}
            </div>
            <div className="text-[11.5px] text-white/55 truncate mt-0.5">{artist}</div>
          </div>
        </button>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleFavorite}
            className="w-9 h-9 hidden sm:flex items-center justify-center rounded-full text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            style={isFavorite ? { color: accentHex } : undefined}
            aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
          >
            <IconHeart size={16} filled={isFavorite} />
          </button>

          <button
            type="button"
            onClick={onPrev}
            className="w-9 h-9 flex items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Anterior"
          >
            <IconPrev size={18} />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-white text-[#0b0b0e] hover:scale-[1.04] active:scale-[0.97] transition-transform cursor-pointer"
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
          >
            {isPlaying ? <IconPause size={18} /> : <IconPlay size={18} className="ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={onNext}
            className="w-9 h-9 flex items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Siguiente"
          >
            <IconNext size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
